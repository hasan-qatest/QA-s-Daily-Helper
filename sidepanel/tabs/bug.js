/**
 * QA's Daily Helper - Bug Sheet Filler tab
 *
 * Keeps the original Bug Sheet Fill Helper behaviour (fields, Replace/Append, hand-pick,
 * draft autosave, Preview -> Confirm -> Apps Script) and adds:
 *  - fields/options from Settings > Bug Sheet Filler
 *  - hand-pick auto-advance: after a successful capture the next empty field is armed
 *  - AI Generate: fills the fields from a free-text bug description (+ optional screenshot)
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  B.tabs = B.tabs || {};

  let FIELDS = [];
  let activeFieldId = null;
  let saveTimer = null;
  let shot = null;
  let ready = false;
  let initPromise = null;
  // Bug context inputs above "Describe the Bug" (all optional).
  const CONTEXT_IDS = [['testScenario', 'bug_in_scenario'], ['expected', 'bug_in_expected'], ['actual', 'bug_in_actual']];

  const banner = (k, t, ms) => B.panel.showBanner(k, t, ms);

  /* ---------- form construction ---------- */
  function addOption(select, value, text) {
    select.appendChild(B.ui.el('option', { value, text }));
  }

  function onRichPaste(e) {
    const cd = e.clipboardData;
    const html = cd && cd.getData('text/html');
    if (!html || !self.BSFH_htmlToText) return;
    let text = '';
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html'); // inert: scripts never run
      if (!self.BSFH_hasList(doc.body)) return;
      text = self.BSFH_htmlToText(doc.body);
    } catch (err) { return; }
    if (!text) return;
    e.preventDefault();
    const el = e.target;
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  B.onRichPaste = onRichPaste;

  function buildForm() {
    const fieldsEl = $('fields');
    fieldsEl.textContent = '';
    FIELDS.forEach((f) => {
      const wrap = B.ui.el('div', { class: 'field', id: 'w_' + f.id });
      const head = B.ui.el('div', { class: 'field-head' });
      const label = B.ui.el('label', { for: 'f_' + f.id, text: f.label });
      const tools = B.ui.el('span', { class: 'field-tools' });

      if (f.type === 'text' || f.type === 'textarea') {
        const mode = B.ui.el('select', { class: 'mode', id: 'm_' + f.id, title: 'What to do when text is captured: replace the current value or append to it', 'aria-label': `Capture mode for ${f.label}` });
        addOption(mode, 'replace', 'Replace');
        addOption(mode, 'append', 'Append');
        mode.addEventListener('change', scheduleSave);
        tools.appendChild(mode);
      }

      const pick = B.ui.el('button', {
        type: 'button', class: 'pick', id: 'p_' + f.id, text: '\u{1F446}',
        title: `Hand-pick: capture text from the web page into ${f.label}`,
        'aria-label': `Hand-pick text for ${f.label}`, 'aria-pressed': 'false'
      });
      pick.addEventListener('click', () => onPick(f));
      tools.appendChild(pick);
      head.append(label, tools);

      let input;
      if (f.type === 'textarea') {
        input = B.ui.el('textarea', { rows: 3 });
        input.addEventListener('paste', onRichPaste);
      } else if (f.type === 'select') {
        input = document.createElement('select');
        addOption(input, '', '— Select —');
        (f.options || []).forEach((v) => addOption(input, v, v));
      } else {
        input = B.ui.el('input', { type: f.type === 'date' ? 'date' : 'text' });
      }
      input.id = 'f_' + f.id;
      input.name = f.id;
      input.addEventListener('input', () => { wrap.classList.remove('ai-filled'); scheduleSave(); });
      input.addEventListener('change', scheduleSave);
      wrap.append(head, input);
      fieldsEl.appendChild(wrap);
    });
  }

  /* ---------- values + draft ---------- */
  function setValue(f, v) {
    const el = $('f_' + f.id);
    if (f.type === 'select' && v && ![...el.options].some((o) => o.value === v)) addOption(el, v, v); // keep draft values
    el.value = v;
  }

  function applyDraft(draft) {
    FIELDS.forEach((f) => {
      const stored = draft && draft.values && typeof draft.values[f.id] === 'string' ? draft.values[f.id] : null;
      setValue(f, stored !== null ? stored : f.id === 'reportedDate' ? B.todayISO() : '');
      const m = $('m_' + f.id);
      const sm = draft && draft.modes && draft.modes[f.id];
      if (m) m.value = sm === 'append' ? 'append' : 'replace';
    });
    $('bug_ai_desc').value = (draft && typeof draft.aiDescription === 'string') ? draft.aiDescription : '';
    const ctx = (draft && draft.context) || {};
    CONTEXT_IDS.forEach(([k, id]) => { $(id).value = typeof ctx[k] === 'string' ? ctx[k] : ''; });
  }

  function collectDraft() {
    const values = {};
    const modes = {};
    FIELDS.forEach((f) => {
      values[f.id] = $('f_' + f.id).value;
      const m = $('m_' + f.id);
      if (m) modes[f.id] = m.value;
    });
    const context = {};
    CONTEXT_IDS.forEach(([k, id]) => { context[k] = $(id).value; });
    return { values, modes, aiDescription: $('bug_ai_desc').value, context, savedAt: Date.now() };
  }

  async function saveDraftNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!ready) return;
    try {
      // Keep values of fields hidden by the current settings so nothing is lost if they are re-enabled.
      const prev = (await chrome.storage.local.get(B.STORAGE.DRAFT))[B.STORAGE.DRAFT] || {};
      const next = collectDraft();
      next.values = Object.assign({}, prev.values || {}, next.values);
      next.modes = Object.assign({}, prev.modes || {}, next.modes);
      await chrome.storage.local.set({ [B.STORAGE.DRAFT]: next });
    } catch (e) {
      banner('warn', 'Could not save your draft locally: ' + e.message);
    }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraftNow, 300);
  }

  /* ---------- hand-pick (with auto-advance) ---------- */
  function setActive(id) {
    activeFieldId = id;
    FIELDS.forEach((f) => {
      const on = f.id === id;
      const btn = $('p_' + f.id);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
      $('w_' + f.id).classList.toggle('capturing', on);
    });
    if (id) {
      const w = $('w_' + id);
      if (w) w.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  async function safeSend(msg) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (e) {
      return { ok: false, error: 'Messaging failed: ' + e.message + '. Reload the extension and try again.' };
    }
  }

  /** Arms capture for field f. auto=true when called by auto-advance (no permission prompt possible). */
  async function startPick(f, auto) {
    const resp = await safeSend({ type: B.MSG.START, fieldId: f.id, label: f.label });
    if (!resp || !resp.ok) {
      setActive(null);
      banner('error', (resp && resp.error) || 'Could not start selection mode (no response from the background service). Reload the extension and try again.');
      return false;
    }
    setActive(f.id);
    banner('info', auto
      ? `Next: select text for "${f.label}". Press Esc on the page (or click its \u{1F446} icon) to stop.`
      : `Selection mode ON for "${f.label}". Drag to select text on the web page. After each capture the next empty field is armed automatically. Press Esc on the page (or click the icon again) to stop.`);
    return true;
  }

  async function onPick(f) {
    if (activeFieldId === f.id) { // second click on the active icon = stop
      await safeSend({ type: B.MSG.CANCEL });
      setActive(null);
      banner('info', 'Selection mode stopped.', 3000);
      return;
    }
    // Must be called straight from the click so Chrome accepts it as a user gesture.
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins: B.HOST_ORIGINS });
    } catch (e) {
      banner('error', 'Could not request page-access permission: ' + e.message);
      return;
    }
    if (!granted) {
      setActive(null);
      banner('error', 'Page access was not granted, so text cannot be captured. Hand-pick needs it only to read the text you select.');
      return;
    }
    await startPick(f, false);
  }

  /** Next visible field after `fromId` that is still empty (stops at the end - never loops). */
  function nextEmptyField(fromId) {
    const i = FIELDS.findIndex((f) => f.id === fromId);
    for (let j = i + 1; j < FIELDS.length; j++) {
      const el = $('f_' + FIELDS[j].id);
      if (el && !String(el.value).trim()) return FIELDS[j];
    }
    return null;
  }

  function norm(s) { return String(s).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function matchOption(select, text) {
    const t = norm(text);
    const opts = [...select.options].filter((o) => o.value);
    let m = opts.filter((o) => norm(o.value) === t || norm(o.textContent) === t);
    if (m.length === 1) return m[0].value;
    if (t.length >= 2) {
      m = opts.filter((o) => t.includes(norm(o.value)) || norm(o.value).includes(t));
      if (m.length === 1) return m[0].value;
    }
    return null;
  }

  function flash(f) {
    const w = $('w_' + f.id);
    w.classList.add('flash');
    setTimeout(() => w.classList.remove('flash'), 1200);
  }

  /** Returns true if the value was applied. */
  function applyCapture(f, rawText) {
    const el = $('f_' + f.id);
    if (f.type === 'date') {
      const iso = B.parseDateText(rawText);
      if (!iso) {
        banner('error', `"${rawText.slice(0, 60)}" is not a valid date, so ${f.label} was not changed. Select a date like 2026-11-25, 25/11/2026 or 25 Nov 2026 (still armed), or press Esc to stop.`);
        return false;
      }
      el.value = iso;
    } else if (f.type === 'select') {
      const v = matchOption(el, rawText);
      if (v === null) {
        banner('error', `"${rawText.slice(0, 60)}" does not match exactly one option in the ${f.label} list, so it was not changed. Select other text (still armed), or press Esc to stop.`);
        return false;
      }
      el.value = v;
    } else {
      const multiline = f.type === 'textarea';
      const text = multiline ? rawText : rawText.replace(/\s+/g, ' ').trim();
      const mode = $('m_' + f.id).value;
      const existing = el.value;
      el.value = mode === 'append' && existing.trim() ? existing.replace(/\s+$/, '') + (multiline ? '\n' : ' ') + text : text;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    flash(f);
    return true;
  }

  const CANCEL_TEXT = {
    user: 'Selection stopped.',
    navigation: 'Selection stopped because the page navigated or reloaded.',
    'tab-switched': 'Selection stopped because you switched tabs.',
    'tab-closed': 'Selection stopped because the tab was closed.'
  };

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== B.MSG.RESULT) return;
    if (msg.fieldId !== activeFieldId) return; // stale result
    const f = FIELDS.find((x) => x.id === msg.fieldId);
    setActive(null);
    if (!f) return;
    if (msg.status !== 'captured') {
      banner('info', CANCEL_TEXT[msg.reason] || 'Selection stopped.', 4000);
      return;
    }
    const ok = applyCapture(f, String(msg.text || ''));
    if (!ok) { startPick(f, true); return; } // let the user re-select for the same field
    const next = nextEmptyField(f.id);
    if (next) {
      startPick(next, true).then((started) => { if (started) banner('success', `Captured into "${f.label}". Next: select text for "${next.label}" (Esc to stop).`); });
    } else {
      banner('success', `Captured into "${f.label}". No empty fields left below, so hand-pick has stopped.`, 5000);
    }
  });

  /* ---------- AI Generate ---------- */
  async function onGenerate() {
    const btn = $('bug_generate');
    const desc = $('bug_ai_desc').value.trim();
    // Any one input is enough: Test Scenario, Expected Result, Actual Result, Describe the Bug or a screenshot.
    const anyCtx = ['bug_in_scenario', 'bug_in_expected', 'bug_in_actual'].some((id) => $(id).value.trim());
    if (!desc && !anyCtx && !shot.getImages().length) {
      banner('error', 'Enter at least one of Test Scenario, Expected Result, Actual Result or Describe the Bug, or attach a screenshot, then click Generate.');
      $('bug_ai_desc').focus();
      return;
    }
    const st = await B.panel.requireAi();
    if (!st) return;
    const images = shot.getImages();
    const fields = FIELDS.map((f) => ({ label: f.label, type: f.type, options: f.options || null }));
    B.ui.setBusy(btn, true, 'Generating bug report…');
    try {
      const input = {
        testScenario: $('bug_in_scenario').value.trim(),
        expected: $('bug_in_expected').value.trim(),
        actual: $('bug_in_actual').value.trim(),
        description: desc,
        fields,
        imageCount: images.length
      };
      const p = B.buildBugPrompt(input);
      const json = await B.ai.generateJson({ system: p.system, user: p.user, images, maxTokens: p.maxTokens, timeoutMs: 90000, onStatus: (t) => banner('info', t) });
      const { values, warnings, missingContext } = B.normalizeBug(json, { fields });
      const shotInfo = B.summarizeScreenshotAnalysis(json, input);
      if (shotInfo.warning) warnings.push(shotInfo.warning);

      // Never overwrite what the user already typed without asking.
      const toFill = FIELDS.filter((f) => values[f.label]);
      const conflicts = toFill.filter((f) => {
        const cur = $('f_' + f.id).value.trim();
        if (!cur) return false;
        if (f.id === 'reportedDate' && cur === B.todayISO()) return false; // default value
        return cur !== values[f.label];
      });
      let overwrite = true;
      if (conflicts.length) {
        overwrite = await B.ui.confirm('Replace existing values?',
          `${conflicts.length} field(s) already have values: ${conflicts.map((f) => f.label).join(', ')}.\n\nReplace them with the generated values? Choose Cancel to fill only the empty fields.`, 'Replace');
      }
      let filled = 0;
      toFill.forEach((f) => {
        if (conflicts.includes(f) && !overwrite) return;
        if (f.id === 'reportedDate' && !values[f.label]) return;
        setValue(f, values[f.label]);
        $('w_' + f.id).classList.add('ai-filled');
        filled++;
      });
      await saveDraftNow();
      const used = ['Test Scenario', 'Expected Result', 'Actual Result'].filter((n, i) => [input.testScenario, input.expected, input.actual][i]);
      const lines = [];
      if (shotInfo.summary) lines.push(shotInfo.summary);
      if (missingContext.length) lines.push('Missing context (not invented): ' + missingContext.join('; ') + '.');
      lines.push(...warnings);
      if (!filled) banner('warn', ['The AI did not return any usable values. Add more detail and try again.'].concat(lines).join('\n'));
      else banner(lines.length ? 'warn' : 'success', `Filled ${filled} field(s) from Describe the Bug${used.length ? ', ' + used.join(', ') : ''}${images.length ? ' and ' + images.length + ' screenshot(s)' : ''}. Review and edit them, then Submit.` + (lines.length ? '\n' + lines.join('\n') : ''), lines.length ? 0 : 6000);
    } catch (e) {
      B.log.error('bug', 'Generate failed', { code: e.code, message: e.message });
      banner('error', 'Generate failed: ' + B.errorText(e) + '\nYour inputs and screenshots are kept; you can retry.');
    } finally {
      B.ui.setBusy(btn, false);
    }
  }

  /* ---------- buttons ---------- */
  function resetForm() {
    applyDraft(null);
    setActive(null);
    shot && shot.clear();
    document.querySelectorAll('#fields .ai-filled').forEach((w) => w.classList.remove('ai-filled'));
  }

  async function init() {
    const settings = await B.getSettings();
    FIELDS = B.getBugFields(settings.bug);
    B.bugFields = FIELDS;
    buildForm();
    shot = B.createScreenshotPicker($('bug_shot'), { capture: true, storageKey: 'bug' });
    ['bug_ai_desc', ...CONTEXT_IDS.map((c) => c[1])].forEach((id) => {
      $(id).addEventListener('input', scheduleSave);
      $(id).addEventListener('paste', onRichPaste);
    });
    $('bug_generate').addEventListener('click', onGenerate);

    $('btnClear').addEventListener('click', async () => {
      if (!(await B.ui.confirm('Clear the form?', 'Clear all Bug Sheet Filler fields, the bug context, the attached screenshots and the saved draft?', 'Clear', true))) return;
      await safeSend({ type: B.MSG.CANCEL });
      resetForm();
      await chrome.storage.local.remove(B.STORAGE.DRAFT);
      banner('info', 'Form cleared.', 2500);
    });

    $('btnSubmit').addEventListener('click', async () => {
      await safeSend({ type: B.MSG.CANCEL });
      await saveDraftNow();
      await chrome.storage.local.set({ [B.STORAGE.UI]: { returnTab: 'bug', at: Date.now() } });
      location.href = '../preview/preview.html';
    });

    let store = {};
    try {
      store = await chrome.storage.local.get([B.STORAGE.DRAFT, B.STORAGE.FLASH]);
    } catch (e) {
      banner('warn', 'Could not load your saved draft: ' + e.message);
    }
    applyDraft(store[B.STORAGE.DRAFT]);
    ready = true;

    const fl = store[B.STORAGE.FLASH];
    if (fl && fl.message) {
      banner(fl.type || 'info', fl.message);
      chrome.storage.local.remove(B.STORAGE.FLASH);
    }
    // A capture left over from a previously closed panel must not stay active on the page.
    safeSend({ type: B.MSG.CANCEL });
  }

  /**
   * Called by the Test Case tab's bug icon: starts a bug from ONE selected test case.
   * tc: { id, scenario, expected }
   */
  let prefilling = false;
  async function prefillFromTestCase(tc) {
    prefilling = true; // the tab's own "focus Describe the Bug" must not win over "focus Actual Result"
    try {
      return await prefill(tc);
    } finally {
      // Clear the guard only after the tab's already-scheduled focus frame has run.
      requestAnimationFrame(() => requestAnimationFrame(() => { prefilling = false; }));
    }
  }

  async function prefill(tc) {
    await initPromise;
    // The bug report needs the behaviour, not the ids: drop the test case id and any ATS / TC references.
    const scenario = B.stripTestIds(tc.scenario, [tc.id]);
    tc = Object.assign({}, tc, { expected: B.stripTestIds(tc.expected, [tc.id]) });
    const current = ['bug_in_scenario', 'bug_in_expected', 'bug_in_actual', 'bug_ai_desc'].map((id) => $(id).value.trim());
    const target = [scenario, tc.expected || '', '', ''];
    const differs = current.some((v, i) => v && v !== target[i]);
    if (differs && !(await B.ui.confirm('Start a new bug from this test case?',
      `The bug context already has values. Replace Test Scenario and Expected Result with ${tc.id || 'the selected test case'} and clear Actual Result and Describe the Bug?`, 'Replace'))) {
      return false;
    }
    $('bug_in_scenario').value = scenario;
    $('bug_in_expected').value = tc.expected || '';
    $('bug_in_actual').value = '';
    $('bug_ai_desc').value = '';
    await saveDraftNow();
    $('bug_ai_card').scrollIntoView({ block: 'start' });
    $('bug_in_actual').focus(); // from a test case the next thing to enter is what actually happened
    banner('info', `Bug started from ${tc.id || 'the selected test case'}. Enter the Actual Result and Describe the Bug, then click Generate.`, 6000);
    return true;
  }

  B.tabs.bug = {
    init: () => { initPromise = init().catch((e) => banner('error', 'Bug Sheet Filler failed to load: ' + B.errorText(e))); },
    prefillFromTestCase,
    /** Clear All: form, bug context, screenshots and the saved draft. */
    async clearAll() {
      if (initPromise) await initPromise;
      if (activeFieldId) await safeSend({ type: B.MSG.CANCEL });
      if (FIELDS && FIELDS.length) resetForm();
      await chrome.storage.local.remove([B.STORAGE.DRAFT, B.STORAGE.FLASH, 'qadh_attach_bug']);
    },
    // Opening the tab directly puts the cursor in "Describe the Bug" (a bug icon then moves it to Actual Result).
    onShow: () => {
      requestAnimationFrame(() => {
        const d = $('bug_ai_desc');
        if (d && !prefilling && !$('panel-bug').hidden) { $('bug_ai_card').scrollIntoView({ block: 'start' }); d.focus({ preventScroll: true }); }
      });
    },
    beforeLeave: async () => {
      await saveDraftNow();
      if (activeFieldId) { await safeSend({ type: B.MSG.CANCEL }); setActive(null); }
    }
  };

  // Keep the draft safe if the panel is closed or navigated away.
  window.addEventListener('pagehide', () => {
    saveDraftNow();
    if (activeFieldId) chrome.runtime.sendMessage({ type: B.MSG.CANCEL }).catch(() => {});
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraftNow(); });
})();
