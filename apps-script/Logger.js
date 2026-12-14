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
    SheetsManager.appendObjects(CONFIG.SHEETS.LOGS, [ExecutionLogger.fields_(job, config, CONFIG.EXECUTION_STATUS.RUNNING)]);
  },

  /** Updates the job's row. Re-creates it if someone deleted it. */
  update(job, config, status) {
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
      execution_start: new Date(job.startedAt),
      execution_end: job.endedAt ? new Date(job.endedAt) : '',
      category: config ? config.category : '',
      location: config ? config.locationLabel : '',
      execution_status: status,
      config_id: job.configId,
      error_message: (job.errors || []).join(' | ') + (job.note ? (job.errors && job.errors.length ? ' | ' : '') + job.note : ''),
    };
    COUNTER_FIELDS.forEach(function (f) { fields[f] = (job.counters && job.counters[f]) || 0; });
    return fields;
  },
};
