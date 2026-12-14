/**
 * QA's Daily Helper - shared UI helpers (DOM building, notifications, busy buttons,
 * clipboard, confirm dialog, icons). All text is inserted with textContent;
 * untrusted content (AI output, page text, uploaded files) is never parsed as HTML.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const UI = (B.ui = {});

  /** el('div', {class:'x', title:'t', onclick: fn}, child, 'text', ...) */
  UI.el = (tag, attrs, ...children) => {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    });
    children.flat().forEach((c) => { if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : String(c)); });
    return e;
  };

  /* ---------- icons (static, trusted SVG markup) ---------- */
  const ICONS = {
    refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>',
    eraser: '<path d="M20 20H8.5L3.6 15.1a2 2 0 0 1 0-2.8L13.3 2.6a2 2 0 0 1 2.8 0l5.3 5.3a2 2 0 0 1 0 2.8L11 21"/><path d="M6 11l7 7"/>',
    gauge: '<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    ats: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    testcase: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
    bug: '<path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 1 1 6 0v1.1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6z"/><path d="M12 20v-9M6.5 13H3M21 13h-3.5M6 17l-3 2M18 17l3 2M6 9L3 7M18 9l3-2"/>',
    automation: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    status: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    x: '<path d="M18 6L6 18M6 6l12 12"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><path d="M12 3v12"/>',
    camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
    sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><path d="M12 15V3"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    import: '<path d="M12 3v12"/><polyline points="7 10 12 15 17 10"/><path d="M5 21h14"/>',
    export: '<path d="M12 15V3"/><polyline points="7 8 12 3 17 8"/><path d="M5 21h14"/>',
    up: '<polyline points="18 15 12 9 6 15"/>',
    down: '<polyline points="6 9 12 15 18 9"/>',
    plug: '<path d="M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0z"/><path d="M12 17v5"/>'
  };
  UI.icon = (name, size) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', size || 16);
    s.setAttribute('height', size || 16);
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.classList.add('ico');
    s.innerHTML = ICONS[name] || ''; // static constant markup only
    return s;
  };
  /** Replaces <i data-icon="name"></i> placeholders in static HTML with SVG icons. */
  UI.hydrateIcons = (root) => {
    (root || document).querySelectorAll('i[data-icon]').forEach((i) => i.replaceWith(UI.icon(i.dataset.icon, i.dataset.size)));
  };

  /* ---------- toast notifications (tab-scoped) ----------
   * toast(kind, text, ms, scope): scope = a tab id ("ats"), an element inside a panel, or nothing.
   * Without a scope the page decides via UI.defaultScope() (the side panel returns the visible tab).
   * Toasts live inside their own tab panel, so a message never shows on another tab. While the tab
   * is hidden the auto-hide timer waits, so the message is still there when the user comes back. */
  const boxes = new WeakMap();
  UI.defaultScope = null;
  UI.toast = (kind, text, ms, scope) => {
    let panel = null;
    if (typeof scope === 'string') panel = document.getElementById('panel-' + scope);
    else if (scope && scope.closest) panel = scope.closest('.panel');
    if (!panel && !scope && UI.defaultScope) panel = UI.defaultScope();
    const host = panel || document.body;
    let box = boxes.get(host);
    if (!box || !box.isConnected) {
      box = UI.el('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
      host.appendChild(box);
      boxes.set(host, box);
    }
    const t = UI.el('div', { class: `toast ${kind}` },
      UI.icon(kind === 'success' ? 'check' : kind === 'error' ? 'x' : 'sparkle', 14),
      UI.el('span', { text }),
      UI.el('button', { class: 'toast-x', type: 'button', 'aria-label': 'Dismiss', onclick: () => t.remove() }, UI.icon('x', 12)));
    box.appendChild(t);
    while (box.children.length > 3) box.firstElementChild.remove();   // keep the stack short: newest 3 per tab
    const life = ms === 0 ? 0 : ms || (kind === 'error' ? 9000 : 3500);
    if (life) {
      let left = life;
      const tick = () => {
        if (!t.isConnected) return;
        if (!(panel && panel.hidden)) left -= 500;
        if (left <= 0) t.remove(); else setTimeout(tick, 500);
      };
      setTimeout(tick, 500);
    }
    return t;
  };
  /** A toast function bound to one tab (or element) - use inside tab modules. */
  UI.tabToast = (scope) => (kind, text, ms) => UI.toast(kind, text, ms, scope);
  /** Removes every toast (Clear All). */
  UI.clearToasts = () => document.querySelectorAll('.toasts').forEach((b) => { b.textContent = ''; });

  /** Inline message area: setMsg(el, kind, text). kind '' hides it. */
  UI.setMsg = (el, kind, text) => {
    if (!el) return;
    el.className = 'msg' + (kind ? ' ' + kind : ' hidden');
    el.textContent = text || '';
  };

  /* ---------- busy buttons ---------- */
  UI.setBusy = (btn, busy, busyText) => {
    if (!btn) return;
    if (busy) {
      if (!btn.dataset.idle) btn.dataset.idle = '1', btn._idle = Array.from(btn.childNodes);
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.replaceChildren(UI.el('span', { class: 'spinner' }), busyText || 'Working…');
    } else {
      btn.removeAttribute('aria-busy');
      btn.disabled = false; // callers re-apply their own enable rules afterwards
      if (btn._idle) btn.replaceChildren(...btn._idle);
      delete btn.dataset.idle;
      btn._idle = null;
    }
  };

  /* ---------- clipboard ---------- */
  UI.copy = async (text, btn) => {
    if (!String(text || '').trim()) { UI.toast('warn', 'Nothing to copy yet.'); return false; }
    try {
      // The async clipboard can stall when the panel is not focused: fall back after 1.5 s.
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, reject) => setTimeout(() => reject(new Error('clipboard timeout')), 1500))
      ]);
    } catch (e) {
      // Fallback for contexts where the async clipboard is blocked.
      const ta = UI.el('textarea', { style: 'position:fixed;left:-9999px' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) { UI.toast('error', 'Copy failed. Select the text and press Ctrl+C.'); return false; }
    }
    if (btn) {
      btn.classList.add('copied');
      setTimeout(() => btn.classList.remove('copied'), 1500);
    }
    UI.toast('success', 'Copied to clipboard.', 2000);
    return true;
  };

  /* ---------- confirm dialog (keyboard accessible, no window.confirm) ---------- */
  UI.confirm = (title, message, okText, danger) =>
    new Promise((resolve) => {
      const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(false); } };
      const ok = UI.el('button', { type: 'button', class: danger ? 'btn danger' : 'btn primary', onclick: () => close(true), text: okText || 'OK' });
      const overlay = UI.el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        UI.el('div', { class: 'dialog' },
          UI.el('h3', { text: title }),
          UI.el('p', { text: message }),
          UI.el('div', { class: 'dialog-actions' },
            UI.el('button', { type: 'button', class: 'btn', onclick: () => close(false), text: 'Cancel' }), ok)));
      document.body.appendChild(overlay);
      document.addEventListener('keydown', onKey, true);
      ok.focus();
    });

  /** Grows a textarea to fit its content up to maxRows, then scrolls. */
  UI.autosize = (ta, maxRows) => {
    const fit = () => {
      ta.style.height = 'auto';
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
      const max = lh * (maxRows || 13) + 12;
      ta.style.height = Math.min(ta.scrollHeight + 2, max) + 'px';
    };
    ta.addEventListener('input', fit);
    requestAnimationFrame(fit);
    return fit;
  };

  /** Triggers a browser download of bytes without the downloads permission. */
  UI.download = (bytes, filename, type) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
    const a = UI.el('a', { href: url, download: filename, style: 'display:none' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
})();
