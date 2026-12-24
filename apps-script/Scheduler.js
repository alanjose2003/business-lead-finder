/**
 * Scheduler.js
 * ---------------------------------------------------------------
 *   Scheduler : creates and removes the automatic time-driven triggers
 *   Runner    : does the actual work, in small batches that fit Google's
 *               6-minute limit, saving progress after every batch
 *
 * How a job flows:
 *   1. A trigger (or "Run now") starts Runner.run().
 *   2. A lock makes sure only one run happens at a time.
 *   3. It continues the unfinished job, or starts one for the next due
 *      Search Config row.
 *   4. For each page of businesses: clean → duplicate check → website check
 *      → score → write to the sheets → save progress.
 *      A search made with the category list (Categories.js) is split into
 *      steps, one per subcategory and source, Overture Maps first:
 *      "ov:bakery", "osm:bakery", "ov:cafe", ... A step that keeps failing
 *      is skipped (logged) and the search goes on with the next one.
 *   5. About 4.5 minutes in, it stops safely. If work is left, a one-off
 *      "continuation" trigger runs again a minute later.
 *   6. When a config is finished, its last_executed and next_execution are set.
 *
 * Google limits for a free Gmail account: 6 minutes per run, 90 minutes of
 * trigger time per day, 20,000 web requests per day. A Geoapify daily credit
 * budget also applies (see Discovery.js).
 */

const TRIGGER_HANDLERS = Object.freeze({
  SCHEDULED: 'runScheduled',
  CONTINUATION: 'runContinuation',
});

const JOB_PROPERTY = 'CURRENT_JOB';
const TARGET_PROPERTY = 'RUN_TARGET_CONFIG'; // search the dashboard asked to run next (Run Discovery in the Overview filter)
const STOP_PROPERTY = 'RUN_STOP_REQUESTED'; // time (ms) the dashboard's Stop button was pressed while a run was working
const INSTALLED_SCHEDULE_PROPERTY = 'SCHEDULE_INSTALLED';
const SAFETY_MARGIN_MS = 25 * 1000; // time kept free at the end of a run for writing and saving
const QUICK_SAFETY_MS = 1500;        // the same for the short first run made while the dashboard waits (Runner.run quickSeconds)

