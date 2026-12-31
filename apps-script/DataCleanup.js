/**
 * DataCleanup.js
 * ---------------------------------------------------------------
 * Empties the old lead data out of the main spreadsheet, once, after moving to one file per user. Run from the editor:
 *   previewDataCleanup()  shows what would be emptied, changes nothing.
 *   runDataCleanup()      makes a backup copy of the whole spreadsheet first, then empties those sheets.
 * Accounts, companies, memberships, saved searches and filters, feedbacks, WhatsApp and settings are kept.
 * The user files are not touched.
 */
function cleanupSheets_() {
  const S = CONFIG.SHEETS;
  return [S.LEADS, S.REVIEW, S.INDEX, S.LOGS, S.FOLLOW_UPS]
    .filter(function (name) { return Companies.sheetHas_(name); })
    .map(function (name) { const sheet = SheetsManager.getSheet(name); return { name: name, sheet: sheet, rows: Math.max(0, sheet.getLastRow() - 1) }; });
}

function previewDataCleanup() {
  const list = cleanupSheets_().map(function (c) { return c.name + ': ' + c.rows + ' rows'; });
  Logger.log('runDataCleanup() would EMPTY -> ' + list.join(' | '));
  Logger.log('Everything else is kept. A backup copy of the spreadsheet is made first.');
  return list;
}

function runDataCleanup() {
  return WriteLock.run(function () {
    if (Runner.running_()) throw new Error('A search run is working right now. Try again when it has finished.');
    if (Runner.jobs_().length) throw new Error('A search run is in progress. Wait for it to finish (or stop it), then run this again.');
    const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HHmm');
    const backup = SheetsManager.getSpreadsheet().copy('Business Lead Finder (backup before cleanup ' + stamp + ')');
    const done = cleanupSheets_().map(function (c) {
      if (c.rows) c.sheet.getRange(2, 1, c.rows, c.sheet.getLastColumn()).clearContent();
      return c.name + ': ' + c.rows;
    });
    TeamActivity.bump_();
    Logger.log('Emptied -> ' + done.join(' | ') + '. Backup: ' + backup.getUrl());
    return done;
  }, 10000);
}
