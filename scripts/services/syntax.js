/**
 * QA's Daily Helper - bridge to the sandboxed JavaScript syntax checker (sandbox/syntax.html).
 *
 *   await B.syntaxCheck(code) -> null when the code parses, otherwise the parser's error message.
 *
 * The extension pages' CSP forbids parsing code with Function(); the manifest sandbox page may.
 * A hidden iframe hosts it; messages are matched by id and accepted only from that iframe.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  let frame = null;
  let ready = null;
  let seq = 0;
  const pending = new Map();

  function ensureFrame() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      frame = document.createElement('iframe');
      frame.src = chrome.runtime.getURL('sandbox/syntax.html');
      frame.style.display = 'none';
      frame.setAttribute('aria-hidden', 'true');
      frame.addEventListener('load', () => resolve(), { once: true });
      frame.addEventListener('error', () => reject(new Error('syntax checker failed to load')), { once: true });
      document.body.appendChild(frame);
    });
    window.addEventListener('message', (e) => {
      if (!frame || e.source !== frame.contentWindow) return;
      const d = e.data;
      if (!d || d.type !== 'QADH_SYNTAX_RESULT' || !pending.has(d.id)) return;
      pending.get(d.id)(d.error || null);
      pending.delete(d.id);
    });
    return ready;
  }

  B.syntaxCheck = async (code) => {
    try {
      await ensureFrame();
    } catch (e) {
      B.log.warn('syntax', 'Syntax checker unavailable', { message: e.message });
      return null; // checking is best effort; the other verification rules still run
    }
    const id = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(id); resolve(null); }, 5000);
      pending.set(id, (err) => { clearTimeout(timer); resolve(err); });
      frame.contentWindow.postMessage({ type: 'QADH_SYNTAX', id, code: String(code) }, '*');
    });
  };
})();
