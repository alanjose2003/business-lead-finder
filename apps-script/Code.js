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
      .addItem('4. Test discovery (uses ~5 credits)', 'testDiscovery')
      .addItem('5. Test contact coverage (uses ~25 credits)', 'testCoverage')
      .addItem('6. Test full pipeline, dry run (~1 credit)', 'testPipeline')
      .addSeparator()
      .addItem('▶ Run now', 'runNow')
      .addItem('⏱ Start automatic schedule', 'startAutomation')
      .addItem('⏹ Stop automatic schedule', 'stopAutomation')
      .addItem('ℹ Show automation status', 'showAutomationStatus')
      .addSeparator()
      .addItem('☎ Convert phone numbers to the new format', 'convertPhoneNumbers')
      .addSeparator()
      .addItem('7. Test Overture Maps (free, read-only)', 'testOverture')
      .addItem('🔎 Fill missing contacts from Overture Maps', 'fillContactsFromOverture')
      .addSeparator()
      .addItem('8. Test categories (live, read-only; run again to continue)', 'testCategories')
      .addToUi();
  } catch (e) {
    Logger.log('onOpen only adds a menu when the spreadsheet is opened. ' +
      'To set up, choose "setup" in the function dropdown and click Run.');
  }
}

/* ------------------------- maintenance ------------------------- */

/**
 * Rewrites every phone number already in Qualified Leads and Review Required
 * in the current format (mobile 9082937498, landline 04842345678, several
 * numbers joined with ", "), and recalculates lead_priority in Qualified Leads.
 * Numbers it cannot read are left exactly as they are. Safe to run again.
 */
function convertPhoneNumbers() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    notify_('A run is in progress. Try again in a few minutes.');
    throw new Error('A run is in progress (script lock busy). Try again in a few minutes.');
  }
  const docLock = LockService.getDocumentLock();
  const haveDocLock = docLock ? docLock.tryLock(30000) : false;
  try {
    const summary = [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW].map(function (name) {
      return convertPhonesInSheet_(name, name === CONFIG.SHEETS.LEADS);
    });
    Logger.log('=== PHONE CONVERSION DONE ===');
    summary.forEach(function (s) {
      Logger.log(s.sheet + ': ' + s.changed + ' of ' + s.withPhone + ' phone cells changed' +
        (s.priorityChanged !== undefined ? ', ' + s.priorityChanged + ' priorities changed' : '') +
        ', ' + s.unreadable + ' could not be read (left as they were)');
      s.examples.forEach(function (e) { Logger.log('   ' + e); });
    });
    notify_('Phone numbers converted: ' + summary.map(function (s) { return s.sheet + ' ' + s.changed; }).join(', ') +
      '. See Apps Script → Executions for details.');
    return summary;
  } finally {
    if (haveDocLock) docLock.releaseLock();
    lock.releaseLock();
  }
}

function convertPhonesInSheet_(name, rescore) {
  const sheet = SheetsManager.getSheet(name);
  const headers = SheetsManager.getHeaders(name);
  const result = { sheet: name, withPhone: 0, changed: 0, unreadable: 0, examples: [] };
  if (rescore) result.priorityChanged = 0;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return result;

  const col = function (h) { return headers.indexOf(h); };
  const phoneCol = col('phone');
  const priorityCol = col('lead_priority');
  const rows = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  const phones = [];
  const priorities = [];

  rows.forEach(function (row) {
    const before = Util.str(row[phoneCol]);
    let after = before;
    if (before) {
      result.withPhone++;
      const cleaned = BusinessDataProcessor.normalizePhone(before, Util.str(row[col('country')]));
      if (cleaned.valid) after = cleaned.formatted;
      else result.unreadable++;
      if (after !== before) {
        result.changed++;
        if (result.examples.length < 5) result.examples.push(before + '  →  ' + after);
      }
    }
    phones.push([SheetsManager.toCell_(after)]);

    if (rescore && priorityCol !== -1) {
      const obj = {};
      headers.forEach(function (h, i) { obj[h] = row[i]; });
      obj.phone = after;
      const oldPriority = Util.str(row[priorityCol]);
      const newPriority = Util.str(obj.website_status) ? LeadScoring.rescoreRow(obj).lead_priority : oldPriority;
      if (newPriority !== oldPriority) result.priorityChanged++;
      priorities.push([newPriority]);
    }
  });

  // Plain-text format first, so landlines keep their leading 0
  const phoneRange = sheet.getRange(2, phoneCol + 1, phones.length, 1);
  phoneRange.setNumberFormat('@');
  phoneRange.setValues(phones);
  if (rescore && priorityCol !== -1) sheet.getRange(2, priorityCol + 1, priorities.length, 1).setValues(priorities);
  return result;
}

