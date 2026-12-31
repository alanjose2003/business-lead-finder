/**
 * SheetsManager.js
 * ---------------------------------------------------------------
 * All reading and writing of the Google Sheet goes through here.
 *  - Creates the 4 sheets and their headers (setupSpreadsheet)
 *  - Reads rows as objects keyed by header name
 *  - Appends many rows in one batch call
 *  - Keeps phone numbers, IDs and names as plain text, so "+91…" and
 *    leading zeros survive and text from outside sources is never run
 *    as a formula
 */

// Per-execution cache (reset automatically on every new run)
let SHEETS_CACHE_ = { ss: null, headers: {} };

/**
 * One short lock for everything shared between runs and dashboard changes (rows, headers, counters,
 * run slots). Searches of different users run at the same time, so it is held only while writing,
 * never while waiting for Google, OpenStreetMap or a website. Re-entrant: an inner call keeps the outer hold.
 */
const WriteLock = {
  depth_: 0,

  run(fn, waitMs) {
    if (WriteLock.depth_) return fn();
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(waitMs || 60000)) throw apiError_('BUSY', 'The sheet is busy. Please try again in a moment.');
    WriteLock.depth_ = 1;
    try {
      if (SpreadsheetApp.flush) SpreadsheetApp.flush();     // and this one must not work on rows it read before
      return fn();
    } finally {
      try {
        if (SpreadsheetApp.flush) SpreadsheetApp.flush();   // the next holder must see these rows
      } finally {
        WriteLock.depth_ = 0;
        lock.releaseLock();
      }
    }
  },
};

