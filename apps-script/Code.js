/**
 * Code.js
 * ---------------------------------------------------------------
 * Entry points you run from the Apps Script editor or from the
 * "Lead Finder" menu in the spreadsheet.
 */

/** One-time setup. Safe to run again: it never deletes data. */
function setup() {
  const report = SheetsManager.setupSpreadsheet();
  const addedProps = Settings.ensureDefaults();
  const sampleAdded = addSampleConfigIfEmpty_();

  Logger.log('=== SETUP COMPLETE ===');
  report.forEach(function (line) { Logger.log('Sheet  ' + line); });
  Logger.log('Script Properties added: ' + (addedProps.length ? addedProps.join(', ') : 'none (already set)'));
  Logger.log('Sample search config added: ' + (sampleAdded ? 'yes (disabled, edit it)' : 'no (rows already exist)'));
  Logger.log('Spreadsheet ID saved: ' + Settings.get(CONFIG.PROPS.SPREADSHEET_ID));
  notify_('Setup complete. See Apps Script → Executions for details.');
}

/**
 * Adds the "Lead Finder" menu when the spreadsheet opens.
 * Google runs this automatically. Running it from the editor does nothing.
 */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Lead Finder')
      .addItem('1. Run setup', 'setup')
      .addItem('2. Test sheets', 'testSheetsManager')
      .addItem('3. Test search config', 'testConfiguration')
      .addToUi();
  } catch (e) {
    Logger.log('onOpen only adds a menu when the spreadsheet is opened. ' +
      'To set up, choose "setup" in the function dropdown and click Run.');
  }
}

/** Writes a test row, checks it, updates it, then deletes it. */
function testSheetsManager() {
  const name = CONFIG.SHEETS.REVIEW;
  const testId = 'TEST-' + Date.now();
  const now = new Date();
  const results = [];
  const check = function (label, ok, detail) {
    results.push((ok ? 'PASS  ' : 'FAIL  ') + label + (detail !== undefined ? '  → ' + detail : ''));
  };

  let rowNumber = -1;
  try {
    SheetsManager.appendObjects(name, [{
      business_id: testId,
      business_name: '=1+1 Test Shop',
      category: 'Test',
      phone: '04842345678',
      address: '+91 test address',
      city: 'Test City',
      country: 'India',
      website_status: CONFIG.WEBSITE_STATUS.NOT_VERIFIED,
      verification_notes: 'Automated test row: safe to delete',
      source: 'TEST',
      discovered_at: now,
      last_updated: now,
      review_status: 'PENDING',
    }]);

    rowNumber = SheetsManager.findRowNumber(name, 'business_id', testId);
    check('Row written and found', rowNumber > 1, 'row ' + rowNumber);

    const row = SheetsManager.readObjects(name).find(function (r) { return r.business_id === testId; });
    check('Leading zero kept in phone', row && row.phone === '04842345678', row && JSON.stringify(row.phone));
    check('"+" text kept as text', row && row.address === '+91 test address', row && JSON.stringify(row.address));
    check('Formula-like text NOT executed', row && row.business_name === '=1+1 Test Shop',
      row && JSON.stringify(row.business_name));
    check('Date stored as a real date', row && row.discovered_at instanceof Date,
      row && Util.formatDate(Util.date(row.discovered_at)));

    SheetsManager.updateRow(name, rowNumber, { review_status: 'DISCARDED' });
    const updated = SheetsManager.readObjects(name).find(function (r) { return r.business_id === testId; });
    check('Row update works', updated && updated.review_status === 'DISCARDED',
      updated && updated.review_status);
    check('Other cells unchanged after update', updated && updated.business_name === '=1+1 Test Shop' &&
      updated.phone === '04842345678', updated && JSON.stringify([updated.business_name, updated.phone]));
  } catch (err) {
    check('No unexpected error', false, err.message);
  } finally {
    if (rowNumber > 1) SheetsManager.deleteRow(name, rowNumber);
  }
  check('Test row cleaned up', SheetsManager.findRowNumber(name, 'business_id', testId) === -1);

  Logger.log('=== SHEETS MANAGER TEST ===');
  results.forEach(function (line) { Logger.log(line); });
  const failed = results.filter(function (l) { return l.indexOf('FAIL') === 0; }).length;
  if (failed) throw new Error(failed + ' check(s) failed. Copy the log above and send it to me.');
  notify_('Sheets test passed (' + results.length + ' checks).');
}

/** Lists every Search Config row and which ones are due to run. */
function testConfiguration() {
  const all = ConfigurationManager.getAllConfigs();
  Logger.log('=== SEARCH CONFIG TEST ===');
  Logger.log('Config rows found: ' + all.length);
  all.forEach(function (c) {
    Logger.log([
      c.configId, c.category, c.locationLabel,
      'enabled=' + c.enabled,
      'max=' + c.maxResults,
      'keywords=' + (c.keywords.join(', ') || '(none)'),
      'next=' + (Util.formatDate(c.nextExecution) || '(not set)'),
      c.errors.length ? 'ERRORS: ' + c.errors.join('; ') : 'valid',
    ].join(' | '));
  });

  const due = ConfigurationManager.getDueConfigs(new Date());
  Logger.log('Enabled, valid and due now: ' + due.length);
  Logger.log('Schedule: ' + Settings.get(CONFIG.PROPS.SCHEDULE) + ' → a run now would schedule the next for ' +
    Util.formatDate(ConfigurationManager.computeNextExecution(new Date())));
  notify_('Config test done: ' + all.length + ' row(s), ' + due.length + ' due.');
}

/* ------------------------- helpers ------------------------- */

function addSampleConfigIfEmpty_() {
  const name = CONFIG.SHEETS.SEARCH_CONFIG;
  if (SheetsManager.readObjects(name).length > 0) return false;
  SheetsManager.appendObjects(name, [{
    config_id: Util.shortId('CFG'),
    business_category: 'Textile shops',
    target_city: 'Kochi',
    target_district: 'Ernakulam',
    target_state: 'Kerala',
    country: 'India',
    search_keywords: 'textiles, sarees, clothing',
    max_results: 50,
    enabled: 'FALSE',
  }]);
  return true;
}

/** Small pop-up in the spreadsheet; ignored when no spreadsheet is open. */
function notify_(message) {
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(message, CONFIG.APP_NAME, 6);
  } catch (e) {
    // Running from a trigger or the web app: no UI available.
  }
}