/* ------------------------- Overture Maps ------------------------- */

/**
 * Checks the Overture Maps connection without changing any sheet:
 * size of a query (free dry run), then one small real query near a
 * known place, and how it would match.
 */
function testOverture() {
  Logger.log('=== OVERTURE TEST ===');
  const projectId = Settings.get(CONFIG.PROPS.OVERTURE_PROJECT_ID);
  if (!projectId) throw new Error('Add the Script Property OVERTURE_PROJECT_ID first (your Google Cloud project ID).');
  Logger.log('Project: ' + projectId + ' | used this month: ' + Overture.Usage.usedGb() + ' GB');

  // A known place: Costa, 10 Peninsula Square, London (OpenStreetMap node 1647830886)
  const sample = { business_name: 'Costa', lat: 51.5013267, lon: 0.0052987, phone: '', email: '', website_url: '', social_links: [] };
  Logger.log('Estimated size of one page query: ' + Overture.estimateGb(sample.lat, sample.lon) + ' GB (free dry run)');

  const rows = Overture.query_(Overture.pointsSql_([sample]), []).map(Overture.place_);
  Logger.log('Real data read: ' + Overture.mb_(Overture.lastBytes) + ' MB');
  Logger.log('Overture places within ' + OVERTURE_MATCH_METERS + ' m: ' + rows.length);
  rows.slice(0, 10).forEach(function (p) {
    Logger.log('  ' + p.name + ' | phones ' + p.phones.join(', ') + ' | websites ' + p.websites.join(', ') +
      ' | emails ' + p.emails.join(', ') + (p.brand ? ' | brand ' + p.brand : ''));
  });
  const best = Overture.bestMatch_(sample, rows, true);
  if (best) {
    Overture.merge_(sample, best);
    Logger.log('Match for "Costa": ' + best.name + ' → ' + sample.enrichment_note);
    Logger.log('  phone ' + sample.phone + ' | website ' + sample.website_url);
  } else {
    Logger.log('No match for "Costa".');
  }

  // Finding businesses: the first enabled Search Config, at most 5 results
  const config = ConfigurationManager.getEnabledConfigs()[0];
  if (config) {
    const sub = config.subcategories[0] || '';
    const cursor = { source: 'overture', key: 'test', sub: sub };
    const target = BusinessDiscovery.target(config, cursor);
    if (target.overture) {
      Logger.log('Search "' + target.label + '" in ' + config.locationLabel +
        ' | Overture categories: ' + (target.overture.ids.join(', ') || '—') +
        (target.overture.idPattern ? ' | pattern ' + target.overture.idPattern : '') +
        (target.overture.names ? ' | names ' + target.overture.names : ''));
      const page = Overture.searchArea(config, cursor, { noCache: true, limit: 5 });
      Logger.log('Estimated size (worst case): ' + Overture.gb_(Overture.lastEstimate) + ' GB | real data read: ' +
        Overture.mb_(Overture.lastBytes) + ' MB | area: ' + page.debug.filter);
      Logger.log(page.rawCount + ' Overture businesses, ' + page.websitesSkipped + ' list a website (skipped):');
      page.businesses.forEach(function (b) {
        Logger.log('  ' + b.business_name + ' | ' + b.enrichment_note + ' | phone ' + (b.phone || '—') +
          ' | email ' + (b.email || '—'));
      });
    } else {
      Logger.log('Search config "' + config.category + '": category too short to search Overture.');
    }
  } else {
    Logger.log('No enabled Search Config: skipped the business search test.');
  }
  Logger.log('Used this month now: ' + Overture.Usage.usedGb() + ' GB of ' +
    Settings.getNumber(CONFIG.PROPS.OVERTURE_MONTHLY_GB, 900) + ' GB');
  notify_('Overture test finished. See Apps Script → Executions for details.');
}

/** First OpenStreetMap step of a search made with the category list, or null (free-text search). */
function firstOsmCursor_(config) {
  return config.subcategories && config.subcategories.length ? { source: 'osm', sub: config.subcategories[0] } : null;
}

