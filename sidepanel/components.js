/**
 * QA's Daily Helper - shared side panel components (used by the ATS and Test Case tabs).
 *
 *   B.createStoryPicker(container, { tab, onPick(issue) })      Jira "Stories" dropdown (read-only)
 *   B.createEvaluationPanel(container, opts)                    "Evaluation ATS" / "Evaluation Test Cases"
 *   B.inlineConfirm(host, text, yesLabel, onYes, opts)          inline confirmation (no browser popups)
 *
 * No modal dialogs are used here: every confirmation is rendered inline next to the action.
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const { el, icon } = B.ui;

  /* ======================= inline confirm ======================= */
  /** Replaces host's content with "text [Yes] [Cancel]". Cancel restores nothing (caller re-renders). */
  B.inlineConfirm = (host, text, yesLabel, onYes, opts) => {
    const o = Object.assign({ danger: false, onCancel: null }, opts || {});
    host.textContent = '';
    const yes = el('button', { type: 'button', class: 'btn sm ' + (o.danger ? 'danger' : 'primary'), text: yesLabel });
    const no = el('button', { type: 'button', class: 'btn sm', text: 'Cancel' });
    const box = el('div', { class: 'inline-confirm', role: 'group', 'aria-label': text }, el('span', { text }), el('span', { class: 'ic-btns' }, yes, no));
    host.appendChild(box);
    yes.addEventListener('click', async () => { yes.disabled = true; no.disabled = true; await onYes(); });
    no.addEventListener('click', () => { if (o.onCancel) o.onCancel(); else host.textContent = ''; });
    yes.focus();
    return box;
  };

  /* ======================= Jira story picker ======================= */
  /**
   * Quick filters (Recent / Assigned to me / Current sprint / All) + a search box + a clickable story list.
   * Recent is local history; the other filters are read-only Jira searches. Typing a key (QA-7) or pasting a
   * Jira link loads that story directly. After a pick the list collapses to one line (Change story / Clear).
   */
  const FILTERS = [
    { id: 'recent', label: 'Recent' },
    { id: 'mine', label: 'Assigned to me' },
    { id: 'sprint', label: 'Current sprint' },
    { id: 'all', label: 'All' }
  ];
  const TAB_NAMES = { ats: 'ATS', testcase: 'Test Case' };
  function ago(ts) {
    if (!ts) return '';
    const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (min < 1) return 'just now';
    if (min < 60) return min + ' min ago';
    const h = Math.round(min / 60);
    if (h < 24) return h + ' h ago';
    const d = Math.round(h / 24);
    if (d === 1) return 'yesterday';
    if (d < 7) return d + ' days ago';
    if (d < 14) return 'last week';
    return Math.round(d / 7) + ' weeks ago';
  }
  function statusClass(i) {
    const c = String(i.statusCategory || '').toLowerCase();
    const s = String(i.status || '').toLowerCase();
    if (c === 'done' || /done|closed|resolved|complete/.test(s)) return 'done';
    if (c === 'indeterminate' || /progress|review|test|qa|dev/.test(s)) return 'prog';
    return 'todo';
  }

  B.createStoryPicker = (container, opts) => {
    const o = Object.assign({ tab: null, onPick: async () => true, onClear: null }, opts || {});
    const toast = B.ui.tabToast(o.tab);
    const data = { recent: [], mine: null, sprint: null, all: null };
    const unavailable = {};          // filter -> true when Jira cannot answer it (no sprints)
    let filter = '';
    let userChose = false;          // the user clicked a filter in this session: keep it
    let projectKey = '';
    let ready = false;
    let loading = '';
    let selectedKey = '';
    let selectedInfo = null;
    let browsing = true;
    let hl = 0;
    let shown = [];

    const chipBtns = {};
    const chips = el('div', { class: 'qf', role: 'group', 'aria-label': 'Story filters' });
    FILTERS.forEach((f) => {
      const b = el('button', { type: 'button', 'data-filter': f.id, 'aria-pressed': 'false' }, f.label, el('span', { class: 'n' }));
      b.addEventListener('click', () => { userChose = true; choose(f.id); });
      chipBtns[f.id] = b;
      chips.appendChild(b);
    });
    const search = el('input', { type: 'search', class: 'sp-search', placeholder: 'Filter, or type a key / paste a Jira link…', 'aria-label': 'Search Jira stories', disabled: true });
    const refresh = el('button', { type: 'button', class: 'icon-btn', title: 'Refresh from Jira', 'aria-label': 'Refresh stories from Jira', disabled: true }, icon('refresh', 14));
    const row = el('div', { class: 'sp-row' }, search, refresh);
    const list = el('div', { class: 'sl', role: 'listbox', 'aria-label': 'Jira stories' });
    const picked = el('div', { class: 'pk', hidden: true });
    const state = el('div', { class: 'sp-state', role: 'status', 'aria-live': 'polite' });
    container.textContent = '';
    container.classList.add('story-picker');
    container.append(
      el('label', { class: 'lbl', text: 'Stories ' }, el('span', { class: 'muted', text: '(Jira, optional — fills Title and Description)' })),
      chips, row, list, picked, state);

    function setState(kind, text, links) {
      state.className = 'sp-state ' + (kind || '');
      state.textContent = text || '';
      (links || []).filter(Boolean).forEach((link) => {
        const a = el('a', { text: link.text, role: 'button', tabindex: '0', 'data-act': link.act || '' });
        a.addEventListener('click', link.onClick);
        a.addEventListener('keydown', (e) => { if (e.key === 'Enter') link.onClick(); });
        state.append(' ', a);
      });
    }
    function enable(on) { search.disabled = !on; refresh.disabled = !on; Object.values(chipBtns).forEach((b) => { b.disabled = !on; }); }

    const filterLabel = (f) => (FILTERS.find((x) => x.id === f) || {}).label;
    function metaFor(i) {
      if (filter === 'recent') return [i.type, 'used ' + ago(i.usedAt) + (TAB_NAMES[i.tab] ? ' in ' + TAB_NAMES[i.tab] : '')].filter(Boolean).join(' · ');
      if (filter === 'sprint') return [i.type, i.assignee || 'Unassigned'].filter(Boolean).join(' · ');
      return [i.type, i.updated ? 'updated ' + ago(i.updated) : ''].filter(Boolean).join(' · ');
    }
    function emptyText() {
      if (filter === 'recent') return ['No recent stories yet', 'Stories you pick in ATS or Test Case appear here.'];
      if (filter === 'mine') return [`No open stories are assigned to you in ${projectKey}`, 'Try Current sprint, All, or search by key.'];
      if (filter === 'sprint' && unavailable.sprint) return [`No active sprint found in ${projectKey}`, 'This project may not use sprints. Try Assigned to me, Recent or All.'];
      if (filter === 'sprint') return [`No stories in the current sprint of ${projectKey}`, 'Try Assigned to me, Recent or All.'];
      return [`No issues found in project ${projectKey}`, ''];
    }

    function render() {
      const showList = ready && (browsing || !selectedKey);
      chips.hidden = !showList; row.hidden = !showList; list.hidden = !showList;
      picked.hidden = showList || !selectedKey;
      FILTERS.forEach((f) => {
        const b = chipBtns[f.id];
        b.classList.toggle('on', f.id === filter);
        b.setAttribute('aria-pressed', String(f.id === filter));
        const n = data[f.id];
        b.querySelector('.n').textContent = Array.isArray(n) && !unavailable[f.id] ? String(n.length) : '';
      });
      if (!picked.hidden) {
        const info = selectedInfo || { key: selectedKey, summary: '' };
        picked.textContent = '';
        picked.append(el('span', { class: 'k', text: info.key }),
          el('span', { class: 't' }, info.summary || '', info.status ? el('span', { class: 'st ' + statusClass(info), text: info.status.toUpperCase() }) : ''));
      }
      if (!showList) return;

      list.textContent = '';
      shown = [];
      if (loading === filter) { list.appendChild(el('div', { class: 'empty', text: 'Loading…' })); return; }
      const items = data[filter];
      if (!Array.isArray(items)) return;
      const qRaw = search.value.trim();
      const q = qRaw.toLowerCase();
      const key = B.jira.parseKey(qRaw);
      const matches = key ? items.filter((i) => i.key === key) : (q ? items.filter((i) => i.key.toLowerCase().includes(q) || String(i.summary).toLowerCase().includes(q)) : items);
      shown = matches.slice(0, 100);
      if (key && !shown.length) shown = [{ key, summary: '', direct: true }];
      if (hl >= shown.length) hl = 0;
      shown.forEach((i, idx) => {
        const r = el('div', { class: 'r' + (idx === hl ? ' hl' : '') + (i.key === selectedKey ? ' sel' : ''), role: 'option', 'data-key': i.key, 'aria-selected': String(idx === hl), tabindex: '-1' });
        if (i.direct) {
          r.append(el('span', { class: 'k', text: i.key }), el('span', { class: 't' }, 'Load this story from Jira', el('span', { class: 'm', text: 'Typed key or pasted link' })));
        } else {
          const t = el('span', { class: 't' });
          const s = String(i.summary || '');
          const at = q && !key ? s.toLowerCase().indexOf(q) : -1;
          if (at >= 0) t.append(s.slice(0, at), el('mark', { text: s.slice(at, at + q.length) }), s.slice(at + q.length));
          else t.append(s);
          if (i.status) t.append(el('span', { class: 'st ' + statusClass(i), text: i.status.toUpperCase() }));
          t.append(el('span', { class: 'm', text: metaFor(i) }));
          r.append(el('span', { class: 'k', text: i.key }), t);
        }
        r.addEventListener('mousedown', (e) => e.preventDefault());
        r.addEventListener('click', () => pick(i.key));
        list.appendChild(r);
      });
      if (!items.length && !key) {
        const [h, b] = emptyText();
        list.appendChild(el('div', { class: 'empty' }, el('b', { text: h }), b));
      } else if (!shown.length) {
        list.appendChild(el('div', { class: 'empty' }, el('b', { text: `No story in ${filterLabel(filter)} matches "${qRaw}"` }), filter === 'all' ? 'Check the spelling or type the story key.' : 'Try All to search every story in the project.'));
      }
      if (loading) return;
      const toAll = filter !== 'all' ? { text: 'Search all stories', act: 'all', onClick: () => choose('all') } : null;
      if (key) setState('', `Press Enter or click to load ${key}.`);
      else if (q) setState(shown.length ? '' : 'warn', shown.length ? `${matches.length} of ${items.length} match "${qRaw}"${matches.length > shown.length ? ` (showing ${shown.length}; type more to narrow)` : ''}. ↑ ↓ to move, Enter to pick.` : `No match in ${filterLabel(filter)}.`, shown.length ? [] : [toAll]);
      else if (filter === 'recent') setState('', items.length ? `Your last ${items.length} stories in ${projectKey} (kept on this computer). Click one to fill Title and Description.` : '', [toAll]);
      else if (filter === 'mine') setState(items.length ? 'ok' : '', items.length ? `${items.length} open stories assigned to you in ${projectKey}, newest first.` : '');
      else if (filter === 'sprint') setState('', unavailable.sprint || !items.length ? '' : `${items.length} stories in the current sprint of ${projectKey}.`);
      else setState('', `${items.length} issue(s) in ${projectKey}${items.length > shown.length ? ` (showing the newest ${shown.length}; type to search all)` : ''}.`);
    }

    async function loadFilter(f, force) {
      if (f === 'recent') { data.recent = await B.jira.getRecent(projectKey); return; }
      if (!force && Array.isArray(data[f])) return;
      const conf = await B.jira.getConfig();
      if (!conf.ready) return;
      loading = f;
      render();
      setState('info', `Loading ${filterLabel(f) === 'All' ? 'stories' : filterLabel(f).toLowerCase()} from ${projectKey}…`);
      try {
        if (f === 'all') {
          const cache = force ? null : await B.jira.getCache(projectKey);
          if (cache) data.all = cache.issues;
          else {
            data.all = await B.jira.listIssues(conf.cfg, projectKey, (n) => setState('info', `Loading stories from ${projectKey}… ${n} loaded`));
            await B.jira.saveCache(projectKey, data.all);
          }
        } else {
          const res = await B.jira.listFilter(conf.cfg, projectKey, f);
          unavailable[f] = res === null;
          data[f] = res || [];
        }
      } catch (e) {
        B.log.warn('jira', 'Loading issues failed', { code: e.code, filter: f });
        loading = '';
        data[f] = null;
        render();
        list.textContent = '';
        setState('error', B.errorText(e), [{ text: 'Retry', onClick: () => loadFilter(f, true).then(render) }]);
        throw e;
      }
      loading = '';
    }

    async function choose(f) {
      filter = f;
      hl = 0;
      render();
      try { await loadFilter(f, false); } catch (e) { return; }
      if (filter === f) render();
      if (f !== 'recent') search.focus();
    }

    async function pick(key) {
      if (!key) return;
      const conf = await B.jira.getConfig();
      if (!conf.ready) { setState('error', conf.message); return; }
      enable(false);
      setState('info', `Loading ${key}…`);
      try {
        const issue = await B.jira.getIssue(conf.cfg, key);
        const ok = await o.onPick(issue);
        if (ok === false) { setState('', 'Story not changed.'); return; }
        selectedKey = issue.key;
        selectedInfo = issue;
        browsing = false;
        search.value = '';
        await B.jira.addRecent(projectKey, issue, o.tab);
        data.recent = await B.jira.getRecent(projectKey);
        render();
        setLoadedState();
      } catch (e) {
        setState('error', B.errorText(e), [{ text: 'Retry', onClick: () => pick(key) }]);
        toast('error', B.errorText(e));
      } finally {
        enable(true);
      }
    }

    function setLoadedState() {
      setState('ok', `${selectedKey} loaded into Title and Description. You can still edit them.`, [
        { text: 'Change story', act: 'change', onClick: () => { browsing = true; render(); search.focus(); } },
        { text: 'Clear', act: 'clear', onClick: () => {
          selectedKey = ''; selectedInfo = null; browsing = true;
          if (o.onClear) o.onClear();
          render();
          setState('', 'Story unlinked. Title and Description are kept.');
        } }
      ]);
    }

    search.addEventListener('input', () => { hl = 0; render(); });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!shown.length) return;
        hl = (hl + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
        render();
        const r = list.querySelector('.r.hl');
        if (r && r.scrollIntoView) r.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (shown[hl]) pick(shown[hl].key);
      } else if (e.key === 'Escape' && selectedKey) {
        browsing = false; render(); setLoadedState();
      }
    });
    refresh.addEventListener('click', () => {
      const f = filter;
      loadFilter(f, true).then(() => { if (filter === f) render(); }).catch(() => {});
    });

    return {
      /** Called when the tab is shown: picks up Settings changes, loads the default filter once. */
      async show() {
        const conf = await B.jira.getConfig();
        if (!conf.ready) {
          ready = false; enable(false);
          chips.hidden = true; list.hidden = true; picked.hidden = true; row.hidden = false;
          search.placeholder = 'Jira not connected';
          setState('', conf.message, [{ text: 'Open Settings', onClick: () => B.panel.openSettings('connection') }]);
          return;
        }
        search.placeholder = 'Filter, or type a key / paste a Jira link…';
        if (conf.cfg.projectKey !== projectKey) {
          projectKey = conf.cfg.projectKey;
          data.mine = null; data.sprint = null; data.all = null; filter = ''; userChose = false;
          Object.keys(unavailable).forEach((k) => delete unavailable[k]);
        }
        ready = true;
        enable(true);
        data.recent = await B.jira.getRecent(projectKey);
        if (selectedKey && !selectedInfo) selectedInfo = data.recent.find((r) => r.key === selectedKey) || null;
        if (!filter || !userChose) filter = data.recent.length ? 'recent' : 'mine';
        render();
        try { await loadFilter(filter, false); } catch (e) { return; }
        render();
        if (selectedKey && !browsing) setLoadedState();
      },
      getSelected: () => selectedKey,
      setSelected(k) {
        selectedKey = k || '';
        browsing = !selectedKey;
        selectedInfo = selectedKey ? ([].concat(data.recent || [], data.mine || [], data.sprint || [], data.all || []).find((i) => i.key === selectedKey) || selectedInfo) : null;
        if (selectedInfo && selectedInfo.key !== selectedKey) selectedInfo = null;
        if (ready) { render(); if (selectedKey) setLoadedState(); else setState('', ''); }
      },
      reset() { selectedKey = ''; selectedInfo = null; browsing = true; search.value = ''; if (ready) { render(); } }
    };
  };

  /* ======================= Evaluation panel ======================= */
  /**
   * opts: {
   *   kind: 'ats'|'tc', tab, title, itemNoun ('scenario'|'test case'), listName ('ATS list'|'test case table'),
   *   getItems(): items from the extension (ats: [{id,category,text}], tc: [{id,row}]),
   *   getContext(): { title, description, additional, jiraKey, categories, atsScenarios, headers },
   *   onRemove(id) -> bool, onApply(id, suggestion) -> bool, onAdd(missingItems) -> number added
   * }
   */
  B.createEvaluationPanel = (container, opts) => {
    const o = opts;
    const toast = B.ui.tabToast(o.tab);
    const STORE = o.kind;           // workspace.evaluations[kind]
    let result = null;              // persisted evaluation
    let busy = false;
    const uid = 'ev_' + o.kind;

    const srcCurrent = el('input', { type: 'radio', name: uid + '_src', value: 'current', id: uid + '_cur', checked: true });
    const srcSheet = el('input', { type: 'radio', name: uid + '_src', value: 'sheet', id: uid + '_sheet' });
    const sheetHint = el('span', { class: 'muted src-hint' });
    const runBtn = el('button', { type: 'button', class: 'btn primary', id: uid + '_run' }, icon('gauge', 14), 'Evaluate');
    const msgEl = el('div', { class: 'msg hidden', id: uid + '_msg' });
    const out = el('div', { class: 'ev-out', id: uid + '_out' });
    container.textContent = '';
    container.classList.add('card', 'eval-card');
    container.append(
      el('div', { class: 'out-head' }, el('h2', { text: o.title })),
      el('div', { class: 'help', text: `Checks the ${o.itemNoun}s for relevance, quality, duplicates and missing coverage. Nothing is changed or removed automatically.` }),
      el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Evaluation source' },
        el('label', { class: 'seg-opt', for: uid + '_cur' }, srcCurrent, el('span', { text: 'Current content' })),
        el('label', { class: 'seg-opt', for: uid + '_sheet' }, srcSheet, el('span', { text: 'Evaluation Input Sheet' }))),
      sheetHint,
      el('div', { class: 'row-end' }, runBtn),
      msgEl, out);

    const msg = (k, t) => B.ui.setMsg(msgEl, k, t);
    const source = () => (srcSheet.checked ? 'sheet' : 'current');

    async function sheetUrl() {
      const ev = (await B.getSettings()).evaluation;
      return o.kind === 'ats' ? ev.atsSheetUrl : ev.tcSheetUrl;
    }
    async function refreshSource() {
      const url = await sheetUrl();
      srcSheet.disabled = !url;
      srcSheet.parentElement.classList.toggle('disabled', !url);
      if (!url && srcSheet.checked) srcCurrent.checked = true;
      sheetHint.textContent = url
        ? 'Sheet: the linked worksheet tab is evaluated (read-only; nothing is written to the sheet).'
        : 'Evaluation Input Sheet is not configured (Settings > Connection > Evaluation Input Sheet).';
    }

    async function save() {
      const ws = await B.getWorkspace();
      await B.updateWorkspace({ evaluations: Object.assign({}, ws.evaluations || {}, { [STORE]: result }) });
    }

    /** The story the items are judged against: at least one input is required (no AI call without it). */
    function hasStory(ctx) {
      return !!(String(ctx.title || '').trim() || String(ctx.description || '').trim() || String(ctx.additional || '').trim() ||
        (ctx.images && ctx.images.length) || (ctx.atsScenarios && ctx.atsScenarios.length));
    }

    async function run() {
      if (busy) return;
      const pre = await o.getContext();
      if (!hasStory(pre)) {
        msg('error', 'Nothing to evaluate against yet. Enter a Title, Description or Additional Information, pick a Jira story, or attach a screenshot' +
          (o.kind === 'tc' ? ', or import the ATS scenarios' : '') + ' above, then click Evaluate.');
        return;
      }
      const st = await B.panel.requireAi();
      if (!st) return;
      busy = true;
      B.ui.setBusy(runBtn, true, 'Evaluating…');
      try {
        const ctx = await o.getContext();
        let items;
        let sheetInfo = null;
        if (source() === 'sheet') {
          const url = await sheetUrl();
          const s = await B.getSettings();
          msg('info', 'Reading the Evaluation Input Sheet… (a Google sign-in window may appear the first time)');
          const res = await B.evalSheet.read(o.kind, { scriptUrl: s.sheets.scriptUrl, sheetUrl: url, tcHeaders: s.testCase.headers });
          items = res.items;
          sheetInfo = { spreadsheetName: res.spreadsheetName, sheetName: res.sheetName, warnings: res.warnings };
          if (o.kind === 'tc') ctx.headers = s.testCase.headers.slice();
        } else {
          items = await o.getItems();
        }
        if (!items.length) {
          msg('error', source() === 'sheet'
            ? 'The Evaluation Input Sheet tab has no data rows to evaluate.'
            : `There are no ${o.itemNoun}s to evaluate. Generate or add ${o.itemNoun}s first, or choose "Evaluation Input Sheet".`);
          return;
        }
        if (o.kind === 'ats') {
          const cats = (ctx.categories || []).slice();
          items.forEach((i) => { if (B.ATS_CATEGORIES.includes(i.category) && !cats.includes(i.category)) cats.push(i.category); });
          ctx.categories = cats.length ? cats : B.ATS_CATEGORIES.slice();
        }
        const images = ctx.images || [];
        delete ctx.images;
        const input = Object.assign({}, ctx, { items, source: source(), imageCount: images.length });
        const p = B.evaluation.buildPrompt(o.kind, input);
        msg('info', `Evaluating ${items.length} ${o.itemNoun}(s)${images.length ? ` against the story and ${images.length} screenshot(s)` : ' against the story'}…`);
        let meta = null;
        const json = await B.ai.generateJson({ system: p.system, user: p.user, images, maxTokens: p.maxTokens, timeoutMs: 180000, onStatus: (t) => msg('info', t), onModel: (m) => { meta = m; } });
        const findings = B.evaluation.normalize(o.kind, json, input);
        const score = B.evaluation.score(findings);
        result = {
          kind: o.kind, source: source(), at: Date.now(), sheetInfo, model: meta,
          headers: o.kind === 'tc' ? input.headers : null,
          findings, score, resolved: {}, added: []
        };
        await save();
        render();
        const warn = findings.warnings.concat(sheetInfo ? sheetInfo.warnings : []);
        msg(warn.length ? 'warn' : 'success', `Evaluation complete: score ${score.overall}/100 (${B.evaluation.grade(score.overall)}).` + (warn.length ? '\n' + warn.join('\n') : ''));
        await B.logActivity(o.kind === 'ats' ? 'ats' : 'testCase', `Evaluated ${items.length} ${o.itemNoun}s (${source() === 'sheet' ? 'Evaluation Input Sheet' : 'current content'}): score ${score.overall}/100, ${score.counts.missing} missing, ${score.counts.irrelevant} irrelevant`);
      } catch (e) {
        B.log.error('evaluation', 'Evaluation failed', { kind: o.kind, code: e.code });
        msg('error', 'Evaluation failed: ' + B.errorText(e) + `\nYour ${o.itemNoun}s are unchanged.`);
      } finally {
        busy = false;
        B.ui.setBusy(runBtn, false);
      }
    }
    runBtn.addEventListener('click', run);

    /* ---------- rendering ---------- */
    const bar = (v, cls) => el('div', { class: 'ev-bar ' + (cls || ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(v) }, el('span', { style: `width:${Math.max(0, Math.min(100, v))}%` }));
    const tone = (v) => (v >= 85 ? 'good' : v >= 70 ? 'ok' : v >= 50 ? 'mid' : 'low');

    function render() {
      out.textContent = '';
      if (!result) return;
      const { score, findings } = result;
      const isCurrent = result.source === 'current';
      const c = score.counts;

      // ---- score
      out.appendChild(el('div', { class: 'ev-score ' + tone(score.overall) },
        el('div', { class: 'ev-overall' }, el('strong', { text: String(score.overall) }), el('span', { text: '/100' })),
        el('div', { class: 'ev-overall-side' },
          el('div', { class: 'ev-grade', text: B.evaluation.grade(score.overall) }),
          bar(score.overall, tone(score.overall)),
          el('div', { class: 'muted ev-when', text: `${result.source === 'sheet' ? 'Evaluation Input Sheet' + (result.sheetInfo ? ` "${result.sheetInfo.sheetName}"` : '') : 'Current content'} · ${new Date(result.at).toLocaleString()}` }))));
      out.appendChild(el('div', { class: 'ev-tiles' },
        [['Coverage', score.coverage, '40%'], ['Relevance', score.relevance, '25%'], ['Quality', score.quality, '25%'], ['No duplicates', score.noDuplicates, '10%']]
          .map(([l, v, w]) => el('div', { class: 'ev-tile' }, el('span', { class: 'ev-tl', text: `${l} · ${w}` }), el('b', { text: v + '%' }), bar(v, tone(v))))));
      out.appendChild(el('div', { class: 'ev-counts' },
        [['Relevant', c.relevant, 'good'], ['Partial', c.partial, 'mid'], ['Irrelevant', c.irrelevant, 'low'], ['Missing', c.missing, 'low'], ['Duplicates', c.duplicateItems, 'mid']]
          .map(([l, v, k]) => el('span', { class: 'ev-count ' + k }, el('b', { text: String(v) }), ' ' + l))));
      out.appendChild(el('details', { class: 'ev-how' }, el('summary', { text: 'How the score is calculated' }),
        el('ul', {}, score.explanation.map((t) => el('li', { text: t }))),
        el('p', { class: 'muted', text: 'The AI classifies each item; the extension computes the score with this fixed formula, so the same findings always give the same score.' })));
      if (result.model) out.appendChild(el('div', { class: 'muted ev-model', text: B.modelNote(result.model).replace('Generated', 'Evaluated') }));
      if (findings.summary) out.appendChild(el('p', { class: 'ev-summary', text: findings.summary }));

      // ---- per category
      out.appendChild(el('h3', { text: o.kind === 'ats' ? 'Coverage by category' : 'Coverage by type' }));
      out.appendChild(el('div', { class: 'ev-cats' }, score.byCategory.map((b) => el('div', { class: 'ev-cat' },
        el('div', { class: 'ev-cat-head' }, el('b', { text: b.category }), el('span', { class: 'muted', text: `${b.items} item(s) · ${b.missing} missing · ${b.coverage}%` })),
        bar(b.coverage, tone(b.coverage)),
        b.note ? el('div', { class: 'muted ev-note', text: b.note }) : null))));

      // ---- irrelevant / partial / needs change
      const flagged = findings.items.filter((i) => i.relevance !== 'relevant' || i.recommendation !== 'retain');
      out.appendChild(el('h3', { text: `Irrelevant & partially relevant (${flagged.length})` }));
      if (!flagged.length) out.appendChild(el('p', { class: 'muted', text: 'Every item is relevant; no change is recommended.' }));
      flagged.forEach((it) => out.appendChild(findingCard(it, isCurrent)));

      // ---- duplicates
      out.appendChild(el('h3', { text: `Duplicates (${findings.duplicates.length})` }));
      if (!findings.duplicates.length) out.appendChild(el('p', { class: 'muted', text: 'No duplicates found.' }));
      findings.duplicates.forEach((d) => out.appendChild(el('div', { class: 'ev-item' },
        el('div', {}, d.ids.map((id) => el('span', { class: 'id-badge', text: id }))),
        d.reason ? el('div', { class: 'muted', text: d.reason } ) : null,
        el('div', { class: 'muted', text: 'Recommendation: keep one and remove or rewrite the others (use the Remove buttons above or edit the list).' }))));

      // ---- missing coverage
      out.appendChild(missingBlock());
      if (!isCurrent) out.appendChild(el('p', { class: 'muted', text: 'Sheet items are report-only: the sheet is never changed. Missing items you confirm are added to this tab only.' }));
      else out.appendChild(el('p', { class: 'muted', text: 'The score reflects the content at evaluation time. Click Evaluate again after making changes.' }));
    }

    function findingCard(it, actionable) {
      const status = result.resolved[it.id];
      const actions = el('div', { class: 'ev-actions' });
      const card = el('div', { class: 'ev-item ' + it.relevance },
        el('div', { class: 'ev-item-head' }, el('span', { class: 'id-badge', text: it.id }),
          el('span', { class: 'rel-badge ' + it.relevance, text: it.relevance === 'partial' ? 'Partially relevant' : it.relevance === 'irrelevant' ? 'Irrelevant' : 'Relevant' }),
          el('span', { class: 'muted', text: it.category }),
          typeof it.quality === 'number' ? el('span', { class: 'muted', text: `Quality ${it.quality}%` }) : null),
        el('div', { class: 'ev-text', text: it.text }),
        it.reason ? el('div', { class: 'ev-reason' }, el('b', { text: 'Reason: ' }), it.reason) : null,
        el('div', { class: 'ev-rec' }, el('b', { text: 'Recommendation: ' }), { retain: 'Retain', modify: 'Modify', remove: 'Remove' }[it.recommendation]),
        it.suggestion ? el('div', { class: 'ev-sugg' }, el('b', { text: 'Suggested: ' }),
          it.suggestion.text || Object.entries(it.suggestion.fields).map(([h, v]) => `${h}: ${v}`).join('\n')) : null,
        actions);
      if (status) { actions.appendChild(el('span', { class: 'done-tag', text: status === 'removed' ? 'Removed from the list' : 'Suggested wording applied' })); return card; }
      if (!actionable) return card;
      const paint = () => {
        actions.textContent = '';
        const rm = el('button', { type: 'button', class: 'btn sm danger-outline', text: 'Remove' });
        rm.addEventListener('click', () => B.inlineConfirm(actions, `Remove ${it.id} from the ${o.listName}?`, 'Yes, remove', async () => {
          if (await o.onRemove(it.id)) { result.resolved[it.id] = 'removed'; await save(); render(); toast('success', `${it.id} removed.`); }
          else { toast('warn', `${it.id} is no longer in the ${o.listName}.`); paint(); }
        }, { danger: true, onCancel: paint }));
        actions.appendChild(rm);
        if (it.suggestion) {
          const ap = el('button', { type: 'button', class: 'btn sm', text: 'Apply suggested wording' });
          ap.addEventListener('click', () => B.inlineConfirm(actions, `Replace ${it.id} with the suggested wording?`, 'Yes, apply', async () => {
            if (await o.onApply(it.id, it.suggestion)) { result.resolved[it.id] = 'applied'; await save(); render(); toast('success', `${it.id} updated.`); }
            else { toast('warn', `${it.id} is no longer in the ${o.listName}.`); paint(); }
          }, { onCancel: paint }));
          actions.appendChild(ap);
        }
      };
      paint();
      return card;
    }

    function missingBlock() {
      const f = result.findings;
      const wrap = el('div', { class: 'ev-missing' });
      wrap.appendChild(el('h3', { text: `Missing coverage (${f.missing.length})` }));
      if (!f.missing.length) { wrap.appendChild(el('p', { class: 'muted', text: 'No missing coverage found.' })); return wrap; }
      const checks = [];
      const cats = [];
      f.missing.forEach((m) => { if (!cats.includes(m.category)) cats.push(m.category); });
      cats.forEach((cat) => {
        wrap.appendChild(el('div', { class: 'ev-miss-cat', text: cat }));
        f.missing.forEach((m, idx) => {
          if (m.category !== cat) return;
          const added = result.added.includes(idx);
          const cb = el('input', { type: 'checkbox', checked: !added, disabled: added, 'aria-label': 'Select missing item ' + (idx + 1) });
          checks.push({ cb, idx });
          wrap.appendChild(el('label', { class: 'ev-miss' + (added ? ' added' : '') }, cb,
            el('span', {}, el('span', { class: 'ev-text', text: m.text }), m.reason ? el('span', { class: 'muted', text: ' — ' + m.reason }) : null,
              added ? el('span', { class: 'done-tag', text: 'Added' }) : null)));
        });
      });
      const actions = el('div', { class: 'ev-actions' });
      const paint = () => {
        actions.textContent = '';
        const pending = checks.filter((x) => !result.added.includes(x.idx));
        if (!pending.length) { actions.appendChild(el('span', { class: 'done-tag', text: 'All recommended items were added.' })); return; }
        const addBtn = el('button', { type: 'button', class: 'btn sm primary', text: `Add selected to the ${o.listName}` });
        addBtn.addEventListener('click', () => {
          const sel = checks.filter((x) => x.cb.checked && !result.added.includes(x.idx));
          if (!sel.length) { toast('warn', 'Select at least one missing item.'); return; }
          B.inlineConfirm(actions, `Add ${sel.length} ${o.itemNoun}(s) to the ${o.listName}? They are marked "Added by evaluation"${result.source === 'sheet' ? ' and are NOT written to the sheet' : ''}.`, 'Yes, add', async () => {
            const n = await o.onAdd(sel.map((x) => f.missing[x.idx]));
            sel.forEach((x) => result.added.push(x.idx));
            await save();
            render();
            toast('success', `${n} ${o.itemNoun}(s) added to the ${o.listName}.`);
          }, { onCancel: paint });
        });
        actions.appendChild(addBtn);
        actions.appendChild(el('span', { class: 'muted', text: ' Nothing is added until you confirm.' }));
      };
      paint();
      wrap.appendChild(actions);
      return wrap;
    }

    return {
      async init() {
        const ws = await B.getWorkspace();
        result = ws.evaluations && ws.evaluations[STORE] ? ws.evaluations[STORE] : null;
        await refreshSource();
        if (result && result.source === 'sheet' && !srcSheet.disabled) srcSheet.checked = true;
        render();
      },
      onShow: refreshSource,
      reset() { result = null; msg('', ''); render(); }
    };
  };
})();