const SheetsManager = {
  /** Set only while a read-only parent action runs (DashboardAPI.handle): each sheet is then read once, not once per company. */
  memo_: null,

  /* ------------------------- access ------------------------- */

  getSpreadsheet() {
    if (SHEETS_CACHE_.ss) return SHEETS_CACHE_.ss;
    const id = PropertiesService.getScriptProperties().getProperty(CONFIG.PROPS.SPREADSHEET_ID);
    const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw new Error('Spreadsheet not found. Open Apps Script from the spreadsheet ' +
        '(Extensions → Apps Script) and run setup() first.');
    }
    SHEETS_CACHE_.ss = ss;
    return ss;
  },

  /** fileId: a user's own file (UserFiles.js); left out for the main spreadsheet. */
  getSheet(name, fileId) {
    const sheet = (fileId ? UserFiles.spreadsheet_(fileId) : SheetsManager.getSpreadsheet()).getSheetByName(name);
    if (!sheet) throw new Error('Sheet "' + name + '" not found. Run setup() to create it.');
    return sheet;
  },

  getSchema(name) {
    const schema = CONFIG.SCHEMAS[name];
    if (!schema) throw new Error('No schema defined for sheet "' + name + '".');
    return schema;
  },

  /** Header names from row 1 (cached for this execution). */
  getHeaders(name, fileId) {
    const key = SheetsManager.key_(name, fileId);
    if (SHEETS_CACHE_.headers[key]) return SHEETS_CACHE_.headers[key];
    const sheet = SheetsManager.getSheet(name, fileId);
    const lastCol = sheet.getLastColumn();
    if (lastCol === 0) throw new Error('Sheet "' + name + '" has no header row. Run setup().');
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0]
      .map(function (h) { return String(h).trim(); });
    SHEETS_CACHE_.headers[key] = headers;
    return headers;
  },

  key_(name, fileId) { return fileId ? fileId + '|' + name : name; },

  /* ------------------------- setup ------------------------- */

  /** Creates or repairs all sheets. Never deletes data. Returns a report. */
  setupSpreadsheet() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw new Error('setup() must be run from the Apps Script project attached to the ' +
        'spreadsheet (open it with Extensions → Apps Script).');
    }
    if (ss.getSpreadsheetTimeZone() !== CONFIG.TIMEZONE) ss.setSpreadsheetTimeZone(CONFIG.TIMEZONE);
    if (ss.getName() !== CONFIG.SPREADSHEET_NAME) ss.rename(CONFIG.SPREADSHEET_NAME);
    PropertiesService.getScriptProperties().setProperty(CONFIG.PROPS.SPREADSHEET_ID, ss.getId());
    SHEETS_CACHE_ = { ss: ss, headers: {} };

    const report = [];
    Object.keys(CONFIG.SCHEMAS).forEach(function (name) {
      report.push(SheetsManager.ensureSheet_(ss, name, CONFIG.SCHEMAS[name]));
    });

    // New spreadsheets start with an empty "Sheet1": remove it if it is still empty
    const defaultSheet = ss.getSheetByName('Sheet1');
    if (defaultSheet && defaultSheet.getLastRow() === 0 && defaultSheet.getLastColumn() === 0 &&
        ss.getSheets().length > 1) {
      ss.deleteSheet(defaultSheet);
      report.push('Removed empty "Sheet1"');
    }
    return report;
  },

  ensureSheet_(ss, name, schema) {
    let sheet = ss.getSheetByName(name);
    let action;
    if (!sheet) {
      sheet = ss.insertSheet(name);
      action = 'created';
    }

    const expected = schema.columns;
    const lastCol = sheet.getLastColumn();
    if (lastCol === 0) {
      SheetsManager.ensureColumns_(sheet, expected.length);
      sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
      action = action || 'headers written';
    } else {
      const current = sheet.getRange(1, 1, 1, lastCol).getValues()[0]
        .map(function (h) { return String(h).trim(); });
      const missing = expected.filter(function (h) { return current.indexOf(h) === -1; });
      if (missing.length) {
        // Add new columns at the end. Existing data is never moved.
        SheetsManager.ensureColumns_(sheet, lastCol + missing.length);
        sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
        action = 'added columns: ' + missing.join(', ');
      } else {
        action = action || 'already up to date';
      }
    }

    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      .map(function (h) { return String(h).trim(); });
    const main = SHEETS_CACHE_.ss;
    SHEETS_CACHE_.headers[SheetsManager.key_(name, main && ss.getId() === main.getId() ? '' : ss.getId())] = headers;

    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold').setBackground('#1f3b57').setFontColor('#ffffff');
    SheetsManager.ensureRows_(sheet, 2);
    SheetsManager.applyColumnFormats_(sheet, schema, headers, 2, sheet.getMaxRows() - 1);
    if (schema.hidden && !sheet.isSheetHidden()) sheet.hideSheet();

    return name + ': ' + action + (schema.hidden ? ' (hidden)' : '');
  },

  /** Adds header cells for schema columns the sheet does not have yet (cheap, no formatting). */
  addMissingColumns(name, fileId) {
    const known = SheetsManager.getHeaders(name, fileId);
    if (SheetsManager.getSchema(name).columns.every(function (h) { return known.indexOf(h) !== -1; })) return [];
    return WriteLock.run(function () { return SheetsManager.addColumns_(name, fileId); });
  },

  addColumns_(name, fileId) {
    delete SHEETS_CACHE_.headers[SheetsManager.key_(name, fileId)];   // another run may have just added them
    const headers = SheetsManager.getHeaders(name, fileId);
    const missing = SheetsManager.getSchema(name).columns.filter(function (h) { return headers.indexOf(h) === -1; });
    if (!missing.length) return [];
    const sheet = SheetsManager.getSheet(name, fileId);
    SheetsManager.ensureColumns_(sheet, headers.length + missing.length);
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    SHEETS_CACHE_.headers[SheetsManager.key_(name, fileId)] = headers.concat(missing);
    // A user's file made earlier: its With Websites tab is widened to show the new columns too.
    if (fileId && name === CONFIG.SHEETS.INDEX) {
      UserFiles.view_(UserFiles.spreadsheet_(fileId), 'With Websites', name, 'website_status', CONFIG.WEBSITE_STATUS.FOUND);
    }
    return missing;
  },

  /* ------------------------- read ------------------------- */

  /** All non-empty rows as objects: { _row: 2, business_id: '...', ... } */
  readObjects(name) {
    const rows = SheetsManager.readAll_(name);
    // Multi-company: while a company is selected (Tenant.current_) the other companies' rows, and rows with no company, do not exist.
    if (Tenant.applies_(name)) return rows.filter(function (r) { return Util.str(r.company_id) === Tenant.current_; });
    return rows;
  },

  readAll_(name) {
    let rows = SheetsManager.readOne_(name, '');
    if (!UserFiles.routes_(name)) return rows;
    UserFiles.inScope_().forEach(function (m) {
      rows = rows.concat(SheetsManager.readOne_(name, m.spreadsheetId).map(function (r) {
        return Object.assign({}, r, { _row: UserFiles.encode_(m.spreadsheetId, r._row) });
      }));
    });
    return rows;
  },

  /** One sheet of one file, with its own row numbers. */
  readOne_(name, fileId) {
    const memo = SheetsManager.memo_, key = SheetsManager.key_(name, fileId);
    if (memo && memo[key]) return memo[key].slice();
    const sheet = SheetsManager.getSheet(name, fileId);
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return [];

    // The header row comes with the data: one call instead of two.
    const values = sheet.getRange(1, 1, lastRow, sheet.getLastColumn()).getValues();
    const headers = values.shift().map(function (h) { return String(h).trim(); });
    SHEETS_CACHE_.headers[key] = headers;
    const out = [];
    values.forEach(function (row, i) {
      const isBlank = row.every(function (v) { return v === '' || v === null; });
      if (isBlank) return;
      const obj = { _row: i + 2 };
      headers.forEach(function (h, c) { if (h) obj[h] = row[c]; });
      out.push(obj);
    });
    if (memo) { memo[key] = out; return out.slice(); }
    return out;
  },

  /** Every value in one column (useful for duplicate checks). */
  getColumnValues(name, column) {
    if (Tenant.applies_(name) || UserFiles.routes_(name)) return SheetsManager.readObjects(name).map(function (r) { return r[column]; });
    const sheet = SheetsManager.getSheet(name);
    const idx = SheetsManager.columnIndex_(name, column);
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return [];
    return sheet.getRange(2, idx + 1, lastRow - 1, 1).getValues()
      .map(function (r) { return r[0]; });
  },

  /** Row number of the first row whose column equals the value, or -1. */
  findRowNumber(name, column, value) {
    const target = Util.str(value);
    if (Tenant.applies_(name) || UserFiles.routes_(name)) {
      const hit = SheetsManager.readObjects(name).filter(function (r) { return Util.str(r[column]) === target; })[0];
      return hit ? hit._row : -1;
    }
    const values = SheetsManager.getColumnValues(name, column);
    for (let i = 0; i < values.length; i++) {
      if (Util.str(values[i]) === target) return i + 2;
    }
    return -1;
  },

  /* ------------------------- write ------------------------- */

  /** Appends many objects in one batch. Unknown keys are ignored. Returns count. */
  appendObjects(name, objects) {
    if (!objects || objects.length === 0) return 0;
    return WriteLock.run(function () { return SheetsManager.append_(name, objects); });
  },

  append_(name, objects) {
    const headers = SheetsManager.getHeaders(name);

    // Multi-company: every new row of a company sheet carries the selected company.
    const stamp = Tenant.applies_(name) && headers.indexOf('company_id') !== -1 ? Tenant.current_ : '';
    if (Tenant.applies_(name) && headers.indexOf('company_id') === -1) throw new Error('Column "company_id" is missing in "' + name + '".');
    if (stamp === NO_COMPANY) throw new Error('No company is selected, nothing was written.');
    const ready = objects.map(function (rawObj) {
      return Tenant.anonymize_(name, stamp && !Util.str(rawObj.company_id) ? Object.assign({}, rawObj, { company_id: stamp }) : rawObj, headers);
    });
    if (!UserFiles.routes_(name)) return SheetsManager.writeRows_(name, '', ready);

    // each row goes to its owner's file
    const files = {};
    ready.forEach(function (obj) {
      const id = UserFiles.fileFor_(Util.str(obj.company_id), obj.owner_email);
      (files[id] = files[id] || []).push(obj);
    });
    Object.keys(files).forEach(function (id) { SheetsManager.writeRows_(name, id, files[id]); });
    return ready.length;
  },

  writeRows_(name, fileId, objects) {
    if (SheetsManager.memo_) delete SheetsManager.memo_[SheetsManager.key_(name, fileId)];
    if (fileId) SheetsManager.addMissingColumns(name, fileId); // a file made before a column was added
    const sheet = SheetsManager.getSheet(name, fileId);
    const schema = SheetsManager.getSchema(name);
    const headers = SheetsManager.getHeaders(name, fileId);
    const rows = objects.map(function (obj) {
      return headers.map(function (h) { return SheetsManager.toCell_(obj[h]); });
    });

    const startRow = sheet.getLastRow() + 1;
    SheetsManager.ensureRows_(sheet, startRow + rows.length - 1);
    SheetsManager.applyColumnFormats_(sheet, schema, headers, startRow, rows.length);
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
    return rows.length;
  },

  /** Updates named fields of one row, using one read and one write. */
  updateRow(name, rowNumber, fields) {
    WriteLock.run(function () { SheetsManager.update_(name, rowNumber, fields); });
  },

  update_(name, rowNumber, fields) {
    const at = UserFiles.decode_(rowNumber);
    if (SheetsManager.memo_) delete SheetsManager.memo_[SheetsManager.key_(name, at.id)];
    const sheet = SheetsManager.getSheet(name, at.id);
    const headers = SheetsManager.getHeaders(name, at.id);
    const range = sheet.getRange(at.row, 1, 1, headers.length);
    // Every cell goes back through toCell_, so text like "=..." stays text
    const row = range.getValues()[0].map(function (v) { return SheetsManager.toCell_(v); });
    const safe = Tenant.anonymize_(name, fields, headers);
    Object.keys(safe).forEach(function (key) {
      const idx = headers.indexOf(key);
      if (idx === -1) throw new Error('Column "' + key + '" not found in sheet "' + name + '".');
      row[idx] = SheetsManager.toCell_(safe[key]);
    });
    range.setValues([row]);
  },

  /** Finds a row by key, then updates it. Returns true if found. */
  updateRowByKey(name, keyColumn, keyValue, fields) {
    // Found and written under one lock: the row cannot move in between.
    return WriteLock.run(function () {
      const rowNumber = SheetsManager.findRowNumber(name, keyColumn, keyValue);
      if (rowNumber === -1) return false;
      SheetsManager.updateRow(name, rowNumber, fields);
      return true;
    });
  },

  deleteRow(name, rowNumber) {
    const at = UserFiles.decode_(rowNumber);
    if (SheetsManager.memo_) delete SheetsManager.memo_[SheetsManager.key_(name, at.id)];
    WriteLock.run(function () { SheetsManager.getSheet(name, at.id).deleteRow(at.row); });
  },

  /** Many rows at once: bottom-up, in blocks of neighbouring rows, so the other row numbers stay valid. */
  deleteRows(name, rowNumbers) {
    WriteLock.run(function () { SheetsManager.deleteBlocks_(name, rowNumbers); });
  },

  deleteBlocks_(name, rowNumbers) {
    const sorted = rowNumbers.slice().sort(function (a, b) { return b - a; });
    let i = 0;
    while (i < sorted.length) {
      let j = i;
      while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] - 1) j++;
      const at = UserFiles.decode_(sorted[j]);
      if (SheetsManager.memo_) delete SheetsManager.memo_[SheetsManager.key_(name, at.id)];
      SheetsManager.getSheet(name, at.id).deleteRows(at.row, j - i + 1);
      i = j + 1;
    }
  },

  /* ------------------------- internals ------------------------- */

  columnIndex_(name, column) {
    const idx = SheetsManager.getHeaders(name).indexOf(column);
    if (idx === -1) throw new Error('Column "' + column + '" not found in sheet "' + name + '".');
    return idx;
  },

  toCell_(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return isNaN(value.getTime()) ? '' : value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    let s = String(value);
    if (s.length > 49000) s = s.slice(0, 49000); // a cell holds at most 50,000 chars
    // Sheets runs any text starting with "=" as a formula, even in plain-text cells.
    // A leading apostrophe forces plain text; Sheets hides it and does not return it.
    if (s.charAt(0) === '=') s = "'" + s;
    return s;
  },

  formatFor_(schema, header) {
    if (schema.dateColumns.indexOf(header) !== -1) return CONFIG.SHEET_DATE_FORMAT;
    if (schema.numberColumns.indexOf(header) !== -1) return '0';
    return '@'; // plain text: keeps +91, leading zeros, and stops formulas
  },

  /** Sets number formats and dropdowns for a block of rows. */
  applyColumnFormats_(sheet, schema, headers, startRow, numRows) {
    if (numRows <= 0) return;
    const formatRow = headers.map(function (h) { return SheetsManager.formatFor_(schema, h); });
    const grid = [];
    for (let i = 0; i < numRows; i++) grid.push(formatRow);
    sheet.getRange(startRow, 1, numRows, headers.length).setNumberFormats(grid);

    Object.keys(schema.listColumns || {}).forEach(function (column) {
      const idx = headers.indexOf(column);
      if (idx === -1) return;
      const rule = SpreadsheetApp.newDataValidation()
        .requireValueInList(schema.listColumns[column], true)
        .setAllowInvalid(true)
        .build();
      sheet.getRange(startRow, idx + 1, numRows, 1).setDataValidation(rule);
    });
  },

  ensureRows_(sheet, neededRows) {
    const max = sheet.getMaxRows();
    if (max < neededRows) sheet.insertRowsAfter(max, neededRows - max);
  },

  ensureColumns_(sheet, neededColumns) {
    const max = sheet.getMaxColumns();
    if (max < neededColumns) sheet.insertColumnsAfter(max, neededColumns - max);
  },
};
