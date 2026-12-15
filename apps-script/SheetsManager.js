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

const SheetsManager = {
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

  getSheet(name) {
    const sheet = SheetsManager.getSpreadsheet().getSheetByName(name);
    if (!sheet) throw new Error('Sheet "' + name + '" not found. Run setup() to create it.');
    return sheet;
  },

  getSchema(name) {
    const schema = CONFIG.SCHEMAS[name];
    if (!schema) throw new Error('No schema defined for sheet "' + name + '".');
    return schema;
  },

  /** Header names from row 1 (cached for this execution). */
  getHeaders(name) {
    if (SHEETS_CACHE_.headers[name]) return SHEETS_CACHE_.headers[name];
    const sheet = SheetsManager.getSheet(name);
    const lastCol = sheet.getLastColumn();
    if (lastCol === 0) throw new Error('Sheet "' + name + '" has no header row. Run setup().');
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0]
      .map(function (h) { return String(h).trim(); });
    SHEETS_CACHE_.headers[name] = headers;
    return headers;
  },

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
    SHEETS_CACHE_.headers[name] = headers;

    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold').setBackground('#1f3b57').setFontColor('#ffffff');
    SheetsManager.ensureRows_(sheet, 2);
    SheetsManager.applyColumnFormats_(sheet, schema, headers, 2, sheet.getMaxRows() - 1);
    if (schema.hidden && !sheet.isSheetHidden()) sheet.hideSheet();

    return name + ': ' + action + (schema.hidden ? ' (hidden)' : '');
  },

  /** Adds header cells for schema columns the sheet does not have yet (cheap, no formatting). */
  addMissingColumns(name) {
    const headers = SheetsManager.getHeaders(name);
    const missing = SheetsManager.getSchema(name).columns.filter(function (h) { return headers.indexOf(h) === -1; });
    if (!missing.length) return [];
    const sheet = SheetsManager.getSheet(name);
    SheetsManager.ensureColumns_(sheet, headers.length + missing.length);
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    SHEETS_CACHE_.headers[name] = headers.concat(missing);
    return missing;
  },

  /* ------------------------- read ------------------------- */

  /** All non-empty rows as objects: { _row: 2, business_id: '...', ... } */
  readObjects(name) {
    const sheet = SheetsManager.getSheet(name);
    const headers = SheetsManager.getHeaders(name);
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return [];

    const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    const out = [];
    values.forEach(function (row, i) {
      const isBlank = row.every(function (v) { return v === '' || v === null; });
      if (isBlank) return;
      const obj = { _row: i + 2 };
      headers.forEach(function (h, c) { if (h) obj[h] = row[c]; });
      out.push(obj);
    });
    return out;
  },

  /** Every value in one column (useful for duplicate checks). */
  getColumnValues(name, column) {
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
    const sheet = SheetsManager.getSheet(name);
    const schema = SheetsManager.getSchema(name);
    const headers = SheetsManager.getHeaders(name);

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
    const sheet = SheetsManager.getSheet(name);
    const headers = SheetsManager.getHeaders(name);
    const range = sheet.getRange(rowNumber, 1, 1, headers.length);
    // Every cell goes back through toCell_, so text like "=..." stays text
    const row = range.getValues()[0].map(function (v) { return SheetsManager.toCell_(v); });
    Object.keys(fields).forEach(function (key) {
      const idx = headers.indexOf(key);
      if (idx === -1) throw new Error('Column "' + key + '" not found in sheet "' + name + '".');
      row[idx] = SheetsManager.toCell_(fields[key]);
    });
    range.setValues([row]);
  },

  /** Finds a row by key, then updates it. Returns true if found. */
  updateRowByKey(name, keyColumn, keyValue, fields) {
    const rowNumber = SheetsManager.findRowNumber(name, keyColumn, keyValue);
    if (rowNumber === -1) return false;
    SheetsManager.updateRow(name, rowNumber, fields);
    return true;
  },

  deleteRow(name, rowNumber) {
    SheetsManager.getSheet(name).deleteRow(rowNumber);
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
