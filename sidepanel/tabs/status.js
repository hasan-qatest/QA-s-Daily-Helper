/**
 * QA's Daily Helper - Daily Status tab (client-facing spoken update)
 *
 * Generate is enabled when at least one activity is ticked OR any text/number input has content.
 * Output follows the fixed client-call structure (activities, executed, passed, failed, blocked,
 * defects, automation, planned, risks). Counts come only from the user's inputs (never from the
 * AI); anything not supplied is stated as "not provided".
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const { el } = B.ui;
  const toast = B.ui.tabToast('status');
  B.tabs = B.tabs || {};

  const msg = (k, t) => B.ui.setMsg($('ds_msg'), k, t);
  const FACT_IDS = { feature: 'ds_feature', executed: 'ds_executed', passed: 'ds_passed', failed: 'ds_failed', blocked: 'ds_blocked', defects: 'ds_defects', planned: 'ds_planned', risks: 'ds_risks' };
  let ws = null;
  let saveTimer = null;

  const selected = () => B.ACTIVITIES.filter((a) => $('ds_chk_' + a.id).checked);
  const facts = () => Object.fromEntries(Object.entries(FACT_IDS).map(([k, id]) => [k, $(id).value.trim()]));
  const anyInput = () => $('ds_add').value.trim().length >= 3 || Object.values(facts()).some((v) => v !== '');

  function updateButton() {
    $('ds_generate').disabled = !(selected().length || anyInput());
  }

  /* inputs survive Settings / Preview navigation (same day only) */
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const w = await B.getWorkspace();
      await B.updateWorkspace({ dailyStatus: Object.assign({}, w.dailyStatus || {}, {
        inputs: { date: B.todayISO(), facts: facts(), additional: $('ds_add').value, activities: selected().map((a) => a.id) }
      }) });
    }, 300);
  }

  /** Facts recorded in the other tabs for one activity (only used when that activity is ticked). */
  /**
   * Current totals of the ATS list / test case table: generated + added manually + added from evaluation
   * suggestions. The activity log only knows the count at generation time, so these totals replace it.
   */
  function atsTotals() {
    const list = ((ws.ats && ws.ats.scenarios) || []).filter((x) => String(x.text || '').trim());
    const evalAdded = list.filter((x) => x.addedBy === 'evaluation').length;
    const manual = list.filter((x) => x.manual && x.addedBy !== 'evaluation').length;
    return { total: list.length, generated: list.length - evalAdded - manual, manual, evalAdded };
  }
  function tcTotals() {
    const tc = ws.testCases || {};
    const heads = tc.headers || [];
    const rows = (tc.rows || []).filter((r) => heads.some((h) => String(r[h] || '').trim()));
    const evalAdded = rows.filter((r) => r._eval).length;
    const manual = rows.filter((r) => r._manual && !r._eval).length;
    return { total: rows.length, generated: rows.length - evalAdded - manual, manual, evalAdded };
  }
  const breakdown = (t) => [t.generated && t.generated + ' generated', t.manual && t.manual + ' added manually', t.evalAdded && t.evalAdded + ' added from evaluation suggestions'].filter(Boolean).join(', ');

  function contextFor(id) {
    // "Generated N ..." log lines hold the count at generation time only; the current total (below) replaces them.
    const superseded = id === 'ats' ? /^Generated \d+ acceptance test scenarios/ : id === 'testCase' ? /^Generated \d+ manual test cases/ : null;
    const today = B.todaysActivity(ws, id).filter((a) => !(superseded && superseded.test(a.summary))).map((a) => '- ' + a.summary);
    const parts = [];
    if (id === 'ats' && atsTotals().total) {
      const t = atsTotals();
      parts.push(`${t.total} acceptance test scenarios prepared for the story "${(ws.ats.input || {}).title || 'untitled'}" (${breakdown(t)}). The total number of acceptance test scenarios is ${t.total}; use this number.`);
    }
    if (id === 'testCase' && tcTotals().total) {
      const t = tcTotals();
      parts.push(`${t.total} manual test cases prepared for "${(ws.testCases.input || {}).title || 'untitled'}" (${breakdown(t)})` + (ws.testCases.submittedAt ? ' and added to the test case sheet' : '') + `. The total number of test cases written is ${t.total}; use this number.`);
    }
    if (today.length) parts.push("Today's recorded actions:\n" + today.join('\n'));
    return parts.join('\n');
  }

  function automationContext() {
    if (!$('ds_chk_automation').checked) return '';
    const a = ws.automation;
    const lines = [];
    if (a) lines.push(`${a.frameworkLabel} with ${a.languageLabel} automation ${a.basedOnExisting ? 'added to the existing automation project' : 'framework prepared'}` + (a.testCount ? ` covering about ${a.testCount} automated test(s)` : '') + '.');
    B.todaysActivity(ws, 'automation').forEach((x) => lines.push('- ' + x.summary));
    return lines.join('\n');
  }

  function defectDetails() {
    if (!$('ds_chk_bug').checked) return '';
    return B.todaysActivity(ws, 'bug').map((a) => '- ' + a.summary).join('\n');
  }

  function renderChecks() {
    const box = $('ds_checks');
    if (box.childElementCount) {
      B.ACTIVITIES.forEach((a) => { $('ds_meta_' + a.id).textContent = metaFor(a.id); });
      return;
    }
    B.ACTIVITIES.forEach((a) => {
      const cb = el('input', { type: 'checkbox', id: 'ds_chk_' + a.id });
      cb.addEventListener('change', () => { updateButton(); persist(); });
      box.appendChild(el('label', { class: 'check', for: 'ds_chk_' + a.id }, cb, el('span', { text: a.label }), el('span', { class: 'meta', id: 'ds_meta_' + a.id, text: metaFor(a.id) })));
    });
  }
  function metaFor(id) {
    const n = B.todaysActivity(ws, id).length;
    return n ? `${n} action(s) today` : 'nothing recorded today';
  }

  function renderDefectHint() {
    const n = B.todaysActivity(ws, 'bug').length;
    const help = $('ds_defects_help');
    help.textContent = '';
    if (!n) return;
    const use = el('button', { type: 'button', class: 'link-btn', text: `Use ${n}` });
    use.addEventListener('click', () => { $('ds_defects').value = String(n); updateButton(); persist(); });
    help.append(`${n} bug(s) were submitted today from Bug Sheet Filler. `, use);
  }

  async function onGenerate() {
    const btn = $('ds_generate');
    const acts = selected();
    const f = facts();
    if (!acts.length && !anyInput()) return;
    const bad = B.validateStatusFacts(f);
    if (bad) { msg('error', bad); return; }
    const st = await B.panel.requireAi();
    if (!st) return;
    if ($('ds_out').value.trim() && $('ds_out').dataset.edited === '1' &&
        !(await B.ui.confirm('Replace edited status?', 'You have edited the current Daily Status. Generating again will replace it.', 'Generate again'))) return;

    // Make sure the latest edits in the ATS / Test Case tabs (debounced saves) are stored before counting them.
    await Promise.all(['ats', 'testcase'].map((t) => (B.tabs[t] && B.tabs[t].beforeLeave ? Promise.resolve(B.tabs[t].beforeLeave()).catch(() => {}) : null)));
    ws = await B.getWorkspace();
    const input = {
      activities: acts.map((a) => ({ label: a.label, context: contextFor(a.id) })),
      facts: f,
      defectDetails: defectDetails(),
      automationContext: automationContext(),
      additional: $('ds_add').value.trim()
    };
    B.ui.setBusy(btn, true, 'Preparing your update…');
    msg('info', 'Writing a client-ready status from the information you provided…');
    try {
      const p = B.buildDailyStatusPrompt(input);
      const json = await B.ai.generateJson({ system: p.system, user: p.user, maxTokens: p.maxTokens, onStatus: (t) => msg('info', t) });
      const res = B.composeDailyStatus(json, input);
      $('ds_out').value = res.text;
      $('ds_out').dataset.edited = '0';
      const w = await B.getWorkspace();
      await B.updateWorkspace({ dailyStatus: Object.assign({}, w.dailyStatus || {}, { text: res.text, generatedAt: Date.now() }) });
      const notProvided = (res.text.match(/not provided/g) || []).length;
      msg(res.warnings.length ? 'warn' : 'success', 'Daily Status ready. Review it, then use the copy icon.' +
        (notProvided ? `\n${notProvided} item(s) are marked "not provided"; fill them in above for a more complete update.` : '') +
        (res.warnings.length ? '\n' + res.warnings.join('\n') : ''));
    } catch (e) {
      B.log.error('status', 'Generate failed', { code: e.code, message: e.message });
      msg('error', 'Generation failed: ' + B.errorText(e) + '\nYour inputs are kept; you can try again.');
    } finally {
      B.ui.setBusy(btn, false);
      updateButton();
    }
  }

  async function init() {
    ws = await B.getWorkspace();
    renderChecks();
    ['ds_add', ...Object.values(FACT_IDS)].forEach((id) => $(id).addEventListener('input', () => { updateButton(); persist(); }));
    $('ds_out').addEventListener('input', () => { $('ds_out').dataset.edited = '1'; });
    $('ds_generate').addEventListener('click', onGenerate);
    $('ds_copy').addEventListener('click', (e) => B.ui.copy($('ds_out').value, e.currentTarget));
    $('ds_clear').addEventListener('click', async () => {
      if (!(await B.ui.confirm('Clear Daily Status?', 'Clear the selected activities, the execution summary and the generated status?', 'Clear', true))) return;
      B.ACTIVITIES.forEach((a) => { $('ds_chk_' + a.id).checked = false; });
      ['ds_add', ...Object.values(FACT_IDS)].forEach((id) => { $(id).value = ''; });
      $('ds_out').value = '';
      $('ds_out').dataset.edited = '0';
      msg('', '');
      const w = await B.getWorkspace();
      await B.updateWorkspace({ dailyStatus: Object.assign({}, w.dailyStatus || {}, { inputs: null, text: '' }) });
      updateButton();
    });
    const ds = ws.dailyStatus || {};
    if (ds.inputs && ds.inputs.date === B.todayISO()) {
      Object.entries(FACT_IDS).forEach(([k, id]) => { $(id).value = (ds.inputs.facts || {})[k] || ''; });
      $('ds_add').value = ds.inputs.additional || '';
      (ds.inputs.activities || []).forEach((id) => { const c = $('ds_chk_' + id); if (c) c.checked = true; });
    }
    if (ds.text && ds.generatedAt && new Date(ds.generatedAt).toDateString() === new Date().toDateString()) $('ds_out').value = ds.text;
    updateButton();
  }

  B.tabs.status = {
    /** Clear All: selected activities, execution summary and generated text. */
    clearAll() {
      B.ACTIVITIES.forEach((a) => { const c = $('ds_chk_' + a.id); if (c) c.checked = false; });
      ['ds_add', ...Object.values(FACT_IDS)].forEach((id) => { if ($(id)) $(id).value = ''; });
      if ($('ds_out')) { $('ds_out').value = ''; $('ds_out').dataset.edited = '0'; }
      msg('', '');
      try { updateButton(); } catch (e) { /* not initialised */ }
    },
    init: () => { init().catch((e) => toast('error', 'Daily Status tab failed to load: ' + B.errorText(e))); },
    onShow: async () => {
      ws = await B.getWorkspace();
      if ($('ds_checks').childElementCount) renderChecks();
      renderDefectHint();
      const total = B.todaysActivity(ws).length;
      $('ds_ctx').textContent = total ? `${total} action(s) recorded today across the tabs are available as facts for the ticked activities.` : 'No actions recorded today yet. Use the execution summary and Additional Information.';
    }
  };
})();
