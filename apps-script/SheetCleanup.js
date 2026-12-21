/**
 * SheetCleanup.js
 * ---------------------------------------------------------------
 * Removes spreadsheet tabs the app does not use (for example "Sheet1" or old test tabs).
 * Run from the Apps Script editor. Nothing is deleted until you choose to:
 *
 *   1. Run listUnusedSheets(): the log shows every tab the app does not use, with its size.
 *   2. Project Settings > Script Properties: add SHEETS_TO_DELETE = the tab names to remove,
 *      separated by commas (copy them from the log).
 *   3. Run deleteUnusedSheets(). It removes only the tabs named there, and only if the app
 *      does not use them. The app's own tabs are never deleted, and neither is the last tab.
 *
 * A deleted tab can be restored from Google Sheets: File > Version history.
 */

/** Tabs the app reads or writes (see SHEET_NAMES in Config.js). */
function appSheetNames_() {
  return Object.keys(SHEET_NAMES).map(function (k) { return SHEET_NAMES[k]; });
}

/** Tabs in the spreadsheet that the app does not use. */
function findUnusedSheets_() {
  const used = appSheetNames_();
  return SheetsManager.getSpreadsheet().getSheets().filter(function (s) {
    return used.indexOf(s.getName()) === -1;
  });
}

/** Step 1: shows the unused tabs. Changes nothing. */
function listUnusedSheets() {
  const unused = findUnusedSheets_();
  if (!unused.length) {
    console.log('No unused tabs. Every tab belongs to the app.');
    return [];
  }
  unused.forEach(function (s) {
    console.log('"' + s.getName() + '": ' + s.getLastRow() + ' rows, ' + s.getLastColumn() + ' columns');
  });
  console.log('To remove some: set the Script Property SHEETS_TO_DELETE to their names (comma-separated), then run deleteUnusedSheets().');
  return unused.map(function (s) { return s.getName(); });
}

/** Step 3: deletes only the tabs named in SHEETS_TO_DELETE that the app does not use. */
function deleteUnusedSheets() {
  const wanted = Util.str(PropertiesService.getScriptProperties().getProperty('SHEETS_TO_DELETE'))
    .split(',').map(function (n) { return n.trim(); }).filter(Boolean);
  if (!wanted.length) {
    console.log('Nothing to do: set the Script Property SHEETS_TO_DELETE first (run listUnusedSheets to see the names).');
    return [];
  }
  const ss = SheetsManager.getSpreadsheet();
  const used = appSheetNames_();
  const removed = [];
  wanted.forEach(function (name) {
    if (used.indexOf(name) !== -1) { console.log('Kept "' + name + '": the app uses it.'); return; }
    const sheet = ss.getSheetByName(name);
    if (!sheet) { console.log('Skipped "' + name + '": no such tab.'); return; }
    if (ss.getSheets().length <= 1) { console.log('Kept "' + name + '": a spreadsheet needs at least one tab.'); return; }
    ss.deleteSheet(sheet);
    removed.push(name);
    console.log('Deleted "' + name + '".');
  });
  PropertiesService.getScriptProperties().deleteProperty('SHEETS_TO_DELETE');
  return removed;
}
