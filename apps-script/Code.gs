/**
 * QA's Daily Helper - Google Apps Script endpoint (v2.1.0)
 * ---------------------------------------------------------------
 * Deploy as: Web app | Execute as: Me | Who has access: Anyone
 *
 * Used by:
 *   - Bug Sheet Filler  -> action "submit"     (one row into the Bug sheet)
 *   - Test Case tab     -> action "submitRows" (many rows into the Test Case sheet)
 *   - Settings          -> action "test"
 *   - Evaluation        -> action "read"       (READ-ONLY: returns the rows of one worksheet tab)
 *
 * SECURITY MODEL (unchanged from v1)
 * The URL is reachable by anyone, so it is NOT the security mechanism.
 * Every request must carry a Google OAuth access token. This script asks
 * Google (tokeninfo) who the token belongs to and rejects the request unless:
 *   1. the token was issued to YOUR extension's OAuth client (OAUTH_CLIENT_ID),
 *   2. the token carries a verified email, and
 *   3. that email equals ALLOWED_EMAIL.
 * Both values are stored in Script Properties (Project Settings), never in code.
 *
 * DATA SAFETY
 *   - Rows are only ever APPENDED after the last used row; existing rows are never changed.
 *   - Existing header cells are never edited. Missing headers can be ADDED at the end of the
 *     header row (only when the request asks for createMissingColumns).
 *   - A submissionId makes retries safe: the same id is written only once (6-hour memory).
 *   - If a write fails part-way, the cells written by this request are cleared again.
 */

var SCRIPT_VERSION = '2.1.0';
var READ_MAX_ROWS = 2000;
var READ_MAX_COLS = 40;

// Default headers for old (v1) clients that do not send a header list.
var DEFAULT_BUG_HEADERS = [
  'Bug ID', 'Reported Date', 'Module', 'Screen', 'Application Type',
  'Bug Title', 'Bug Description', 'Assigned To', 'Steps to Reproduce',
  'Expected Result', 'Actual Result', 'Priority', 'Severity', 'Bug Status', 'Comments'
];

var HEADER_ROW = 1;          // headers are read from this row
var MAX_CELL_LENGTH = 49000; // Google Sheets limit is 50,000 characters per cell
var MAX_ROWS = 500;          // per submitRows request
var MAX_COLUMNS = 60;

/* ========================= entry points ========================= */

function doGet() {
  return json_({ ok: true, scriptVersion: SCRIPT_VERSION, message: "QA's Daily Helper endpoint is running. Requests must be POSTed with a valid Google token." });
}

function doPost(e) {
  try {
    var req = parseRequest_(e);
    var user = verifyToken_(req.token);
    if (req.action === 'test') return json_(handleTest_(req, user));
    if (req.action === 'read') return json_(handleRead_(req, user));
    if (req.action === 'submit') return json_(handleWrite_(req, [req.data], 'submit'));
    if (req.action === 'submitRows') return json_(handleWrite_(req, req.rows, 'submitRows'));
    throw err_('BAD_REQUEST', 'Unknown action.');
  } catch (ex) {
    return json_(toErrorResponse_(ex));
  }
}

/* ========================= request + auth ========================= */

function parseRequest_(e) {
  if (!e || !e.postData || !e.postData.contents) throw err_('BAD_REQUEST', 'Empty request.');
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (x) {
    throw err_('BAD_REQUEST', 'Request body is not valid JSON.');
  }
  if (!req || typeof req !== 'object') throw err_('BAD_REQUEST', 'Request body must be a JSON object.');
  return req;
}

function verifyToken_(token) {
  if (!token || typeof token !== 'string') throw err_('AUTH_FAILED', 'Missing Google access token.');

  var props = PropertiesService.getScriptProperties();
  var allowed = String(props.getProperty('ALLOWED_EMAIL') || '').trim().toLowerCase();
  var clientId = String(props.getProperty('OAUTH_CLIENT_ID') || '').trim();
  if (!allowed || !clientId) {
    throw err_('SERVER_NOT_CONFIGURED', 'The Apps Script Script Properties ALLOWED_EMAIL and OAUTH_CLIENT_ID are not set. See README step "Apps Script setup".');
  }

  var resp = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true }
  );
  if (resp.getResponseCode() !== 200) {
    throw err_('AUTH_FAILED', 'Google rejected the access token (it may have expired).');
  }
  var info;
  try {
    info = JSON.parse(resp.getContentText());
  } catch (x) {
    throw err_('AUTH_FAILED', 'Could not read the Google token information.');
  }

  if (info.aud !== clientId) {
    throw err_('AUTH_FAILED', 'The token was not issued to this extension\'s OAuth client. Check OAUTH_CLIENT_ID in Script Properties and the client ID in manifest.json.');
  }
  if (!info.email || String(info.email_verified) !== 'true') {
    throw err_('AUTH_FAILED', 'The token has no verified email address (the userinfo.email scope is missing).');
  }
  if (String(info.email).toLowerCase() !== allowed) {
    throw err_('UNAUTHORIZED', 'Unauthorized account: ' + info.email + ' is not allowed to use this endpoint.');
  }
  return { email: String(info.email) };
}