/**
 * Tests the 10 main categories one at a time on the place of the first
 * enabled Search Config: each subcategory is searched once in Overture Maps
 * and once in OpenStreetMap (1 Geoapify credit each). Writes nothing to the
 * sheets. Stops before Google's 6-minute limit: run it again to continue
 * with the next main category. Results: Apps Script → Executions.
 */
function testCategories() {
  const props = PropertiesService.getScriptProperties();
  const config = ConfigurationManager.getEnabledConfigs()[0];
  if (!config) throw new Error('Add and enable at least one Search Config first: its place is used for the test.');
  const started = Date.now();
  let next = Util.int(props.getProperty('TEST_CATEGORIES_NEXT'), 0);
  if (next >= CATEGORY_CATALOG.length) next = 0;
  Logger.log('=== CATEGORY TEST in ' + config.locationLabel +
    (config.radiusMeters ? ' (' + config.radiusMeters + ' m radius)' : ' (whole place)') + ' ===');
  let failures = 0;
  for (; next < CATEGORY_CATALOG.length; next++) {
    if (Date.now() - started > 200 * 1000) break; // leave time for one more category
    const r = CategoryTester.run(config, CATEGORY_CATALOG[next].id, started + 320 * 1000);
    Logger.log('--- ' + (next + 1) + '/10 ' + r.name + ' ---');
    r.results.forEach(function (x) {
      if (x.skipped) { Logger.log('  ' + x.name + ': ' + x.skipped); return; }
      const o = x.overture, m = x.osm;
      if ((o && !o.ok) || !m.ok) failures++;
      Logger.log('  ' + x.name + ' | Overture: ' + (o.ok ? o.rows + ' found, ' + o.with_website + ' with website, ' +
        o.candidates + ' possible leads (' + o.mb + ' MB)' : 'ERROR ' + o.error) +
        ' | OSM: ' + (m.ok ? m.rows + ' found, ' + m.candidates + ' kept' : 'ERROR ' + m.error));
      const names = (o.samples || []).concat(m.samples || []).slice(0, 4).map(function (s) { return s.name; });
      if (names.length) Logger.log('      e.g. ' + names.join(' · '));
    });
  }
  props.setProperty('TEST_CATEGORIES_NEXT', String(next));
  const done = next >= CATEGORY_CATALOG.length;
  if (done) props.deleteProperty('TEST_CATEGORIES_NEXT');
  Logger.log((done ? 'All 10 main categories tested.' : 'Tested up to ' + next + '/10: run testCategories again to continue.') +
    ' Sources with errors: ' + failures + '. Geoapify credits used today: ' + CreditTracker.used() +
    (Overture.enabled() ? ' | BigQuery this month: ' + Overture.Usage.usedGb() + ' GB' : ''));
  notify_(done ? 'Category test finished. See Apps Script → Executions.' : 'Category test paused at ' + next + '/10: run it again to continue.');
}

/** Fills empty phone / email cells of existing rows from Overture Maps. Safe to run again. */
function fillContactsFromOverture() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    notify_('A run is in progress. Try again in a few minutes.');
    throw new Error('A run is in progress (script lock busy). Try again in a few minutes.');
  }
  const docLock = LockService.getDocumentLock();
  const haveDocLock = docLock ? docLock.tryLock(30000) : false;
  try {
    const s = Overture.fillSheets();
    Logger.log('=== OVERTURE FILL DONE ===');
    Logger.log('Rows checked: ' + s.checked + ' in ' + s.towns + ' town(s)');
    Logger.log('Filled: ' + s.filled + ' | moved to Review Required (Overture lists a website): ' + s.moved);
    Logger.log('Not in Overture: ' + s.notFound + ' | several possible matches, skipped: ' + s.ambiguous);
    s.examples.forEach(function (e) { Logger.log('   ' + e); });
    s.errors.forEach(function (e) { Logger.log('ERROR ' + e); });
    Logger.log('BigQuery used this month: ' + Overture.Usage.usedGb() + ' GB');
    notify_('Overture: ' + s.filled + ' rows filled, ' + s.moved + ' moved to Review Required. ' +
      'See Apps Script → Executions for details.');
    return s;
  } finally {
    if (haveDocLock) docLock.releaseLock();
    lock.releaseLock();
  }
}

