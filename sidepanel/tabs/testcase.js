/**
 * QA's Daily Helper - Test Case tab
 * Story input (manual, Jira or imported ATS) -> AI -> editable table (configured headers only)
 * -> copy / submit to the Test Case Google Sheet through Apps Script (rows appended, nothing overwritten).
 * Evaluation Test Cases reviews the table (or the Evaluation Input Sheet) without changing anything automatically.
 *
 * Row objects hold the configured headers plus hidden keys that start with "_" (never shown, copied
 * or submitted): _uid (stable key), _manual (added with +), _eval (added from the evaluation).
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const { el, icon } = B.ui;
  const toast = B.ui.tabToast('testcase');
  B.tabs = B.tabs || {};

  let shot = null;
  let picker = null;
  let evaluation = null;
  let headers = [];
  let rows = [];
  let edited = false;
  let submitting = false;
  let submissionId = null;   // stays the same until the content changes (safe retry)
  let saveTimer = null;
  let cfg = null;
  let jiraKey = '';
  let importedAts = null;    // { title, scenarios:[{id, category, text}], importedAt } snapshot from the ATS tab
  let uidSeq = 0;

  const msg = (k, t) => B.ui.setMsg($('tc_msg'), k, t);
  const newUid = () => 'R' + (++uidSeq);
  const idHeader = () => headers.find((h) => /\bid\b/i.test(h));
  /** Only the configured columns (hidden "_" keys removed) - used for submit. */
  const visible = (r) => { const o = {}; headers.forEach((h) => { o[h] = r[h] || ''; }); return o; };

  function contentChanged() {
    edited = true;
    submissionId = null;
    persist();
    updateButtons();
  }

  let pending = false;
  // Saves run one after another; persistNow() always waits for a save that is already running.
  let saving = Promise.resolve();
  function persistNow(force) {
    clearTimeout(saveTimer);
    if (pending || force) {
      pending = false;
      saving = saving.then(saveNow, saveNow);
    }
    return saving;
  }
  async function saveNow() {
    const ws = await B.getWorkspace();
    await B.updateWorkspace({
      testCases: Object.assign({}, ws.testCases || {}, {
        input: { title: $('tc_title').value, description: $('tc_desc').value, additional: $('tc_add').value, jiraKey },
        headers, rows, edited, importedAts
      })
    });
  }
  function persist() {
    pending = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 300);
  }
  window.addEventListener('pagehide', () => { persistNow(); });

  function updateButtons() {
    $('tc_submit').disabled = submitting || !rows.length;
    $('tc_count').textContent = String(rows.length);
    $('tc_empty').classList.toggle('hidden', rows.length > 0);
  }

  /** Next TC id: one more than the highest number used (keeps the existing prefix, e.g. TC_007). */
  function nextTcId() {
    const h = idHeader();
    if (!h) return '';
    let max = 0;
    let prefix = 'TC_';
    let width = 3;
    rows.forEach((r) => {
      const m = /^(.*?)(\d+)$/.exec(String(r[h] || '').trim());
      if (m && +m[2] >= max) { max = +m[2]; prefix = m[1] || prefix; width = Math.max(3, m[2].length); }
    });
    return prefix + String(max + 1).padStart(width, '0');
  }

  /** Evaluation id of a row: its ID-column value when unique, otherwise its hidden key. */
  function itemId(r) {
    const h = idHeader();
    const v = h ? String(r[h] || '').trim() : '';
    if (v && rows.filter((x) => String(x[h] || '').trim().toUpperCase() === v.toUpperCase()).length === 1) return v;
    return 'ROW-' + r._uid.slice(1);
  }
  const rowById = (id) => rows.find((r) => itemId(r).toUpperCase() === String(id).toUpperCase());

  function render() {
    const wrap = $('tc_table_wrap');
    wrap.textContent = '';
    if (!rows.length) { updateButtons(); return; }
    const thead = el('thead', {}, el('tr', {}, el('th', { text: '#' }), headers.map((h) => el('th', { text: h, scope: 'col' })), el('th', { 'aria-label': 'Actions' })));
    const tbody = el('tbody');
    rows.forEach((r, i) => {
      const num = el('td', { class: 'num' }, String(i + 1));
      if (r._eval) num.appendChild(el('span', { class: 'eval-dot', title: 'Added by evaluation', 'aria-label': 'Added by evaluation', text: 'E' }));
      const tr = el('tr', { 'data-uid': r._uid }, num);
      headers.forEach((h) => {
        const ta = el('textarea', { rows: 2, 'aria-label': `${h}, row ${i + 1}` });
        ta.value = r[h] || '';
        ta.addEventListener('input', () => { r[h] = ta.value; contentChanged(); });
        ta.addEventListener('paste', (e) => B.onRichPaste && B.onRichPaste(e));
        tr.appendChild(el('td', {}, ta));
      });
      const del = el('button', { type: 'button', class: 'icon-btn danger', title: 'Delete this test case', 'aria-label': `Delete row ${i + 1}` }, icon('trash', 13));
      del.addEventListener('click', () => { rows.splice(i, 1); render(); contentChanged(); });
      const bug = el('button', { type: 'button', class: 'icon-btn bug-btn', title: 'Report a bug for this test case', 'aria-label': `Report a bug for test case ${i + 1}` }, icon('bug', 13));
      bug.addEventListener('click', () => reportBug(r));
      tr.appendChild(el('td', { class: 'act' }, el('div', { class: 'row-actions' }, bug, del)));
      tbody.appendChild(tr);
    });
    wrap.appendChild(el('table', { class: 'grid' }, thead, tbody));
    updateButtons();
  }

  /* ---------- imported ATS scenarios ---------- */
  /** Generated (non-manual) test cases that mention the scenario id, e.g. "ATS-3" (never "ATS-30"). */
  function relatedRows(atsId) {
    const re = new RegExp('\\b' + atsId.replace(/[-]/g, '[-_ ]?') + '(?!\\d)', 'i');
    return rows.filter((r) => !r._manual && headers.some((h) => re.test(String(r[h] || ''))));
  }

  function removeScenario(sc, alsoRows) {
    importedAts.scenarios = importedAts.scenarios.filter((x) => x.id !== sc.id);
    let n = 0;
    if (alsoRows) {
      const rel = new Set(relatedRows(sc.id));
      n = rel.size;
      rows = rows.filter((r) => !rel.has(r));
      render();
      contentChanged();
    }
    if (!importedAts.scenarios.length) importedAts = null;
    renderAts();
    persistNow(true);
    toast('success', `${sc.id} removed from the imported scenarios${alsoRows ? ` together with ${n} related test case(s)` : ''}.`);
  }

  /** Shows the imported ATS scenarios, each with its own remove icon. */
  function renderAts() {
    if ($('tc_cfg')) showConfig();
    const box = $('tc_ats_box');
    const list = $('tc_ats_list');
    list.textContent = '';
    if (!importedAts || !importedAts.scenarios.length) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    $('tc_ats_summary').textContent = `Test cases will be generated from the ${importedAts.scenarios.length} Acceptance Test Scenarios of "${importedAts.title || 'the ATS story'}"` +
      ' (plus the Title / Description below, if filled).';
    importedAts.scenarios.forEach((sc) => {
      const confirmHost = el('div', { class: 'sc-confirm' });
      const rm = el('button', { type: 'button', class: 'icon-btn danger sc-rm', title: `Remove ${sc.id}`, 'aria-label': `Remove imported scenario ${sc.id}` }, icon('x', 12));
      rm.addEventListener('click', () => {
        const rel = relatedRows(sc.id);
        if (!rel.length) { removeScenario(sc, false); return; }
        // Ask inline: remove the related generated test cases too, or keep them.
        confirmHost.textContent = '';
        const both = el('button', { type: 'button', class: 'btn sm danger', text: `Remove scenario + ${rel.length} test case(s)` });
        const only = el('button', { type: 'button', class: 'btn sm', text: 'Remove scenario only' });
        const cancel = el('button', { type: 'button', class: 'btn sm', text: 'Cancel' });
        both.addEventListener('click', () => removeScenario(sc, true));
        only.addEventListener('click', () => removeScenario(sc, false));
        cancel.addEventListener('click', () => { confirmHost.textContent = ''; });
        confirmHost.appendChild(el('div', { class: 'inline-confirm', role: 'group' },
          el('span', { text: `${rel.length} generated test case(s) reference ${sc.id}. Remove them too? Manually added test cases are never removed.` }),
          el('span', { class: 'ic-btns' }, both, only, cancel)));
        both.focus();
      });
      list.appendChild(el('li', { 'data-id': sc.id },
        el('span', { class: 'sc-id', text: sc.id }), el('span', { class: 'cat', text: sc.category }), el('span', { class: 'sc-text', text: sc.text }), rm, confirmHost));
    });
  }

  /** "Import from ATS": takes the scenarios generated in the ATS tab and fills Title / Description. */
  async function importFromAts() {
    if (B.tabs.ats && B.tabs.ats.beforeLeave) await B.tabs.ats.beforeLeave();
    const ws = await B.getWorkspace();
    const ats = ws.ats;
    const scenarios = ats && Array.isArray(ats.scenarios) ? ats.scenarios.filter((x) => x && String(x.text || '').trim()) : [];
    const i = (ats && ats.input) || {};
    if (!scenarios.length && !(i.title || i.description)) { toast('warn', 'The ATS tab has no scenarios or story yet. Generate ATS first, or enter a Title / Description here.'); return; }
    const curT = $('tc_title').value.trim();
    const curD = $('tc_desc').value.trim();
    const willChange = (curT && i.title && curT !== i.title.trim()) || (curD && i.description && curD !== i.description.trim());
    if (willChange && !(await B.ui.confirm('Replace Title and Description?', 'Replace the current Title and Description with the ATS story? (Choose Cancel to keep them and import only the scenarios.)', 'Replace'))) {
      // keep the user's text, still import the scenarios
    } else {
      if (i.title) $('tc_title').value = i.title;
      if (i.description) $('tc_desc').value = i.description;
      if (i.additional && !$('tc_add').value.trim()) $('tc_add').value = i.additional;
      if (i.jiraKey) { jiraKey = i.jiraKey; picker.setSelected(jiraKey); }
    }
    importedAts = scenarios.length ? { title: i.title || '', scenarios: scenarios.map((x, k) => ({ id: x.id || 'ATS-' + (k + 1), category: x.category, text: x.text })), importedAt: Date.now() } : null;
    renderAts();
    await persistNow(true);
    toast('success', scenarios.length ? `Imported ${scenarios.length} ATS scenario(s). Generate to create test cases from them.` : 'Story details copied (the ATS tab has no scenarios yet).');
  }

  /** Header that holds the test scenario / title of a row (first matching column, never "Expected"). */
  function scenarioHeader() {
    const cands = headers.filter((h) => !/expected/i.test(h));
    return cands.find((h) => /scenario/i.test(h)) || cands.find((h) => /title|summary|objective/i.test(h)) || cands.find((h) => /description/i.test(h)) || null;
  }

  /** Bug icon: open Bug Sheet Filler with THIS row's scenario and expected result. */
  async function reportBug(row) {
    await persistNow();
    const idH = idHeader();
    const scH = scenarioHeader();
    const exH = headers.find((h) => /expected/i.test(h));
    const tc = {
      id: idH ? String(row[idH] || '').trim() : '',
      scenario: scH ? String(row[scH] || '').trim() : '',
      expected: exH ? String(row[exH] || '').trim() : ''
    };
    if (!tc.scenario && !tc.expected) {
      B.ui.toast('warn', 'This test case has no scenario or expected result column to copy; the Bug tab opens with empty fields.', 0, 'bug');
    }
    B.panel.select('bug');
    await B.tabs.bug.prefillFromTestCase(tc);
  }

  /**
   * Count and coverage categories for THIS generation. With imported ATS scenarios they follow the ATS
   * (count = scenarios rounded up to the next multiple of 5, 5-50; categories = the scenarios' categories).
   * Without an import the Settings > Test Case values apply unchanged.
   */
  function effectiveCfg(base) {
    const sc = importedAts && importedAts.scenarios.length ? importedAts.scenarios : [];
    if (!sc.length) return Object.assign({}, base, { fromAts: false });
    const count = Math.min(50, Math.max(5, Math.ceil(sc.length / 5) * 5));
    const known = new Map(B.ATS_CATEGORIES.map((c) => [c.toLowerCase(), c]));
    const cats = [];
    sc.forEach((x) => { const c = known.get(String(x.category || '').trim().toLowerCase()); if (c && !cats.includes(c)) cats.push(c); });
    return Object.assign({}, base, { count, categories: cats.length ? cats : base.categories, fromAts: true });
  }

  async function showConfig() {
    cfg = effectiveCfg((await B.getSettings()).testCase);
    const line = $('tc_cfg');
    line.textContent = '';
    line.append('Generates ', el('span', { class: 'tag', text: String(cfg.count) }), ' test cases in: ');
    cfg.categories.forEach((c) => line.append(el('span', { class: 'tag', text: c }), ' '));
    line.append(cfg.fromAts ? el('span', { class: 'muted', text: '(from the imported ATS) ' }) : '', 'with ', el('span', { class: 'tag', text: String(cfg.headers.length) }), ' columns: ' + cfg.headers.join(', ') + '. ');
    const a = el('a', { text: 'Change', role: 'button', tabindex: '0' });
    a.addEventListener('click', () => B.panel.openSettings('testcase'));
    a.addEventListener('keydown', (e) => { if (e.key === 'Enter') B.panel.openSettings('testcase'); });
    line.append(a);
    if (rows.length && headers.join('|') !== cfg.headers.join('|')) {
      msg('warn', 'The configured columns changed since these test cases were generated. Submit uses the columns shown in the table; generate again to use the new columns.');
    }
  }

  /** Jira story picked: fill Title + Description (asks inline before replacing different text). */
  function onPick(issue) {
    return new Promise((resolve) => {
      const host = $('tc_pick_confirm');
      const t = $('tc_title').value.trim();
      const d = $('tc_desc').value.trim();
      const apply = () => {
        $('tc_title').value = issue.summary;
        $('tc_desc').value = issue.description || '';
        jiraKey = issue.key;
        persist();
        host.textContent = '';
        resolve(true);
      };
      if ((t && t !== issue.summary.trim()) || (d && d !== String(issue.description || '').trim())) {
        B.inlineConfirm(host, `Replace the current Title and Description with ${issue.key}?`, 'Replace', async () => apply(), {
          onCancel: () => { host.textContent = ''; picker.setSelected(jiraKey); resolve(false); }
        });
      } else apply();
    });
  }

  async function onGenerate() {
    const btn = $('tc_generate');
    const title = $('tc_title').value.trim();
    const description = $('tc_desc').value.trim();
    const atsScenarios = importedAts && importedAts.scenarios.length ? importedAts.scenarios : [];
    if (!title && !description && !atsScenarios.length && !$('tc_add').value.trim() && !shot.getImages().length) {
      msg('error', 'Enter a Title, Description or Additional Information, pick a Jira story, attach a screenshot, or click "Import from ATS" to generate test cases.');
      $('tc_title').focus();
      return;
    }
    const st = await B.panel.requireAi();
    if (!st) return;
    if (rows.length && edited && !(await B.ui.confirm('Replace edited test cases?', 'You have edited the current test cases. Generating again will replace them.', 'Generate again'))) return;

    cfg = effectiveCfg((await B.getSettings()).testCase);
    const images = shot.getImages();
    const input = { title, description, additional: $('tc_add').value.trim(), atsScenarios, headers: cfg.headers, categories: cfg.categories, count: cfg.count, imageCount: images.length };
    if (atsScenarios.length > cfg.count) toast('warn', `${atsScenarios.length} ATS scenarios but at most ${cfg.count} test cases can be generated at once: the most important scenarios are covered first. Remove some imported scenarios to cover all.`, 7000);
    B.ui.setBusy(btn, true, `Generating ${cfg.count} test cases…`);
    msg('info', `Writing ${cfg.count} test cases with columns: ${cfg.headers.join(', ')}. Large counts can take a minute…`);
    try {
      const p = B.buildTestCasePrompt(input);
      let meta = null;
      const json = await B.ai.generateJson({ system: p.system, user: p.user, images, maxTokens: p.maxTokens, timeoutMs: 180000, onStatus: (t) => msg('info', t), onModel: (m) => { meta = m; } });
      const res = B.normalizeTestCases(json, input);
      const shotInfo = B.summarizeScreenshotAnalysis(json, input);
      if (shotInfo.summary) res.warnings.unshift(shotInfo.summary);
      if (shotInfo.warning) res.warnings.push(shotInfo.warning);
      if (!res.rows.length) throw new B.AppError('AI_BAD_RESPONSE', 'The AI did not return any usable test cases.', null, 'Add more detail to the description and try again.');
      headers = cfg.headers.slice();
      rows = res.rows.map((r) => Object.assign(r, { _uid: newUid() }));
      edited = false;
      submissionId = null;
      render();
      await B.updateWorkspace({ testCases: { input: { title, description, additional: input.additional, jiraKey }, headers, rows, generatedAt: Date.now(), edited: false, submittedAt: null, importedAts } });
      await B.logActivity('testCase', `Generated ${rows.length} manual test cases for "${title || (importedAts && importedAts.title) || 'the imported ATS scenarios'}"${atsScenarios.length ? ' from ' + atsScenarios.length + ' ATS scenarios' : ''} (columns: ${headers.join(', ')})`);
      msg(res.warnings.some((w) => !/^Screenshot analysis/.test(w)) || (meta && meta.role === 'fallback') ? 'warn' : 'success',
        `Generated ${rows.length} test case(s). Review and edit the table, then Submit to the Test Case sheet.\n${B.modelNote(meta)}` + (res.warnings.length ? '\n' + res.warnings.join('\n') : ''));
    } catch (e) {
      B.log.error('testcase', 'Generate failed', { code: e.code, message: e.message });
      msg('error', 'Generation failed: ' + B.errorText(e) + '\nYour inputs and screenshots are kept; you can retry.');
    } finally {
      B.ui.setBusy(btn, false);
    }
  }

  async function onSubmit() {
    if (submitting) return;
    const clean = rows.filter((r) => headers.some((h) => String(r[h] || '').trim())).map(visible);
    if (!clean.length) { msg('error', 'There are no test cases with values to submit.'); return; }
    const settings = await B.getSettings();
    const sh = settings.sheets;
    if (!B.validateSheetUrl(sh.testCaseSheetUrl).ok || !B.validateScriptUrl(sh.scriptUrl).ok) {
      msg('error', 'The Test Case sheet link or Apps Script URL is not configured. Open Settings > Connection.');
      return;
    }
    const ok = await B.ui.confirm('Submit test cases?',
      `Append ${clean.length} test case row(s) to the Test Case sheet?\n\nColumns: ${headers.join(', ')}\nExisting rows are never changed; missing columns are added at the end of the header row.`, 'Submit');
    if (!ok) return;

    submitting = true;
    const btn = $('tc_submit');
    B.ui.setBusy(btn, true, 'Submitting…');
    if (!submissionId) submissionId = B.newId();
    try {
      const res = await B.callScript('submitRows', { rows: clean, headers, createMissingColumns: true, submissionId },
        { scriptUrl: sh.scriptUrl, sheetUrl: sh.testCaseSheetUrl, sheetName: 'Test Case sheet' });
      const ws = await B.getWorkspace();
      await B.updateWorkspace({ testCases: Object.assign({}, ws.testCases || {}, { submittedAt: Date.now() }) });
      if (!res.duplicate) await B.logActivity('testCase', `Submitted ${res.rowCount} test cases to the "${res.sheetName}" sheet (rows ${res.row}-${res.lastRow})`);
      msg('success', (res.duplicate ? 'These test cases were already submitted (repeat click detected); no rows were added again.\n' : 'Test cases submitted successfully.\n') +
        `Worksheet: "${res.sheetName}"\nRows: ${res.row}-${res.lastRow} (${res.rowCount})` +
        (res.createdColumns && res.createdColumns.length ? `\nNew columns created: ${res.createdColumns.join(', ')}` : ''));
      toast('success', 'Test cases submitted.');
    } catch (e) {
      B.log.error('testcase', 'Submit failed', { code: e.code, message: e.message });
      msg('error', 'Submission failed: ' + B.errorText(e) + '\nYour test cases are kept. You can retry safely: the same submission is never written twice.');
    } finally {
      submitting = false;
      B.ui.setBusy(btn, false);
      updateButtons();
    }
  }

  async function ensureHeaders() {
    if (!headers.length) headers = (await B.getSettings()).testCase.headers.slice();
  }

  async function init() {
    shot = B.createScreenshotPicker($('tc_shot'), { capture: true, storageKey: 'testcase' });
    picker = B.createStoryPicker($('tc_story'), { tab: 'testcase', onPick, onClear: () => { jiraKey = ''; persist(); } });
    $('tc_generate').addEventListener('click', onGenerate);
    $('tc_submit').addEventListener('click', onSubmit);
    ['tc_title', 'tc_desc', 'tc_add'].forEach((id) => $(id).addEventListener('input', persist));
    ['tc_desc', 'tc_add'].forEach((id) => $(id).addEventListener('paste', (e) => B.onRichPaste && B.onRichPaste(e)));
    $('tc_copy').addEventListener('click', (e) => B.ui.copy(rows.length ? B.rowsToTsv(headers, rows) : '', e.currentTarget));
    $('tc_add_row').addEventListener('click', async () => {
      await ensureHeaders();
      const r = { _uid: newUid(), _manual: true };
      headers.forEach((h) => { r[h] = ''; });
      const idH = idHeader();
      if (idH) r[idH] = nextTcId();
      rows.push(r);
      render();
      contentChanged();
      const wrap = $('tc_table_wrap');
      wrap.scrollTop = wrap.scrollHeight;
    });
    $('tc_from_ats').addEventListener('click', importFromAts);
    $('tc_ats_remove').addEventListener('click', () => { importedAts = null; renderAts(); persist(); toast('info', 'All ATS scenarios removed; test cases will be generated from the Title / Description.'); });
    $('tc_clear').addEventListener('click', async () => {
      if (!(await B.ui.confirm('Clear Test Case?', 'Clear the requirement fields, the generated test cases and the test case evaluation?', 'Clear', true))) return;
      await B.tabs.testcase.clearAll();
    });

    evaluation = B.createEvaluationPanel($('tc_eval'), {
      kind: 'tc', tab: 'testcase', title: 'Evaluation Test Cases', itemNoun: 'test case', listName: 'test case table',
      getItems: async () => rows.filter((r) => headers.some((h) => String(r[h] || '').trim())).map((r) => ({ id: itemId(r), row: visible(r) })),
      getContext: async () => {
        await ensureHeaders();
        return {
          title: $('tc_title').value.trim(), description: $('tc_desc').value.trim(), additional: $('tc_add').value.trim(), jiraKey,
          images: shot ? shot.getImages() : [],
          atsScenarios: importedAts ? importedAts.scenarios.slice() : [], headers: headers.slice()
        };
      },
      onRemove: async (id) => {
        const r = rowById(id);
        if (!r) return false;
        rows.splice(rows.indexOf(r), 1); render(); contentChanged();
        return true;
      },
      onApply: async (id, sug) => {
        const r = rowById(id);
        if (!r || !sug.fields) return false;
        Object.keys(sug.fields).forEach((h) => { if (headers.includes(h)) r[h] = sug.fields[h]; });
        render(); contentChanged();
        return true;
      },
      onAdd: async (items) => {
        await ensureHeaders();
        items.forEach((m) => {
          const r = { _uid: newUid(), _eval: true };
          headers.forEach((h) => { r[h] = (m.row && m.row[h]) || ''; });
          const idH = idHeader();
          if (idH) r[idH] = nextTcId();
          rows.push(r);
        });
        render(); contentChanged();
        return items.length;
      }
    });

    const ws = await B.getWorkspace();
    if (ws.testCases) {
      const i = ws.testCases.input || {};
      $('tc_title').value = i.title || '';
      $('tc_desc').value = i.description || '';
      $('tc_add').value = i.additional || '';
      jiraKey = i.jiraKey || '';
      headers = Array.isArray(ws.testCases.headers) ? ws.testCases.headers : [];
      rows = Array.isArray(ws.testCases.rows) ? ws.testCases.rows : [];
      edited = !!ws.testCases.edited;
      importedAts = ws.testCases.importedAts && Array.isArray(ws.testCases.importedAts.scenarios) ? ws.testCases.importedAts : null;
      if (importedAts) importedAts.scenarios = importedAts.scenarios.map((x, k) => Object.assign({}, x, { id: x.id || 'ATS-' + (k + 1) }));
    }
    // Stable hidden keys for rows saved by older versions.
    rows.forEach((r) => { const n = +(/^R(\d+)$/.exec(r._uid || '') || [0, 0])[1]; if (n > uidSeq) uidSeq = n; });
    rows.forEach((r) => { if (!r._uid) r._uid = newUid(); });
    picker.setSelected(jiraKey);
    renderAts();
    render();
    await evaluation.init();
  }

  B.tabs.testcase = {
    init: () => init().catch((e) => toast('error', 'Test Case tab failed to load: ' + B.errorText(e), 0)),
    onShow: () => { showConfig(); if (picker) picker.show(); if (evaluation) evaluation.onShow(); },
    beforeLeave: () => persistNow(),
    /** Clears this tab's work data (inputs, imported ATS, test cases, screenshots, evaluation). */
    async clearAll() {
      clearTimeout(saveTimer);
      pending = false;
      ['tc_title', 'tc_desc', 'tc_add'].forEach((id) => { if ($(id)) $(id).value = ''; });
      rows = []; headers = []; edited = false; submissionId = null; importedAts = null; jiraKey = '';
      if (shot) shot.clear();
      if (picker) picker.reset();
      if (evaluation) evaluation.reset();
      if ($('tc_pick_confirm')) $('tc_pick_confirm').textContent = '';
      if ($('tc_ats_list')) { renderAts(); render(); }
      msg('', '');
      const ws = await B.getWorkspace();
      await B.updateWorkspace({ testCases: null, evaluations: Object.assign({}, ws.evaluations || {}, { tc: null }) });
    }
  };
})();
