/**
 * Scheduler.js
 * ---------------------------------------------------------------
 *   Scheduler : creates and removes the automatic time-driven triggers
 *   Runner    : does the actual work, in small batches that fit Google's
 *               6-minute limit, saving progress after every batch
 *
 * How a job flows:
 *   1. A trigger (or "Run now") starts Runner.run().
 *   2. Every user has their own run slot, so searches of different users run at the
 *      same time. A lease makes sure one user's searches run one after the other.
 *   3. It takes one slot and continues its unfinished job, starts its waiting
 *      search, or starts one for the next due Search Config row.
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
const LEASE_PROPERTY = 'RUN_LEASE';       // a slot being worked on right now
const RUN_ANY_PROPERTY = 'RUN_ANY_REQUESTED'; // "Run now" without naming a search (single-company use)
const SHARED_SLOT = 'all';                // without companies, duplicates are checked across everyone: one slot
const LEASE_MS = 7 * 60 * 1000;           // longer than Google lets a run live: a killed run frees its slot by itself
const WEBSITE_GROUP = 20;                  // businesses whose websites are checked at the same time
const OVERTURE_ROW_LIMIT = 5000;           // most rows one Overture query is asked for
const MAX_WAKE_TRIGGERS = 4;              // of each kind; Apps Script allows about 20 triggers
const TRIGGERS_PROPERTY = 'RUN_TRIGGERS'; // { trigger id: when it was due }, to clear out ones that never fired
const OVERDUE_MS = 15 * 60 * 1000;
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

  /**
   * Removes the schedule. An unfinished automatic job is kept and resumes when restarted;
   * searches that users started themselves carry on.
   */
  stop() {
    Scheduler.removeHandlers_([TRIGGER_HANDLERS.SCHEDULED]);
    Settings.set(CONFIG.PROPS.AUTOMATION_ENABLED, 'false');
    WriteLock.run(function () {
      Runner.jobs_().forEach(function (job) {
        if (job.solo || job.hold) return;
        job.hold = 'OFF';
        Runner.saveJob_(job);
      });
      Scheduler.wake_();
    });
  },

  /** Creates triggers of one kind until there are as many as the work waiting for them. */
  ensureTriggers_(handler, count, delayMs) {
    const props = PropertiesService.getScriptProperties();
    const due = JSON.parse(props.getProperty(TRIGGERS_PROPERTY) || '{}');
    const kept = {};
    let pending = 0;
    ScriptApp.getProjectTriggers().forEach(function (t) {
      const id = t.getUniqueId ? t.getUniqueId() : '';
      // Long overdue: it never ran (Google's daily trigger time used up). It must not count as coming.
      if (due[id] && due[id] < Date.now() - OVERDUE_MS) { ScriptApp.deleteTrigger(t); return; }
      if (due[id]) kept[id] = due[id];
      if (t.getHandlerFunction() === handler) pending++;
    });
    for (; pending < Math.min(count, MAX_WAKE_TRIGGERS); pending++) {
      const made = ScriptApp.newTrigger(handler).timeBased().after(delayMs).create();
      if (made && made.getUniqueId) kept[made.getUniqueId()] = Date.now() + delayMs;
    }
    props.setProperty(TRIGGERS_PROPERTY, JSON.stringify(kept));
  },

  /** Deletes the one-off trigger that just fired; e is Google's trigger event. */
  removeFired_(e) {
    if (!e || !e.triggerUid) return;
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getUniqueId() === e.triggerUid) ScriptApp.deleteTrigger(t);
    });
  },

  /**
   * Makes sure something will come for every slot that has work and nobody working on it:
   * a waiting search soon, unfinished or due searches in about a minute. A job paused for
   * the daily credit budget waits for the schedule. Removes leftovers when nothing waits.
   */
  wake_() {
    // Under the lock, so a search queued meanwhile is not missed; with every company's due searches.
    Tenant.runAll(function () { WriteLock.run(function () { Scheduler.wakeLocked_(); }); });
  },

  wakeLocked_() {
    const slots = Runner.slots_();
    let searches = 0, jobs = 0, leased = 0, ready = false;
    Object.keys(slots).forEach(function (key) {
      const s = slots[key];
      if (s.leased) leased++;
      else if (s.job) { if (!s.job.hold) { jobs++; if (!(s.job.retryAt > Date.now())) ready = true; } }
      else if (s.target) searches++;
    });
    Runner.dueSlots_().forEach(function (key) {
      if (!slots[key] || (!slots[key].leased && !slots[key].job && !slots[key].target)) jobs++;
    });
    if (PropertiesService.getScriptProperties().getProperty(RUN_ANY_PROPERTY)) searches++;
    Scheduler.ensureTriggers_('runManualFromDashboard', searches, 1000);
    Scheduler.ensureTriggers_(TRIGGER_HANDLERS.CONTINUATION, jobs, ready ? 1000 : 60 * 1000);
    if (!searches && !jobs && !leased) Scheduler.removeHandlers_(['runManualFromDashboard', TRIGGER_HANDLERS.CONTINUATION]);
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
      job: Runner.jobs_()[0] || null,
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
    // The run queue is shared by every company. A run started inside a dashboard request must not see only the
    // caller's company (it would treat another company's waiting job as deleted). Each job is scoped to its own company below.
    if (Tenant.current_ !== null) return Tenant.runAll(function () { return Runner.run(options); });
    const source = (options && options.source) || 'schedule';
    const manual = source === 'manual';
    const started = Date.now();
    // options.quickSeconds: a short first run inside the dashboard's own request, so the first leads show up
    // at once; the queued run carries on afterwards.
    const quick = Number(options && options.quickSeconds) > 0;
    const deadline = started + (quick ? Number(options.quickSeconds) * 1000 : Settings.getNumber(CONFIG.PROPS.MAX_RUNTIME_SECONDS, 270) * 1000);
    Runner.safetyMs_ = quick ? QUICK_SAFETY_MS : SAFETY_MARGIN_MS;

    // options.force: also run a search that is neither waiting nor due ("Run now" from the editor).
    let force = manual && !(options && options.force === false);
    const enabled = Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED);
    const busy = { status: 'SKIPPED', message: 'Another run is still working. Try again in a few minutes.' };

    let claim;
    try {
      claim = WriteLock.run(function () {
        const props = PropertiesService.getScriptProperties();
        const any = manual && Boolean(props.getProperty(RUN_ANY_PROPERTY)) && (!(options && options.slot) || force);
        if (any) force = true;
        const taken = Runner.claim_(source, force, enabled, options && options.slot, started);
        if (any && taken.slot) props.deleteProperty(RUN_ANY_PROPERTY);
        return taken;
      }, quick ? 1000 : 30000);
    } catch (err) {
      if (err.code !== 'BUSY') throw err;
      if (manual && !quick) Scheduler.ensureTriggers_('runManualFromDashboard', 1, 60 * 1000);
      return busy;
    }
    if (!claim.slot) {
      if (claim.leased) return busy;
      if (!manual && !enabled) return { status: 'SKIPPED', message: 'Automation is turned off.' };
      if (!quick) Scheduler.wake_();
      return { status: 'OK', message: Runner.summary_(ExecutionLogger.newCounters(), [], '', false) };
    }
    const slot = claim.slot;
    // Other users' waiting or due searches get their own triggers now, so they run alongside this one.
    if (!quick) Runner.wakeSafely_();

    const totals = ExecutionLogger.newCounters();
    const finished = [];
    let stopReason = '';
    let jobLeft = false;

    try {
      Settings.require(CONFIG.PROPS.GEOAPIFY_API_KEY);
      Runner.ensureColumns_();

      let allowForcedPick = force;
      while (Date.now() < deadline - Runner.safetyMs_) {
        if (Runner.stopRequested_(slot)) {
          const running = Runner.loadJob_(slot);
          if (running) Runner.abort_(running, ConfigurationManager.getConfigById(running.configId));
          else PropertiesService.getScriptProperties().deleteProperty(STOP_PROPERTY + ':' + slot);
          stopReason = 'STOPPED';
          break;
        }
        let job = Runner.loadJob_(slot);
        let config = null;
        let gone = false;

        if (job) {
          delete job.hold;
          delete job.retryAt;
          config = ConfigurationManager.getConfigById(job.configId);
          if (!config) {
            ExecutionLogger.addError(job, 'Search Config row ' + job.configId + ' was deleted; job stopped.');
            job.endedAt = Date.now();
            ExecutionLogger.update(job, null, CONFIG.EXECUTION_STATUS.FAILED);
            Runner.clearJob_(slot);
            continue;
          }
        } else {
          // Taken from the queue and saved as a job in one step: a busy sheet cannot lose the request.
          WriteLock.run(function () {
            config = Runner.pickConfig_(allowForcedPick, slot, force || enabled);
            if (!config) { gone = true; return; }
            job = Runner.newJob_(config);
            job.slot = slot;
            job.solo = Runner.pickedTarget_;   // chosen in the dashboard: run this search only
            Tenant.run(Companies.enabled() ? config.companyId : null, function () { ExecutionLogger.start(job, config); });
            Runner.saveJob_(job);
          });
          allowForcedPick = false;
          if (gone) break;
        }

        const before = Object.assign({}, job.counters);
        // Everything this search reads and writes belongs to its company (new rows are stamped with it, duplicates are checked inside it).
        let result;
        try {
          result = Tenant.run(Companies.enabled() ? config.companyId : null, function () { return Runner.work_(job, config, deadline); });
        } catch (err) {
          if (err.code === 'BUSY') throw err;   // the sheet was busy: not the search's fault
          // A search that keeps crashing must not stay first in the queue for ever.
          Runner.crashed_(job, config, err);
          stopReason = 'ERROR';
          break;
        }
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
      jobLeft = Boolean(Runner.loadJob_(slot));
    } catch (err) {
      if (err.code !== 'BUSY') throw err;
      stopReason = 'ERROR';   // carries on from the last saved point
      jobLeft = true;
    } finally {
      try { Runner.release_(slot, claim.token); } catch (err) { console.warn('The run slot frees itself later: ' + err.message); }
    }

    // Plan the next step, for this slot and any other. Also after a quick run: the trigger made for
    // it may have fired while it was still working, found the slot taken and gone.
    Runner.wakeSafely_();
    return { status: 'OK', message: Runner.summary_(totals, finished, stopReason, jobLeft) };
  },

  wakeSafely_() {
    try { Scheduler.wake_(); } catch (err) { console.warn('Could not plan the next run: ' + err.message); }
  },

  /* ------------------------- run slots ------------------------- */

  /**
   * Whose queue a search belongs to. Searches of one slot run one after the other, searches of
   * different slots at the same time. One slot per user, because duplicates are checked per user.
   */
  slotOf_(config) {
    if (!Companies.enabled() || !config) return SHARED_SLOT;
    return Util.str(config.ownerEmail).toLowerCase() || 'co:' + config.companyId;
  },

  /** { slot: { job, target, leased } } of every slot that has any of them. */
  slots_() {
    const props = PropertiesService.getScriptProperties();
    Runner.adoptOld_(props);
    const all = props.getProperties();
    const slots = {};
    Object.keys(all).forEach(function (name) {
      const at = name.indexOf(':');
      if (at === -1) return;
      const kind = name.slice(0, at);
      if (kind !== JOB_PROPERTY && kind !== TARGET_PROPERTY && kind !== LEASE_PROPERTY) return;
      const key = name.slice(at + 1);
      const s = slots[key] || (slots[key] = { job: null, target: null, leased: false });
      if (kind === JOB_PROPERTY) s.job = JSON.parse(all[name]);
      else if (kind === TARGET_PROPERTY) s.target = all[name];
      else s.leased = JSON.parse(all[name]).expires > Date.now();
    });
    return slots;
  },

  slot_(key) {
    return Runner.slots_()[key] || { job: null, target: null, leased: false };
  },

  /** A job or waiting search saved before every user had a slot is moved into its owner's. */
  adoptOld_(props) {
    const rawJob = props.getProperty(JOB_PROPERTY);
    const target = props.getProperty(TARGET_PROPERTY);
    if (!rawJob && !target) return;
    Tenant.runAll(function () {
      if (rawJob) {
        const job = JSON.parse(rawJob);
        job.slot = Runner.slotOf_(ConfigurationManager.getConfigById(job.configId));
        props.setProperty(JOB_PROPERTY + ':' + job.slot, JSON.stringify(job));
        props.deleteProperty(JOB_PROPERTY);
      }
      if (target) {
        const config = ConfigurationManager.getConfigById(target);
        if (config) props.setProperty(TARGET_PROPERTY + ':' + Runner.slotOf_(config), target);
        props.deleteProperty(TARGET_PROPERTY);
      }
    });
  },

  setTarget_(slot, configId) {
    PropertiesService.getScriptProperties().setProperty(TARGET_PROPERTY + ':' + slot, configId);
  },

  dueSlots_() {
    if (!Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED)) return [];
    return ConfigurationManager.getDueConfigs(new Date()).map(Runner.slotOf_);
  },

  /**
   * Takes one slot that has work and nobody working on it (call under WriteLock).
   * Returns { slot, token }, or { slot: null, leased: true when another run is working }.
   */
  claim_(source, force, enabled, only, started) {
    const slots = Runner.slots_();
    const keys = Object.keys(slots);
    const manual = source === 'manual';
    const now = Date.now();
    const waiting = keys.filter(function (k) { return slots[k].target && !slots[k].job; });
    const jobs = function (test) { return keys.filter(function (k) { return slots[k].job && test(slots[k].job); }); };
    const ready = jobs(function (j) { return !j.hold && !(j.retryAt > now); });
    let order = [];
    if (only) order = [only];
    else {
      if (manual) order = waiting.concat(ready);
      else if (enabled || source === 'continuation') order = enabled ? ready.concat(waiting) : ready;
      const due = ConfigurationManager.getDueConfigs(new Date());
      if (force || enabled) order = order.concat(due.map(Runner.slotOf_));   // a spare trigger starts nothing by itself
      // Retries and budget pauses last: they never keep another user's search waiting.
      if (manual || enabled || source === 'continuation') order = order.concat(jobs(function (j) { return !j.hold && j.retryAt > now; }));
      // Held jobs: a credit-budget pause is tried again here; one stopped with the automation waits for it to be on.
      if (force || enabled || source === 'continuation') {
        order = order.concat(jobs(function (j) { return j.hold && (force || enabled || j.hold === 'BUDGET'); }));
      }
      if (force) order = order.concat(ConfigurationManager.getEnabledConfigs().sort(function (a, b) {
        return (a.lastExecuted ? a.lastExecuted.getTime() : 0) - (b.lastExecuted ? b.lastExecuted.getTime() : 0);
      }).map(Runner.slotOf_));
    }
    const slot = order.filter(function (k) { return !(slots[k] && slots[k].leased); })[0];
    if (!slot) return { slot: null, leased: keys.some(function (k) { return slots[k].leased; }) };
    const token = Utilities.getUuid();
    const props = PropertiesService.getScriptProperties();
    props.setProperty(LEASE_PROPERTY + ':' + slot, JSON.stringify({ token: token, expires: Date.now() + LEASE_MS }));
    // A stop request left over from before this run began belongs to an earlier run.
    const staleStop = Number(props.getProperty(STOP_PROPERTY + ':' + slot));
    if (staleStop && staleStop < started) props.deleteProperty(STOP_PROPERTY + ':' + slot);
    return { slot: slot, token: token };
  },

  release_(slot, token) {
    WriteLock.run(function () {
      const props = PropertiesService.getScriptProperties();
      const raw = props.getProperty(LEASE_PROPERTY + ':' + slot);
      if (!raw || JSON.parse(raw).token !== token) return;
      props.deleteProperty(LEASE_PROPERTY + ':' + slot);
      props.deleteProperty(STOP_PROPERTY + ':' + slot);   // a stop pressed too late to be seen
    });
  },

  /** True while any run is working. */
  running_() {
    const slots = Runner.slots_();
    return Object.keys(slots).some(function (k) { return slots[k].leased; });
  },

  /** The unfinished jobs of all slots. */
  jobs_() {
    const slots = Runner.slots_();
    return Object.keys(slots).map(function (k) { return slots[k].job; }).filter(Boolean);
  },

  /** An unexpected failure: tried again from the last saved point, and given up after the third time. */
  crashed_(job, config, err) {
    console.error('Run failed: ' + (err.stack || err.message));
    const saved = Runner.loadJob_(job.slot) || job;
    saved.retryAt = Date.now() + 55 * 1000;
    saved.crashes = (saved.crashes || 0) + 1;
    ExecutionLogger.addError(saved, err.message);
    if (saved.crashes < 3) {
      Runner.saveJob_(saved);
      ExecutionLogger.update(saved, config, CONFIG.EXECUTION_STATUS.RUNNING);
    } else {
      saved.endedAt = Date.now();
      ExecutionLogger.update(saved, config, CONFIG.EXECUTION_STATUS.FAILED);
      Runner.clearJob_(saved.slot);
    }
  },

  /** Works on one job until it is finished or time runs out. Returns DONE | TIME | BUDGET | ERROR. */
  work_(job, config, deadline) {
    // only the search owner's own file is opened: duplicates are checked per user
    const before = UserFiles.reader_;
    UserFiles.reader_ = Runner.owner_(config);
    try { return Runner.workCompany_(job, config, deadline); } finally { UserFiles.reader_ = before; }
  },

  /** Whose rows a search writes ('' = nobody's). */
  owner_(config) {
    const owner = Util.str(config.ownerEmail).toLowerCase();
    return owner === Tenant.hide_ ? '' : owner;
  },

  workCompany_(job, config, deadline) {
    const S = CONFIG.WEBSITE_STATUS;
    job.note = ''; // a pause note from an earlier run no longer applies
    DuplicateChecker.load(SheetsManager.readObjects(CONFIG.SHEETS.INDEX), Companies.enabled() ? Runner.owner_(config) : undefined);
    if (config.subcategories.length && !job.steps) {
      Runner.planSteps_(job, config);
      if (!Runner.nextStep_(job, config)) return Runner.finish_(job, config);
    }
    const timeLeft = function () { return Date.now() < deadline - Runner.safetyMs_; };

    while (true) {
      if (Runner.stopRequested_(job.slot)) return Runner.abort_(job, config);
      if (!timeLeft()) return Runner.pause_(job, config, 'TIME');
      // Read for every round, so a change saved on the Scheduler page also reaches the search that is running.
      const pageSize = Math.max(1, Math.min(Settings.getNumber(CONFIG.PROPS.BATCH_SIZE, 20), 100));
      // "Maximum results" is a hard limit on NEW businesses for the whole search (every business type, OpenStreetMap
      // and Overture Maps together): that many are sorted into leads, websites and reviews, and no more. Businesses
      // already saved do not use it up.
      if (Runner.room_(job, config) <= 0) {
        return Runner.finish_(job, config);   // the limit is reached: no further business types or sources are searched
      }
      // Overture answers in one go, in a fixed order: ask past the ones already saved (the query costs the same).
      if (job.cursor && job.cursor.source === 'overture') {
        job.cursor.limit = Math.min(OVERTURE_ROW_LIMIT, Runner.room_(job, config) * 2 + Object.keys(DuplicateChecker.index_.ids).length);
      }

      // 1. Get one page of businesses
      let page;
      try {
        // Never more than there is room for; full pages once saved businesses have to be read past.
        page = BusinessDiscovery.discoverPage(config, job.cursor, job.counters.duplicates_skipped ? pageSize : Math.min(pageSize, Runner.room_(job, config)));
      } catch (err) {
        if (err.budgetExhausted) { job.note = err.message; return Runner.pause_(job, config, 'BUDGET'); }
        job.failures = (job.failures || 0) + 1;
        ExecutionLogger.addError(job, 'Discovery' + (job.steps ? ' [' + Runner.stepLabel_(job) + ']' : '') + ': ' + err.message);
        console.error('Discovery failed' + (job.steps ? ' at ' + Runner.stepLabel_(job) : '') + ': ' + err.message);
        if (job.steps && (err.skipStep || job.failures >= 3)) {
          // One subcategory or source failing must not stop the others. The
          // source is not tried again in this search: when it is down, every
          // step would otherwise wait for 3 failed runs.
          const src = Runner.source_(job.steps[job.step]);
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
        job.counters.total_discovered += items.length;
        Runner.tally_(job, 0, items.length);
        job.pageCounted = true;
      }
      let stop = '';

      // Fill missing phone / email / website from Overture Maps (one query per page)
      if (Overture.enabled() && i < items.length) {
        // Businesses already saved are skipped below anyway: they are not looked up again.
        // Only as many as the limit still has room for.
        const unknown = items.slice(i).filter(function (raw) {
          try { return !DuplicateChecker.check(BusinessDataProcessor.process(raw)).duplicate; } catch (err) { return true; }
        }).slice(0, Runner.room_(job, config));
        const ov = unknown.length ? Overture.enrichBusinesses(unknown) : { error: '' };
        if (ov.error) ExecutionLogger.addError(job, 'Overture: ' + ov.error);
      }

      // 2. Process each business, isolating failures
      let checkedTo = i;
      for (; i < items.length; i++) {
        if (Runner.room_(job, config) <= 0) break;
        if (!timeLeft()) { stop = 'TIME'; break; }
        // Check the websites of the next group at the same time (verify() below then finds the pages already fetched).
        if (i >= checkedTo) {
          checkedTo = Runner.prefetch_(items, i, Runner.room_(job, config));
        }
        const raw = items[i];
        try {
          const b = BusinessDataProcessor.process(BusinessDiscovery.enrich(raw));
          const dup = DuplicateChecker.check(b);
          if (dup.duplicate) { job.counters.duplicates_skipped++; Runner.tally_(job, 4, 1); continue; }

          const v = b.low_confidence ? Runner.unsure_(b) : WebsiteVerification.verify(b, { deadlineMs: deadline - Runner.safetyMs_ });
          if (v.timedOut) { stop = 'TIME'; break; } // retry this business next run

          job.counters.total_processed++;
          b.website_status = v.status;
          b.social_links = v.social_links;
          b.verification_notes = v.notes;
          const now = new Date();
          out.index.push(Object.assign(v.status === S.FOUND ? Runner.contactFields_(b) : {}, {
            business_id: b.business_id, business_name: b.business_name, website_status: v.status,
            website_url: v.website_url, config_id: job.configId, checked_at: now,
            lat: Number.isFinite(Number(b.lat)) && b.lat !== '' ? Number(b.lat) : '',
            lon: Number.isFinite(Number(b.lon)) && b.lon !== '' ? Number(b.lon) : '',
          }));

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

      // Places that already list a website take what room is left: the ones without come first.
      if (!stop) {
        const sites = Runner.newWebsitePlaces_(page, job, out, Runner.room_(job, config));
        job.counters.total_discovered += sites;
        job.counters.total_processed += sites;
        job.counters.websites_found += sites;
        Runner.tally_(job, 0, sites);
        Runner.tally_(job, 3, sites);
      }

      // 3. Write this batch, then save progress (in that order: a crash in
      //    between only causes re-checks, which the duplicate check absorbs)
      // Saved under one lock, together with how far the search got: a busy sheet cannot leave a batch half written.
      WriteLock.run(function () {
        Users.ensureOwnerColumns_();
        out.index.forEach(function (r) { r.owner_email = Runner.owner_(config); }); // every record, website places included
        if (Companies.enabled()) {
          // Colleagues may hold the same business: every saved copy gets its own id, shared by its lead or review row and its record.
          SheetsManager.addMissingColumns(CONFIG.SHEETS.INDEX);
          const ids = {};
          out.leads.concat(out.reviews, out.index).forEach(function (r) {
            const base = DuplicateChecker.baseId_(r.business_id);
            r.business_id = ids[base] || (ids[base] = base + '~' + Utilities.getUuid().replace(/[^a-zA-Z0-9]/g, '').slice(-6));
          });
        }
        SheetsManager.appendObjects(CONFIG.SHEETS.LEADS, out.leads);
        SheetsManager.appendObjects(CONFIG.SHEETS.REVIEW, out.reviews);
        SheetsManager.appendObjects(CONFIG.SHEETS.INDEX, out.index);
        if (stop) job.pageIndex = i; // resume inside this page
        else {
          job.pageIndex = 0;
          job.pageCounted = false;
          job.cursor = page.nextCursor;
        }
        Runner.saveJob_(job);
      });
      if (stop) return Runner.pause_(job, config, stop);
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
   * subcategory or a later run does not count it again. At most `room` are
   * taken. Returns how many are new.
   */
  newWebsitePlaces_(page, job, out, room) {
    const places = page.websitePlaces || [];
    let count = 0;
    const now = new Date();
    places.forEach(function (p) {
      if (count >= room) return;
      // Matched as before on name, website and position: branches that share a phone stay separate.
      const key = { business_id: p.business_id, business_name: p.business_name, website_url: p.website_url, lat: p.lat, lon: p.lon };
      if (DuplicateChecker.check(key).duplicate) return;
      DuplicateChecker.register(key);
      count++;
      let details = p;
      try { details = BusinessDataProcessor.process(p); } catch (err) { console.warn('Details kept as found: ' + err.message); }
      out.index.push(Object.assign(Runner.contactFields_(details), {
        business_id: p.business_id, business_name: p.business_name, website_status: CONFIG.WEBSITE_STATUS.FOUND,
        website_url: p.website_url, config_id: job.configId, checked_at: now,
        lat: Number.isFinite(Number(p.lat)) ? Number(p.lat) : '', lon: Number.isFinite(Number(p.lon)) ? Number(p.lon) : '',
      }));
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
   * Overture's less certain places come after all of those ("ovlow:bakery"), so they only take room that is left.
   */
  planSteps_(job, config) {
    const overture = Overture.discoveryEnabled();
    job.steps = [];
    config.subcategories.forEach(function (id) {
      if (overture) job.steps.push('ov:' + id);
      job.steps.push('osm:' + id);
    });
    if (overture) config.subcategories.forEach(function (id) { job.steps.push('ovlow:' + id); });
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
    while (job.step < job.steps.length && (job.downSources || []).indexOf(Runner.source_(job.steps[job.step])) !== -1) {
      job.skippedSteps = (job.skippedSteps || 0) + 1;
      Runner.tally_(job, 5, 1);
      job.step++;
    }
    if (job.step >= job.steps.length) return false;
    const parts = job.steps[job.step].split(':');
    job.cursor = Runner.source_(parts[0]) === 'ov'
      ? { source: 'overture', key: job.executionId, sub: parts[1], low: parts[0] === 'ovlow' }
      : { source: 'osm', sub: parts[1] };
    Runner.saveJob_(job);
    console.log('Step ' + (job.step + 1) + '/' + job.steps.length + ': ' + Runner.stepLabel_(job) +
      ' in ' + config.locationLabel);
    return true;
  },

  /** "Bakeries via Overture Maps" for the current step. */
  stepLabel_(job) {
    const key = job.steps && job.steps[job.step];
    if (!key) return '';
    const parts = key.split(':');
    const f = Categories.find(parts[1]);
    return (f ? f.sub.name : parts[1]) + ' via ' + { ov: 'Overture Maps', ovlow: 'Overture Maps (less certain)', osm: 'OpenStreetMap' }[parts[0]];
  },

  /** "ovlow:bakery" → "ov": both Overture passes are one source. */
  source_(step) {
    return step.split(':')[0].replace('low', '');
  },

  /** The verdict for a place Overture is not sure about: a person checks it. */
  unsure_(b) {
    return { status: CONFIG.WEBSITE_STATUS.NOT_VERIFIED, website_url: b.website_url, social_links: b.social_links,
      notes: 'Overture Maps is less sure this business exists: check it before contacting' };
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
   * max_results more businesses), then on Overture's less certain places. Free-text searches only.
   * Returns false when there is nothing to start.
   */
  startOverturePhase_(job) {
    const done = job.cursor && job.cursor.source === 'overture';
    if (done && job.cursor.low) return false;
    if (!Overture.discoveryEnabled()) return false;
    job.cursor = { source: 'overture', key: job.executionId, low: Boolean(done) };
    job.rawSeen = 0;
    job.pageIndex = 0;
    job.pageCounted = false;
    Runner.saveJob_(job);
    return true;
  },

  stopRequested_(slot) {
    return Boolean(PropertiesService.getScriptProperties().getProperty(STOP_PROPERTY + ':' + slot));
  },

  /** Ends a job because the user pressed Stop. Leads already saved are kept; the run is logged as PARTIAL. */
  abort_(job, config) {
    job.endedAt = Date.now();
    ExecutionLogger.addError(job, 'Stopped by user.');
    ExecutionLogger.update(job, config, CONFIG.EXECUTION_STATUS.PARTIAL);
    Runner.clearJob_(job.slot);
    PropertiesService.getScriptProperties().deleteProperty(STOP_PROPERTY + ':' + job.slot);
    return 'STOPPED';
  },

  /**
   * The dashboard's Stop button, for one slot (view: DashboardAPI.runView_). A waiting search is cancelled
   * and a paused job is ended on the spot. A run that is working right now cannot be interrupted from
   * outside, so it is asked to stop: it ends at the next page of results (usually within seconds).
   */
  requestStop(email, view) {
    const slot = view.slot;
    const props = PropertiesService.getScriptProperties();
    const result = WriteLock.run(function () {
      const state = Runner.slot_(slot);
      const wasQueued = Boolean(view.target) || Boolean(slot === SHARED_SLOT && props.getProperty(RUN_ANY_PROPERTY));
      if (view.target) props.deleteProperty(TARGET_PROPERTY + ':' + slot);
      if (slot === SHARED_SLOT) props.deleteProperty(RUN_ANY_PROPERTY);
      // Only someone else's job is in the slot: it is left alone.
      const theirs = Boolean(state.job && !view.job);
      if (state.leased && !theirs) {
        props.setProperty(STOP_PROPERTY + ':' + slot, String(Date.now()));
        return { stopped: false, stopping: true, message: 'Stopping: the run ends within a minute. Leads already saved are kept.' };
      }
      props.deleteProperty(STOP_PROPERTY + ':' + slot);
      if (view.job && state.job) {
        Runner.abort_(state.job, ConfigurationManager.getConfigById(state.job.configId));
        return { stopped: true, stopping: false, message: 'Run stopped. Leads already saved are kept.' };
      }
      return { stopped: wasQueued, stopping: false, message: wasQueued ? 'The queued run was cancelled.' : 'Nothing is running.' };
    }, 10000);
    console.log('Stop pressed by ' + email + ': ' + result.message);
    Scheduler.wake_();
    return result;
  },

  pause_(job, config, reason) {
    if (reason === 'BUDGET') job.hold = reason;                       // the schedule tries it again
    if (reason === 'ERROR') job.retryAt = Date.now() + 55 * 1000;     // tried again in about a minute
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
    Runner.clearJob_(job.slot);
    return 'DONE';
  },

  pickedTarget_: false,
  safetyMs_: SAFETY_MARGIN_MS,

  /** The slot's waiting search, else (when allowed) its next due one; with force, its least recently run enabled one. */
  pickConfig_(force, slot, allowDue) {
    Runner.pickedTarget_ = false;
    // A search chosen in the dashboard goes first, even when it is switched off or other searches are due.
    const targetId = WriteLock.run(function () {
      const props = PropertiesService.getScriptProperties();
      const id = props.getProperty(TARGET_PROPERTY + ':' + slot);
      if (id) props.deleteProperty(TARGET_PROPERTY + ':' + slot);
      return id;
    });
    if (targetId) {
      const target = ConfigurationManager.getConfigById(targetId);
      if (target) { Runner.pickedTarget_ = true; return target; }
    }
    const mine = function (c) { return Runner.slotOf_(c) === slot; };
    const due = allowDue ? ConfigurationManager.getDueConfigs(new Date()).filter(mine) : [];
    if (due.length) return due[0];
    if (!force) return null;
    const enabled = ConfigurationManager.getEnabledConfigs().filter(mine).sort(function (a, b) {
      return (a.lastExecuted ? a.lastExecuted.getTime() : 0) - (b.lastExecuted ? b.lastExecuted.getTime() : 0);
    });
    return enabled[0] || null;
  },

  newJob_(config) {
    return {
      executionId: 'EXE-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' +
        Utilities.getUuid().slice(0, 4).toUpperCase(),
      configId: config.configId,
      slot: Runner.slotOf_(config),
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

  /**
   * Fetches the likely websites of the next unsaved businesses from position `from`: WEBSITE_GROUP of
   * them, at most `room`. Returns the position after the last one looked at.
   */
  prefetch_(items, from, room) {
    const group = [];
    let next = from;
    try {
      WebsiteVerification.clearPrefetch();
      for (; next < items.length && group.length < Math.min(WEBSITE_GROUP, room); next++) {
        let b = null;
        try { b = BusinessDataProcessor.process(BusinessDiscovery.enrich(items[next])); } catch (err) { b = null; }
        if (b && !b.low_confidence && !DuplicateChecker.check(b).duplicate) group.push(b);
      }
      WebsiteVerification.prefetch(group);
    } catch (err) {
      WebsiteVerification.clearPrefetch();
      console.warn('Website prefetch failed: ' + err.message);
    }
    return Math.max(next, from + 1);
  },

  /** How many more new businesses this search may still save. */
  room_(job, config) {
    return config.maxResults - job.counters.total_processed;
  },

  /** What the With Websites list shows about a business, besides its name and website. */
  contactFields_(b) {
    return {
      phone: b.phone || '', email: b.email || '', address: b.address || '', city: b.city || '', state: b.state || '',
      main_category: b.main_category || '', subcategory: b.subcategory || '', category: b.category || '',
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

  loadJob_(slot) {
    const raw = PropertiesService.getScriptProperties().getProperty(JOB_PROPERTY + ':' + slot);
    return raw ? JSON.parse(raw) : null;
  },

  saveJob_(job) {
    PropertiesService.getScriptProperties().setProperty(JOB_PROPERTY + ':' + job.slot, JSON.stringify(job));
  },

  clearJob_(slot) {
    PropertiesService.getScriptProperties().deleteProperty(JOB_PROPERTY + ':' + slot);
  },
};