/* ------------------------- automation ------------------------- */

/** Called by the automatic schedule trigger. Do not rename. */
function runScheduled() {
  const result = Runner.run({ source: 'schedule' });
  console.log(result.message);
}

/** Called by the one-off trigger that continues unfinished work. Do not rename. */
function runContinuation() {
  Scheduler.clearContinuations();
  const result = Runner.run({ source: 'continuation' });
  console.log(result.message);
}

/** Runs one batch now, even if automation is off or nothing is due yet. */
function runNow() {
  const result = Runner.run({ source: 'manual' });
  Logger.log(result.message);
  notify_(result.message);
  return result;
}

/** Called by the one-off trigger that the dashboard's "Run now" button creates. Do not rename. */
function runManualFromDashboard() {
  Scheduler.removeHandlers_(['runManualFromDashboard']);
  const result = Runner.run({ source: 'manual' });
  console.log(result.message);
}

/**
 * Tests the dashboard API without the website: login checks over the same
 * path the web app uses, then every read action. Changes no data.
 */
function testDashboardAPI() {
  const results = [];
  const check = function (label, ok, detail) {
    results.push((ok ? 'PASS  ' : 'FAIL  ') + label + (detail !== undefined ? '  → ' + detail : ''));
  };
  const post = function (body) {
    return DashboardAPI.handle({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });
  };

  // Security checks (same code path as real web requests)
  let r = post('not json');
  check('Rejects bad JSON', !r.ok && r.error.code === 'BAD_REQUEST', r.error && r.error.code);
  r = post({ action: 'deleteEverything' });
  check('Rejects unknown action', !r.ok && r.error.code === 'UNKNOWN_ACTION', r.error && r.error.code);
  r = post({ action: 'listLeads' });
  check('Rejects request with no sign-in', !r.ok && (r.error.code === 'UNAUTHENTICATED' || r.error.code === 'NOT_CONFIGURED'),
    r.error && r.error.code);
  r = post({ action: 'listLeads', idToken: 'aaa.bbb.ccc' });
  check('Rejects a fake token', !r.ok && (r.error.code === 'UNAUTHENTICATED' || r.error.code === 'NOT_CONFIGURED'),
    r.error && r.error.code + ': ' + r.error.message);

  // Read actions (called directly, as a signed-in user would)
  const call = function (action, params) { return DashboardAPI.dispatch(action, params, 'test@local'); };
  try {
    const o = call('getOverview');
    check('getOverview', o && o.totals, JSON.stringify(o.totals));
    check('getOverview: executions', o && o.executions, JSON.stringify(o.executions));
    const leads = call('listLeads', { page: 1, pageSize: 5 });
    check('listLeads', leads && Array.isArray(leads.items), leads.total + ' leads, first: ' +
      (leads.items[0] ? leads.items[0].business_name + ' [' + leads.items[0].lead_priority + ']' : 'none'));
    const low = call('listLeads', { priority: 'LOW', pageSize: 1 });
    check('listLeads filter by priority', low && low.total <= leads.total, low.total + ' LOW');
    const found = call('listLeads', { search: leads.items[0] ? leads.items[0].business_name : 'zzz', pageSize: 5 });
    check('listLeads search', found.total >= (leads.items[0] ? 1 : 0), found.total + ' match');
    const review = call('listReview', { pageSize: 5 });
    check('listReview', review && Array.isArray(review.items), review.total + ' in review');
    const configs = call('listConfigs');
    check('listConfigs', Array.isArray(configs), configs.length + ' configs');
    const execs = call('listExecutions', { limit: 3 });
    check('listExecutions', Array.isArray(execs), execs.length + ' shown' +
      (execs[0] ? ', latest: ' + execs[0].execution_status + ' (' + execs[0].new_leads_inserted + ' leads)' : ''));
    const settings = call('getSettings');
    check('getSettings', settings && settings.schedule, settings.schedule + ', automation ' +
      (settings.automation.enabled ? 'ON' : 'OFF'));
    const csv = call('exportLeadsCsv', {});
    check('exportLeadsCsv', csv && csv.csv.indexOf('business_id') !== -1, csv.rowCount + ' rows, ' + csv.filename);
    let invalid = '';
    try { call('updateLead', { business_id: 'x', lead_status: 'HACKED' }); } catch (e) { invalid = e.code; }
    check('updateLead rejects bad status', invalid === 'INVALID_INPUT', invalid);
    let missing = '';
    try { call('getLead', { business_id: 'does-not-exist' }); } catch (e) { missing = e.code; }
    check('getLead unknown id → NOT_FOUND', missing === 'NOT_FOUND', missing);
  } catch (err) {
    check('No unexpected error', false, err.message);
  }

  Logger.log('=== DASHBOARD API TEST ===');
  results.forEach(function (l) { Logger.log(l); });
  const failed = results.filter(function (l) { return l.indexOf('FAIL') === 0; }).length;
  if (failed) throw new Error(failed + ' check(s) failed. Send me the log.');
}

