/**
 * QA's Daily Helper - shared foundation (errors, logging, dates, URL validation,
 * Google sign-in and the Apps Script client).
 * Loaded by every extension page. background.js and content.js are standalone.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});

  B.STORAGE = {
    SETTINGS: 'bsfh_settings',      // v1 settings (migrated, kept for rollback)
    SETTINGS_V2: 'qadh_settings',   // all non-secret configuration
    SECRETS: 'qadh_secrets',        // encrypted API key
    PROFILES: 'qadh_profiles',      // named configuration profiles
    RECENT_STORIES: 'qadh_recent_stories', // Jira stories picked recently (key, title, type, status; per project)
    ACTIVE_PROFILE: 'qadh_active_profile', // name of the profile chosen last (kept selected; Save updates it)
    WORKSPACE: 'qadh_workspace',    // generated ATS / test cases / activity shared across tabs
    DRAFT: 'bsfh_draft',            // Bug Sheet Filler form draft (unchanged from v1)
    FLASH: 'bsfh_flash',            // one-time message shown after navigation
    UI: 'qadh_ui'                   // tab to restore after Preview/Settings
  };

  // Message types. Keep identical in background.js and content.js.
  B.MSG = {
    START: 'BSFH_CAPTURE_START',
    CANCEL: 'BSFH_CAPTURE_CANCEL',
    RESULT: 'BSFH_CAPTURE_RESULT',
    CONTENT_RESULT: 'BSFH_CONTENT_RESULT',
    ACTIVATE: 'BSFH_ACTIVATE',
    DEACTIVATE: 'BSFH_DEACTIVATE'
  };

  B.HOST_ORIGINS = ['http://*/*', 'https://*/*'];

  // Must equal SCRIPT_VERSION in apps-script/Code.gs.
  B.SCRIPT_VERSION = '2.1.0';

  /* ---------- errors ---------- */
  class AppError extends Error {
    /**
     * code: machine-readable category (AI_AUTH, NETWORK, CONFIG, ...)
     * message: what happened, in plain English
     * details: optional extra data (never secrets)
     * hint: optional "what to do next"
     */
    constructor(code, message, details, hint) {
      super(message);
      this.name = 'AppError';
      this.code = code;
      this.details = details || null;
      this.hint = hint || '';
    }
  }
  B.AppError = AppError;

  /** User-facing text: message plus recovery guidance. */
  B.errorText = (e) => {
    if (!e) return 'Unknown error.';
    const msg = e.message || String(e);
    return e.hint ? `${msg}\n${e.hint}` : msg;
  };

  /* ---------- logging (structured, secrets redacted) ---------- */
  const SECRET_PATTERNS = [
    /\bsk-(?:ant-|proj-)?[A-Za-z0-9_\-]{8,}/g,      // OpenAI / Anthropic keys
    /\bgsk_[A-Za-z0-9]{8,}/g,                       // Groq keys
    /\bya29\.[A-Za-z0-9_\-.]+/g,                    // Google OAuth tokens
    /\bBearer\s+[A-Za-z0-9_\-.=]+/gi,
    /("?(?:api[_-]?key|x-api-key|authorization|token|access_token)"?\s*[:=]\s*"?)[^",\s}]+/gi
  ];
  B.redact = (value) => {
    let s = typeof value === 'string' ? value : (() => { try { return JSON.stringify(value); } catch (e) { return String(value); } })();
    SECRET_PATTERNS.forEach((re) => { s = s.replace(re, (m, p1) => (typeof p1 === 'string' && m.startsWith(p1) ? p1 + '[REDACTED]' : '[REDACTED]')); });
    return s;
  };
  function log(level, area, message, data) {
    const entry = { t: new Date().toISOString(), level, area, message: B.redact(message) };
    if (data !== undefined) entry.data = B.redact(data);
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
    fn('[QADH]', entry);
  }
  B.log = {
    info: (area, msg, data) => log('info', area, msg, data),
    warn: (area, msg, data) => log('warn', area, msg, data),
    error: (area, msg, data) => log('error', area, msg, data)
  };

  /* ---------- dates ---------- */
  const pad = (n) => String(n).padStart(2, '0');

  B.todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  function buildISO(y, m, d) {
    y = +y; m = +m; d = +d;
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  B.isValidISODate = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return !!m && buildISO(m[1], m[2], m[3]) === s;
  };

  /** Turns captured text into YYYY-MM-DD, or null if it is not a valid date. */
  B.parseDateText = (text) => {
    const t = String(text || '').trim();
    if (!t || t.length > 40) return null;
    let m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(t);
    if (m) return buildISO(m[1], m[2], m[3]);
    m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(t);
    if (m) return buildISO(m[3], m[2], m[1]);
    if (/[A-Za-z]{3}/.test(t)) {
      const ms = Date.parse(t);
      if (!Number.isNaN(ms)) {
        const d = new Date(ms);
        return buildISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
      }
    }
    return null;
  };

  /* ---------- URL validation ---------- */
  B.validateSheetUrl = (url, what) => {
    const u = String(url || '').trim();
    const name = what || 'Google Sheet';
    if (!u) return { ok: false, message: `Enter the ${name} URL.` };
    const m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(u);
    if (!m) return { ok: false, message: `Invalid ${name} URL. It should start with https://docs.google.com/spreadsheets/d/ ...` };
    const g = /[#&?]gid=(\d+)/.exec(u);
    return { ok: true, spreadsheetId: m[1], gid: g ? g[1] : null };
  };

  B.validateScriptUrl = (url) => {
    const u = String(url || '').trim();
    if (!u) return { ok: false, message: 'Enter the Apps Script Web App URL.' };
    if (!/^https:\/\/script\.google\.com\/(?:a\/macros\/[^\/]+\/|macros\/)s\/[A-Za-z0-9_-]+\/exec$/.test(u)) {
      return {
        ok: false,
        message: 'Invalid Apps Script URL. Use the Web app URL from Deploy > Manage deployments. It must start with https://script.google.com/macros/s/ and end with /exec (not /dev).'
      };
    }
    return { ok: true };
  };

  /* ---------- Google sign-in (Chrome Identity) ---------- */
  B.getAuthToken = (interactive) =>
    new Promise((resolve, reject) => {
      const oauth = chrome.runtime.getManifest().oauth2;
      if (!oauth || !oauth.client_id || oauth.client_id.startsWith('YOUR_CLIENT_ID')) {
        reject(new AppError('CONFIG', 'The OAuth Client ID is not set in manifest.json.', null, 'Follow README section "Google Cloud OAuth setup", then reload the extension.'));
        return;
      }
      chrome.identity.getAuthToken({ interactive: !!interactive }, (result) => {
        const err = chrome.runtime.lastError;
        const token = result && (typeof result === 'string' ? result : result.token);
        if (err || !token) {
          reject(new AppError('AUTH_FAILED', 'Google sign-in failed: ' + ((err && err.message) || 'no token returned') + '.', null,
            'Make sure Chrome is signed in to your Google account and the OAuth Client ID matches this extension ID.'));
          return;
        }
        resolve(token);
      });
    });

  B.removeCachedToken = (token) =>
    new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, () => { void chrome.runtime.lastError; resolve(); }));

  B.clearCachedAuth = () =>
    new Promise((resolve) => {
      if (chrome.identity.clearAllCachedAuthTokens) {
        chrome.identity.clearAllCachedAuthTokens(() => { void chrome.runtime.lastError; resolve(); });
      } else resolve();
    });

  /* ---------- Apps Script client ---------- */
  async function postToScript(url, payload, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        // text/plain avoids a CORS preflight, which Apps Script cannot answer.
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        redirect: 'follow',
        signal: ctrl.signal
      });
    } catch (e) {
      if (e && e.name === 'AbortError') {
        throw new AppError('NETWORK', `The request to Google Apps Script timed out after ${Math.round(timeoutMs / 1000)} seconds.`, null,
          'For a submission, open the sheet and check whether the rows were added before you retry, so nothing is written twice.');
      }
      throw new AppError('NETWORK', 'Network error: could not reach the Apps Script URL.', null, 'Check your internet connection and the URL in Settings > Connection.');
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) {
      throw new AppError('HTTP', `Apps Script returned HTTP ${resp.status}.`, null, 'Check that the web app is deployed with access set to "Anyone" and that the URL is correct.');
    }
    const text = await resp.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new AppError('INVALID_RESPONSE', 'Apps Script did not return valid JSON.', null,
        'This usually means the URL is wrong, the deployment is not set to "Anyone", or the script crashed. Re-deploy as a new version and try again.');
    }
  }

  /**
   * Calls the Apps Script web app.
   * action: 'test' | 'submit' | 'submitRows'
   * target: { scriptUrl, sheetUrl, sheetName? }  (sheetName only used in messages)
   */
  B.callScript = async (action, extra, target) => {
    const t = target || {};
    const su = B.validateScriptUrl(t.scriptUrl);
    if (!su.ok) throw new AppError('CONFIG', su.message, null, 'Open Settings > Connection and fix the Apps Script URL.');
    const sh = B.validateSheetUrl(t.sheetUrl, t.sheetName);
    if (!sh.ok) throw new AppError('CONFIG', sh.message, null, 'Open Settings > Connection and fix the sheet link.');

    const timeoutMs = action === 'test' || action === 'read' ? 45000 : 90000;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await B.getAuthToken(true);
      const res = await postToScript(t.scriptUrl.trim(), Object.assign({ action, token, sheetUrl: t.sheetUrl.trim() }, extra || {}), timeoutMs);
      if (res && res.ok) return res;
      // AUTH_FAILED is raised before anything is written, so one retry with a fresh token is safe.
      if (res && res.code === 'AUTH_FAILED' && attempt === 0) {
        await B.removeCachedToken(token);
        continue;
      }
      throw new AppError((res && res.code) || 'SERVER_ERROR', (res && res.message) || 'Apps Script returned an unknown error.', res,
        res && res.code === 'BAD_REQUEST' && /Unknown action/i.test(res.message || '')
          ? 'The deployed Apps Script is older than this extension. Paste the new apps-script/Code.gs and deploy a New version.'
          : '');
    }
    throw new AppError('AUTH_FAILED', 'Google authentication failed.', null, 'Try again, or use Settings > Connection > Clear cached Google sign-in.');
  };

  /** Random id used to make submissions idempotent on the Apps Script side. */
  /**
   * Removes test-artifact ids (ATS-3, TC_001, the row's own id, ...) from a sentence, keeping the words:
   * "TC_002 - Login works (covers ATS-2)" -> "Login works". Used when a test case starts a bug report.
   */
  B.stripTestIds = (text, extraIds) => {
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const ids = ['(?:ATS|TC)[-_ ]?\\d+'].concat((extraIds || []).filter((x) => String(x || '').trim()).map((x) => esc(String(x).trim())));
    const id = '(?:' + ids.join('|') + ')';
    const list = id + '(?:\\s*(?:,|&|and|/)\\s*' + id + ')*';
    let t = String(text || '');
    // "(covers ATS-2)", "[ATS-1, ATS-3]", "(ref: TC_004)"
    t = t.replace(new RegExp('\\s*[([]\\s*(?:(?:covers?|covering|ref(?:erences?)?|related(?: to)?|from|for|see|per)\\s*:?\\s*)?' + list + '\\s*[)\\]]', 'gi'), '');
    // leading "TC_001 - ", "ATS-3: ", "TC-1 | "
    t = t.replace(new RegExp('^\\s*(?:' + id + '\\s*[:\\-\u2013\u2014|.]?\\s*)+', 'i'), '');
    // anything left inline ("as in ATS-4")
    t = t.replace(new RegExp('\\s*(?:\\b(?:as (?:in|per)|as per|per|see|like|covers?|from|in)\\s+)?\\b' + list + '\\b', 'gi'), '');
    return t.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s:\-\u2013\u2014|,]+|[\s:\-\u2013\u2014|,]+$/g, '').trim();
  };

  B.newId = () => {
    const a = new Uint8Array(12);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  };
})();
