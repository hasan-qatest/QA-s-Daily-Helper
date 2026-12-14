/**
 * QA's Daily Helper - Automation Script tab
 *
 * Framework -> language compatibility comes from B.FRAMEWORKS: unsupported languages are shown
 * but disabled; Cucumber (BDD) and Rest Assured (API) lock the language.
 * UI frameworks: generated from ATS / Test Cases (AI) and optionally an existing project ZIP.
 * Rest Assured: generated from the saved API configurations (no AI involved).
 * Download is enabled only after a ZIP was generated AND verified.
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const { el, icon } = B.ui;
  const toast = B.ui.tabToast('automation');
  B.tabs = B.tabs || {};

  const MAX_ZIP = 25 * 1024 * 1024;
  let ws = null;
  let zipUpload = null;     // { name, bytes }
  let result = null;        // last successful generation (memory only)
  let busy = false;
  let apis = [];            // saved Rest Assured API configurations
  let editing = null;       // API being edited (copy) or null

  const msg = (k, t) => B.ui.setMsg($('au_msg'), k, t);
  const fw = () => B.framework($('au_framework').value);
  const isApi = () => !!(fw() && fw().api);

  /* ======================= framework / language ======================= */
  function renderLanguages(selectDefault) {
    const f = fw();
    const sel = $('au_language');
    const prev = sel.value;
    sel.textContent = '';
    B.LANGUAGES.forEach((l) => {
      const ok = f.languages.includes(l.id);
      sel.appendChild(el('option', { value: l.id, text: l.label + (ok ? (l.id === f.defaultLanguage ? ' (default)' : '') : ' (not supported)'), disabled: !ok }));
    });
    sel.value = !selectDefault && f.languages.includes(prev) ? prev : f.defaultLanguage;
    sel.disabled = !!f.locked;
    sel.title = f.locked ? `${f.label} supports ${B.LANGUAGES.find((l) => l.id === f.defaultLanguage).label} only` : '';
    $('au_lang_help').textContent = f.locked
      ? `${f.label} uses ${B.LANGUAGES.find((l) => l.id === f.defaultLanguage).label} only, so the language is fixed.`
      : `${f.label} supports: ${f.languages.map((id) => B.LANGUAGES.find((l) => l.id === id).label).join(', ')}.`;
  }

  function applyMode() {
    const api = isApi();
    $('au_sources_card').classList.toggle('hidden', api);
    $('au_ui_opts').classList.toggle('hidden', api);
    $('au_api_card').classList.toggle('hidden', api ? !!editing : true);
    $('au_api_editor').classList.toggle('hidden', !(api && editing));
    $('au_empty').textContent = api
      ? 'Configure and tick one or more APIs, then Generate a Maven + Rest Assured + TestNG project and download it as a ZIP.'
      : 'Generate ATS or Test Cases first, then generate a complete, runnable framework and download it as a ZIP.';
    updateButtons();
  }

  /* ======================= sources (UI frameworks) ======================= */
  function availableSources() {
    return {
      ats: ws && ws.ats && ws.ats.scenarios && ws.ats.scenarios.length ? ws.ats : null,
      testCases: ws && ws.testCases && ws.testCases.rows && ws.testCases.rows.length ? ws.testCases : null
    };
  }

  function renderSources() {
    const box = $('au_sources');
    const src = availableSources();
    const prev = {};
    box.querySelectorAll('input[type=checkbox]').forEach((c) => { prev[c.value] = c.checked; });
    box.textContent = '';
    [
      { id: 'ats', name: 'Acceptance Test Scenarios', data: src.ats, meta: src.ats ? `${src.ats.scenarios.length} scenarios · "${((src.ats.input || {}).title || '').slice(0, 40)}"` : 'not generated yet' },
      { id: 'testCases', name: 'Manual Test Cases', data: src.testCases, meta: src.testCases ? `${src.testCases.rows.length} test cases · "${((src.testCases.input || {}).title || '').slice(0, 40)}"` : 'not generated yet' }
    ].forEach((s) => {
      const cb = el('input', { type: 'checkbox', value: s.id, id: 'au_src_' + s.id, disabled: !s.data });
      cb.checked = !!s.data && (prev[s.id] !== undefined ? prev[s.id] : true);
      cb.addEventListener('change', updateButtons);
      box.appendChild(el('label', { class: 'source' + (s.data ? '' : ' unavailable'), for: 'au_src_' + s.id }, cb, el('span', { class: 'src-name', text: s.name }), el('span', { class: 'src-meta', text: s.meta })));
    });
    updateButtons();
  }

  function selectedSources() {
    const src = availableSources();
    const out = {};
    if (src.ats && $('au_src_ats') && $('au_src_ats').checked) out.ats = src.ats;
    if (src.testCases && $('au_src_testCases') && $('au_src_testCases').checked) out.testCases = src.testCases;
    return out;
  }

  const selectedApis = () => apis.filter((a) => a.selected);

  function updateButtons() {
    let can;
    let why = '';
    if (isApi()) {
      can = !editing && selectedApis().length > 0;
      if (!can) why = editing ? 'Save or cancel the API you are editing first' : apis.length ? 'Tick at least one API' : 'Add an API configuration first';
    } else {
      const s = selectedSources();
      can = !!(s.ats || s.testCases);
      if (!can) { const any = availableSources(); why = any.ats || any.testCases ? 'Select at least one source' : 'Generate ATS or Test Cases first'; }
    }
    $('au_generate').disabled = busy || !can;
    $('au_generate').title = why;
    $('au_download').disabled = busy || !(result && result.zipBytes);
    $('au_empty').classList.toggle('hidden', !!result);
  }

  function invalidate() {
    if (!result) return;
    result = null;
    $('au_files').textContent = '';
    msg('info', 'Options changed. Generate again to build a new ZIP.');
    updateButtons();
  }

  function renderFiles(files) {
    const ul = $('au_files');
    ul.textContent = '';
    const show = files.filter((f) => f.status !== 'kept');
    const kept = files.length - show.length;
    show.sort((a, b) => a.path.localeCompare(b.path)).forEach((f) => {
      ul.appendChild(el('li', {}, el('span', { class: f.status === 'modified' ? 'tag-mod' : 'tag-new', text: f.status === 'modified' ? 'M ' : '+ ' }), f.path));
    });
    if (kept) ul.appendChild(el('li', { class: 'muted', text: `… ${kept} existing file(s) kept unchanged` }));
  }

  /* ======================= API collection (Rest Assured) ======================= */
  async function saveApis() {
    await B.saveApis(apis);
  }

  function renderApiList() {
    const ul = $('api_list');
    ul.textContent = '';
    apis.forEach((a) => {
      const v = B.restAssured.validateApi(a, apis);
      const cb = el('input', { type: 'checkbox', id: 'api_sel_' + a.id, 'aria-label': `Include ${a.name} in generation` });
      cb.checked = a.selected;
      cb.addEventListener('change', async () => { a.selected = cb.checked; await saveApis(); invalidate(); updateButtons(); });
      const edit = el('button', { type: 'button', class: 'icon-btn', title: 'Edit API', 'aria-label': `Edit ${a.name}` }, icon('settings', 14));
      edit.addEventListener('click', () => openEditor(a));
      const del = el('button', { type: 'button', class: 'icon-btn danger', title: 'Delete API', 'aria-label': `Delete ${a.name}` }, icon('trash', 14));
      del.addEventListener('click', async () => {
        if (!(await B.ui.confirm('Delete API?', `Delete the API configuration "${a.name}"? This cannot be undone.`, 'Delete', true))) return;
        apis = apis.filter((x) => x.id !== a.id);
        await saveApis();
        renderApiList();
        invalidate();
        toast('success', `"${a.name}" deleted.`);
      });
      const main = el('div', { class: 'api-main' },
        el('div', { class: 'api-name', text: a.name || '(unnamed)', title: a.name }),
        el('div', { class: 'api-url', text: a.endpoint, title: a.endpoint }),
        v.errors.length ? el('div', { class: 'api-warn', text: v.errors[0] }) : null);
      ul.appendChild(el('li', { class: 'api-item' + (v.errors.length ? ' invalid' : '') }, cb,
        el('span', { class: 'method m-' + a.method.toLowerCase(), text: a.method }), main, edit, del));
    });
    $('api_empty').classList.toggle('hidden', apis.length > 0);
    updateButtons();
  }

  /* ---- key/value editor (headers, query parameters) ---- */
  function kvEditor(container, rows, placeholders) {
    container.textContent = '';
    const draw = () => {
      container.textContent = '';
      rows.forEach((r, i) => {
        const k = el('input', { type: 'text', placeholder: placeholders[0], 'aria-label': `${placeholders[0]} ${i + 1}`, spellcheck: false });
        const v = el('input', { type: 'text', placeholder: placeholders[1], 'aria-label': `${placeholders[1]} ${i + 1}`, spellcheck: false });
        k.value = r.key; v.value = r.value;
        k.addEventListener('input', () => { r.key = k.value; });
        v.addEventListener('input', () => { r.value = v.value; });
        const del = el('button', { type: 'button', class: 'icon-btn danger', title: 'Remove', 'aria-label': `Remove row ${i + 1}` }, icon('x', 12));
        del.addEventListener('click', () => { rows.splice(i, 1); draw(); });
        container.appendChild(el('div', { class: 'kv-row' }, k, v, del));
      });
      const add = el('button', { type: 'button', class: 'link-btn', text: `+ Add ${placeholders[2]}` });
      add.addEventListener('click', () => { rows.push({ key: '', value: '' }); draw(); container.querySelectorAll('.kv-row input')[rows.length * 2 - 2].focus(); });
      container.appendChild(add);
    };
    draw();
  }

  function renderAuthFields() {
    const a = editing.auth;
    const box = $('api_auth_fields');
    box.textContent = '';
    const field = (label, key, ph) => {
      const id = 'api_auth_' + key;
      const inp = el('input', { type: 'text', id, placeholder: ph, spellcheck: false });
      inp.value = a[key] || '';
      inp.addEventListener('input', () => { a[key] = inp.value; });
      box.appendChild(el('div', {}, el('label', { class: 'lbl sub', for: id, text: label }), inp));
    };
    if (a.type === 'bearer') field('Token environment variable', 'tokenEnv', 'API_TOKEN');
    if (a.type === 'basic') { field('Username environment variable', 'usernameEnv', 'API_USERNAME'); field('Password environment variable', 'passwordEnv', 'API_PASSWORD'); }
    if (a.type === 'apikey') { field('Header name', 'headerName', 'x-api-key'); field('Key environment variable', 'keyEnv', 'API_KEY'); }
  }

  function renderAsserts() {
    const box = $('api_asserts');
    box.textContent = '';
    editing.assertions.forEach((x, i) => {
      const path = el('input', { type: 'text', placeholder: 'data.id', 'aria-label': `JSONPath ${i + 1}`, spellcheck: false });
      path.value = x.path;
      path.addEventListener('input', () => { x.path = path.value; });
      const op = el('select', { 'aria-label': `Operator ${i + 1}` });
      B.JSONPATH_OPERATORS.forEach((o) => op.appendChild(el('option', { value: o.id, text: o.label })));
      op.value = x.operator;
      const exp = el('input', { type: 'text', placeholder: 'expected', 'aria-label': `Expected value ${i + 1}`, spellcheck: false });
      exp.value = x.expected;
      exp.addEventListener('input', () => { x.expected = exp.value; });
      const noValue = () => { exp.disabled = ['notNull', 'isNull'].includes(op.value); if (exp.disabled) { exp.value = ''; x.expected = ''; } };
      op.addEventListener('change', () => { x.operator = op.value; noValue(); });
      noValue();
      const del = el('button', { type: 'button', class: 'icon-btn danger', title: 'Remove assertion', 'aria-label': `Remove assertion ${i + 1}` }, icon('x', 12));
      del.addEventListener('click', () => { editing.assertions.splice(i, 1); renderAsserts(); });
      box.appendChild(el('div', { class: 'assert-row' }, path, op, exp, del));
    });
  }

  function setBodyType(t) {
    editing.bodyType = t;
    document.querySelectorAll('input[name=api_body_type]').forEach((r) => { r.checked = r.value === t; });
    $('api_body_wrap').classList.toggle('hidden', t === 'none');
    $('api_body').placeholder = t === 'xml' ? '<user>\n  <name>QA User</name>\n</user>' : '{\n  "name": "QA User"\n}';
    B.ui.setMsg($('api_body_msg'), '', '');
  }

  function openEditor(api) {
    editing = B.restAssured.normalizeApi(api || { id: '', method: 'GET', expectedStatus: '200', selected: true });
    editing.headers = editing.headers.map((h) => Object.assign({}, h));
    editing.query = editing.query.map((h) => Object.assign({}, h));
    $('api_editor_title').textContent = api ? `Edit API: ${editing.name}` : 'New API';
    $('api_name').value = editing.name;
    $('api_method').value = editing.method;
    $('api_endpoint').value = editing.endpoint;
    kvEditor($('api_headers'), editing.headers, ['Header name', 'Value', 'header']);
    kvEditor($('api_query'), editing.query, ['Parameter', 'Value', 'query parameter']);
    $('api_auth_type').value = editing.auth.type;
    renderAuthFields();
    $('api_body').value = editing.body;
    setBodyType(editing.bodyType);
    $('api_status').value = editing.expectedStatus;
    $('api_ct').value = editing.validation.contentType;
    $('api_maxms').value = editing.validation.maxResponseMs;
    $('api_contains').value = editing.validation.bodyContains;
    renderAsserts();
    B.ui.setMsg($('api_errors'), '', '');
    applyMode();
    $('au_api_editor').scrollIntoView({ block: 'start' });
    $('api_name').focus();
  }

  function closeEditor() {
    editing = null;
    applyMode();
    renderApiList();
  }

  function collectEditor() {
    return B.restAssured.normalizeApi(Object.assign({}, editing, {
      name: $('api_name').value,
      method: $('api_method').value,
      endpoint: $('api_endpoint').value,
      body: $('api_body').value,
      expectedStatus: $('api_status').value,
      validation: { contentType: $('api_ct').value, maxResponseMs: $('api_maxms').value, bodyContains: $('api_contains').value }
    }));
  }

  async function onSaveApi() {
    const api = collectEditor();
    const v = B.restAssured.validateApi(api, apis);
    if (v.errors.length) {
      B.ui.setMsg($('api_errors'), 'error', 'Please fix:\n• ' + v.errors.join('\n• '));
      return;
    }
    if (!api.id) api.id = B.newId();
    api.updatedAt = Date.now();
    const i = apis.findIndex((x) => x.id === api.id);
    if (i >= 0) apis[i] = api; else apis.push(api);
    try {
      await saveApis();
    } catch (e) {
      B.ui.setMsg($('api_errors'), 'error', B.errorText(e));
      return;
    }
    invalidate();
    closeEditor();
    toast(v.warnings.length ? 'warn' : 'success', `API "${api.name}" saved.` + (v.warnings.length ? '\n' + v.warnings.join('\n') : ''), v.warnings.length ? 9000 : 3000);
  }

  function initApiEditor() {
    B.HTTP_METHODS.forEach((m) => $('api_method').appendChild(el('option', { value: m, text: m })));
    B.AUTH_TYPES.forEach((a) => $('api_auth_type').appendChild(el('option', { value: a.id, text: a.label })));
    $('api_auth_type').addEventListener('change', () => { editing.auth.type = $('api_auth_type').value; renderAuthFields(); });
    document.querySelectorAll('input[name=api_body_type]').forEach((r) => r.addEventListener('change', () => setBodyType(r.value)));
    $('api_body_validate').addEventListener('click', () => {
      const err = B.restAssured.validateBody(editing.bodyType, $('api_body').value);
      B.ui.setMsg($('api_body_msg'), err ? 'error' : 'success', err || `Valid ${editing.bodyType.toUpperCase()}.`);
    });
    $('api_body_format').addEventListener('click', () => {
      const t = $('api_body').value.trim();
      if (!t) return;
      if (editing.bodyType === 'json') {
        try { $('api_body').value = JSON.stringify(JSON.parse(t), null, 2); B.ui.setMsg($('api_body_msg'), 'success', 'Formatted.'); } catch (e) { B.ui.setMsg($('api_body_msg'), 'error', 'Cannot format: ' + e.message); }
      } else {
        const err = B.restAssured.validateBody('xml', t);
        if (err) { B.ui.setMsg($('api_body_msg'), 'error', err); return; }
        let depth = 0;
        $('api_body').value = t.replace(/>\s*</g, '>\n<').split('\n').map((line) => {
          if (/^<\//.test(line)) depth = Math.max(0, depth - 1);
          const out = '  '.repeat(depth) + line;
          if (/^<[^!?/][^>]*[^/]>$/.test(line) && !/<\/[^>]+>$/.test(line)) depth++;
          return out;
        }).join('\n');
        B.ui.setMsg($('api_body_msg'), 'success', 'Formatted.');
      }
    });
    $('api_body').addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); $('api_body').setRangeText('  ', $('api_body').selectionStart, $('api_body').selectionEnd, 'end'); }
    });
    $('api_assert_add').addEventListener('click', () => { editing.assertions.push({ path: '', operator: 'equals', expected: '' }); renderAsserts(); });
    $('au_api_editor').addEventListener('input', () => B.ui.setMsg($('api_errors'), '', ''));
    $('api_add').addEventListener('click', () => openEditor(null));
    $('api_cancel').addEventListener('click', closeEditor);
    $('api_save').addEventListener('click', onSaveApi);
  }

  /* ======================= existing ZIP (UI frameworks) ======================= */
  async function onZipChosen() {
    const f = $('au_zip').files && $('au_zip').files[0];
    $('au_zip').value = '';
    if (!f) return;
    const info = $('au_zip_info');
    try {
      if (!/\.zip$/i.test(f.name)) throw new B.AppError('ZIP_INVALID', 'Only .zip files are accepted.');
      if (f.size > MAX_ZIP) throw new B.AppError('ZIP_LIMIT', `The ZIP is too large (${(f.size / 1048576).toFixed(1)} MB; max 25 MB). Remove node_modules, venv, target and reports, then zip again.`);
      const bytes = new Uint8Array(await f.arrayBuffer());
      const r = await B.readZip(bytes, { want: () => false }); // structure / traversal / encryption checks
      zipUpload = { name: f.name, bytes, fileCount: r.fileCount, unsafe: r.skipped.filter((s) => /unsafe/.test(s.reason)).length };
      $('au_zip_name').textContent = `${f.name} (${(f.size / 1024).toFixed(0)} KB)`;
      $('au_zip_remove').classList.remove('hidden');
      info.textContent = `${r.fileCount} files found. The project will be analysed and extended; existing files are kept.` + (zipUpload.unsafe ? ` ${zipUpload.unsafe} entr${zipUpload.unsafe === 1 ? 'y' : 'ies'} with unsafe paths will be ignored.` : '');
      info.classList.remove('hidden');
      invalidate();
    } catch (e) {
      zipUpload = null;
      $('au_zip_name').textContent = 'No file chosen';
      $('au_zip_remove').classList.add('hidden');
      info.classList.add('hidden');
      toast('error', 'ZIP rejected: ' + B.errorText(e));
    }
  }

  /* ======================= generate / download ======================= */
  async function onGenerate() {
    if (busy) return;
    const f = fw();
    const lang = $('au_language').value;
    if (!f) { msg('error', 'Select a framework.'); return; }
    if (!lang || !B.isCompatible(f.id, lang)) { msg('error', `Select a language supported by ${f.label}.`); return; }

    let sources = {};
    let selected = [];
    if (f.api) {
      selected = selectedApis();
      if (!selected.length) { msg('error', 'Tick at least one API configuration.'); return; }
      const bad = selected.map((a) => ({ a, v: B.restAssured.validateApi(a, apis) })).filter((x) => x.v.errors.length);
      if (bad.length) { msg('error', 'Fix these APIs first (click the edit icon):\n' + bad.map((x) => `• ${x.a.name || '(unnamed)'}: ${x.v.errors[0]}`).join('\n')); return; }
    } else {
      sources = selectedSources();
      if (!sources.ats && !sources.testCases) { msg('error', 'Select at least one source (ATS or Test Cases).'); return; }
      const baseUrl = $('au_base_url').value.trim();
      if (baseUrl && !/^https?:\/\/[^\s]+$/i.test(baseUrl)) { msg('error', 'Application URL must start with http:// or https://'); return; }
      if (!(await B.panel.requireAi())) return;
    }

    busy = true;
    result = null;
    $('au_files').textContent = '';
    updateButtons();
    B.ui.setBusy($('au_generate'), true, 'Generating…');
    $('au_progress').classList.remove('hidden');
    const progress = (t) => { $('au_progress_text').textContent = t; };
    msg('', '');
    try {
      const res = await B.automation.generate({
        framework: f.id, language: lang, sources, apis: selected,
        additional: $('au_add').value.trim(), baseUrl: $('au_base_url').value.trim(),
        existingZip: !f.api && zipUpload ? zipUpload.bytes : null,
        onProgress: progress
      });
      result = res;
      renderFiles(res.files);
      const langL = B.LANGUAGES.find((x) => x.id === lang).label;
      const usedSources = f.api ? [`${selected.length} API configuration(s)`] : [sources.ats && 'ATS', sources.testCases && 'Test Cases'].filter(Boolean);
      await B.updateWorkspace({ automation: { framework: f.id, language: lang, frameworkLabel: f.label, languageLabel: langL, fileCount: res.files.length, testCount: res.testCount, sources: usedSources, basedOnExisting: res.basedOnExisting, generatedAt: Date.now(), zipName: res.zipName } });
      await B.logActivity('automation', f.api
        ? `Generated a Rest Assured (Java) API automation project for ${selected.length} API(s): ${selected.map((a) => a.method + ' ' + a.name).join(', ')}`
        : `Generated a ${f.label} + ${langL} automation ${res.basedOnExisting ? 'update for the existing project' : 'framework'} with ${res.files.length} files and about ${res.testCount} test(s) from ${usedSources.join(' and ')}`);
      msg(res.warnings.length ? 'warn' : 'success', `ZIP ready: ${res.zipName} (${(res.zipBytes.length / 1024).toFixed(0)} KB, ${res.files.length} files, ${f.api ? res.testCount + ' API test class(es)' : '~' + res.testCount + ' tests'}). Click Download Script.` + (res.warnings.length ? '\n' + res.warnings.join('\n') : ''));
    } catch (e) {
      B.log.error('automation', 'Generate failed', { code: e.code, message: e.message });
      msg('error', 'Generation failed: ' + B.errorText(e));
    } finally {
      busy = false;
      $('au_progress').classList.add('hidden');
      B.ui.setBusy($('au_generate'), false);
      updateButtons();
    }
  }

  async function init() {
    B.FRAMEWORKS.forEach((f) => $('au_framework').appendChild(el('option', { value: f.id, text: f.label + (f.id === 'playwright' ? ' (default)' : '') })));
    $('au_framework').value = 'playwright';
    renderLanguages(true);
    $('au_framework').addEventListener('change', () => {
      if (editing) closeEditor();
      renderLanguages(true); // switching framework selects that framework's default language
      applyMode();
      invalidate();
    });
    $('au_language').addEventListener('change', () => {
      if (!B.isCompatible($('au_framework').value, $('au_language').value)) renderLanguages(true);
      invalidate();
    });
    $('au_zip_btn').addEventListener('click', () => $('au_zip').click());
    $('au_zip').addEventListener('change', onZipChosen);
    $('au_zip_remove').addEventListener('click', () => {
      zipUpload = null;
      $('au_zip_name').textContent = 'No file chosen';
      $('au_zip_remove').classList.add('hidden');
      $('au_zip_info').classList.add('hidden');
      invalidate();
    });
    initApiEditor();
    $('au_generate').addEventListener('click', onGenerate);
    $('au_download').addEventListener('click', () => {
      if (!result || !result.zipBytes) return;
      B.ui.download(result.zipBytes, result.zipName, 'application/zip');
      toast('success', `Downloading ${result.zipName}`);
    });
    try {
      apis = (await B.getApis()).map((a) => B.restAssured.normalizeApi(a));
    } catch (e) {
      toast('error', 'Could not load the saved API configurations: ' + B.errorText(e));
    }
    renderApiList();
    applyMode();
  }

  B.tabs.automation = {
    /** Clear All: uploaded project ZIP and the generated result (saved API configurations are kept). */
    clearAll() {
      zipUpload = null;
      result = null;
      if ($('au_zip_name')) $('au_zip_name').textContent = 'No file chosen';
      if ($('au_zip_remove')) $('au_zip_remove').classList.add('hidden');
      if ($('au_zip_info')) $('au_zip_info').classList.add('hidden');
      if ($('au_files')) $('au_files').textContent = '';
      msg('', '');
      if (typeof updateButtons === 'function' && $('au_generate')) { try { updateButtons(); } catch (e) { /* not initialised */ } }
    },
    init: () => { init().catch((e) => toast('error', 'Automation tab failed to load: ' + B.errorText(e))); },
    onShow: async () => {
      ws = await B.getWorkspace();
      renderSources();
    }
  };
})();