/** Turns on the automatic schedule (SCHEDULE property, default every 6 hours). */
function startAutomation() {
  const schedule = Scheduler.install();
  const message = 'Automation ON: runs ' + schedule.replace(/_/g, ' ').toLowerCase() +
    ' (Asia/Kolkata). Your computer can be off.';
  Logger.log(message);
  notify_(message);
}

/** Turns the automatic schedule off. Unfinished work is kept. */
function stopAutomation() {
  Scheduler.stop();
  Logger.log('Automation OFF. Unfinished work is kept and resumes when you start it again.');
  notify_('Automation OFF.');
}

function showAutomationStatus() {
  const s = Scheduler.status();
  const lines = [
    'Automation: ' + (s.automationEnabled ? 'ON' : 'OFF') + ' | schedule: ' + s.schedule,
    'Active triggers: ' + (s.triggers.length ? s.triggers.join(', ') : 'none'),
    'Job in progress: ' + (s.job ? s.job.executionId + ' (config ' + s.job.configId + ', ' +
      s.job.counters.total_processed + ' checked so far)' : 'none'),
    'Geoapify credits used today: ' + s.creditsUsedToday + ' of ' + Settings.get(CONFIG.PROPS.DAILY_CREDIT_BUDGET),
  ];
  lines.forEach(function (l) { Logger.log(l); });
  notify_(lines.join('\n'));
}

/**
 * Troubleshooting only: abandons the job in progress (it is marked FAILED in
 * Execution Logs). Leads already saved are kept.
 */
function resetCurrentJob() {
  const job = Runner.loadJob_();
  if (!job) { Logger.log('No job in progress.'); return; }
  ExecutionLogger.addError(job, 'Job reset by hand.');
  job.endedAt = Date.now();
  ExecutionLogger.update(job, ConfigurationManager.getConfigById(job.configId), CONFIG.EXECUTION_STATUS.FAILED);
  Runner.clearJob_();
  Logger.log('Job ' + job.executionId + ' reset.');
}

/**
 * Runs automatically when you edit the sheet by hand.
 * In Qualified Leads, typing a phone or email (e.g. found with the
 * "Find contact" link) cleans the value and updates lead_priority.
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const sheet = e.range.getSheet();
    if (sheet.getName() !== CONFIG.SHEETS.LEADS || e.range.getRow() < 2) return;

    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      .map(function (h) { return String(h).trim(); });
    const col = function (name) { return headers.indexOf(name) + 1; };
    const watched = [col('phone'), col('email')].filter(function (c) { return c > 0; });
    const firstCol = e.range.getColumn();
    const lastCol = firstCol + e.range.getNumColumns() - 1;
    if (!watched.some(function (c) { return c >= firstCol && c <= lastCol; })) return;

    for (let r = e.range.getRow(); r < e.range.getRow() + e.range.getNumRows(); r++) {
      const values = sheet.getRange(r, 1, 1, headers.length).getValues()[0];
      const row = {};
      headers.forEach(function (h, i) { row[h] = values[i]; });
      const result = LeadScoring.rescoreRow(row);
      if (col('phone') && result.phone !== Util.str(row.phone)) sheet.getRange(r, col('phone')).setValue(result.phone);
      if (col('email') && result.email !== Util.str(row.email)) sheet.getRange(r, col('email')).setValue(result.email);
      if (col('lead_priority')) sheet.getRange(r, col('lead_priority')).setValue(result.lead_priority);
      if (col('last_updated')) sheet.getRange(r, col('last_updated')).setValue(new Date());
    }
  } catch (err) {
    console.error('onEdit failed: ' + err.message);
  }
}

/**
 * DRY RUN of the whole pipeline on 20 businesses from the FIRST Search
 * Config row: discover → clean → duplicate check → website check → score.
 * Prints where each business WOULD go. Writes nothing to the sheet.
 * Uses about 1 Geoapify credit and up to ~120 website fetches.
 */
