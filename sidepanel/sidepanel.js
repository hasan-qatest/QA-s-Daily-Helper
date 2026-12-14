/**
 * QA's Daily Helper - side panel shell: tab navigation, shared banner, settings link.
 * Each tab lives in sidepanel/tabs/*.js and registers itself as B.tabs[id] = { init, onShow }.
 */
(() => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const ORDER = ['ats', 'testcase', 'bug', 'automation', 'status'];
  const bannerEl = $('banner');
  const bannerText = $('bannerText');
  let bannerTimer = null;
  let current = null;
  const initialised = new Set();
  // Toasts without an explicit tab go to the visible tab.
  B.ui.defaultScope = () => (current ? $('panel-' + current) : null);

  /* ---------- Bug Sheet Filler banner (lives inside the Bug panel, so it never shows on other tabs) ---------- */
  B.panel = {
    showBanner(kind, text, autoHideMs) {
      clearTimeout(bannerTimer);
      bannerEl.className = `banner ${kind}`;
      bannerText.textContent = text;
      if (autoHideMs) bannerTimer = setTimeout(B.panel.hideBanner, autoHideMs);
    },
    hideBanner() {
      clearTimeout(bannerTimer);
      bannerEl.classList.add('hidden');
    },
    /** Opens Settings (optionally at a section) and remembers the tab to come back to. */
    async openSettings(section) {
      await B.panel.beforeLeave();
      await chrome.storage.local.set({ [B.STORAGE.UI]: { returnTab: current, at: Date.now() } });
      location.href = '../settings/settings.html' + (section ? '#' + section : '');
    },
    /** Returns AI status; if not ready shows an actionable error and returns null. */
    async requireAi() {
      const st = await B.getAiStatus();
      if (st.ready) return st;
      B.ui.toast('error', `${st.message}\n${st.hint || ''}`.trim());
      return null;
    },
    current: () => current,
    beforeLeave: async () => {
      for (const id of ORDER) {
        const t = B.tabs && B.tabs[id];
        if (t && t.beforeLeave && initialised.has(id)) {
          try { await t.beforeLeave(); } catch (e) { /* never block navigation */ }
        }
      }
    }
  };
  $('bannerClose').addEventListener('click', B.panel.hideBanner);

  /* ---------- tabs ---------- */
  const tabs = ORDER.map((id) => document.querySelector(`.tab[data-tab="${id}"]`));

  function select(id, focus) {
    if (!ORDER.includes(id)) id = 'ats';
    current = id;
    tabs.forEach((t) => {
      const on = t.dataset.tab === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      t.querySelector('.tab-label').textContent = on ? t.dataset.full : t.dataset.short;
      $('panel-' + t.dataset.tab).hidden = !on;
    });
    if (focus) tabs[ORDER.indexOf(id)].focus();
    const mod = B.tabs && B.tabs[id];
    if (mod) {
      try {
        if (!initialised.has(id)) { initialised.add(id); mod.init && mod.init(); }
        mod.onShow && mod.onShow();
      } catch (e) {
        B.log.error('panel', 'Tab failed to load', { id, error: String(e && e.stack || e) });
        B.ui.toast('error', 'This tab failed to load: ' + (e && e.message ? e.message : e), 0, id);
      }
    }
  }
  B.panel.select = select;

  tabs.forEach((t) => {
    t.addEventListener('click', () => select(t.dataset.tab));
    t.addEventListener('keydown', (e) => {
      const i = ORDER.indexOf(t.dataset.tab);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const n = (i + (e.key === 'ArrowRight' ? 1 : ORDER.length - 1)) % ORDER.length;
        select(ORDER[n], true);
      } else if (e.key === 'Home') { e.preventDefault(); select(ORDER[0], true); }
      else if (e.key === 'End') { e.preventDefault(); select(ORDER[ORDER.length - 1], true); }
    });
  });

  $('btnSettings').addEventListener('click', () => B.panel.openSettings());

  /* ---------- Clear All (work data only; settings, keys, Jira and sheet links are kept) ---------- */
  const clearBar = $('clearAllBar');
  function closeClearBar() { clearBar.classList.add('hidden'); clearBar.textContent = ''; $('btnClearAll').setAttribute('aria-expanded', 'false'); }
  $('btnClearAll').addEventListener('click', () => {
    if (!clearBar.classList.contains('hidden')) { closeClearBar(); return; }
    clearBar.classList.remove('hidden');
    $('btnClearAll').setAttribute('aria-expanded', 'true');
    const host = B.ui.el('div');
    clearBar.appendChild(host);
    B.inlineConfirm(host,
      'Clear ALL work data in every tab? ATS, Test Cases, Bug Sheet draft, Scripts (uploaded ZIP and result), Daily Status, screenshots, evaluations, activity log and notifications are removed. Settings, API keys, Jira and sheet links (and saved API configurations) are kept.',
      'Clear All', async () => {
        try {
          await B.panel.clearAll();
          closeClearBar();
          B.ui.toast('success', 'All work data cleared. Settings were kept.', 4000);
        } catch (e) {
          closeClearBar();
          B.ui.toast('error', 'Clear All failed: ' + B.errorText(e), 0);
        }
      }, { danger: true, onCancel: closeClearBar });
  });
  B.panel.clearAll = async () => {
    for (const id of ORDER) {
      const t = B.tabs && B.tabs[id];
      if (t && t.clearAll) { try { await t.clearAll(); } catch (e) { B.log.warn('panel', 'Tab clear failed', { id, error: String(e && e.message) }); } }
    }
    const all = await chrome.storage.local.get(null);
    const attach = Object.keys(all).filter((k) => k.startsWith('qadh_attach_'));
    await chrome.storage.local.remove([B.STORAGE.WORKSPACE, B.STORAGE.DRAFT, B.STORAGE.FLASH].concat(attach));
    B.ui.clearToasts();
    document.querySelectorAll('.msg').forEach((m) => B.ui.setMsg(m, '', ''));
    B.panel.hideBanner();
    const cur = B.tabs && B.tabs[current];
    if (cur && cur.onShow) cur.onShow();
  };

  /* ---------- start ---------- */
  async function start() {
    B.ui.hydrateIcons(document);
    // ATS is the default tab. Coming back from Preview/Settings (within 30 min) restores the previous tab.
    let tab = 'ats';
    try {
      const o = await chrome.storage.local.get(B.STORAGE.UI);
      const ui = o[B.STORAGE.UI];
      if (ui && ui.returnTab && Date.now() - ui.at < 30 * 60 * 1000) tab = ui.returnTab;
      await chrome.storage.local.remove(B.STORAGE.UI);
    } catch (e) { /* default tab */ }
    select(tab);
  }
  start();
})();
