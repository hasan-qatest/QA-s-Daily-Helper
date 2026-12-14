/**
 * QA's Daily Helper - content script (injected on demand, never statically).
 *
 * Idle until it receives BSFH_ACTIVATE. While active it listens (without
 * blocking page events) for a mouse selection, then reports the text to the
 * background service worker and switches itself off again.
 */
(() => {
  'use strict';
  if (window.__bsfhContentLoaded) return; // re-injection guard
  window.__bsfhContentLoaded = true;

  const MSG = {
    CONTENT_RESULT: 'BSFH_CONTENT_RESULT',
    ACTIVATE: 'BSFH_ACTIVATE',
    DEACTIVATE: 'BSFH_DEACTIVATE'
  };
  const MAX_LEN = 5000;
  const IS_TOP = window === window.top;

  let active = false;
  let fieldId = null;
  let hostEl = null;
  let bannerEl = null;
  let bannerText = null;
  let toastEl = null;
  let toastTimer = null;
  let prevCursor = null;
  let downPos = null;

  /* ---------- UI (closed shadow DOM so page CSS cannot interfere) ---------- */
  function ensureHost() {
    if (hostEl && hostEl.isConnected) return;
    hostEl = document.createElement('div');
    hostEl.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
    const shadow = hostEl.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .banner{position:fixed;top:10px;left:50%;transform:translateX(-50%);max-width:92vw;background:#1a56db;color:#fff;
        font:13px/1.4 system-ui,sans-serif;padding:8px 12px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.3);
        display:flex;gap:10px;align-items:center;pointer-events:auto}
      .banner button{font:inherit;background:#fff;color:#1a56db;border:0;border-radius:4px;padding:2px 8px;cursor:pointer}
      .toast{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);max-width:92vw;background:#b42318;color:#fff;
        font:13px/1.4 system-ui,sans-serif;padding:8px 12px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.3);pointer-events:none}
      .hidden{display:none}`;
    bannerEl = document.createElement('div');
    bannerEl.className = 'banner hidden';
    bannerText = document.createElement('span');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel (Esc)';
    cancelBtn.addEventListener('click', (e) => { e.stopPropagation(); finish('cancelled', 'user'); });
    bannerEl.append(bannerText, cancelBtn);
    toastEl = document.createElement('div');
    toastEl.className = 'toast hidden';
    shadow.append(style, bannerEl, toastEl);
    document.documentElement.appendChild(hostEl);
  }

  function toast(text) {
    ensureHost();
    toastEl.textContent = text;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl && toastEl.classList.add('hidden'), 3500);
  }

  /* ---------- selection ---------- */
  function getSelectedText() {
    const sel = window.getSelection();
    let t = sel ? sel.toString() : '';
    // Numbered/bulleted lists: the numbers are CSS-only and missing from toString().
    // Rebuild the text from the selected HTML so "1. 2. 3." are kept.
    if (t.trim() && sel.rangeCount && self.BSFH_htmlToText) {
      try {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < sel.rangeCount; i++) frag.appendChild(sel.getRangeAt(i).cloneContents());
        if (self.BSFH_hasList(frag)) {
          const rich = self.BSFH_htmlToText(frag);
          if (rich.trim()) t = rich;
        }
      } catch (e) { /* fall back to plain text */ }
    }
    if (!t.trim()) {
      const el = document.activeElement;
      if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|url|tel|email)$/i.test(el.type)))) {
        try { t = el.value.substring(el.selectionStart, el.selectionEnd); } catch (e) { /* ignore */ }
      }
    }
    return t;
  }

  function evaluateSelection(userDragged) {
    if (!active) return;
    const text = getSelectedText().replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').trim();
    if (!text) {
      if (userDragged) toast('No text selected. Drag to select text, or press Esc to cancel.');
      return;
    }
    if (text.length > MAX_LEN) {
      toast(`Selection is too long (${text.length} characters, maximum ${MAX_LEN}). Select less text.`);
      return;
    }
    finish('captured', null, text);
  }

  /* ---------- event handlers (never preventDefault, except Esc while active) ---------- */
  function onMouseDown(e) {
    if (!active || e.target === hostEl) return;
    downPos = { x: e.clientX, y: e.clientY };
  }
  function onMouseUp(e) {
    if (!active || e.target === hostEl || e.button !== 0) return;
    const moved = downPos ? Math.abs(e.clientX - downPos.x) + Math.abs(e.clientY - downPos.y) > 3 : false;
    const dragged = moved || e.detail >= 2;
    setTimeout(() => evaluateSelection(dragged), 0); // let the browser finalise the selection
  }
  function onKeyDown(e) {
    if (active && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish('cancelled', 'user');
    }
  }

  /* ---------- lifecycle ---------- */
  function activate(msg) {
    if (active) deactivate();
    active = true;
    fieldId = msg.fieldId;
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('keydown', onKeyDown, true);
    prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';
    if (IS_TOP) {
      ensureHost();
      bannerText.textContent = `QA's Daily Helper: select text for "${msg.label || 'field'}"`;
      bannerEl.classList.remove('hidden');
    }
  }

  function deactivate() {
    active = false;
    document.removeEventListener('mousedown', onMouseDown, true);
    document.removeEventListener('mouseup', onMouseUp, true);
    document.removeEventListener('keydown', onKeyDown, true);
    if (prevCursor !== null) {
      document.documentElement.style.cursor = prevCursor;
      prevCursor = null;
    }
    if (bannerEl) bannerEl.classList.add('hidden');
  }

  function finish(status, reason, text) {
    const id = fieldId;
    deactivate();
    try {
      const p = chrome.runtime.sendMessage({ type: MSG.CONTENT_RESULT, fieldId: id, status, reason, text });
      if (p && p.catch) p.catch(() => {});
    } catch (e) {
      // "Extension context invalidated": the extension was reloaded while this page stayed open.
      toast("QA's Daily Helper was reloaded. Refresh this page and try again.");
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === MSG.ACTIVATE) activate(msg);
    else if (msg.type === MSG.DEACTIVATE) deactivate();
  });
})();