function testPipeline() {
  const started = Date.now();
  const deadline = started + 4.5 * 60 * 1000; // stay under the 6-minute limit
  Settings.require(CONFIG.PROPS.GEOAPIFY_API_KEY);
  const config = ConfigurationManager.getAllConfigs()[0];
  if (!config) throw new Error('Search Config has no rows.');

  Logger.log('=== PIPELINE DRY RUN: ' + config.category + ' in ' + config.locationLabel + ' ===');
  const page = BusinessDiscovery.discoverPage(config, firstOsmCursor_(config), 20);
  DuplicateChecker.load();

  const counts = { found: 0, none: 0, review: 0, duplicate: 0, failed: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  let fetches = 0;

  page.businesses.forEach(function (raw, i) {
    try {
      const b = BusinessDataProcessor.process(BusinessDiscovery.enrich(raw));
      const dup = DuplicateChecker.check(b);
      if (dup.duplicate) {
        counts.duplicate++;
        Logger.log((i + 1) + '. ' + b.business_name + ' → SKIP duplicate (' + dup.reason + ')');
        return;
      }
      const v = WebsiteVerification.verify(b, { deadlineMs: deadline });
      fetches += v.fetches;
      b.website_status = v.status;
      b.social_links = v.social_links;
      b.lead_priority = LeadScoring.score(b);

      let destination;
      if (v.status === CONFIG.WEBSITE_STATUS.FOUND) { counts.found++; destination = 'SKIP has website ' + v.website_url; }
      else if (v.status === CONFIG.WEBSITE_STATUS.NONE) { counts.none++; counts[b.lead_priority]++; destination = 'QUALIFIED LEAD [' + b.lead_priority + ']'; }
      else { counts.review++; destination = 'REVIEW REQUIRED'; }

      Logger.log((i + 1) + '. ' + b.business_name + ' → ' + destination +
        ' | phone: ' + (b.phone || '-') + (b.phone && !b.phone_valid ? ' (invalid)' : '') +
        ' | email: ' + (b.email || '-'));
      Logger.log('     why: ' + v.notes);
      DuplicateChecker.register(b);
    } catch (err) {
      counts.failed++;
      Logger.log((i + 1) + '. ' + raw.business_name + ' → FAILED: ' + err.message);
    }
  });

  if (page.businesses.length) {
    Logger.log('Find-contact link example: ' + BusinessDataProcessor.findContactUrl(page.businesses[0]));
  }
  Logger.log('--- SUMMARY ---');
  Logger.log('Has website: ' + counts.found + ' | No website (leads): ' + counts.none +
    ' [HIGH ' + counts.HIGH + ', MEDIUM ' + counts.MEDIUM + ', LOW ' + counts.LOW + ']' +
    ' | Review: ' + counts.review + ' | Duplicates: ' + counts.duplicate + ' | Failed: ' + counts.failed);
  Logger.log('Website fetches: ' + fetches + ' | Time: ' + Math.round((Date.now() - started) / 1000) + 's' +
    ' | Credits used today: ' + CreditTracker.used());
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

/**
 * Searches the FIRST row of Search Config (even if disabled) for 20
 * businesses, then looks up contact details for 3 of them.
 * Uses about 5 Geoapify credits. Writes nothing to the sheet.
 */
function testDiscovery() {
  Logger.log('=== DISCOVERY TEST ===');
  Settings.require(CONFIG.PROPS.GEOAPIFY_API_KEY); // clear error if the key is missing

  const configs = ConfigurationManager.getAllConfigs();
  if (!configs.length) throw new Error('Search Config has no rows. Run setup() first.');
  const config = configs[0];
  if (config.errors.length) throw new Error('First Search Config row is invalid: ' + config.errors.join('; '));

  Logger.log('Config: ' + config.configId + ' | ' + config.category + ' | ' + config.locationLabel);
  Logger.log('Credits used today before test: ' + CreditTracker.used());

  const area = GeoapifyProvider.resolveArea(config);
  Logger.log('Area found: ' + area.name + ' (type: ' + area.resultType + ', centre ' + area.lat + ', ' + area.lon + ')');

  const page = BusinessDiscovery.discoverPage(config, firstOsmCursor_(config), 20);
  Logger.log('Search: ' + page.debug.filter + ' | categories: ' + page.debug.categories.join(', '));
  Logger.log('Results: ' + page.rawCount + ' from Geoapify, ' + page.businesses.length + ' usable (named)');
  Logger.log('More pages available: ' + !page.done + ' | next cursor: ' + JSON.stringify(page.nextCursor));
  Logger.log('Response fields: ' + page.debug.propertyKeys.join(', '));
  Logger.log('Raw OSM tags present: ' + (page.debug.rawKeys.join(', ') || '(none)'));

  page.businesses.slice(0, 10).forEach(function (b, i) {
    Logger.log((i + 1) + '. ' + b.business_name + ' | ' + b.business_id + ' | phone: ' + (b.phone || '-') +
      ' | web: ' + (b.website_url || '-') + ' | ' + b.address);
  });

  Logger.log('--- Contact lookup for first 3 ---');
  page.businesses.slice(0, 3).forEach(function (b) {
    try {
      BusinessDiscovery.enrich(b);
      Logger.log(b.business_name + ' | phone: ' + (b.phone || '-') + ' | email: ' + (b.email || '-') +
        ' | web: ' + (b.website_url || '-') + ' | social: ' + (b.social_links.join(' ') || '-'));
      Logger.log('   detail fields: ' + (b.debugDetailKeys || []).join(', '));
    } catch (err) {
      Logger.log(b.business_name + ' | lookup FAILED: ' + err.message);
    }
  });

  Logger.log('Credits used today after test: ' + CreditTracker.used() + ' of ' +
    Settings.get(CONFIG.PROPS.DAILY_CREDIT_BUDGET) + ' budget');
  notify_('Discovery test: ' + page.businesses.length + ' businesses found. See the log.');
}

/**
 * Measures how much contact data OpenStreetMap has for the FIRST Search
 * Config row. Reads up to 500 businesses (about 25 credits). Writes nothing.
 */
function testCoverage() {
  Settings.require(CONFIG.PROPS.GEOAPIFY_API_KEY);
  const config = ConfigurationManager.getAllConfigs()[0];
  if (!config) throw new Error('Search Config has no rows.');

  const stats = { total: 0, phone: 0, email: 0, website: 0, social: 0, anyContact: 0, osmTags: 0 };
  const examples = [];
  let cursor = null;
  let pages = 0;
  do {
    const page = BusinessDiscovery.discoverPage(config, cursor, 100);
    page.businesses.forEach(function (b) {
      stats.total++;
      if (b.phone) stats.phone++;
      if (b.email) stats.email++;
      if (b.website_url) stats.website++;
      if (b.social_links.length) stats.social++;
      if (b.phone || b.email) stats.anyContact++;
      if (b.enriched) stats.osmTags++;
      if ((b.phone || b.email) && examples.length < 5) {
        examples.push(b.business_name + ' | ' + (b.phone || '-') + ' | ' + (b.email || '-') + ' | ' + (b.website_url || 'no website tag'));
      }
    });
    cursor = page.nextCursor;
    pages++;
    if (page.done) break;
  } while (pages < 5);

  const pct = function (n) { return stats.total ? Math.round((n / stats.total) * 100) + '%' : '0%'; };
  Logger.log('=== COVERAGE TEST: ' + config.category + ' in ' + config.locationLabel + ' ===');
  Logger.log('Businesses found: ' + stats.total + (pages >= 5 ? ' (stopped at 500)' : ' (all of them)'));
  Logger.log('With phone: ' + stats.phone + ' (' + pct(stats.phone) + ')');
  Logger.log('With email: ' + stats.email + ' (' + pct(stats.email) + ')');
  Logger.log('With phone or email: ' + stats.anyContact + ' (' + pct(stats.anyContact) + ')');
  Logger.log('With website tag: ' + stats.website + ' (' + pct(stats.website) + ')');
  Logger.log('With social media tag: ' + stats.social + ' (' + pct(stats.social) + ')');
  Logger.log('Full OSM tags in search results: ' + stats.osmTags + ' of ' + stats.total);
  Logger.log('Examples with contact info:');
  examples.forEach(function (e) { Logger.log('  ' + e); });
  Logger.log('Credits used today: ' + CreditTracker.used());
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
