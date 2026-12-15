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
const SAFETY_MARGIN_MS = 25 * 1000; // time kept free at the end of a run for writing and saving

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
      case 'EVERY_12_HOURS': builder.everyHours(12); break;
      case 'DAILY': builder.everyDays(1).atHour(9); break;
      case 'WEEKLY': builder.onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9); break;
      default: builder.everyHours(6);
    }
    builder.inTimezone(CONFIG.TIMEZONE).create();
    Settings.set(CONFIG.PROPS.AUTOMATION_ENABLED, 'true');
    return CONFIG.SCHEDULES[schedule] ? schedule : 'EVERY_6_HOURS';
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
    const deadline = started + Settings.getNumber(CONFIG.PROPS.MAX_RUNTIME_SECONDS, 270) * 1000;

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) return { status: 'SKIPPED', message: 'Another run is still working. Try again in a few minutes.' };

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

      let allowForcedPick = manual;
      while (Date.now() < deadline - SAFETY_MARGIN_MS) {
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
          ExecutionLogger.start(job, config);
          Runner.saveJob_(job);
        }

        const before = Object.assign({}, job.counters);
        const result = Runner.work_(job, config, deadline);
        COUNTER_FIELDS.forEach(function (f) { totals[f] += job.counters[f] - before[f]; });

        if (result === 'DONE') {
          finished.push(config.category + ' in ' + config.locationLabel +
            (job.finalStatus === CONFIG.EXECUTION_STATUS.FAILED ? ' (FAILED, see Execution Logs)' : ''));
          continue;
        }
        stopReason = result; // TIME, BUDGET or ERROR
        break;
      }

      // Plan the next step
      const jobLeft = Boolean(Runner.loadJob_());
      const moreDue = Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED) &&
        ConfigurationManager.getDueConfigs(new Date()).length > 0;
      if (stopReason !== 'BUDGET' && (jobLeft || moreDue)) Scheduler.scheduleContinuation(60 * 1000);
      else Scheduler.clearContinuations();

      return { status: 'OK', message: Runner.summary_(totals, finished, stopReason, jobLeft) };
    } finally {
      lock.releaseLock();
    }
  },

  /** Works on one job until it is finished or time runs out. Returns DONE | TIME | BUDGET | ERROR. */
  work_(job, config, deadline) {
    const S = CONFIG.WEBSITE_STATUS;
    job.note = ''; // a pause note from an earlier run no longer applies
    SheetsManager.addMissingColumns(CONFIG.SHEETS.INDEX); // lat / lon (added with Overture)
    DuplicateChecker.load(SheetsManager.readObjects(CONFIG.SHEETS.INDEX));
    const pageSize = Math.max(1, Math.min(Settings.getNumber(CONFIG.PROPS.BATCH_SIZE, 20), 100));
    const timeLeft = function () { return Date.now() < deadline - SAFETY_MARGIN_MS; };

    while (true) {
      if (!timeLeft()) return Runner.pause_(job, config, 'TIME');
      const remaining = config.maxResults - job.rawSeen;
      if (remaining <= 0) {
        if (Runner.startOverturePhase_(job)) continue;
        return Runner.finish_(job, config);
      }

      // 1. Get one page of businesses
      let page;
      try {
        page = BusinessDiscovery.discoverPage(config, job.cursor, Math.min(pageSize, remaining));
      } catch (err) {
        if (err.budgetExhausted) { job.note = err.message; return Runner.pause_(job, config, 'BUDGET'); }
        job.failures = (job.failures || 0) + 1;
        ExecutionLogger.addError(job, 'Discovery: ' + err.message);
        if (job.failures >= 3) return Runner.finish_(job, config, CONFIG.EXECUTION_STATUS.FAILED);
        return Runner.pause_(job, config, 'ERROR');
      }
      job.note = '';

      const items = page.businesses;
      let i = job.pageIndex || 0;
      if (!job.pageCounted) { // count each page once, even if it is resumed
        job.counters.total_discovered += items.length + (page.websitesSkipped || 0);
        job.counters.websites_found += page.websitesSkipped || 0;
        job.pageCounted = true;
      }
      const out = { leads: [], reviews: [], index: [] };
      let stop = '';

      // Fill missing phone / email / website from Overture Maps (one query per page)
      if (Overture.enabled() && i < items.length) {
        const ov = Overture.enrichBusinesses(items.slice(i));
        if (ov.error) ExecutionLogger.addError(job, 'Overture: ' + ov.error);
      }

      // 2. Process each business, isolating failures
      for (; i < items.length; i++) {
        if (!timeLeft()) { stop = 'TIME'; break; }
        const raw = items[i];
        try {
          const b = BusinessDataProcessor.process(BusinessDiscovery.enrich(raw));
          const dup = DuplicateChecker.check(b);
          if (dup.duplicate) { job.counters.duplicates_skipped++; continue; }

          const v = WebsiteVerification.verify(b, { deadlineMs: deadline - SAFETY_MARGIN_MS });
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
          } else if (v.status === S.NONE) {
            b.lead_priority = LeadScoring.score(b);
            out.leads.push(Runner.leadRow_(b, v, now));
            job.counters.no_website_found++;
            job.counters.new_leads_inserted++;
          } else {
            out.reviews.push(Runner.reviewRow_(b, v, now));
            job.counters.review_required++;
          }
          DuplicateChecker.register(b);
        } catch (err) {
          if (err.budgetExhausted) { job.note = err.message; stop = 'BUDGET'; break; }
          job.counters.failed_records++;
          ExecutionLogger.addError(job, (raw.business_name || raw.business_id) + ': ' + err.message);
        }
      }

      // 3. Write this batch, then save progress (in that order: a crash in
      //    between only causes re-checks, which the duplicate check absorbs)
      SheetsManager.appendObjects(CONFIG.SHEETS.LEADS, out.leads);
      SheetsManager.appendObjects(CONFIG.SHEETS.REVIEW, out.reviews);
      SheetsManager.appendObjects(CONFIG.SHEETS.INDEX, out.index);

      if (stop) {
        job.pageIndex = i; // resume inside this page
        return Runner.pause_(job, config, stop);
      }
      job.pageIndex = 0;
      job.pageCounted = false;
      job.cursor = page.nextCursor;
      job.rawSeen += page.rawCount;
      Runner.saveJob_(job);
      ExecutionLogger.update(job, config, CONFIG.EXECUTION_STATUS.RUNNING);
      if (page.done) {
        if (Runner.startOverturePhase_(job)) continue;
        return Runner.finish_(job, config);
      }
    }
  },

  /**
   * After OpenStreetMap, the same search runs on Overture Maps (up to
   * max_results more businesses). Returns false when there is nothing to start.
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

  pause_(job, config, reason) {
    Runner.saveJob_(job);
    ExecutionLogger.update(job, config, CONFIG.EXECUTION_STATUS.RUNNING);
    return reason;
  },

  finish_(job, config, status) {
    const now = new Date();
    job.endedAt = now.getTime();
    const finalStatus = status ||
      (job.counters.failed_records > 0 ? CONFIG.EXECUTION_STATUS.PARTIAL : CONFIG.EXECUTION_STATUS.SUCCESS);
    job.finalStatus = finalStatus;
    ConfigurationManager.markExecuted(config.configId, now, ConfigurationManager.computeNextExecution(now));
    ExecutionLogger.update(job, config, finalStatus);
    Runner.clearJob_();
    return 'DONE';
  },

  /** Next due config; with force, the least recently run enabled config. */
  pickConfig_(force) {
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

  leadRow_(b, v, now) {
    return {
      business_id: b.business_id, business_name: b.business_name, category: b.category,
      phone: b.phone, email: b.email, address: b.address, city: b.city, district: b.district,
      state: b.state, country: b.country, website_url: v.website_url, website_status: v.status,
      lead_priority: b.lead_priority, source: b.source, source_url: b.source_url,
      discovered_at: now, last_updated: now, lead_status: 'NEW',
      find_contact_url: b.find_contact_url, verification_notes: Runner.notes_(b, v),
      social_links: (v.social_links || []).join(' '),
    };
  },

  reviewRow_(b, v, now) {
    return {
      business_id: b.business_id, business_name: b.business_name, category: b.category,
      phone: b.phone, email: b.email, address: b.address, city: b.city, district: b.district,
      state: b.state, country: b.country, website_url: v.website_url || b.website_url,
      website_status: v.status, verification_notes: Runner.notes_(b, v), source: b.source, source_url: b.source_url,
      discovered_at: now, last_updated: now, review_status: 'PENDING',
      find_contact_url: b.find_contact_url, social_links: (v.social_links || []).join(' '),
    };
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
    if (stopReason === 'BUDGET') parts.push('Paused: daily Geoapify credit budget reached; continues tomorrow.');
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
