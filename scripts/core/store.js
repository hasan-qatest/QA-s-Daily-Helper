/**
 * QA's Daily Helper - configuration + shared workspace storage
 *
 * Settings are split into independent sections (ai, sheets, ats, testCase, bug).
 * Saving or clearing one section never touches another.
 * The AI API key is stored separately and encrypted (see core/crypto.js).
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const S = B.STORAGE;

  B.AI_PROVIDER_IDS = ['openai', 'anthropic', 'groq', 'custom'];

  /* ---------- defaults + validation ---------- */
  B.defaultSection = (name) => {
    switch (name) {
      case 'ai': return { provider: 'openai', baseUrl: '', model: '', fallbackModel: '', lastTest: null, fallbackTest: null };
      case 'jira': return { siteUrl: '', email: '', projectKey: '', projectName: '', lastTest: null };
      case 'evaluation': return { atsSheetUrl: '', tcSheetUrl: '', atsTest: null, tcTest: null };
      case 'sheets': return { scriptUrl: '', atsSheetUrl: '', testCaseSheetUrl: '', bugSheetUrl: '', lastTest: null };
      case 'ats': return { categories: ['Functional'], count: B.DEFAULT_COUNT };
      case 'testCase': return { headers: B.DEFAULT_TC_HEADERS.slice(), categories: ['Functional', 'Negative', 'Boundary', 'Edge Cases'], count: B.DEFAULT_COUNT };
      case 'bug': return {
        headers: B.DEFAULT_BUG_HEADERS.slice(),
        assignedTo: B.CONFIG.ASSIGNED_TO.slice(),
        priorities: B.CONFIG.PRIORITIES.slice(),
        severities: B.CONFIG.SEVERITIES.slice(),
        statuses: B.CONFIG.BUG_STATUSES.slice()
      };
      default: throw new Error('Unknown settings section ' + name);
    }
  };
  B.SECTIONS = ['ai', 'sheets', 'jira', 'evaluation', 'ats', 'testCase', 'bug'];
  /** Test results stored inside sections (never exported, reset on import). */
  const TEST_FIELDS = ['lastTest', 'fallbackTest', 'atsTest', 'tcTest'];

  const str = (v, max) => String(v === null || v === undefined ? '' : v).trim().slice(0, max || 2000);

  /** Cleans a list of labels: trims, removes empties, removes case-insensitive duplicates, keeps order. */
  B.cleanList = (list, maxLen) => {
    const out = [];
    const seen = new Set();
    (Array.isArray(list) ? list : []).forEach((v) => {
      const s = str(v, maxLen || 100).replace(/\s+/g, ' ');
      const k = s.toLowerCase();
      if (s && !seen.has(k)) { seen.add(k); out.push(s); }
    });
    return out;
  };

  /** Validates one header / option label. Returns an error message or ''. */
  B.validateLabel = (label, existing, what) => {
    const s = String(label || '').trim().replace(/\s+/g, ' ');
    if (!s) return `Enter a ${what || 'value'} first.`;
    if (s.length > 100) return `${what || 'Value'} is too long (max 100 characters).`;
    if (/^[=+\-@]/.test(s)) return `${what || 'Value'} cannot start with = + - or @ (it would be treated as a spreadsheet formula).`;
    if ((existing || []).some((x) => x.toLowerCase() === s.toLowerCase())) return `"${s}" is already in the list.`;
    return '';
  };

  function normalizeSection(name, raw) {
    const d = B.defaultSection(name);
    const r = raw && typeof raw === 'object' ? raw : {};
    switch (name) {
      case 'ai':
        return {
          provider: B.AI_PROVIDER_IDS.includes(r.provider) ? r.provider : d.provider,
          baseUrl: str(r.baseUrl, 300),
          model: str(r.model, 200),
          fallbackModel: str(r.fallbackModel, 200),
          lastTest: r.lastTest && typeof r.lastTest === 'object' ? r.lastTest : null,
          fallbackTest: r.fallbackTest && typeof r.fallbackTest === 'object' ? r.fallbackTest : null
        };
      case 'jira':
        return {
          siteUrl: str(r.siteUrl, 300).replace(/\/+$/, ''),
          email: str(r.email, 200),
          projectKey: str(r.projectKey, 50),
          projectName: str(r.projectName, 200),
          lastTest: r.lastTest && typeof r.lastTest === 'object' ? r.lastTest : null
        };
      case 'evaluation':
        return {
          atsSheetUrl: str(r.atsSheetUrl, 500),
          tcSheetUrl: str(r.tcSheetUrl, 500),
          atsTest: r.atsTest && typeof r.atsTest === 'object' ? r.atsTest : null,
          tcTest: r.tcTest && typeof r.tcTest === 'object' ? r.tcTest : null
        };
      case 'sheets':
        return {
          scriptUrl: str(r.scriptUrl, 500),
          atsSheetUrl: str(r.atsSheetUrl, 500),
          testCaseSheetUrl: str(r.testCaseSheetUrl, 500),
          bugSheetUrl: str(r.bugSheetUrl, 500),
          lastTest: r.lastTest && typeof r.lastTest === 'object' ? r.lastTest : null
        };
      case 'ats': {
        const cats = B.cleanList(r.categories).filter((c) => B.ATS_CATEGORIES.includes(c));
        return { categories: cats.length ? cats : d.categories, count: B.COUNT_OPTIONS.includes(+r.count) ? +r.count : d.count };
      }
      case 'testCase': {
        const h = B.cleanList(r.headers).filter((x) => !B.validateLabel(x, [], 'Header'));
        const cats = B.cleanList(r.categories).filter((c) => B.ATS_CATEGORIES.includes(c));
        return {
          headers: h.length ? h : d.headers,
          categories: cats.length ? cats : d.categories,
          count: B.COUNT_OPTIONS.includes(+r.count) ? +r.count : d.count
        };
      }
      case 'bug': {
        const pick = (k) => { const l = B.cleanList(r[k]).filter((x) => !B.validateLabel(x, [], 'Option')); return l.length ? l : d[k]; };
        return { headers: pick('headers'), assignedTo: pick('assignedTo'), priorities: pick('priorities'), severities: pick('severities'), statuses: pick('statuses') };
      }
    }
    return d;
  }
  B.normalizeSection = normalizeSection;

  B.normalizeSettings = (raw) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { schema: 2 };
    B.SECTIONS.forEach((n) => { out[n] = normalizeSection(n, r[n]); });
    return out;
  };

  /* ---------- load / save ---------- */
  B.getSettings = async () => {
    const o = await chrome.storage.local.get([S.SETTINGS_V2, S.SETTINGS]);
    if (o[S.SETTINGS_V2]) return B.normalizeSettings(o[S.SETTINGS_V2]);
    // Migrate v1 (Bug Sheet Fill Helper) settings: the single sheet becomes the Bug sheet.
    const v1 = o[S.SETTINGS] || {};
    const migrated = B.normalizeSettings({ sheets: { scriptUrl: v1.scriptUrl, bugSheetUrl: v1.sheetUrl } });
    if (v1.scriptUrl || v1.sheetUrl) {
      await chrome.storage.local.set({ [S.SETTINGS_V2]: migrated });
      B.log.info('store', 'Migrated v1 settings to v2');
    }
    return migrated;
  };

  /** Saves ONE section; other sections are re-read and kept exactly as they are. */
  B.saveSection = async (name, value) => {
    if (!B.SECTIONS.includes(name)) throw new Error('Unknown settings section ' + name);
    const all = await B.getSettings();
    all[name] = normalizeSection(name, value);
    try {
      await chrome.storage.local.set({ [S.SETTINGS_V2]: all });
    } catch (e) {
      throw new B.AppError('STORAGE', 'Could not save settings: ' + e.message, null, 'Free some browser storage or reload the extension and try again.');
    }
    return all[name];
  };

  B.clearSection = async (name) => {
    if (name === 'ai') await B.saveSecret('apiKey', '');
    if (name === 'jira') { await B.saveSecret('jiraToken', ''); await chrome.storage.local.remove('qadh_jira_cache'); }
    return B.saveSection(name, B.defaultSection(name));
  };

  /* ---------- secrets (encrypted): apiKey (AI), jiraToken (Jira API token) ---------- */
  B.saveSecret = async (name, value) => {
    const o = (await chrome.storage.local.get(S.SECRETS))[S.SECRETS] || {};
    const v = String(value || '').trim();
    if (v) o[name] = await B.encryptSecret(v); else delete o[name];
    if (Object.keys(o).length) await chrome.storage.local.set({ [S.SECRETS]: o });
    else await chrome.storage.local.remove(S.SECRETS);
  };
  B.getSecret = async (name) => {
    const o = (await chrome.storage.local.get(S.SECRETS))[S.SECRETS];
    return o && o[name] ? B.decryptSecret(o[name]) : '';
  };
  B.hasSecret = async (name) => {
    const o = (await chrome.storage.local.get(S.SECRETS))[S.SECRETS];
    return !!(o && o[name]);
  };
  B.saveApiKey = (key) => B.saveSecret('apiKey', key);
  B.getApiKey = () => B.getSecret('apiKey');
  B.hasApiKey = () => B.hasSecret('apiKey');

  /** Fingerprint of the full AI configuration: a successful test is only valid for exactly this config. */
  B.aiConfigFingerprint = (ai, key) => B.fingerprint([ai.provider, ai.baseUrl, ai.model, key].join('\u0001'));

  /** { ready, message, ai } - generation is allowed only when ready. */
  B.getAiStatus = async () => {
    const s = await B.getSettings();
    const ai = s.ai;
    const hint = 'Open Settings > Connection, enter the API key and model, click Save, then Test Primary Model.';
    if (!ai.model) return { ready: false, ai, message: 'AI is not configured: no model is set.', hint };
    let key = '';
    try { key = await B.getApiKey(); } catch (e) { return { ready: false, ai, message: e.message, hint: e.hint }; }
    if (!key) return { ready: false, ai, message: 'AI is not configured: no API key is saved.', hint };
    if (!ai.lastTest || !ai.lastTest.ok) return { ready: false, ai, message: 'The AI connection has not been tested successfully yet.', hint: 'Open Settings > Connection and click Test Primary Model.' };
    if (ai.lastTest.fp !== (await B.aiConfigFingerprint(ai, key))) {
      return { ready: false, ai, message: 'The AI settings changed after the last successful test.', hint: 'Open Settings > Connection and click Test Primary Model again.' };
    }
    return { ready: true, ai, key, fallback: await fallbackStatus(ai, key) };
  };

  /** Fallback model: usable only when configured, different from the primary, and tested for this exact config. */
  async function fallbackStatus(ai, key) {
    const model = ai.fallbackModel;
    if (!model) return { configured: false, ready: false, model: '' };
    if (model === ai.model) return { configured: true, ready: false, model, reason: 'The fallback model is the same as the primary model.' };
    const t = ai.fallbackTest;
    if (!t || !t.ok) return { configured: true, ready: false, model, reason: 'The fallback model has not been tested successfully (Settings > Connection > Test Fallback).' };
    if (t.fp !== (await B.aiConfigFingerprint(Object.assign({}, ai, { model }), key))) return { configured: true, ready: false, model, reason: 'The AI settings changed after the fallback model was tested.' };
    return { configured: true, ready: true, model, vision: t.vision };
  }

  /* ---------- import / export / profiles ---------- */
  /** Export never includes the API key or connection test results. */
  B.exportSettings = async () => {
    const s = await B.getSettings();
    const out = { app: 'qas-daily-helper', schema: 2, exportedAt: new Date().toISOString() };
    B.SECTIONS.forEach((n) => { out[n] = Object.assign({}, s[n]); TEST_FIELDS.forEach((t) => delete out[n][t]); });
    return out;
  };

  B.importSettings = async (obj) => {
    if (!obj || typeof obj !== 'object' || obj.app !== 'qas-daily-helper') {
      throw new B.AppError('IMPORT', 'This file is not a QA\'s Daily Helper configuration export.', null, 'Choose a .json file created with Export.');
    }
    const current = await B.getSettings();
    const next = { schema: 2 };
    B.SECTIONS.forEach((n) => {
      next[n] = obj[n] ? normalizeSection(n, Object.assign({}, obj[n], { lastTest: null, fallbackTest: null, atsTest: null, tcTest: null })) : current[n];
    });
    // Imported AI/sheet settings must be re-tested.
    if (obj.ai) { next.ai.lastTest = null; next.ai.fallbackTest = null; }
    if (obj.sheets) next.sheets.lastTest = null;
    await chrome.storage.local.set({ [S.SETTINGS_V2]: next });
    return next;
  };

  B.getProfiles = async () => {
    const o = await chrome.storage.local.get(S.PROFILES);
    return o[S.PROFILES] && typeof o[S.PROFILES] === 'object' ? o[S.PROFILES] : {};
  };
  B.saveProfile = async (name) => {
    const n = String(name || '').trim().slice(0, 60);
    if (!n) throw new B.AppError('PROFILE', 'Enter a profile name.');
    const profiles = await B.getProfiles();
    profiles[n] = await B.exportSettings();
    await chrome.storage.local.set({ [S.PROFILES]: profiles });
    return n;
  };
  B.loadProfile = async (name) => {
    const profiles = await B.getProfiles();
    if (!profiles[name]) throw new B.AppError('PROFILE', `Profile "${name}" was not found.`);
    return B.importSettings(profiles[name]);
  };
  B.deleteProfile = async (name) => {
    const profiles = await B.getProfiles();
    delete profiles[name];
    await chrome.storage.local.set({ [S.PROFILES]: profiles });
    if ((await B.getActiveProfile()) === name) await B.setActiveProfile('');
  };
  /** The profile chosen last: shown selected when Settings opens; saved settings are written back into it. */
  B.getActiveProfile = async () => {
    const o = await chrome.storage.local.get([S.ACTIVE_PROFILE, S.PROFILES]);
    const n = typeof o[S.ACTIVE_PROFILE] === 'string' ? o[S.ACTIVE_PROFILE] : '';
    return n && o[S.PROFILES] && o[S.PROFILES][n] ? n : '';
  };
  B.setActiveProfile = async (name) => {
    if (name) await chrome.storage.local.set({ [S.ACTIVE_PROFILE]: String(name) });
    else await chrome.storage.local.remove(S.ACTIVE_PROFILE);
  };

  /**
   * Bug Sheet Filler fields for the given bug settings, in the configured header order.
   * Built-in fields keep their type; extra configured headers become text areas.
   */
  B.getBugFields = (bug) => {
    const optionsFor = {
      ASSIGNED_TO: bug.assignedTo, PRIORITIES: bug.priorities, SEVERITIES: bug.severities,
      BUG_STATUSES: bug.statuses, APPLICATION_TYPES: B.CONFIG.APPLICATION_TYPES
    };
    const builtIn = new Map(B.FIELDS.map((f) => [f.label.toLowerCase(), f]));
    const used = new Set();
    return bug.headers.map((label) => {
      const f = builtIn.get(label.toLowerCase());
      if (f) {
        return Object.assign({}, f, { options: f.optionsKey ? optionsFor[f.optionsKey].slice() : null });
      }
      let id = 'x_' + label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
      while (used.has(id)) id += '_';
      used.add(id);
      return { id, label, type: 'textarea', custom: true, options: null };
    });
  };

  /* ---------- Rest Assured API configurations (collection) ---------- */
  const APIS_KEY = 'qadh_apis';
  B.getApis = async () => {
    const o = await chrome.storage.local.get(APIS_KEY);
    return Array.isArray(o[APIS_KEY]) ? o[APIS_KEY] : [];
  };
  B.saveApis = async (list) => {
    try {
      await chrome.storage.local.set({ [APIS_KEY]: list });
    } catch (e) {
      throw new B.AppError('STORAGE', 'Could not save the API configurations: ' + e.message, null, 'Try again; your changes are still on screen.');
    }
  };

  /* ---------- shared workspace (data passed between tabs) ---------- */
  const emptyWorkspace = () => ({ ats: null, testCases: null, automation: null, activity: [] });

  B.getWorkspace = async () => {
    const o = await chrome.storage.local.get(S.WORKSPACE);
    return Object.assign(emptyWorkspace(), o[S.WORKSPACE] || {});
  };

  /** Shallow-merges top-level keys. */
  B.updateWorkspace = async (patch) => {
    const ws = await B.getWorkspace();
    Object.assign(ws, patch);
    await chrome.storage.local.set({ [S.WORKSPACE]: ws });
    return ws;
  };

  /**
   * Records something the user did (for Daily Status).
   * type: 'ats' | 'testCase' | 'bug' | 'automation'
   */
  B.logActivity = async (type, summary) => {
    const ws = await B.getWorkspace();
    const cutoff = Date.now() - 14 * 24 * 3600 * 1000;
    ws.activity = (ws.activity || []).filter((a) => a.at > cutoff);
    ws.activity.push({ type, date: B.todayISO(), at: Date.now(), summary: String(summary).slice(0, 500) });
    if (ws.activity.length > 300) ws.activity = ws.activity.slice(-300);
    await chrome.storage.local.set({ [S.WORKSPACE]: ws });
  };

  B.todaysActivity = (ws, type) => (ws.activity || []).filter((a) => a.date === B.todayISO() && (!type || a.type === type));
})();
