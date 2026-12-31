/**
 * Logger.js
 * ---------------------------------------------------------------
 * ExecutionLogger writes one row per job to the "Execution Logs" sheet.
 * A job (one Search Config row) may need several runs to finish; its row
 * is created at the start and updated after every batch, so you can watch
 * progress and see errors.
 *
 * Status: RUNNING (in progress or paused), SUCCESS, PARTIAL (finished with
 * some failed records), FAILED.
 */

const COUNTER_FIELDS = [
  'total_discovered', 'total_processed', 'websites_found', 'no_website_found',
  'review_required', 'new_leads_inserted', 'duplicates_skipped', 'failed_records',
];

const ExecutionLogger = {
  start(job, config) {
    Users.ensureOwnerColumns_(); // 'owner_email' columns (user roles)
    SheetsManager.appendObjects(CONFIG.SHEETS.LOGS, [ExecutionLogger.fields_(job, config, CONFIG.EXECUTION_STATUS.RUNNING)]);
  },

  /** Updates the job's row. Re-creates it if someone deleted it. */
  update(job, config, status) {
    Users.ensureOwnerColumns_(); // a run that started before the owner columns existed
    const fields = ExecutionLogger.fields_(job, config, status);
    const found = SheetsManager.updateRowByKey(CONFIG.SHEETS.LOGS, 'execution_id', job.executionId, fields);
    if (!found) SheetsManager.appendObjects(CONFIG.SHEETS.LOGS, [fields]);
  },

  /** Adds an error to the job (keeps the 5 most recent, each kept short). */
  addError(job, message) {
    job.errors = job.errors || [];
    job.errors.push(Http.redact(String(message)).slice(0, 150));
    if (job.errors.length > 5) job.errors = job.errors.slice(-5);
  },

  newCounters() {
    const counters = {};
    COUNTER_FIELDS.forEach(function (f) { counters[f] = 0; });
    return counters;
  },

  fields_(job, config, status) {
    const fields = {
      execution_id: job.executionId,
      owner_email: config ? Util.str(config.ownerEmail) : '',
      execution_start: new Date(job.startedAt),
      execution_end: job.endedAt ? new Date(job.endedAt) : '',
      category: config ? config.category : '',
      location: config ? config.locationLabel : '',
      execution_status: status,
      config_id: job.configId,
      error_message: (job.errors || []).join(' | ') + (job.note ? (job.errors && job.errors.length ? ' | ' : '') + job.note : ''),
    };
    COUNTER_FIELDS.forEach(function (f) { fields[f] = (job.counters && job.counters[f]) || 0; });
    fields.category_breakdown = ExecutionLogger.breakdown_(job);
    return fields;
  },

  /**
   * Results per subcategory and source, e.g.
   * "Bakeries: Overture 20 found, 8 leads, 2 review, 9 websites, 1 known | OSM 15 found, ..."
   */
  breakdown_(job) {
    if (!job.steps || !job.bySub) return '';
    const lines = [];
    const bySub = {};
    job.steps.forEach(function (key) {
      const parts = key.split(':');
      const t = job.bySub[key];
      if (!t) return;
      const f = Categories.find(parts[1]);
      const name = f ? f.sub.name : parts[1];
      if (!bySub[name]) { bySub[name] = []; lines.push(name); }
      bySub[name].push({ ov: 'Overture ', ovlow: 'Overture less certain ', osm: 'OSM ' }[parts[0]] + t[0] + ' found, ' + t[1] + ' leads, ' +
        t[2] + ' review, ' + t[3] + ' websites, ' + t[4] + ' known' + (t[5] ? ' (SKIPPED after errors)' : ''));
    });
    const done = job.step >= 0 ? Math.min(job.step + 1, job.steps.length) : 0;
    return ('Step ' + done + '/' + job.steps.length + '\n' +
      lines.map(function (n) { return n + ': ' + bySub[n].join(' | '); }).join('\n')).slice(0, 45000);
  },
};