/* ------------------------------------------------------------------ */
/* Scheduler                                                           */
/* ------------------------------------------------------------------ */
const Scheduler = {
  /** Removes old schedule triggers and creates one for the SCHEDULE setting. */
  install() {
    Scheduler.removeHandlers_([TRIGGER_HANDLERS.SCHEDULED]);
    const schedule = Settings.get(CONFIG.PROPS.SCHEDULE);
    const builder = ScriptApp.newTrigger(TRIGGER_HANDLERS.SCHEDULED).timeBased();
    switch (schedule) {
      case 'HOURLY': builder.everyHours(1); break;
      case 'EVERY_2_HOURS': builder.everyHours(2); break;
      case 'EVERY_12_HOURS': builder.everyHours(12); break;
      case 'DAILY': builder.everyDays(1).atHour(9); break;
      case 'WEEKLY': builder.onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9); break;
      default: builder.everyHours(6);
    }
    builder.inTimezone(CONFIG.TIMEZONE).create();
    const installed = CONFIG.SCHEDULES[schedule] ? schedule : 'EVERY_6_HOURS';
    // Apps Script cannot read a trigger's interval back, so the installed schedule is recorded.
    Settings.set(INSTALLED_SCHEDULE_PROPERTY, installed);
    Settings.set(CONFIG.PROPS.AUTOMATION_ENABLED, 'true');
    return installed;
  },

  /**
   * When automation is on, makes sure exactly one schedule trigger exists and that it
   * matches the saved schedule (repairs duplicates and triggers made before a change).
   * Returns true when it reinstalled the trigger.
   */
  ensureInstalled() {
    if (!Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED)) return false;
    const s = Scheduler.status();
    if (s.scheduledTriggers === 1 && s.installedSchedule === s.schedule) return false;
    Scheduler.install();
    return true;
  },

  /** Removes all automation triggers. A job in progress is kept and resumes when restarted. */
  stop() {
    Scheduler.removeHandlers_([TRIGGER_HANDLERS.SCHEDULED, TRIGGER_HANDLERS.CONTINUATION]);
    Settings.set(CONFIG.PROPS.AUTOMATION_ENABLED, 'false');
  },

  scheduleContinuation(delayMs) {
    Scheduler.removeHandlers_([TRIGGER_HANDLERS.CONTINUATION]);
    ScriptApp.newTrigger(TRIGGER_HANDLERS.CONTINUATION).timeBased().after(delayMs || 60 * 1000).create();
  },

  clearContinuations() {
    Scheduler.removeHandlers_([TRIGGER_HANDLERS.CONTINUATION]);
  },

  status() {
    const triggers = ScriptApp.getProjectTriggers()
      .filter(function (t) {
        const h = t.getHandlerFunction();
        return h === TRIGGER_HANDLERS.SCHEDULED || h === TRIGGER_HANDLERS.CONTINUATION;
      })
      .map(function (t) { return t.getHandlerFunction(); });
    return {
      automationEnabled: Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED),
      schedule: Settings.get(CONFIG.PROPS.SCHEDULE),
      installedSchedule: Settings.get(INSTALLED_SCHEDULE_PROPERTY) || '',
      scheduledTriggers: triggers.filter(function (h) { return h === TRIGGER_HANDLERS.SCHEDULED; }).length,
      triggers: triggers,
      job: Runner.loadJob_(),
      creditsUsedToday: CreditTracker.used(),
    };
  },

  removeHandlers_(handlerNames) {
    ScriptApp.getProjectTriggers().forEach(function (trigger) {
      if (handlerNames.indexOf(trigger.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(trigger);
    });
  },
};

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */
const Runner = {
  /**
   * options.source: 'schedule' | 'continuation' | 'manual'
   * Returns { status, message }
   */
  run(options) {
    const source = (options && options.source) || 'schedule';
    const manual = source === 'manual';
    const started = Date.now();
    // options.quickSeconds: a short first run inside the dashboard's own request, so the first leads show up
    // at once; the queued run carries on afterwards.
    const quick = Number(options && options.quickSeconds) > 0;
    const deadline = started + (quick ? Number(options.quickSeconds) * 1000 : Settings.getNumber(CONFIG.PROPS.MAX_RUNTIME_SECONDS, 270) * 1000);
    Runner.safetyMs_ = quick ? QUICK_SAFETY_MS : SAFETY_MARGIN_MS;

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(quick ? 300 : 5000)) return { status: 'SKIPPED', message: 'Another run is still working. Try again in a few minutes.' };
    // A stop request left over from before this run began belongs to an earlier run.
    const staleStop = Number(PropertiesService.getScriptProperties().getProperty(STOP_PROPERTY));
    if (staleStop && staleStop < started) PropertiesService.getScriptProperties().deleteProperty(STOP_PROPERTY);

    const totals = ExecutionLogger.newCounters();
    const finished = [];
    let stopReason = '';

    try {
      const enabled = Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED);
      const hasJob = Boolean(Runner.loadJob_());
      if (!manual && !enabled && !(source === 'continuation' && hasJob)) {
        return { status: 'SKIPPED', message: 'Automation is turned off.' };
      }
      Settings.require(CONFIG.PROPS.GEOAPIFY_API_KEY);
      Runner.ensureColumns_();

      let allowForcedPick = manual;
      while (Date.now() < deadline - Runner.safetyMs_) {
        if (Runner.stopRequested_()) {
          const running = Runner.loadJob_();
          if (running) Runner.abort_(running, ConfigurationManager.getConfigById(running.configId));
          else PropertiesService.getScriptProperties().deleteProperty(STOP_PROPERTY);
          stopReason = 'STOPPED';
          break;
        }
        let job = Runner.loadJob_();
        let config = null;

        if (job) {
          config = ConfigurationManager.getConfigById(job.configId);
          if (!config) {
            ExecutionLogger.addError(job, 'Search Config row ' + job.configId + ' was deleted; job stopped.');
            job.endedAt = Date.now();
            ExecutionLogger.update(job, null, CONFIG.EXECUTION_STATUS.FAILED);
            Runner.clearJob_();
            continue;
          }
        } else {
          if (!manual && !enabled) break; // finish started work only
          config = Runner.pickConfig_(allowForcedPick);
          allowForcedPick = false;
          if (!config) break;
          job = Runner.newJob_(config);
          job.solo = Runner.pickedTarget_;   // chosen in the dashboard: run this search only
          ExecutionLogger.start(job, config);
          Runner.saveJob_(job);
        }

        const before = Object.assign({}, job.counters);
        const result = Runner.work_(job, config, deadline);
        COUNTER_FIELDS.forEach(function (f) { totals[f] += job.counters[f] - before[f]; });

        if (result === 'DONE') {
          finished.push(config.category + ' in ' + config.locationLabel +
            (job.finalStatus === CONFIG.EXECUTION_STATUS.FAILED ? ' (FAILED, see Execution Logs)' : ''));
          if (job.solo) break;   // a search run from the dashboard does not go on to the other saved searches
          continue;
        }
        stopReason = result; // TIME, BUDGET or ERROR
        break;
      }

      // Plan the next step
      const jobLeft = Boolean(Runner.loadJob_());
      const moreDue = Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED) &&
        ConfigurationManager.getDueConfigs(new Date()).length > 0;
      if (quick) { /* the queued run (runManualFromDashboard) carries on */ }
      else if (stopReason === 'STOPPED') Scheduler.clearContinuations();
      else if (stopReason !== 'BUDGET' && (jobLeft || moreDue)) Scheduler.scheduleContinuation(60 * 1000);
      else Scheduler.clearContinuations();

      // Nudge the social discovery worker (no-op when automatic discovery is off or nothing waits).
      if (!quick) try { SocialMedia.wakeIfQueued(); } catch (err) { console.warn('Social wake failed: ' + err.message); }

      return { status: 'OK', message: Runner.summary_(totals, finished, stopReason, jobLeft) };
    } finally {
      lock.releaseLock();
    }
  },

  /** Works on one job until it is finished or time runs out. Returns DONE | TIME | BUDGET | ERROR. */
  work_(job, config, deadline) {
    const S = CONFIG.WEBSITE_STATUS;
    job.note = ''; // a pause note from an earlier run no longer applies
    job.fetchedBy = job.fetchedBy || {};   // places fetched so far in this search (see typeKey_)
    DuplicateChecker.load(SheetsManager.readObjects(CONFIG.SHEETS.INDEX));
    if (config.subcategories.length && !job.steps) {
      Runner.planSteps_(job, config);
      if (!Runner.nextStep_(job, config)) return Runner.finish_(job, config);
    }
    const pageSize = Math.max(1, Math.min(Settings.getNumber(CONFIG.PROPS.BATCH_SIZE, 20), 100));
    const timeLeft = function () { return Date.now() < deadline - Runner.safetyMs_; };

    while (true) {
      if (Runner.stopRequested_()) return Runner.abort_(job, config);
      if (!timeLeft()) return Runner.pause_(job, config, 'TIME');
      // "Maximum results" is a hard limit: no more than that many places are fetched for the whole search (every
      // business type, OpenStreetMap and Overture Maps together). They are then sorted into leads, websites, reviews and so on.
      const typeKey = Runner.typeKey_();
      const remaining = config.maxResults - (job.fetchedBy[typeKey] || 0);
      if (remaining <= 0) {
        return Runner.finish_(job, config);   // the limit is reached: no further business types or sources are searched
      }
      if (job.cursor && job.cursor.source === 'overture') job.cursor.limit = remaining;   // the query itself asks for no more

      // 1. Get one page of businesses
      let page;
      try {
        page = BusinessDiscovery.discoverPage(config, job.cursor, Math.min(pageSize, remaining));
      } catch (err) {
        if (err.budgetExhausted) { job.note = err.message; return Runner.pause_(job, config, 'BUDGET'); }
        job.failures = (job.failures || 0) + 1;
        ExecutionLogger.addError(job, 'Discovery' + (job.steps ? ' [' + Runner.stepLabel_(job) + ']' : '') + ': ' + err.message);
        console.error('Discovery failed' + (job.steps ? ' at ' + Runner.stepLabel_(job) : '') + ': ' + err.message);
        if (job.steps && (err.skipStep || job.failures >= 3)) {
          // One subcategory or source failing must not stop the others. The
          // source is not tried again in this search: when it is down, every
          // step would otherwise wait for 3 failed runs.
          const src = job.steps[job.step].split(':')[0];
          job.downSources = (job.downSources || []).concat([src]);
          ExecutionLogger.addError(job, (src === 'ov' ? 'Overture Maps' : 'OpenStreetMap') +
            ' skipped for the rest of this search after repeated errors');
          job.skippedSteps = (job.skippedSteps || 0) + 1;
          Runner.tally_(job, 5, 1);
          if (Runner.nextStep_(job, config)) continue;
          return Runner.finish_(job, config);
        }
        if (err.skipStep && job.cursor && job.cursor.source === 'overture') return Runner.finish_(job, config);
        if (job.failures >= 3) return Runner.finish_(job, config, CONFIG.EXECUTION_STATUS.FAILED);
        return Runner.pause_(job, config, 'ERROR');
      }
      job.note = '';

      const items = page.businesses;
      let i = job.pageIndex || 0;
      const out = { leads: [], reviews: [], index: [] };
      if (!job.pageCounted) { // count each page once, even if it is resumed
        const sites = Runner.newWebsitePlaces_(page, job, out);
        job.counters.total_discovered += items.length + sites;
        job.counters.websites_found += sites;
        Runner.tally_(job, 0, items.length + sites);
        Runner.tally_(job, 3, sites);
        job.pageCounted = true;
      }
      let stop = '';

      // Fill missing phone / email / website from Overture Maps (one query per page)
      if (Overture.enabled() && i < items.length) {
        const ov = Overture.enrichBusinesses(items.slice(i));
        if (ov.error) ExecutionLogger.addError(job, 'Overture: ' + ov.error);
      }

      // Check the websites of the whole page at the same time (verify() below then finds the pages already fetched).
      if (timeLeft() && i < items.length) {
        try {
          WebsiteVerification.prefetch(items.slice(i).map(function (raw) {
            try { return BusinessDataProcessor.process(BusinessDiscovery.enrich(raw)); } catch (err) { return null; }
          }).filter(function (b) { return b && !DuplicateChecker.check(b).duplicate; }));
        } catch (err) {
          WebsiteVerification.clearPrefetch();
          console.warn('Website prefetch failed: ' + err.message);
        }
      }

      // 2. Process each business, isolating failures
      for (; i < items.length; i++) {
        if (!timeLeft()) { stop = 'TIME'; break; }
        const raw = items[i];
        try {
          const b = BusinessDataProcessor.process(BusinessDiscovery.enrich(raw));
          const dup = DuplicateChecker.check(b);
          if (dup.duplicate) { job.counters.duplicates_skipped++; Runner.tally_(job, 4, 1); continue; }

          const v = WebsiteVerification.verify(b, { deadlineMs: deadline - Runner.safetyMs_ });
          if (v.timedOut) { stop = 'TIME'; break; } // retry this business next run

          job.counters.total_processed++;
          b.website_status = v.status;
          b.social_links = v.social_links;
          b.verification_notes = v.notes;
          const now = new Date();
          out.index.push({
            business_id: b.business_id, business_name: b.business_name, website_status: v.status,
            website_url: v.website_url, config_id: job.configId, checked_at: now,
            lat: Number.isFinite(Number(b.lat)) && b.lat !== '' ? Number(b.lat) : '',
            lon: Number.isFinite(Number(b.lon)) && b.lon !== '' ? Number(b.lon) : '',
          });

          if (v.status === S.FOUND) {
            job.counters.websites_found++;
            Runner.tally_(job, 3, 1);
          } else if (v.status === S.NONE) {
            b.lead_priority = LeadScoring.score(b);
            out.leads.push(Runner.leadRow_(b, v, now, config, job));
            job.counters.no_website_found++;
            job.counters.new_leads_inserted++;
            Runner.tally_(job, 1, 1);
          } else {
            out.reviews.push(Runner.reviewRow_(b, v, now, config, job));
            job.counters.review_required++;
            Runner.tally_(job, 2, 1);
          }
          DuplicateChecker.register(b);
        } catch (err) {
          if (err.budgetExhausted) { job.note = err.message; stop = 'BUDGET'; break; }
          job.counters.failed_records++;
          ExecutionLogger.addError(job, (raw.business_name || raw.business_id) + ': ' + err.message);
        }
      }

      WebsiteVerification.clearPrefetch();

      // 3. Write this batch, then save progress (in that order: a crash in
      //    between only causes re-checks, which the duplicate check absorbs)
      Users.ensureOwnerColumns_();
      SheetsManager.appendObjects(CONFIG.SHEETS.LEADS, out.leads);
      SheetsManager.appendObjects(CONFIG.SHEETS.REVIEW, out.reviews);
      SheetsManager.appendObjects(CONFIG.SHEETS.INDEX, out.index);
      try {
        SocialMedia.enqueueNewLeads(out.leads.concat(out.reviews));
      } catch (err) {
        console.warn('Social discovery enqueue failed: ' + err.message);
      }

      if (stop) {
        job.pageIndex = i; // resume inside this page
        return Runner.pause_(job, config, stop);
      }
      job.pageIndex = 0;
      job.pageCounted = false;
      job.cursor = page.nextCursor;
      job.fetchedBy[typeKey] = (job.fetchedBy[typeKey] || 0) + page.rawCount;
      Runner.saveJob_(job);
      ExecutionLogger.update(job, config, CONFIG.EXECUTION_STATUS.RUNNING);
      if (page.done) {
        if (Runner.nextStep_(job, config)) continue;
        return Runner.finish_(job, config);
      }
    }
  },

  /**
   * Overture places left out because they list a website: each is counted
   * once and saved in the Processed Index as WEBSITE_FOUND, so another
   * subcategory or a later run does not count it again. Returns how many are new.
   */
  newWebsitePlaces_(page, job, out) {
    const places = page.websitePlaces;
    if (!places) return page.websitesSkipped || 0; // older cached page
    let count = 0;
    const now = new Date();
    places.forEach(function (p) {
      if (DuplicateChecker.check(p).duplicate) return;
      DuplicateChecker.register(p);
      count++;
      out.index.push({
        business_id: p.business_id, business_name: p.business_name, website_status: CONFIG.WEBSITE_STATUS.FOUND,
        website_url: p.website_url, config_id: job.configId, checked_at: now,
        lat: Number.isFinite(Number(p.lat)) ? Number(p.lat) : '', lon: Number.isFinite(Number(p.lon)) ? Number(p.lon) : '',
      });
    });
    return count;
  },

  /** New columns are added at the end of existing sheets; data is never moved. */
  ensureColumns_() {
    [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW, CONFIG.SHEETS.SEARCH_CONFIG, CONFIG.SHEETS.LOGS, CONFIG.SHEETS.INDEX]
      .forEach(function (name) {
        const added = SheetsManager.addMissingColumns(name);
        if (added.length) console.log(name + ': added columns ' + added.join(', '));
      });
  },

  /**
   * Category-list searches: one step per subcategory and source, Overture
   * Maps first (when it is turned on), e.g. ["ov:bakery", "osm:bakery", ...].
   */
  planSteps_(job, config) {
    const overture = Overture.discoveryEnabled();
    job.steps = [];
    config.subcategories.forEach(function (id) {
      if (overture) job.steps.push('ov:' + id);
      job.steps.push('osm:' + id);
    });
    job.step = -1;
    job.bySub = {};
    console.log('Search ' + config.configId + ': ' + config.subcategories.length + ' subcategories, ' +
      job.steps.length + ' steps' + (overture ? ' (Overture Maps first, then OpenStreetMap)' : ' (OpenStreetMap only)'));
  },

  /** Moves to the next step. Returns false when there is none left. */
  nextStep_(job, config) {
    if (!job.steps) return Runner.startOverturePhase_(job);
    job.step = (job.step === undefined ? -1 : job.step) + 1;
    job.failures = 0;
    job.rawSeen = 0;
    job.pageIndex = 0;
    job.pageCounted = false;
    // Skip steps of a source that is down in this search
    while (job.step < job.steps.length && (job.downSources || []).indexOf(job.steps[job.step].split(':')[0]) !== -1) {
      job.skippedSteps = (job.skippedSteps || 0) + 1;
      Runner.tally_(job, 5, 1);
      job.step++;
    }
    if (job.step >= job.steps.length) return false;
    const parts = job.steps[job.step].split(':');
    job.cursor = parts[0] === 'ov'
      ? { source: 'overture', key: job.executionId, sub: parts[1] }
      : { source: 'osm', sub: parts[1] };
    Runner.saveJob_(job);
    console.log('Step ' + (job.step + 1) + '/' + job.steps.length + ': ' + Runner.stepLabel_(job) +
      ' in ' + config.locationLabel);
    return true;
  },

  /** One count for the whole search: all business types and both sources share the "Maximum results" limit. */
  typeKey_() {
    return '_';
  },

  /** "Bakeries via Overture Maps" for the current step. */
  stepLabel_(job) {
    const key = job.steps && job.steps[job.step];
    if (!key) return '';
    const parts = key.split(':');
    const f = Categories.find(parts[1]);
    return (f ? f.sub.name : parts[1]) + ' via ' + (parts[0] === 'ov' ? 'Overture Maps' : 'OpenStreetMap');
  },

  /** Per-step counts [found, leads, review, websites, duplicates, skipped], shown in the execution log. */
  tally_(job, index, n) {
    if (!job.steps || !n) return;
    const key = job.steps[job.step];
    if (!key) return;
    job.bySub = job.bySub || {};
    const t = job.bySub[key] || (job.bySub[key] = [0, 0, 0, 0, 0, 0]);
    t[index] += n;
  },

  /**
   * After OpenStreetMap, the same search runs on Overture Maps (up to
   * max_results more businesses). Free-text searches only.
   * Returns false when there is nothing to start.
   */
  startOverturePhase_(job) {
    if (job.cursor && job.cursor.source === 'overture') return false;
    if (!Overture.discoveryEnabled()) return false;
    job.cursor = { source: 'overture', key: job.executionId };
    job.rawSeen = 0;
    job.pageIndex = 0;
    job.pageCounted = false;
    Runner.saveJob_(job);
    return true;
  },

  stopRequested_() {
    return Boolean(PropertiesService.getScriptProperties().getProperty(STOP_PROPERTY));
  },

  /** Ends a job because the user pressed Stop. Leads already saved are kept; the run is logged as PARTIAL. */
  abort_(job, config) {
    job.endedAt = Date.now();
    ExecutionLogger.addError(job, 'Stopped by user.');
    ExecutionLogger.update(job, config, CONFIG.EXECUTION_STATUS.PARTIAL);
    Runner.clearJob_();
    PropertiesService.getScriptProperties().deleteProperty(STOP_PROPERTY);
    return 'STOPPED';
  },

  /**
   * The dashboard's Stop button. A queued run is cancelled and a paused job is ended on the spot.
   * A run that is working right now cannot be interrupted from outside, so it is asked to stop:
   * it ends at the next page of results (usually within seconds).
   */
  requestStop(email) {
    const props = PropertiesService.getScriptProperties();
    const wasQueued = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'runManualFromDashboard'; });
    Scheduler.removeHandlers_(['runManualFromDashboard']);
    Scheduler.clearContinuations();
    props.deleteProperty(TARGET_PROPERTY);

    const lock = LockService.getScriptLock();
    if (lock.tryLock(3000)) {
      try {
        const job = Runner.loadJob_();
        props.deleteProperty(STOP_PROPERTY);
        if (job) {
          Runner.abort_(job, ConfigurationManager.getConfigById(job.configId));
          console.log('Run stopped by ' + email);
          return { stopped: true, stopping: false, message: 'Run stopped. Leads already saved are kept.' };
        }
        return { stopped: wasQueued, stopping: false, message: wasQueued ? 'The queued run was cancelled.' : 'Nothing is running.' };
      } finally {
        lock.releaseLock();
      }
    }
    props.setProperty(STOP_PROPERTY, String(Date.now()));
    console.log('Stop requested by ' + email);
    return { stopped: false, stopping: true, message: 'Stopping: the run ends within a minute. Leads already saved are kept.' };
  },

  pause_(job, config, reason) {
    Runner.saveJob_(job);
    ExecutionLogger.update(job, config, CONFIG.EXECUTION_STATUS.RUNNING);
    return reason;
  },

  finish_(job, config, status) {
    const now = new Date();
    job.endedAt = now.getTime();
    const finalStatus = status ||
      (job.counters.failed_records > 0 || job.skippedSteps > 0
        ? CONFIG.EXECUTION_STATUS.PARTIAL : CONFIG.EXECUTION_STATUS.SUCCESS);
    job.finalStatus = finalStatus;
    ConfigurationManager.markExecuted(config.configId, now, ConfigurationManager.computeNextExecution(now, job.startedAt));
    ExecutionLogger.update(job, config, finalStatus);
    Runner.clearJob_();
    return 'DONE';
  },

  /** Next due config; with force, the least recently run enabled config. */
  pickedTarget_: false,
  safetyMs_: SAFETY_MARGIN_MS,

  pickConfig_(force) {
    Runner.pickedTarget_ = false;
    // A search chosen in the dashboard goes first, even when it is switched off or other searches are due.
    const props = PropertiesService.getScriptProperties();
    const targetId = props.getProperty(TARGET_PROPERTY);
    if (targetId) {
      props.deleteProperty(TARGET_PROPERTY);
      const target = ConfigurationManager.getConfigById(targetId);
      if (target) { Runner.pickedTarget_ = true; return target; }
    }
    const due = ConfigurationManager.getDueConfigs(new Date());
    if (due.length) return due[0];
    if (!force) return null;
    const enabled = ConfigurationManager.getEnabledConfigs().sort(function (a, b) {
      return (a.lastExecuted ? a.lastExecuted.getTime() : 0) - (b.lastExecuted ? b.lastExecuted.getTime() : 0);
    });
    return enabled[0] || null;
  },

  newJob_(config) {
    return {
      executionId: 'EXE-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' +
        Utilities.getUuid().slice(0, 4).toUpperCase(),
      configId: config.configId,
      cursor: null,
      pageIndex: 0,
      rawSeen: 0,
      startedAt: Date.now(),
      endedAt: 0,
      counters: ExecutionLogger.newCounters(),
      errors: [],
      failures: 0,
      note: '',
    };
  },

  /** Category, place and position columns shared by leads and review rows. */
  categoryFields_(b, config, now) {
    const num = function (v) { return v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : ''; };
    return {
      main_category: b.main_category || '', subcategory: b.subcategory || '',
      search_location: config ? config.locationLabel : '',
      latitude: num(b.lat), longitude: num(b.lon), last_verified: now,
    };
  },

  leadRow_(b, v, now, config, job) {
    return Object.assign(Runner.categoryFields_(b, config, now), TeamActivity.attribution_(config, job), {
      business_id: b.business_id, business_name: b.business_name, category: b.category,
      phone: b.phone, email: b.email, address: b.address, city: b.city, district: b.district,
      state: b.state, country: b.country, website_url: v.website_url, website_status: v.status,
      lead_priority: b.lead_priority, source: b.source, source_url: b.source_url,
      discovered_at: now, last_updated: now, lead_status: 'NEW', owner_email: config ? Util.str(config.ownerEmail) : '',
      find_contact_url: b.find_contact_url, verification_notes: Runner.notes_(b, v),
      social_links: (v.social_links || []).join(' '),
    });
  },

  reviewRow_(b, v, now, config, job) {
    return Object.assign(Runner.categoryFields_(b, config, now), TeamActivity.attribution_(config, job), {
      business_id: b.business_id, business_name: b.business_name, category: b.category,
      phone: b.phone, email: b.email, address: b.address, city: b.city, district: b.district,
      state: b.state, country: b.country, website_url: v.website_url || b.website_url,
      website_status: v.status, verification_notes: Runner.notes_(b, v), source: b.source, source_url: b.source_url,
      discovered_at: now, last_updated: now, review_status: 'PENDING', owner_email: config ? Util.str(config.ownerEmail) : '',
      find_contact_url: b.find_contact_url, social_links: (v.social_links || []).join(' '),
    });
  },

  notes_(b, v) {
    return [b.enrichment_note, v.notes].filter(Boolean).join('; ');
  },

  summary_(t, finished, stopReason, jobLeft) {
    const parts = [
      'Checked ' + t.total_processed + ' businesses: ' + t.new_leads_inserted + ' new leads, ' +
      t.review_required + ' to review, ' + t.websites_found + ' have websites, ' +
      t.duplicates_skipped + ' already known, ' + t.failed_records + ' failed.',
    ];
    if (finished.length) parts.push('Finished: ' + finished.join('; ') + '.');
    if (stopReason === 'STOPPED') parts.push('Stopped by user.');
    else if (stopReason === 'BUDGET') parts.push('Paused: daily Geoapify credit budget reached; continues tomorrow.');
    else if (jobLeft) parts.push('More to do: continues automatically in about 1 minute.');
    else if (!finished.length && !t.total_processed) parts.push('Nothing to do: no enabled Search Config row is due.');
    return parts.join(' ');
  },

  loadJob_() {
    const raw = PropertiesService.getScriptProperties().getProperty(JOB_PROPERTY);
    return raw ? JSON.parse(raw) : null;
  },

  saveJob_(job) {
    PropertiesService.getScriptProperties().setProperty(JOB_PROPERTY, JSON.stringify(job));
  },

  clearJob_() {
    PropertiesService.getScriptProperties().deleteProperty(JOB_PROPERTY);
  },
};