/* ========================= spreadsheet helpers ========================= */

function openTarget_(sheetUrl) {
  var m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(String(sheetUrl || ''));
  if (!m) throw err_('INVALID_SHEET_URL', 'The Google Sheet URL is invalid.');

  var ss;
  try {
    ss = SpreadsheetApp.openById(m[1]);
  } catch (x) {
    throw err_('SPREADSHEET_NOT_FOUND', 'Could not open the spreadsheet. Check the URL and make sure the account that owns this Apps Script can edit the sheet.');
  }

  var g = /[#&?]gid=(\d+)/.exec(String(sheetUrl));
  var sheet = null;
  if (g) {
    var gid = Number(g[1]);
    var sheets = ss.getSheets();
    for (var i = 0; i < sheets.length; i++) {
      if (sheets[i].getSheetId() === gid) { sheet = sheets[i]; break; }
    }
    if (!sheet) throw err_('WORKSHEET_NOT_FOUND', 'The worksheet with gid=' + gid + ' was not found in this spreadsheet.');
  } else {
    sheet = ss.getSheets()[0];
  }
  return { ss: ss, sheet: sheet };
}

function normalize_(s) {
  return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
}

function colLetter_(n) {
  var s = '';
  while (n > 0) {
    var r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Reads the header row. Returns {headers:[display values], lastCol}. Empty sheet -> []. */
function readHeaders_(sheet) {
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) return { headers: [], lastCol: 0 };
  return { headers: sheet.getRange(HEADER_ROW, 1, 1, lastCol).getDisplayValues()[0], lastCol: lastCol };
}

/** Finds each wanted label's column (case-insensitive, whitespace-trimmed). */
function mapHeaders_(headerRow, labels) {
  var normHeaders = headerRow.map(normalize_);
  var mapping = {};
  var missing = [];
  var duplicates = [];
  labels.forEach(function (label) {
    var key = normalize_(label);
    var cols = [];
    normHeaders.forEach(function (h, i) { if (h === key) cols.push(i + 1); });
    if (cols.length === 0) missing.push(label);
    else if (cols.length > 1) duplicates.push({ label: label, columns: cols.map(colLetter_) });
    else mapping[label] = cols[0];
  });
  return { mapping: mapping, missing: missing, duplicates: duplicates };
}

function cleanLabels_(list) {
  var out = [];
  var seen = {};
  (Array.isArray(list) ? list : []).forEach(function (l) {
    var s = String(l === null || l === undefined ? '' : l).replace(/\s+/g, ' ').trim();
    var k = s.toLowerCase();
    if (s && s.length <= 100 && !/^[=+\-@]/.test(s) && !seen[k]) { seen[k] = true; out.push(s); }
  });
  return out;
}

/* ========================= actions ========================= */

function handleTest_(req, user) {
  var t = openTarget_(req.sheetUrl);
  var labels = cleanLabels_(req.headers);
  if (!labels.length) labels = DEFAULT_BUG_HEADERS;
  var hm = mapHeaders_(readHeaders_(t.sheet).headers, labels);
  return {
    ok: true,
    scriptVersion: SCRIPT_VERSION,
    email: user.email,
    spreadsheetName: t.ss.getName(),
    sheetName: t.sheet.getName(),
    gid: t.sheet.getSheetId(),
    headerCheck: { checked: labels.length, missing: hm.missing, duplicates: hm.duplicates }
  };
}

/**
 * READ-ONLY. Returns the display values of the linked worksheet tab (gid): row 1 as headers,
 * then every non-empty data row (max READ_MAX_ROWS rows x READ_MAX_COLS columns). Nothing is written.
 */
function handleRead_(req, user) {
  var t = openTarget_(req.sheetUrl);
  var lastRow = t.sheet.getLastRow();
  var lastCol = Math.min(t.sheet.getLastColumn(), READ_MAX_COLS);
  var base = { ok: true, scriptVersion: SCRIPT_VERSION, email: user.email, spreadsheetName: t.ss.getName(), sheetName: t.sheet.getName(), gid: t.sheet.getSheetId() };
  if (lastRow < 1 || lastCol < 1) { base.headers = []; base.rows = []; base.truncated = false; return base; }
  var n = Math.min(lastRow, READ_MAX_ROWS + 1);
  var values = t.sheet.getRange(1, 1, n, lastCol).getDisplayValues();
  base.headers = values[0].map(function (v) { return String(v).trim(); });
  base.rows = values.slice(1).filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  base.truncated = lastRow > READ_MAX_ROWS + 1;
  return base;
}

/**
 * Appends rows. rows: array of {header: value}. Request options:
 *   headers: ordered list of headers the client works with (defines new-column order)
 *   createMissingColumns: true -> add missing headers at the end of the header row
 *   submissionId: idempotency key
 */
function handleWrite_(req, rows, action) {
  if (!Array.isArray(rows) || !rows.length) throw err_('BAD_REQUEST', 'No data was sent.');
  if (rows.length > MAX_ROWS) throw err_('TOO_MANY_ROWS', 'Submission failed: at most ' + MAX_ROWS + ' rows can be written at once.');

  var labels = cleanLabels_(req.headers);
  if (!labels.length) {
    // v1 clients: labels from the data keys, falling back to the default bug headers.
    labels = action === 'submit' ? DEFAULT_BUG_HEADERS.slice() : [];
    rows.forEach(function (r) { Object.keys(r || {}).forEach(function (k) { if (labels.indexOf(k) === -1) labels.push(k); }); });
    labels = cleanLabels_(labels);
  }
  if (labels.length > MAX_COLUMNS) throw err_('TOO_MANY_COLUMNS', 'Submission failed: at most ' + MAX_COLUMNS + ' columns are supported.');

  // Validate and normalise the payload before touching the sheet.
  var values = rows.map(function (r, i) {
    if (!r || typeof r !== 'object') throw err_('BAD_REQUEST', 'Row ' + (i + 1) + ' is not an object.');
    var out = {};
    labels.forEach(function (label) {
      var v = r[label];
      v = (v === null || v === undefined) ? '' : String(v);
      if (v.length > MAX_CELL_LENGTH) {
        throw err_('VALUE_TOO_LONG', 'Submission failed: "' + label + '"' + (rows.length > 1 ? ' in row ' + (i + 1) : '') + ' is too long (' + v.length + ' characters; the limit is ' + MAX_CELL_LENGTH + ').');
      }
      out[label] = v;
    });
    if (out['Reported Date'] && !/^\d{4}-\d{2}-\d{2}$/.test(out['Reported Date'])) {
      throw err_('INVALID_DATE', 'Submission failed: Reported Date must be in YYYY-MM-DD format.');
    }
    return out;
  });
  var used = labels.filter(function (l) { return values.some(function (r) { return r[l].trim() !== ''; }); });
  if (!used.length) throw err_('EMPTY', 'Submission failed: every value is empty.');

  var cache = CacheService.getScriptCache();
  var idKey = req.submissionId ? 'sub_' + String(req.submissionId).replace(/[^a-zA-Z0-9]/g, '').slice(0, 64) : null;

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
  } catch (x) {
    throw err_('BUSY', 'Submission failed: the sheet is busy with another submission. Please try again.');
  }

  try {
    if (idKey) {
      var prior = cache.get(idKey);
      if (prior) {
        var p = JSON.parse(prior);
        p.duplicate = true;
        return p;
      }
    }

    var t = openTarget_(req.sheetUrl);
    var sheet = t.sheet;
    var hr = readHeaders_(sheet);
    var hm = mapHeaders_(hr.headers, labels);

    if (hm.duplicates.length) {
      var d = hm.duplicates[0];
      throw err_('DUPLICATE_HEADERS', 'Submission failed: The \'' + d.label + '\' column appears more than once (columns ' + d.columns.join(', ') + '). Remove or rename the duplicates.');
    }

    var missingUsed = hm.missing.filter(function (l) { return used.indexOf(l) !== -1; });
    var created = [];
    if (missingUsed.length) {
      if (!req.createMissingColumns) {
        var msg = 'Submission failed: The \'' + missingUsed[0] + '\' column was not found in the Google Sheet. Please verify the column headers.';
        if (missingUsed.length > 1) msg += ' (Also missing: ' + missingUsed.slice(1).join(', ') + '.)';
        throw err_('MISSING_HEADERS', msg);
      }
      // Add the missing headers after the last non-empty header cell (existing headers untouched).
      var lastHeader = 0;
      hr.headers.forEach(function (h, i) { if (String(h).trim() !== '') lastHeader = i + 1; });
      var startCol = lastHeader + 1;
      var needCols = startCol + missingUsed.length - 1;
      if (needCols > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), needCols - sheet.getMaxColumns());
      var newHeaderRange = sheet.getRange(HEADER_ROW, startCol, 1, missingUsed.length);
      try {
        newHeaderRange.setValues([missingUsed]);
        SpreadsheetApp.flush();
      } catch (x) {
        throw err_('WRITE_FAILED', 'Submission failed: could not create the missing column(s) ' + missingUsed.join(', ') + ' (' + (x && x.message ? x.message : x) + '). Add them to the sheet header row manually and try again.');
      }
      missingUsed.forEach(function (l, i) { hm.mapping[l] = startCol + i; created.push(l); });
    }

    // Append after the last used row. Only mapped cells are written; other columns stay untouched.
    var firstRow = Math.max(sheet.getLastRow() + 1, HEADER_ROW + 1);
    var lastNeeded = firstRow + values.length - 1;
    if (lastNeeded > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), lastNeeded - sheet.getMaxRows());

    var written = [];  // ranges written by this request (for rollback)
    var columns = {};
    var filled = 0;
    try {
      used.forEach(function (label) {
        var col = hm.mapping[label];
        var range = sheet.getRange(firstRow, col, values.length, 1);
        var cells = prepareColumn_(range, values.map(function (r) { return r[label]; }));
        written.push(range);
        try {
          range.setValues(cells);
          SpreadsheetApp.flush(); // surface a refused value here, against the right column
        } catch (x) {
          throw err_('WRITE_FAILED', 'Submission failed: could not write "' + label + '" into column ' + colLetter_(col) +
            ' (' + (x && x.message ? x.message : x) + '). If this column is a Table dropdown or typed column, make sure the values are allowed for it.');
        }
        columns[label] = colLetter_(col);
        values.forEach(function (r) { if (r[label] !== '') filled++; });
      });
    } catch (ex) {
      written.forEach(function (r) { try { r.clearContent(); } catch (y) { /* best effort */ } });
      try { SpreadsheetApp.flush(); } catch (y) { /* best effort */ }
      throw ex;
    }

    var result = {
      ok: true,
      scriptVersion: SCRIPT_VERSION,
      message: (values.length === 1 ? 'Row ' + firstRow : 'Rows ' + firstRow + '-' + lastNeeded) + ' added to "' + sheet.getName() + '".',
      sheetName: sheet.getName(),
      row: firstRow,
      lastRow: lastNeeded,
      rowCount: values.length,
      filledCount: filled,
      columns: columns,
      createdColumns: created
    };
    if (idKey) cache.put(idKey, JSON.stringify(result), 21600);
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Prepares one column range for writing and returns the 2-D values array.
 *
 * Normal columns: formatted as Plain text ('@') so values such as YYYY-MM-DD, "BUG-101"
 * and "1. step" stay exactly as typed and are never evaluated as formulas.
 *
 * Typed columns (columns inside a Google Sheets *Table* with a column type): Sheets refuses
 * setNumberFormat() there ("You can't set the number format of cells in a typed column").
 * The column type already controls the format, so formatting is skipped and values that
 * would be read as formulas get a leading apostrophe.
 */
function prepareColumn_(range, list) {
  var plainText = true;
  try {
    range.setNumberFormat('@');
    SpreadsheetApp.flush(); // the typed-column error can surface only when changes are applied
  } catch (x) {
    plainText = false;
  }
  return list.map(function (v) {
    if (!plainText && /^[=+]/.test(v)) return ["'" + v];
    return [v];
  });
}

/* ========================= utilities ========================= */

function err_(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

function toErrorResponse_(ex) {
  if (ex && ex.code) return { ok: false, code: ex.code, message: ex.message, scriptVersion: SCRIPT_VERSION };
  return { ok: false, code: 'SERVER_ERROR', message: 'Unexpected Apps Script error: ' + (ex && ex.message ? ex.message : ex), scriptVersion: SCRIPT_VERSION };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
