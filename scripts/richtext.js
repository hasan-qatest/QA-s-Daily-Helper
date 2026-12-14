/**
 * Bug Sheet Fill Helper - rich text (HTML) to plain text, keeping list numbers.
 *
 * Why: numbered lists on sites such as ChatGPT are HTML <ol><li> elements. The
 * numbers are drawn by CSS, so they are NOT part of the text the browser puts on
 * the clipboard or returns from getSelection().toString(). This converter walks
 * the HTML and writes "1. ", "2. " ... (and "• " for bullet lists) back in.
 *
 * Used by the side panel (paste into text fields) and by content.js (hand-pick),
 * so it is loaded both as a page script and injected into web pages.
 */
(function () {
  'use strict';
  if (self.BSFH_htmlToText) return; // re-injection guard

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'BUTTON', 'SVG', 'svg', 'IMG', 'INPUT', 'SELECT', 'TEXTAREA', 'HEAD', 'TITLE', 'META', 'LINK']);
  const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'FIGURE', 'DL', 'DT', 'DD', 'HR', 'ADDRESS', 'DETAILS', 'SUMMARY']);

  /**
   * node: a DOM Node (Document, DocumentFragment or Element).
   * Returns plain text with list markers, or '' if nothing readable was found.
   */
  function htmlToText(node) {
    let out = '';
    let afterMarker = false; // just wrote "1. " - the next block must stay on the same line

    const endsWithBreak = () => out === '' || out.endsWith('\n');
    const lineBreak = () => { if (!endsWithBreak()) out += '\n'; afterMarker = false; };

    function text(t, pre) {
      if (!pre) {
        t = t.replace(/[\s ]+/g, ' ');
        if (endsWithBreak() || afterMarker || out.endsWith(' ')) t = t.replace(/^ /, '');
      }
      if (!t) return;
      out += t;
      afterMarker = false;
    }

    function walk(n, ctx) {
      if (n.nodeType === 3) { text(n.nodeValue, ctx.pre); return; }
      if (n.nodeType !== 1 && n.nodeType !== 9 && n.nodeType !== 11) return;
      const tag = n.nodeType === 1 ? n.tagName.toUpperCase() : '';
      if (SKIP.has(tag) || SKIP.has(n.tagName)) return;
      if (n.nodeType === 1 && n.getAttribute && (n.getAttribute('aria-hidden') === 'true' || n.hidden)) return;

      if (tag === 'BR') { out += '\n'; afterMarker = false; return; }

      if (tag === 'OL' || tag === 'UL') {
        lineBreak();
        const start = tag === 'OL' ? parseInt(n.getAttribute('start'), 10) : NaN;
        const list = { ordered: tag === 'OL', next: Number.isFinite(start) ? start : 1 };
        const inner = Object.assign({}, ctx, { list, depth: (ctx.depth || 0) + 1 });
        n.childNodes.forEach((c) => walk(c, inner));
        lineBreak();
        return;
      }

      if (tag === 'LI') {
        lineBreak();
        const list = ctx.list || { ordered: false, next: 1 };
        const v = parseInt(n.getAttribute('value'), 10);
        if (list.ordered && Number.isFinite(v)) list.next = v;
        const indent = '   '.repeat(Math.max(0, (ctx.depth || 1) - 1));
        out += indent + (list.ordered ? list.next++ + '. ' : '• ');
        afterMarker = true;
        n.childNodes.forEach((c) => walk(c, ctx));
        lineBreak();
        return;
      }

      if (tag === 'TD' || tag === 'TH') {
        if (!endsWithBreak()) out += '\t';
        n.childNodes.forEach((c) => walk(c, ctx));
        return;
      }

      const block = BLOCK.has(tag);
      if (block && !afterMarker) lineBreak();
      const inner = tag === 'PRE' ? Object.assign({}, ctx, { pre: true }) : ctx;
      n.childNodes.forEach((c) => walk(c, inner));
      if (block) lineBreak();
    }

    walk(node, { depth: 0 });
    return out
      .split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** True if the HTML contains a list, i.e. converting it adds something plain text lacks. */
  function hasList(node) {
    return !!(node && node.querySelector && node.querySelector('ol, ul, li'));
  }

  self.BSFH_htmlToText = htmlToText;
  self.BSFH_hasList = hasList;
})();
