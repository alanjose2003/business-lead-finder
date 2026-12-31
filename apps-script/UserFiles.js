/**
 * UserFiles.js
 * ---------------------------------------------------------------
 * Every company user has a readable ID (CRZ-001) and a Google Sheets file of their own, holding the leads, review
 * items and processed businesses their searches found. The file is created the first time something is saved for them.
 * The main spreadsheet keeps accounts, companies, searches, runs and follow-ups, and still holds any lead row that
 * belongs to nobody in particular (no owner, or an owner who is not a member of that company).
 *
 * Who is in a file is decided by the Company Memberships sheet (user_code, spreadsheet_id). SheetsManager reads the
 * main sheet plus the files in scope and writes each row to its owner's file, so callers work as before. A row number
 * from a user file carries the file in it (file * ROW_SPAN + row) and is only good within one execution.
 */

const ROW_SPAN = 10000000;

const UserFiles = {
  /** Set while a company user's (not an administrator's) request runs: only their own file is read. */
  reader_: '',
  ids_: [],   // file number - 1 -> spreadsheet id (this execution)
  open_: {},  // spreadsheet id -> Spreadsheet

  routes_(name) {
    const S = CONFIG.SHEETS;
    return (name === S.LEADS || name === S.REVIEW || name === S.INDEX) && Companies.enabled();
  },

  /** Runs fn with every file of the selected company in view (duplicate checks must see colleagues' rows). */
  wholeCompany(fn) {
    const before = UserFiles.reader_;
    UserFiles.reader_ = '';
    try { return fn(); } finally { UserFiles.reader_ = before; }
  },

  /** The files to read besides the main sheet: the selected company's (all companies when none is selected). */
  inScope_() {
    const company = Tenant.current_, reader = UserFiles.reader_;
    return Companies.memberships_().filter(function (m) {
      return m.spreadsheetId && (company === null || m.companyId === company) && (!reader || m.email === reader);
    });
  },

  /** A missing or unreadable file stops the request: carrying on would hide data and let duplicates in. */
  spreadsheet_(id) {
    if (!UserFiles.open_[id]) {
      try {
        UserFiles.open_[id] = SpreadsheetApp.openById(id);
      } catch (err) {
        const m = Companies.memberships_().filter(function (x) { return x.spreadsheetId === id; })[0];
        throw new Error('The Google Sheets file of ' + (m ? (m.userCode || m.email) : id) + ' could not be opened. Restore it from the Drive bin, or clear its spreadsheet_id in "' + CONFIG.SHEETS.MEMBERSHIPS + '". ' + err.message);
      }
    }
    return UserFiles.open_[id];
  },

  encode_(id, row) {
    let n = UserFiles.ids_.indexOf(id) + 1;
    if (!n) n = UserFiles.ids_.push(id);
    return n * ROW_SPAN + row;
  },

  /** { id: '' for the main sheet, row: the row number inside that file } */
  decode_(encoded) {
    const n = Math.floor(encoded / ROW_SPAN);
    if (n && !UserFiles.ids_[n - 1]) throw new Error('Unknown row ' + encoded + '.');
    return { id: n ? UserFiles.ids_[n - 1] : '', row: encoded % ROW_SPAN };
  },

  /* ------------------------- IDs ------------------------- */

  /** CREZTIO -> CRZ: the first letter and the next consonants. */
  codeFrom_(name, taken) {
    const letters = Util.str(name).toUpperCase().replace(/[^A-Z]/g, '');
    let code = (letters.charAt(0) + letters.slice(1).replace(/[AEIOU]/g, '') + letters.slice(1) + 'XXX').slice(0, 3) || 'CMP';
    const base = code;
    for (let n = 2; taken[code]; n++) code = base + n;
    return code;
  },

  /** Under the same lock as every change; inside a change (Companies.live_) it is already held and stays held. */
  lock_(fn) {
    if (Companies.live_) return fn();
    return DashboardAPI.withLock_(fn);
  },

  /** The user's ID in a company, giving every member of that company one if any is missing. '' for a non-member. */
  codeOf(companyId, email) {
    const e = Util.str(email).toLowerCase();
    const find = function () { return Companies.memberships_().filter(function (m) { return m.companyId === companyId && m.email === e; })[0]; };
    const member = find();
    if (!member) return '';
    if (member.userCode) return member.userCode;
    UserFiles.lock_(function () { UserFiles.assignCodes_(companyId); });
    return (find() || {}).userCode || '';
  },

  /** Codes are stored once: they survive renames and are never given out again. */
  assignCodes_(companyId) {
    const S = CONFIG.SHEETS;
    SheetsManager.addMissingColumns(S.COMPANIES);
    SheetsManager.addMissingColumns(S.MEMBERSHIPS);
    const companies = SheetsManager.readObjects(S.COMPANIES);
    const company = companies.filter(function (r) { return Util.str(r.company_id) === companyId; })[0];
    if (!company) return;
    let prefix = Util.str(company.company_code);
    if (!prefix) {
      const taken = {};
      companies.forEach(function (r) { if (r.company_code) taken[Util.str(r.company_code)] = true; });
      prefix = UserFiles.codeFrom_(company.company_name, taken);
      SheetsManager.updateRow(S.COMPANIES, company._row, { company_code: prefix });
    }
    const members = SheetsManager.readObjects(S.MEMBERSHIPS).filter(function (r) { return Util.str(r.company_id) === companyId; });
    let last = members.reduce(function (max, r) { return Math.max(max, Number(Util.str(r.user_code).split('-').pop()) || 0); }, 0);
    members.forEach(function (r) {
      if (Util.str(r.user_code)) return;
      SheetsManager.updateRow(S.MEMBERSHIPS, r._row, { user_code: prefix + '-' + ('00' + (++last)).slice(-Math.max(3, String(last).length)) });
    });
    Companies.invalidate_();
  },

  /* ------------------------- files ------------------------- */

  /** The file a row is written to ('' = the main sheet). Creates the owner's file the first time. */
  fileFor_(companyId, email) {
    const e = Util.str(email).toLowerCase();
    if (!companyId || !e) return '';
    const member = Companies.memberships_().filter(function (m) { return m.companyId === companyId && m.email === e; })[0];
    if (!member) return '';
    return member.spreadsheetId || UserFiles.create_(companyId, e);
  },

  create_(companyId, email) {
    return UserFiles.lock_(function () {
      UserFiles.assignCodes_(companyId);
      const S = CONFIG.SHEETS;
      // read the row itself, not the shared cache: someone else may just have made the file
      const row = SheetsManager.readObjects(S.MEMBERSHIPS).filter(function (r) { return Util.str(r.company_id) === companyId && Util.str(r.user_email).toLowerCase() === email; })[0];
      if (!row) return '';
      if (Util.str(row.spreadsheet_id)) { Companies.invalidate_(); return Util.str(row.spreadsheet_id); }
      const company = Companies.rows_(S.COMPANIES).filter(function (r) { return Util.str(r.company_id) === companyId; })[0] || {};
      const person = Users.table_().filter(function (r) { return r.email === email; })[0] || {};
      const ss = SpreadsheetApp.create(Util.str(row.user_code) + ' ' + (person.name || email) + ' - ' + (Util.str(company.display_name) || Util.str(company.company_name)));
      UserFiles.layout_(ss);
      const id = ss.getId();
      UserFiles.open_[id] = ss;
      SheetsManager.updateRow(S.MEMBERSHIPS, row._row, { spreadsheet_id: id });
      if (SpreadsheetApp.flush) SpreadsheetApp.flush();
      Companies.invalidate_();
      return id;
    });
  },

  /** The stored tabs, and two that only show part of them (they fill themselves). */
  layout_(ss) {
    const S = CONFIG.SHEETS;
    ss.setSpreadsheetTimeZone(CONFIG.TIMEZONE);
    [S.LEADS, S.REVIEW, S.INDEX].forEach(function (name) { SheetsManager.ensureSheet_(ss, name, CONFIG.SCHEMAS[name]); });
    const view = function (title, source, column, value) { UserFiles.view_(ss, title, source, column, value); };
    view('Converted Leads', S.LEADS, 'lead_status', 'CONVERTED');
    view('With Websites', S.INDEX, 'website_status', CONFIG.WEBSITE_STATUS.FOUND);
    const blank = ss.getSheetByName('Sheet1');
    if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);
  },

  /** A tab that shows the rows of another one whose column equals the value. */
  view_(ss, title, source, column, value) {
      const columns = CONFIG.SCHEMAS[source].columns;
      const letter = function (i) { return (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26)); };
      const from = "'" + source + "'!";
      const key = letter(columns.indexOf(column));
      const sheet = ss.getSheetByName(title) || ss.insertSheet(title);
      SheetsManager.ensureColumns_(sheet, columns.length);
      sheet.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight('bold');
      sheet.setFrozenRows(1);
      sheet.getRange(2, 1).setFormula('=IFERROR(FILTER(' + from + 'A2:' + letter(columns.length - 1) + ', ' + from + key + '2:' + key + '="' + value + '"), "")');
  },
};
