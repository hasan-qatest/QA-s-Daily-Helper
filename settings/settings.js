/**
 * QA's Daily Helper - Settings page
 * Four independent sections (Connection, ATS, Test Case, Bug Sheet Filler). Save / Clear act
 * on the visible section only, so one section never resets another.
 */
(async () => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const { el, icon, toast } = B.ui;
  const SECTIONS = ['connection', 'ats', 'testcase', 'bug'];
  let current = 'connection';
  let settings = await B.getSettings();
  let hasSavedKey = await B.hasApiKey();
  const dirty = new Set();

  B.ui.hydrateIcons(document);

  /* ---------- helpers ---------- */
  function setStatus(id, kind, text, spinner) {
    const s = $(id);
    s.className = `status ${kind}`;
    s.textContent = '';
    if (spinner) s.appendChild(el('span', { class: 'spinner' }));
    s.append((spinner ? ' ' : '') + text);
  }
  function markDirty(sec) { dirty.add(sec); refreshDirty(); }
  function refreshDirty() { $('dirty').classList.toggle('hidden', !dirty.has(current)); }
  function fieldErr(id, text) { $(id).textContent = text || ''; $(id).classList.toggle('hidden', !text); return !text; }

  /** Multi-select pills. Returns { get(), set(list) } */
  function pills(container, options, onChange) {
    let sel = new Set();
    container.textContent = '';
    const buttons = options.map((o) => {
      const b = el('button', { type: 'button', class: 'pill', 'aria-pressed': 'false', text: o });
      b.addEventListener('click', () => { sel.has(o) ? sel.delete(o) : sel.add(o); paint(); onChange(); });
      container.appendChild(b);
      return b;
    });
    const paint = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(sel.has(options[i]))));
    return { get: () => options.filter((o) => sel.has(o)), set: (list) => { sel = new Set(list); paint(); } };
  }

  /** Ordered list editor with add (+ / Enter), remove, move up/down, duplicate + formula checks. */
  function listEditor(container, opts) {
    let items = [];
    container.textContent = '';
    const input = el('input', { type: 'text', maxlength: 100, placeholder: opts.placeholder, 'aria-label': opts.placeholder });
    const add = el('button', { type: 'button', class: 'btn primary', title: 'Add', 'aria-label': 'Add ' + opts.what }, icon('plus', 14));
    const err = el('div', { class: 'list-err hidden', role: 'alert' });
    const ul = el('ul', { class: 'list-items' });
    container.append(el('div', { class: 'list-add' }, input, add), err, ul);

    function showErr(t) { err.textContent = t || ''; err.classList.toggle('hidden', !t); }
    function render() {
      ul.textContent = '';
      items.forEach((it, i) => {
        const up = el('button', { type: 'button', class: 'icon-btn', title: 'Move up', 'aria-label': `Move ${it} up`, disabled: i === 0 }, icon('up', 13));
        const down = el('button', { type: 'button', class: 'icon-btn', title: 'Move down', 'aria-label': `Move ${it} down`, disabled: i === items.length - 1 }, icon('down', 13));
        const del = el('button', { type: 'button', class: 'icon-btn danger', title: 'Remove', 'aria-label': `Remove ${it}` }, icon('x', 13));
        up.addEventListener('click', () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; render(); opts.onChange(); });
        down.addEventListener('click', () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; render(); opts.onChange(); });
        del.addEventListener('click', () => {
          if (items.length <= 1) { showErr(`At least one ${opts.what} is required.`); return; }
          items.splice(i, 1); render(); opts.onChange();
        });
        const builtIn = opts.builtIn && opts.builtIn.includes(it.toLowerCase());
        ul.appendChild(el('li', {}, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't', text: it, title: it }),
          builtIn ? el('span', { class: 'builtin', text: 'standard' }) : null, up, down, del));
      });
    }
    function doAdd() {
      const v = input.value.trim().replace(/\s+/g, ' ');
      const e = B.validateLabel(v, items, opts.what.charAt(0).toUpperCase() + opts.what.slice(1));
      if (e) { showErr(e); input.focus(); return; }
      items.push(v);
      input.value = '';
      showErr('');
      render();
      opts.onChange();
      ul.scrollTop = ul.scrollHeight;
    }
    add.addEventListener('click', doAdd);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    input.addEventListener('input', () => showErr(''));
    return { get: () => items.slice(), set: (list) => { items = list.slice(); showErr(''); render(); } };
  }

  /* ---------- section navigation ---------- */
  function select(sec) {
    if (!SECTIONS.includes(sec)) sec = 'connection';
    current = sec;
    SECTIONS.forEach((s) => {
      $('sn-' + s).setAttribute('aria-selected', String(s === sec));
      $('sn-' + s).tabIndex = s === sec ? 0 : -1;
      $('sec-' + s).hidden = s !== sec;
    });
    $('btnSaveSec').textContent = 'Save ' + { connection: 'Connection', ats: 'ATS', testcase: 'Test Case', bug: 'Bug Sheet Filler' }[sec];
    refreshDirty();
    history.replaceState(null, '', '#' + sec);
  }
  SECTIONS.forEach((s) => $('sn-' + s).addEventListener('click', () => select(s)));

  /* ================= CONNECTION ================= */
  Object.values(B.AI_PROVIDERS).forEach((p) => $('aiProvider').appendChild(el('option', { value: p.id, text: p.label })));
  let hasJiraToken = await B.hasSecret('jiraToken');

  function providerUi() {
    const p = B.AI_PROVIDERS[$('aiProvider').value];
    $('baseUrlWrap').classList.toggle('hidden', p.id !== 'custom');
    $('aiModel').placeholder = p.modelHint;
    $('aiFallback').placeholder = 'Optional, e.g. a smaller / cheaper model';
    $('aiKey').placeholder = hasSavedKey ? 'Saved key (hidden) — type to replace' : p.keyHint;
  }
  function jiraUi() {
    $('jiraToken').placeholder = hasJiraToken ? 'Saved token (hidden) — type to replace' : 'Paste your Jira API token';
  }
  const ago = (t) => `(last tested ${new Date(t.at).toLocaleString()})`;
  const testText = (t) => `${t.message}${t.hint ? '\n' + t.hint : ''}\n${ago(t)}`;

  function setProjects(list, selectedKey, selectedName) {
    const sel = $('jiraProject');
    sel.textContent = '';
    const items = list ? list.slice() : [];
    if (selectedKey && !items.some((p) => p.key === selectedKey)) items.unshift({ key: selectedKey, name: selectedName || selectedKey });
    if (!items.length) {
      sel.appendChild(el('option', { value: '', text: 'Test the connection to load projects' }));
      sel.disabled = true;
      return;
    }
    sel.appendChild(el('option', { value: '', text: '— Select a project —' }));
    items.forEach((p) => sel.appendChild(el('option', { value: p.key, text: `${p.key} — ${p.name}` })));
    sel.value = selectedKey || '';
    sel.disabled = false;
  }

  function loadConnection() {
    const ai = settings.ai;
    $('aiProvider').value = ai.provider;
    $('aiBaseUrl').value = ai.baseUrl;
    $('aiModel').value = ai.model;
    $('aiFallback').value = ai.fallbackModel;
    $('aiKey').value = '';
    providerUi();
    fallbackCheck();
    if (ai.lastTest) setStatus('aiStatus', ai.lastTest.ok ? 'ok' : 'error', testText(ai.lastTest));
    else setStatus('aiStatus', '', hasSavedKey && ai.model ? 'Saved, but not tested yet. Click Test Primary Model.' : 'Not configured. Enter the API key and model, Save, then Test Primary Model.');
    if (ai.fallbackTest && ai.fallbackModel) setStatus('aiFallbackStatus', ai.fallbackTest.ok ? 'ok' : 'error', testText(ai.fallbackTest));
    else setStatus('aiFallbackStatus', '', ai.fallbackModel ? 'Not tested yet. Click Test Fallback Model.' : 'No fallback model configured.');

    const sh = settings.sheets;
    $('scriptUrl').value = sh.scriptUrl;
    $('atsSheetUrl').value = sh.atsSheetUrl;
    $('tcSheetUrl').value = sh.testCaseSheetUrl;
    $('bugSheetUrl').value = sh.bugSheetUrl;
    if (sh.lastTest) setStatus('sheetsStatus', sh.lastTest.state, `${sh.lastTest.text}\n(last tested ${new Date(sh.lastTest.at).toLocaleString()})`);
    else setStatus('sheetsStatus', '', 'Not tested yet.');

    const j = settings.jira;
    $('jiraSite').value = j.siteUrl;
    $('jiraEmail').value = j.email;
    $('jiraToken').value = '';
    jiraUi();
    setProjects((j.lastTest && j.lastTest.projects) || [], j.projectKey, j.projectName);
    if (j.lastTest) setStatus('jiraStatus', j.lastTest.ok ? 'ok' : 'error', `${j.lastTest.message}${j.lastTest.hint ? '\n' + j.lastTest.hint : ''}\n${ago(j.lastTest)}`);
    else setStatus('jiraStatus', '', j.siteUrl ? 'Not tested yet. Click Test Jira Connection.' : 'Optional. Connect Jira to pick stories in the ATS and Test Case tabs.');

    const ev = settings.evaluation;
    $('evalAtsUrl').value = ev.atsSheetUrl;
    $('evalTcUrl').value = ev.tcSheetUrl;
    ['ats', 'tc'].forEach((k) => {
      const t = ev[k + 'Test'];
      const id = k === 'ats' ? 'evalAtsStatus' : 'evalTcStatus';
      const url = k === 'ats' ? ev.atsSheetUrl : ev.tcSheetUrl;
      if (t && url) setStatus(id, t.state, `${t.text}\n${ago(t)}`);
      else setStatus(id, '', url ? 'Not tested yet. Click Test Connection.' : 'Not configured (optional).');
    });
  }

  function formAi() {
    return { provider: $('aiProvider').value, baseUrl: $('aiBaseUrl').value.trim(), model: $('aiModel').value.trim(), fallbackModel: $('aiFallback').value.trim() };
  }
  async function formKey() {
    const typed = $('aiKey').value.trim();
    if (typed) return typed;
    return hasSavedKey ? B.getApiKey() : '';
  }
  async function formJiraToken() {
    const typed = $('jiraToken').value.trim();
    if (typed) return typed;
    return hasJiraToken ? B.getSecret('jiraToken') : '';
  }
  function formJira() {
    return { siteUrl: $('jiraSite').value.trim().replace(/\/+$/, ''), email: $('jiraEmail').value.trim() };
  }
  /** Primary and fallback must differ. Returns true when valid. */
  function fallbackCheck() {
    const a = formAi();
    return fieldErr('aiFallbackErr', a.fallbackModel && a.fallbackModel === a.model ? 'The fallback model must be different from the primary model.' : '');
  }
  function validateSheets(requireAll) {
    const s = $('scriptUrl').value.trim();
    const t = $('tcSheetUrl').value.trim();
    const a = $('atsSheetUrl').value.trim();
    const b = $('bugSheetUrl').value.trim();
    const sv = s || requireAll ? B.validateScriptUrl(s) : { ok: true };
    const tv = t ? B.validateSheetUrl(t, 'Test Case sheet') : { ok: true };
    const bv = b ? B.validateSheetUrl(b, 'Bug sheet') : { ok: true };
    const av = a ? B.validateSheetUrl(a, 'Acceptance Test Scenario sheet') : { ok: true };
    return [fieldErr('scriptErr', sv.ok ? '' : sv.message), fieldErr('atsSheetErr', av.ok ? '' : av.message), fieldErr('tcSheetErr', tv.ok ? '' : tv.message), fieldErr('bugSheetErr', bv.ok ? '' : bv.message)].every(Boolean);
  }
  function validateEval() {
    const a = $('evalAtsUrl').value.trim();
    const t = $('evalTcUrl').value.trim();
    const av = a ? B.validateSheetUrl(a, 'ATS evaluation sheet') : { ok: true };
    const tv = t ? B.validateSheetUrl(t, 'Test Case evaluation sheet') : { ok: true };
    return [fieldErr('evalAtsErr', av.ok ? '' : av.message), fieldErr('evalTcErr', tv.ok ? '' : tv.message)].every(Boolean);
  }
  function validateJira() {
    const j = formJira();
    if (!j.siteUrl && !j.email && !$('jiraToken').value.trim()) return fieldErr('jiraSiteErr', '');
    const v = B.jira.validateSite(j.siteUrl);
    return fieldErr('jiraSiteErr', v.ok ? '' : v.message);
  }

  $('aiProvider').addEventListener('change', () => { providerUi(); markDirty('connection'); $('aiModelList').textContent = ''; });
  ['aiBaseUrl', 'aiModel', 'aiFallback', 'aiKey', 'scriptUrl', 'atsSheetUrl', 'tcSheetUrl', 'bugSheetUrl', 'jiraSite', 'jiraEmail', 'jiraToken', 'evalAtsUrl', 'evalTcUrl']
    .forEach((id) => $(id).addEventListener('input', () => markDirty('connection')));
  ['aiModel', 'aiFallback'].forEach((id) => $(id).addEventListener('input', fallbackCheck));
  $('jiraProject').addEventListener('change', () => markDirty('connection'));
  const toggleSecret = (input, btn) => $(btn).addEventListener('click', () => {
    const show = $(input).type === 'password';
    $(input).type = show ? 'text' : 'password';
    $(btn).setAttribute('aria-pressed', String(show));
  });
  toggleSecret('aiKey', 'aiKeyShow');
  toggleSecret('jiraToken', 'jiraTokenShow');

  /** A custom provider URL needs a host permission; request it inside the click. */
  async function ensureAiPermission(ai, statusId) {
    if (ai.provider !== 'custom') return true;
    const bu = B.validateBaseUrl(ai.provider, ai.baseUrl);
    if (bu) { setStatus(statusId, 'error', bu); return false; }
    try {
      const granted = await chrome.permissions.request({ origins: [B.aiOriginPattern(ai)] });
      if (!granted) { setStatus(statusId, 'error', 'Permission to contact the provider URL was not granted, so the connection cannot be tested.'); return false; }
    } catch (e) { setStatus(statusId, 'error', 'Could not request permission for the provider URL: ' + e.message); return false; }
    return true;
  }

  $('aiLoadModels').addEventListener('click', async () => {
    const ai = formAi();
    if (!(await ensureAiPermission(ai, 'aiStatus'))) return;
    $('aiModelsInfo').textContent = 'Loading models…';
    let key = '';
    try { key = await formKey(); } catch (e) { $('aiModelsInfo').textContent = B.errorText(e); return; }
    const res = await B.ai.listModels(ai, key);
    const dl = $('aiModelList');
    dl.textContent = '';
    res.models.forEach((m) => dl.appendChild(el('option', { value: m })));
    $('aiModelsInfo').textContent = res.ok ? `${res.message} Pick one from the Primary / Fallback lists (click the box or start typing), or type a model id.` : res.message;
  });

  /** role: 'primary' | 'fallback' */
  async function testModel(role) {
    const ai = formAi();
    const statusId = role === 'primary' ? 'aiStatus' : 'aiFallbackStatus';
    const btn = $(role === 'primary' ? 'aiTest' : 'aiTestFallback');
    const label = role === 'primary' ? 'Primary Model' : 'Fallback Model';
    const model = role === 'primary' ? ai.model : ai.fallbackModel;
    if (!model) { setStatus(statusId, 'error', `${label}: enter a model id first.`); return; }
    if (role === 'fallback' && !fallbackCheck()) { setStatus(statusId, 'error', 'Fallback Model: must be different from the primary model.'); return; }
    if (!(await ensureAiPermission(ai, statusId))) return;
    B.ui.setBusy(btn, true, 'Testing…');
    setStatus(statusId, 'info', `${label}: contacting ${B.AI_PROVIDERS[ai.provider].label}…`, true);
    try {
      let key = '';
      try { key = await formKey(); } catch (e) { setStatus(statusId, 'error', `${label}: ${B.errorText(e)}`); return; }
      const cfg = Object.assign({}, ai, { model });
      const res = await B.ai.testConnection(cfg, key);
      const result = {
        ok: res.ok, at: Date.now(), model,
        message: res.ok ? `${label}: ${res.message}` : `${label}: ${res.message}`,
        hint: res.ok ? '' : res.hint || '',
        fp: res.ok ? await B.aiConfigFingerprint(cfg, key) : null,
        vision: res.ok ? res.vision : null
      };
      // Store only the test result now; the configuration itself is stored by Save.
      const saved = await B.getSettings();
      await B.saveSection('ai', Object.assign({}, saved.ai, role === 'primary' ? { lastTest: result } : { fallbackTest: result }));
      settings = await B.getSettings();
      const unsaved = $('aiKey').value.trim() || ai.provider !== saved.ai.provider || ai.baseUrl !== saved.ai.baseUrl || model !== (role === 'primary' ? saved.ai.model : saved.ai.fallbackModel);
      setStatus(statusId, res.ok ? 'ok' : 'error', result.message + (result.hint ? '\n' + result.hint : '') +
        (res.ok && unsaved ? '\nClick "Save Connection" to keep these settings; the model is used once the saved settings match the tested ones.' : res.ok ? (role === 'primary' ? '\nAI generation is enabled.' : '\nThe fallback model is active.') : ''));
    } finally {
      B.ui.setBusy(btn, false);
    }
  }
  $('aiTest').addEventListener('click', () => testModel('primary'));
  $('aiTestFallback').addEventListener('click', () => testModel('fallback'));

  $('sheetsTest').addEventListener('click', async () => {
    if (!validateSheets(true)) { setStatus('sheetsStatus', 'error', 'Fix the highlighted URL problems, then test again.'); return; }
    const scriptUrl = $('scriptUrl').value.trim();
    const targets = [
      { name: 'Acceptance Test Scenario sheet', url: $('atsSheetUrl').value.trim(), headers: B.ATS_SHEET_HEADERS },
      { name: 'Test Case sheet', url: $('tcSheetUrl').value.trim(), headers: settings.testCase.headers },
      { name: 'Bug sheet', url: $('bugSheetUrl').value.trim(), headers: settings.bug.headers }
    ].filter((t) => t.url);
    if (!targets.length) { setStatus('sheetsStatus', 'error', 'Enter at least one sheet link to test.'); return; }
    const btn = $('sheetsTest');
    B.ui.setBusy(btn, true, 'Testing…');
    setStatus('sheetsStatus', 'info', 'Testing… (a Google sign-in window may appear the first time)', true);
    let state = 'ok';
    const lines = [];
    for (const t of targets) {
      try {
        const res = await B.callScript('test', { headers: t.headers }, { scriptUrl, sheetUrl: t.url, sheetName: t.name });
        const hc = res.headerCheck || { missing: [], duplicates: [] };
        lines.push(`✔ ${t.name}: "${res.spreadsheetName}" › "${res.sheetName}" (signed in as ${res.email})`);
        if (hc.duplicates.length) { state = 'warn'; lines.push(`   Duplicate headers (submission will fail): ${hc.duplicates.map((d) => `${d.label} (${d.columns.join(', ')})`).join('; ')}`); }
        if (hc.missing.length) lines.push(`   Missing headers (will be added at the end of row 1 on first submit): ${hc.missing.join(', ')}`);
        if (!hc.missing.length && !hc.duplicates.length) lines.push(`   All ${t.headers.length} configured headers found.`);
        if (res.scriptVersion !== B.SCRIPT_VERSION) {
          state = 'warn';
          lines.push(`   OLD Apps Script is deployed (found ${res.scriptVersion || 'an older version'}, expected ${B.SCRIPT_VERSION}). Paste apps-script/Code.gs, Save, then Deploy > Manage deployments > Edit > Version: New version > Deploy.`);
        }
      } catch (e) {
        state = 'error';
        lines.push(`✖ ${t.name}: ${B.errorText(e)}`);
      }
    }
    const text = lines.join('\n');
    setStatus('sheetsStatus', state, text);
    const saved = await B.getSettings();
    await B.saveSection('sheets', Object.assign({}, saved.sheets, { lastTest: { state, text, at: Date.now() } }));
    settings = await B.getSettings();
    B.ui.setBusy(btn, false);
  });

  $('btnSignOut').addEventListener('click', async () => {
    await B.clearCachedAuth();
    setStatus('sheetsStatus', 'info', 'Cached Google sign-in cleared. You will be asked to sign in again on the next test or submit.');
  });

  /* ---------- Jira ---------- */
  $('jiraTest').addEventListener('click', async () => {
    const j = formJira();
    const v = B.jira.validateSite(j.siteUrl);
    if (!fieldErr('jiraSiteErr', v.ok ? '' : v.message)) { setStatus('jiraStatus', 'error', 'Jira: ' + v.message); return; }
    if (!j.email) { setStatus('jiraStatus', 'error', 'Jira: enter the account email.'); return; }
    // Host permission for this Jira site, requested inside the click.
    try {
      const granted = await chrome.permissions.request({ origins: [v.origin + '/*'] });
      if (!granted) { setStatus('jiraStatus', 'error', `Jira: permission to contact ${v.origin} was not granted, so the connection cannot be tested.`); return; }
    } catch (e) { setStatus('jiraStatus', 'error', 'Jira: could not request permission for the site: ' + e.message); return; }
    const btn = $('jiraTest');
    B.ui.setBusy(btn, true, 'Testing…');
    setStatus('jiraStatus', 'info', `Jira: contacting ${v.origin}…`, true);
    let token = '';
    try { token = await formJiraToken(); } catch (e) { token = ''; }
    let result;
    try {
      if (!token) throw new B.AppError('JIRA_CONFIG', 'Jira: enter the API token.');
      const res = await B.jira.test({ siteUrl: j.siteUrl, email: j.email, token });
      const msg = res.projects.length
        ? `Jira: Connected as ${res.user.name || j.email}. ${res.projects.length} project(s) found. Select a project below, then Save Connection.`
        : `Jira: Connected as ${res.user.name || j.email}, but no projects are visible to this account.`;
      result = { ok: res.projects.length > 0, at: Date.now(), message: msg, hint: res.projects.length ? '' : 'Ask your Jira admin for "Browse projects" permission.', projects: res.projects.slice(0, 500), site: j.siteUrl, email: j.email, tokenFp: await B.fingerprint('jira|' + token) };
      const keep = $('jiraProject').value || settings.jira.projectKey;
      setProjects(res.projects, res.projects.some((p) => p.key === keep) ? keep : '', '');
    } catch (e) {
      result = { ok: false, at: Date.now(), message: e.message.startsWith('Jira') ? e.message : 'Jira: ' + e.message, hint: e.hint || '', projects: [] };
    }
    const saved = await B.getSettings();
    await B.saveSection('jira', Object.assign({}, saved.jira, { lastTest: result }));
    settings = await B.getSettings();
    setStatus('jiraStatus', result.ok ? 'ok' : 'error', result.message + (result.hint ? '\n' + result.hint : ''));
    B.ui.setBusy(btn, false);
  });

  /* ---------- Evaluation Input Sheets ---------- */
  function evalDefs() {
    return {
      ats: { url: 'evalAtsUrl', status: 'evalAtsStatus', err: 'evalAtsErr', btn: 'evalAtsTest', name: 'ATS evaluation sheet', field: 'atsSheetUrl', test: 'atsTest' },
      tc: { url: 'evalTcUrl', status: 'evalTcStatus', err: 'evalTcErr', btn: 'evalTcTest', name: 'Test Case evaluation sheet', field: 'tcSheetUrl', test: 'tcTest' }
    };
  }
  Object.entries(evalDefs()).forEach(([kind, d]) => {
    $(d.btn).addEventListener('click', async () => {
      const url = $(d.url).value.trim();
      if (!url) { setStatus(d.status, 'error', `${d.name}: paste the Google Sheets link first.`); return; }
      const v = B.validateSheetUrl(url, d.name);
      if (!fieldErr(d.err, v.ok ? '' : v.message)) { setStatus(d.status, 'error', v.message); return; }
      const sv = B.validateScriptUrl($('scriptUrl').value.trim());
      if (!sv.ok) { setStatus(d.status, 'error', `${d.name}: the Apps Script URL above is required to read Google Sheets. ${sv.message}`); return; }
      const btn = $(d.btn);
      B.ui.setBusy(btn, true, 'Testing…');
      setStatus(d.status, 'info', `${d.name}: reading… (a Google sign-in window may appear the first time)`, true);
      let state = 'ok';
      let text;
      try {
        const res = await B.evalSheet.read(kind, { scriptUrl: $('scriptUrl').value.trim(), sheetUrl: url, tcHeaders: settings.testCase.headers });
        text = `✔ ${d.name}: "${res.spreadsheetName}" › "${res.sheetName}" — ${res.items.length} ${kind === 'ats' ? 'scenario' : 'test case'}(s) read.`;
        if (res.warnings.length) { state = 'warn'; text += '\n   ' + res.warnings.join('\n   '); }
        if (!res.items.length) { state = 'warn'; text += '\n   The tab has no data rows below the header row.'; }
      } catch (e) {
        state = 'error';
        text = `✖ ${d.name}: ${B.errorText(e)}`;
      }
      setStatus(d.status, state, text);
      const saved = await B.getSettings();
      // Only the test result is stored here; the link itself is stored by Save Connection.
      await B.saveSection('evaluation', Object.assign({}, saved.evaluation, { [d.test]: { state, text, at: Date.now(), url } }));
      settings = await B.getSettings();
      B.ui.setBusy(btn, false);
    });
  });
  $('evalAtsClear').addEventListener('click', () => clearEval('ats'));
  $('evalTcClear').addEventListener('click', () => clearEval('tc'));
  async function clearEval(kind) {
    const d = evalDefs()[kind];
    $(d.url).value = '';
    fieldErr(d.err, '');
    const saved = await B.getSettings();
    await B.saveSection('evaluation', Object.assign({}, saved.evaluation, { [d.field]: '', [d.test]: null }));
    settings = await B.getSettings();
    setStatus(d.status, '', 'Not configured (optional). Link removed.');
  }

  async function saveConnection() {
    const ai = formAi();
    const bu = B.validateBaseUrl(ai.provider, ai.baseUrl);
    if (bu) { toast('error', bu); return false; }
    if (!fallbackCheck()) { toast('error', 'The fallback model must be different from the primary model.'); return false; }
    if (!validateSheets(false)) { toast('error', 'Fix the highlighted URL problems first.'); return false; }
    if (!validateJira()) { toast('error', 'Fix the Jira site URL first.'); return false; }
    if (!validateEval()) { toast('error', 'Fix the evaluation sheet links first.'); return false; }
    const typed = $('aiKey').value.trim();
    if (typed) { await B.saveApiKey(typed); hasSavedKey = true; }
    const prev = settings.ai;
    await B.saveSection('ai', Object.assign({}, ai, { lastTest: prev.lastTest, fallbackTest: ai.fallbackModel ? prev.fallbackTest : null }));
    const sheetsChanged = $('scriptUrl').value.trim() !== settings.sheets.scriptUrl || $('atsSheetUrl').value.trim() !== settings.sheets.atsSheetUrl || $('tcSheetUrl').value.trim() !== settings.sheets.testCaseSheetUrl || $('bugSheetUrl').value.trim() !== settings.sheets.bugSheetUrl;
    await B.saveSection('sheets', { scriptUrl: $('scriptUrl').value.trim(), atsSheetUrl: $('atsSheetUrl').value.trim(), testCaseSheetUrl: $('tcSheetUrl').value.trim(), bugSheetUrl: $('bugSheetUrl').value.trim(), lastTest: sheetsChanged ? null : settings.sheets.lastTest });

    const j = formJira();
    const typedToken = $('jiraToken').value.trim();
    if (typedToken) { await B.saveSecret('jiraToken', typedToken); hasJiraToken = true; }
    const pj = $('jiraProject');
    const projectKey = pj.disabled ? settings.jira.projectKey : pj.value;
    const opt = pj.selectedOptions && pj.selectedOptions[0];
    const projectName = projectKey ? ((opt && opt.value === projectKey ? opt.textContent.replace(/^[^—]*—\s*/, '') : settings.jira.projectName) || projectKey) : '';
    const jiraChanged = j.siteUrl !== settings.jira.siteUrl || j.email !== settings.jira.email || !!typedToken;
    if (jiraChanged || projectKey !== settings.jira.projectKey) await B.jira.clearCache();
    // Keep a test that was run with exactly these details (site, email and token; the token only as a hash).
    const lt = settings.jira.lastTest;
    const testMatches = !!(lt && lt.site === j.siteUrl && lt.email === j.email && (!typedToken || lt.tokenFp === await B.fingerprint('jira|' + typedToken)));
    await B.saveSection('jira', { siteUrl: j.siteUrl, email: j.email, projectKey, projectName, lastTest: testMatches ? lt : null });

    const ev = settings.evaluation;
    const atsUrl = $('evalAtsUrl').value.trim();
    const tcUrl = $('evalTcUrl').value.trim();
    await B.saveSection('evaluation', {
      atsSheetUrl: atsUrl, tcSheetUrl: tcUrl,
      atsTest: ev.atsTest && ev.atsTest.url === atsUrl ? ev.atsTest : null,
      tcTest: ev.tcTest && ev.tcTest.url === tcUrl ? ev.tcTest : null
    });

    settings = await B.getSettings();
    $('aiKey').value = '';
    $('aiKey').type = 'password';
    $('jiraToken').value = '';
    $('jiraToken').type = 'password';
    providerUi();
    jiraUi();
    const st = await B.getAiStatus();
    setStatus('aiStatus', st.ready ? 'ok' : 'warn', st.ready ? 'Saved. The tested primary model is active.' : `Saved. ${st.message} ${st.hint || ''}`.trim());
    if (ai.fallbackModel) {
      const fb = st.fallback || {};
      setStatus('aiFallbackStatus', fb.ready ? 'ok' : 'warn', fb.ready ? `Saved. Fallback model "${fb.model}" is active.` : `Saved. Fallback not active: ${fb.reason || 'test the primary model first.'}`);
    } else setStatus('aiFallbackStatus', '', 'No fallback model configured.');
    if (sheetsChanged) setStatus('sheetsStatus', '', 'Saved. Click Test Connection to verify the sheets.');
    if (!j.siteUrl) setStatus('jiraStatus', '', 'Jira not configured.');
    else if (!testMatches) setStatus('jiraStatus', '', 'Saved. Click Test Jira Connection to verify.');
    else if (!lt.ok) setStatus('jiraStatus', 'error', `Saved, but the last Jira test failed: ${lt.message}`);
    else if (projectKey) setStatus('jiraStatus', 'ok', `Saved. Stories are loaded from project ${projectKey}.`);
    else setStatus('jiraStatus', 'warn', 'Saved. Select a project so the Stories dropdown can load issues.');
    return true;
  }

  /* ================= ATS ================= */
  const atsCats = pills($('atsCats'), B.ATS_CATEGORIES, () => { fieldErr('atsCatsErr', ''); markDirty('ats'); });
  B.COUNT_OPTIONS.forEach((n) => $('atsCount').appendChild(el('option', { value: String(n), text: String(n) + (n === B.DEFAULT_COUNT ? ' (default)' : '') })));
  $('atsCount').addEventListener('change', () => markDirty('ats'));
  function loadAts() { atsCats.set(settings.ats.categories); $('atsCount').value = String(settings.ats.count); }
  async function saveAts() {
    const cats = atsCats.get();
    if (!fieldErr('atsCatsErr', cats.length ? '' : 'Select at least one category.')) return false;
    await B.saveSection('ats', { categories: cats, count: +$('atsCount').value });
    return true;
  }

  /* ================= TEST CASE ================= */
  const tcHeaders = listEditor($('tcHeaders'), { placeholder: 'Add a column header, e.g. Test Type', what: 'header', onChange: () => markDirty('testcase') });
  const tcCats = pills($('tcCats'), B.ATS_CATEGORIES, () => { fieldErr('tcCatsErr', ''); markDirty('testcase'); });
  B.COUNT_OPTIONS.forEach((n) => $('tcCount').appendChild(el('option', { value: String(n), text: String(n) + (n === B.DEFAULT_COUNT ? ' (default)' : '') })));
  $('tcCount').addEventListener('change', () => markDirty('testcase'));
  function loadTc() { tcHeaders.set(settings.testCase.headers); tcCats.set(settings.testCase.categories); $('tcCount').value = String(settings.testCase.count); }
  async function saveTc() {
    const cats = tcCats.get();
    if (!fieldErr('tcCatsErr', cats.length ? '' : 'Select at least one category.')) return false;
    await B.saveSection('testCase', { headers: tcHeaders.get(), categories: cats, count: +$('tcCount').value });
    return true;
  }

  /* ================= BUG ================= */
  const builtIn = B.DEFAULT_BUG_HEADERS.map((h) => h.toLowerCase());
  const bugHeaders = listEditor($('bugHeaders'), { placeholder: 'Add a header, e.g. Environment', what: 'header', builtIn, onChange: () => markDirty('bug') });
  const optEditors = {
    assignedTo: listEditor($('optAssigned'), { placeholder: 'Add an Assigned To option', what: 'option', onChange: () => markDirty('bug') }),
    priorities: listEditor($('optPriority'), { placeholder: 'Add a Priority option', what: 'option', onChange: () => markDirty('bug') }),
    severities: listEditor($('optSeverity'), { placeholder: 'Add a Severity option', what: 'option', onChange: () => markDirty('bug') }),
    statuses: listEditor($('optStatus'), { placeholder: 'Add a Bug Status option', what: 'option', onChange: () => markDirty('bug') })
  };
  function loadBug() {
    bugHeaders.set(settings.bug.headers);
    Object.entries(optEditors).forEach(([k, ed]) => ed.set(settings.bug[k]));
  }
  async function saveBug() {
    const v = { headers: bugHeaders.get() };
    Object.entries(optEditors).forEach(([k, ed]) => { v[k] = ed.get(); });
    await B.saveSection('bug', v);
    return true;
  }

  /* ---------- Save / Clear (current section only) ---------- */
  const SAVE = { connection: saveConnection, ats: saveAts, testcase: saveTc, bug: saveBug };
  const LOAD = { connection: loadConnection, ats: loadAts, testcase: loadTc, bug: loadBug };
  const STORE_NAMES = { connection: ['ai', 'sheets', 'jira', 'evaluation'], ats: ['ats'], testcase: ['testCase'], bug: ['bug'] };
  const LABEL = { connection: 'Connection', ats: 'ATS', testcase: 'Test Case', bug: 'Bug Sheet Filler' };

  $('btnSaveSec').addEventListener('click', async () => {
    const btn = $('btnSaveSec');
    B.ui.setBusy(btn, true, 'Saving…');
    try {
      if (await SAVE[current]()) {
        settings = await B.getSettings();
        dirty.delete(current);
        refreshDirty();
        toast('success', `${LABEL[current]} settings saved.` + await syncActiveProfile());
      }
    } catch (e) {
      toast('error', 'Could not save: ' + B.errorText(e));
    } finally {
      B.ui.setBusy(btn, false);
    }
  });

  $('btnClearSec').addEventListener('click', async () => {
    const extra = current === 'connection' ? '\n\nThis removes the saved AI key and models, the Apps Script URL, the sheet links, the Jira connection (token included) and the evaluation sheet links.' : '\n\nDefaults are restored for this section only.';
    if (!(await B.ui.confirm(`Clear ${LABEL[current]} settings?`, `Reset the ${LABEL[current]} settings?${extra}`, 'Clear', true))) return;
    try {
      for (const n of STORE_NAMES[current]) await B.clearSection(n);
      if (current === 'connection') { hasSavedKey = false; hasJiraToken = false; }
      settings = await B.getSettings();
      LOAD[current]();
      dirty.delete(current);
      refreshDirty();
      toast('success', `${LABEL[current]} settings cleared.` + await syncActiveProfile());
    } catch (e) {
      toast('error', 'Could not clear: ' + B.errorText(e));
    }
  });

  /* ---------- profiles / import / export ---------- */
  async function loadProfiles() {
    const profiles = await B.getProfiles();
    const sel = $('profileSel');
    sel.textContent = '';
    sel.appendChild(el('option', { value: '', text: '(no profile)' }));
    Object.keys(profiles).sort().forEach((n) => sel.appendChild(el('option', { value: n, text: n })));
    // The profile chosen last stays selected; its settings are the saved settings, so nothing is re-imported
    // (re-importing would reset the tested connections).
    activeProfile = await B.getActiveProfile();
    sel.value = activeProfile;
    sel.title = activeProfile ? `Active profile "${activeProfile}": Save also updates this profile` : 'No profile selected';
  }
  let activeProfile = '';
  /** Keeps the active profile in step with the saved settings (API key and tokens are never stored in profiles). */
  async function syncActiveProfile() {
    if (!activeProfile) return '';
    await B.saveProfile(activeProfile);
    return ` Profile "${activeProfile}" updated.`;
  }
  function reloadAll() { SECTIONS.forEach((s) => LOAD[s]()); dirty.clear(); refreshDirty(); }

  $('profileSel').addEventListener('change', async () => {
    const name = $('profileSel').value;
    if (!name) {
      await B.setActiveProfile('');
      await loadProfiles();
      toast('info', 'No profile selected. The current settings are kept and are no longer saved into a profile.');
      return;
    }
    if (!(await B.ui.confirm('Load profile?', `Replace all current settings (except the API key) with profile "${name}"?\nAI and sheet connections will need to be tested again.`, 'Load'))) { $('profileSel').value = activeProfile; return; }
    try {
      await B.loadProfile(name);
      await B.setActiveProfile(name);
      await loadProfiles();
      settings = await B.getSettings();
      reloadAll();
      toast('success', `Profile "${name}" loaded. It stays selected next time, and Save keeps it up to date.`);
    } catch (e) { toast('error', B.errorText(e)); }
  });
  $('profileSave').addEventListener('click', async () => {
    if (dirty.size) { toast('warn', 'Save your changes first; profiles store saved settings.'); return; }
    const name = (prompt('Profile name (for example: Project Alpha):') || '').trim();
    if (!name) return;
    const existing = await B.getProfiles();
    if (existing[name] && !(await B.ui.confirm('Overwrite profile?', `A profile named "${name}" already exists. Overwrite it?`, 'Overwrite'))) return;
    try { await B.saveProfile(name); await B.setActiveProfile(name); await loadProfiles(); toast('success', `Profile "${name}" saved (API key not included).`); } catch (e) { toast('error', B.errorText(e)); }
  });
  $('profileDelete').addEventListener('click', async () => {
    const name = $('profileSel').value;
    if (!name) { toast('warn', 'Select a profile to delete.'); return; }
    if (!(await B.ui.confirm('Delete profile?', `Delete profile "${name}"? Current settings are not changed.`, 'Delete', true))) return;
    await B.deleteProfile(name);
    await loadProfiles();   // deleting the active profile leaves no profile selected
    toast('success', `Profile "${name}" deleted.`);
  });
  $('btnExport').addEventListener('click', async () => {
    const data = await B.exportSettings();
    B.ui.download(new TextEncoder().encode(JSON.stringify(data, null, 2)), `qas-daily-helper-settings-${B.todayISO()}.json`, 'application/json');
    toast('success', 'Configuration exported (API key not included).');
  });
  $('btnImport').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async () => {
    const f = $('importFile').files && $('importFile').files[0];
    $('importFile').value = '';
    if (!f) return;
    try {
      if (f.size > 1024 * 1024) throw new B.AppError('IMPORT', 'The file is too large to be a configuration export.');
      let obj;
      try { obj = JSON.parse(await f.text()); } catch (e) { throw new B.AppError('IMPORT', 'The file is not valid JSON.'); }
      if (!(await B.ui.confirm('Import configuration?', 'Replace the sections contained in this file? The API key is not changed. Connections will need to be tested again.', 'Import'))) return;
      await B.importSettings(obj);
      settings = await B.getSettings();
      reloadAll();
      toast('success', 'Configuration imported.' + await syncActiveProfile());
    } catch (e) { toast('error', 'Import failed: ' + B.errorText(e)); }
  });

  /* ---------- back ---------- */
  $('btnBack').addEventListener('click', async () => {
    if (dirty.size && !(await B.ui.confirm('Leave without saving?', `You have unsaved changes in: ${[...dirty].map((d) => LABEL[d]).join(', ')}.`, 'Leave', true))) return;
    location.href = '../sidepanel/sidepanel.html';
  });

  /* ---------- start ---------- */
  reloadAll();
  await loadProfiles();
  select((location.hash || '#connection').slice(1));
})();
