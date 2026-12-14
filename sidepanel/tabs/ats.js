/**
 * QA's Daily Helper - ATS (Acceptance Test Scenario) tab
 * Story input (manual, Jira or screenshots) -> AI -> editable numbered list -> copy (user pastes into Jira)
 * and/or Submit (appends every scenario - generated, manual and added by evaluation - to the ATS sheet).
 * Evaluation ATS reviews the list (or the Evaluation Input Sheet) without changing anything automatically.
 * Uses ONLY Settings > ATS (categories + count).
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const { el, icon } = B.ui;
  const toast = B.ui.tabToast('ats');
  B.tabs = B.tabs || {};

  let shot = null;
  let picker = null;
  let evaluation = null;
  let scenarios = [];       // [{id:'ATS-n', category, text, manual?, addedBy?}]  ids are stable
  let edited = false;       // user changed generated output
  let jiraKey = '';
  let saveTimer = null;
  let cfg = null;
  let submitting = false;
  let submissionId = null;  // same id for repeat clicks on unchanged content: the Apps Script never writes it twice

  const msg = (k, t) => B.ui.setMsg($('ats_msg'), k, t);

  /** Next free ATS id: one more than the highest number used so far. */
  function nextId() {
    const max = scenarios.reduce((m, s) => Math.max(m, +(/^ATS-(\d+)$/i.exec(s.id || '') || [0, 0])[1]), 0);
    return 'ATS-' + (max + 1);
  }
  /** Gives saved scenarios without a (unique) id a fresh one; existing ids are kept. */
  function ensureIds(list) {
    const used = new Set();
    const out = list.map((s) => {
      const id = /^ATS-\d+$/i.test(s.id || '') ? String(s.id).toUpperCase() : '';
      if (id && !used.has(id)) { used.add(id); return Object.assign({}, s, { id }); }
      return Object.assign({}, s, { id: '' });
    });
    let n = 0;
    out.forEach((s) => {
      if (s.id) return;
      do { n++; } while (used.has('ATS-' + n));
      s.id = 'ATS-' + n;
      used.add(s.id);
    });
    return out;
  }

  let pending = false;
  // Saves run one after another; persistNow() always waits for a save that is already running,
  // so readers (Daily Status, Test Case import) never see an older list.
  let saving = Promise.resolve();
  function persistNow() {
    clearTimeout(saveTimer);
    if (pending) {
      pending = false;
      saving = saving.then(saveNow, saveNow);
    }
    return saving;
  }
  async function saveNow() {
    const ws = await B.getWorkspace();
    const ats = Object.assign({}, ws.ats || {}, {
      input: { title: $('ats_title').value, description: $('ats_desc').value, additional: $('ats_add').value, jiraKey },
      scenarios: scenarios.filter((s) => s.text.trim() || s.manual),
      edited
    });
    await B.updateWorkspace({ ats });
  }
  function persist() {
    submissionId = null;     // content changed: the next Submit is a new submission
    updateButtons();
    pending = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 300);
  }
  window.addEventListener('pagehide', () => { persistNow(); });

  function render() {
    const list = $('ats_list');
    list.textContent = '';
    scenarios.forEach((s, i) => {
      const ta = el('textarea', { class: 'line', rows: 1, 'aria-label': `Scenario ${s.id}` });
      ta.value = s.text;
      ta.addEventListener('input', () => { s.text = ta.value; edited = true; fit(ta); persist(); });
      const del = el('button', { type: 'button', class: 'icon-btn danger', title: 'Delete this scenario', 'aria-label': `Delete scenario ${s.id}` }, icon('trash', 13));
      del.addEventListener('click', () => { scenarios.splice(i, 1); edited = true; render(); persist(); });
      let cat;
      if (s.manual) {
        // Manually added rows: choose any of the 7 categories.
        cat = el('select', { class: 'cat-sel', 'aria-label': `Category of ${s.id}`, title: 'Category' });
        B.ATS_CATEGORIES.forEach((c) => cat.appendChild(el('option', { value: c, text: c })));
        cat.value = B.ATS_CATEGORIES.includes(s.category) ? s.category : B.ATS_CATEGORIES[0];
        cat.addEventListener('change', () => { s.category = cat.value; edited = true; persist(); });
      } else {
        cat = el('span', { class: 'cat', title: s.category, text: s.category });
      }
      const meta = el('span', { class: 'sc-meta' }, el('span', { class: 'sc-id', text: s.id }), cat,
        s.addedBy === 'evaluation' ? el('span', { class: 'eval-tag', title: 'Added from the evaluation recommendations', text: 'Added by evaluation' }) : null);
      list.appendChild(el('li', { 'data-id': s.id }, meta, ta, del));
      requestAnimationFrame(() => fit(ta));
    });
    $('ats_empty').classList.toggle('hidden', scenarios.length > 0);
    updateButtons();
  }
  function updateButtons() {
    if ($('ats_submit')) $('ats_submit').disabled = submitting || !scenarios.some((s) => s.text.trim());
  }

  /** Sheet rows for every non-empty scenario: generated, manually added and added by evaluation. */
  function sheetRows() {
    const title = $('ats_title').value.trim();
    return scenarios.filter((s) => s.text.trim()).map((s) => ({
      'ATS ID': s.id,
      Category: s.category,
      'Acceptance Test Scenario': s.text.trim(),
      'Story Title': title,
      'Jira Key': jiraKey,
      Source: s.addedBy === 'evaluation' ? 'Added by evaluation' : s.manual ? 'Manual' : 'Generated'
    }));
  }

  async function onSubmit() {
    if (submitting) return;
    await persistNow();
    const rows = sheetRows();
    if (!rows.length) { msg('error', 'There are no scenarios with text to submit.'); return; }
    const sh = (await B.getSettings()).sheets;
    if (!B.validateSheetUrl(sh.atsSheetUrl || '').ok || !B.validateScriptUrl(sh.scriptUrl).ok) {
      msg('error', 'The Acceptance Test Scenario sheet link or Apps Script URL is not configured. Open Settings > Connection > Google Sheets.');
      return;
    }
    const counts = ['Generated', 'Manual', 'Added by evaluation'].map((k) => [k, rows.filter((r) => r.Source === k).length]).filter(([, n]) => n);
    const ok = await B.ui.confirm('Submit scenarios?',
      `Append ${rows.length} scenario row(s) to the Acceptance Test Scenario sheet?\n(${counts.map(([k, n]) => n + ' ' + k.toLowerCase()).join(', ')})\n\nColumns: ${B.ATS_SHEET_HEADERS.join(', ')}\nExisting rows are never changed; missing columns are added at the end of the header row.`, 'Submit');
    if (!ok) return;
    submitting = true;
    const btn = $('ats_submit');
    B.ui.setBusy(btn, true, 'Submitting…');
    if (!submissionId) submissionId = B.newId();
    try {
      const res = await B.callScript('submitRows', { rows, headers: B.ATS_SHEET_HEADERS, createMissingColumns: true, submissionId },
        { scriptUrl: sh.scriptUrl, sheetUrl: sh.atsSheetUrl, sheetName: 'Acceptance Test Scenario sheet' });
      const ws = await B.getWorkspace();
      await B.updateWorkspace({ ats: Object.assign({}, ws.ats || {}, { submittedAt: Date.now() }) });
      if (!res.duplicate) await B.logActivity('ats', `Submitted ${res.rowCount} acceptance test scenarios to the "${res.sheetName}" sheet (rows ${res.row}-${res.lastRow})`);
      msg('success', (res.duplicate ? 'These scenarios were already submitted (repeat click detected); no rows were added again.\n' : 'Scenarios submitted successfully.\n') +
        `Worksheet: "${res.sheetName}"\nRows: ${res.row}-${res.lastRow} (${res.rowCount})` +
        (res.createdColumns && res.createdColumns.length ? `\nNew columns created: ${res.createdColumns.join(', ')}` : ''));
      toast('success', 'Scenarios submitted.');
    } catch (e) {
      B.log.error('ats', 'Submit failed', { code: e.code, message: e.message });
      msg('error', 'Submission failed: ' + B.errorText(e) + '\nYour scenarios are kept. You can retry safely: the same submission is never written twice.');
    } finally {
      submitting = false;
      B.ui.setBusy(btn, false);
      updateButtons();
    }
  }
  function fit(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; }

  async function showConfig() {
    cfg = (await B.getSettings()).ats;
    const line = $('ats_cfg');
    line.textContent = '';
    line.append('Generates ', el('span', { class: 'tag', text: String(cfg.count) }), ' scenarios in: ');
    cfg.categories.forEach((c) => line.append(el('span', { class: 'tag', text: c })));
    const a = el('a', { text: 'Change', role: 'button', tabindex: '0' });
    a.addEventListener('click', () => B.panel.openSettings('ats'));
    a.addEventListener('keydown', (e) => { if (e.key === 'Enter') B.panel.openSettings('ats'); });
    line.append(' ', a);
  }

  /** Jira story picked: fill Title + Description (asks inline before replacing different text). */
  function onPick(issue) {
    return new Promise((resolve) => {
      const host = $('ats_pick_confirm');
      const t = $('ats_title').value.trim();
      const d = $('ats_desc').value.trim();
      const apply = () => {
        $('ats_title').value = issue.summary;
        $('ats_desc').value = issue.description || '';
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
    const btn = $('ats_generate');
    const title = $('ats_title').value.trim();
    const description = $('ats_desc').value.trim();
    // Any one input is enough: Title, Description, Additional Information, a Jira story (fills Title/Description) or a screenshot.
    if (!title && !description && !$('ats_add').value.trim() && !shot.getImages().length) {
      msg('error', 'Enter a Title, Description or Additional Information, pick a Jira story, or attach a screenshot to generate scenarios.');
      $('ats_title').focus();
      return;
    }
    const st = await B.panel.requireAi();
    if (!st) return;
    if (scenarios.length && edited && !(await B.ui.confirm('Replace edited scenarios?', 'You have edited the current scenarios. Generating again will replace them.', 'Generate again'))) return;

    cfg = (await B.getSettings()).ats;
    const images = shot.getImages();
    const input = { title, description, additional: $('ats_add').value.trim(), categories: cfg.categories, count: cfg.count, imageCount: images.length };
    B.ui.setBusy(btn, true, `Generating ${cfg.count} scenarios…`);
    msg('info', `Analysing the story and writing ${cfg.count} ${cfg.categories.join(' / ')} scenarios…`);
    try {
      const p = B.buildAtsPrompt(input);
      let meta = null;
      const json = await B.ai.generateJson({ system: p.system, user: p.user, images, maxTokens: p.maxTokens, onStatus: (t) => msg('info', t), onModel: (m) => { meta = m; } });
      const res = B.normalizeAts(json, input);
      const shotInfo = B.summarizeScreenshotAnalysis(json, input);
      if (shotInfo.summary) res.warnings.unshift(shotInfo.summary);
      if (shotInfo.warning) res.warnings.push(shotInfo.warning);
      if (!res.scenarios.length) throw new B.AppError('AI_BAD_RESPONSE', 'The AI did not return any usable scenarios.', null, 'Add more detail to the description and try again.');
      scenarios = res.scenarios.map((s, i) => ({ id: 'ATS-' + (i + 1), category: s.category, text: s.text }));
      edited = false;
      submissionId = null;
      render();
      await B.updateWorkspace({
        ats: { input: { title, description, additional: input.additional, jiraKey }, scenarios, categories: cfg.categories, generatedAt: Date.now(), edited: false }
      });
      await B.logActivity('ats', `Generated ${scenarios.length} acceptance test scenarios (${cfg.categories.join(', ')}) for story "${title || 'the attached screenshot(s)'}"${jiraKey ? ' (' + jiraKey + ')' : ''}`);
      msg(res.warnings.some((w) => !/^Screenshot analysis/.test(w)) || (meta && meta.role === 'fallback') ? 'warn' : 'success',
        `Generated ${scenarios.length} scenario(s). Review and edit them, then Submit to the ATS sheet and/or copy into the Jira story.\n${B.modelNote(meta)}` + (res.warnings.length ? '\n' + res.warnings.join('\n') : ''));
    } catch (e) {
      B.log.error('ats', 'Generate failed', { code: e.code, message: e.message });
      msg('error', 'Generation failed: ' + B.errorText(e) + '\nYour inputs and screenshots are kept; you can retry.');
    } finally {
      B.ui.setBusy(btn, false);
    }
  }

  async function init() {
    shot = B.createScreenshotPicker($('ats_shot'), { capture: true, storageKey: 'ats' });
    picker = B.createStoryPicker($('ats_story'), { tab: 'ats', onPick, onClear: () => { jiraKey = ''; persist(); } });
    $('ats_generate').addEventListener('click', onGenerate);
    $('ats_submit').addEventListener('click', onSubmit);
    ['ats_title', 'ats_desc', 'ats_add'].forEach((id) => $(id).addEventListener('input', persist));
    ['ats_desc', 'ats_add'].forEach((id) => $(id).addEventListener('paste', (e) => B.onRichPaste && B.onRichPaste(e)));
    $('ats_copy').addEventListener('click', (e) => {
      const list = scenarios.filter((s) => s.text.trim());
      B.ui.copy(list.length ? 'Acceptance Test Scenario\n' + B.formatAts(list) : '', e.currentTarget);
    });
    $('ats_add_row').addEventListener('click', () => {
      // Manual rows get a category dropdown; default = the first configured category.
      scenarios.push({ id: nextId(), category: (cfg && cfg.categories[0]) || B.ATS_CATEGORIES[0], text: '', manual: true });
      edited = true;
      render();
      persist();
      const last = $('ats_list').lastElementChild;
      if (last) last.querySelector('textarea').focus();
    });
    $('ats_clear').addEventListener('click', async () => {
      if (!(await B.ui.confirm('Clear ATS?', 'Clear the story fields, the generated scenarios and the ATS evaluation?', 'Clear', true))) return;
      await B.tabs.ats.clearAll();
    });

    evaluation = B.createEvaluationPanel($('ats_eval'), {
      kind: 'ats', tab: 'ats', title: 'Evaluation ATS', itemNoun: 'scenario', listName: 'ATS list',
      getItems: async () => scenarios.filter((s) => s.text.trim()).map((s) => ({ id: s.id, category: s.category, text: s.text.trim() })),
      getContext: async () => ({
        title: $('ats_title').value.trim(), description: $('ats_desc').value.trim(), additional: $('ats_add').value.trim(), jiraKey,
        images: shot ? shot.getImages() : [],
        categories: ((await B.getSettings()).ats.categories || []).slice()
      }),
      onRemove: async (id) => {
        const i = scenarios.findIndex((s) => s.id === id);
        if (i < 0) return false;
        scenarios.splice(i, 1); edited = true; render(); persist();
        return true;
      },
      onApply: async (id, sug) => {
        const s = scenarios.find((x) => x.id === id);
        if (!s || !sug.text) return false;
        s.text = sug.text; edited = true; render(); persist();
        return true;
      },
      onAdd: async (items) => {
        items.forEach((m) => scenarios.push({ id: nextId(), category: m.category, text: m.text, addedBy: 'evaluation' }));
        edited = true; render(); persist();
        return items.length;
      }
    });

    const ws = await B.getWorkspace();
    if (ws.ats) {
      const i = ws.ats.input || {};
      $('ats_title').value = i.title || '';
      $('ats_desc').value = i.description || '';
      $('ats_add').value = i.additional || '';
      jiraKey = i.jiraKey || '';
      scenarios = ensureIds(Array.isArray(ws.ats.scenarios) ? ws.ats.scenarios.map((s) => ({ id: s.id, category: s.category, text: s.text || '', manual: !!s.manual, addedBy: s.addedBy })) : []);
      edited = !!ws.ats.edited;
    }
    picker.setSelected(jiraKey);
    render();
    await evaluation.init();
  }

  B.tabs.ats = {
    init: () => init().catch((e) => toast('error', 'ATS tab failed to load: ' + B.errorText(e), 0)),
    onShow: () => { showConfig(); if (picker) picker.show(); if (evaluation) evaluation.onShow(); },
    beforeLeave: () => persistNow(),
    getScenarios: () => scenarios.filter((s) => s.text.trim()),
    /** Clears this tab's work data (inputs, scenarios, screenshots, evaluation). */
    async clearAll() {
      clearTimeout(saveTimer);
      pending = false;
      ['ats_title', 'ats_desc', 'ats_add'].forEach((id) => { if ($(id)) $(id).value = ''; });
      scenarios = []; edited = false; jiraKey = ''; submissionId = null;
      if (shot) shot.clear();
      if (picker) picker.reset();
      if (evaluation) evaluation.reset();
      if ($('ats_pick_confirm')) $('ats_pick_confirm').textContent = '';
      if ($('ats_list')) render();
      msg('', '');
      const ws = await B.getWorkspace();
      await B.updateWorkspace({ ats: null, evaluations: Object.assign({}, ws.evaluations || {}, { ats: null }) });
    }
  };
})();
