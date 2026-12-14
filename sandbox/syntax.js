/**
 * QA's Daily Helper - JavaScript syntax checker (sandboxed page).
 *
 * Receives { id, code } via postMessage and answers { id, error } where error is null when the
 * code parses. Constructing an AsyncFunction only PARSES the source; the function is never called,
 * so generated code is never executed. Runs in a manifest sandbox page (no chrome.* APIs, opaque
 * origin), the only place where the extension's CSP allows this.
 */
(function () {
  'use strict';
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.type !== 'QADH_SYNTAX' || typeof msg.code !== 'string') return;
    let error = null;
    try {
      // eslint-disable-next-line no-new
      new AsyncFunction('require', 'module', 'exports', '__dirname', '__filename', msg.code);
    } catch (e) {
      error = (e && e.message) ? String(e.message).slice(0, 300) : 'Syntax error';
    }
    event.source.postMessage({ type: 'QADH_SYNTAX_RESULT', id: msg.id, error }, '*');
  });
})();
