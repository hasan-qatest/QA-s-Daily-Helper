/**
 * QA's Daily Helper - README locator section + GUIDE.html (included in every generated ZIP).
 *
 *   B.locatorReadmeSection(spec)        Markdown "Locator maintenance" section for README.md
 *   B.markdownToHtml(md)                tiny, SAFE Markdown renderer (everything is escaped; no raw HTML)
 *   B.buildGuideHtml(opts)              standalone GUIDE.html: what to change (locators, config, data) + how to run
 *
 * GUIDE.html is static: no JavaScript, no external resources, and a Content-Security-Policy that
 * blocks scripts, so opening it can never execute code. It never contains secrets: only file names,
 * placeholders and the README text (which itself holds no keys or tokens).
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});

  const langOf = (file) => (/\.ts$/.test(file) ? 'ts' : /\.js$/.test(file) ? 'js' : /\.py$/.test(file) ? 'python' : /\.java$/.test(file) ? 'java' : '');

  B.locatorReadmeSection = (spec) => [
    '## Locator maintenance',
    `All UI locators live in ONE file: \`${spec.file}\`. Page objects never define selectors themselves, so when the UI changes you update only this file.`,
    '',
    '1. Open `' + spec.file + '` and find the group of the page (for example `LoginPage`).',
    '2. Change only the selector of the locator; keep its name, so page objects and tests keep working.',
    '3. Prefer stable selectors: `data-testid`, role + accessible name, label, `id`, `name`. Avoid long XPath or CSS chains.',
    '4. A locator that needs a runtime value (a message text, a row name) is a function/method with a parameter.',
    '5. Add new locators to the group of their page; add a new group for a new page.',
    '',
    `Example (\`${spec.file}\`):`,
    '```' + langOf(spec.file),
    spec.example,
    '```',
    'How a page object uses it:',
    '```' + langOf(spec.file),
    spec.importExample,
    spec.usageExample,
    '```',
    ''
  ].join('\n');

  /* ---------------- safe markdown ---------------- */
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  function inline(s) {
    // escape first, then apply a few inline styles on the escaped text
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  B.markdownToHtml = (md) => {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;
    let list = null; // 'ul' | 'ol'
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
    while (i < lines.length) {
      const ln = lines[i];
      const fence = /^```(\w*)\s*$/.exec(ln);
      if (fence) {
        closeList();
        const buf = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
        continue;
      }
      const h = /^(#{1,4})\s+(.*)$/.exec(ln);
      if (h) { closeList(); const n = Math.min(4, h[1].length + 1); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
      const ul = /^\s*[-*]\s+(.*)$/.exec(ln);
      const ol = /^\s*\d+[.)]\s+(.*)$/.exec(ln);
      if (ul || ol) {
        const kind = ul ? 'ul' : 'ol';
        if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
        out.push(`<li>${inline((ul || ol)[1])}</li>`);
        i++;
        continue;
      }
      if (/^>\s?/.test(ln)) { closeList(); out.push(`<blockquote>${inline(ln.replace(/^>\s?/, ''))}</blockquote>`); i++; continue; }
      if (!ln.trim()) { closeList(); i++; continue; }
      closeList();
      const para = [ln];
      i++;
      while (i < lines.length && lines[i].trim() && !/^(```|#{1,4}\s|\s*[-*]\s|\s*\d+[.)]\s|>)/.test(lines[i])) { para.push(lines[i]); i++; }
      out.push(`<p>${inline(para.join(' '))}</p>`);
    }
    closeList();
    return out.join('\n');
  };

  /** First fenced code block that follows a "## <title>" heading in the README. */
  function sectionCode(md, title) {
    const re = new RegExp('^##\\s+' + title + '\\b[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))', 'm');
    const m = re.exec(md || '');
    if (!m) return '';
    const c = /```\w*\n([\s\S]*?)```/.exec(m[1]);
    return c ? c[1].trim() : '';
  }

  const CONFIG_HINTS = [
    [/^\.env\.example$/, 'Copy to <code>.env</code> and set <code>BASE_URL</code>, <code>TEST_ENV</code> and test credentials (never commit <code>.env</code>).'],
    [/(^|\/)environments\.json$/, 'Base URLs per environment (qa / staging / prod). Select one with <code>TEST_ENV</code>.'],
    [/(^|\/)config\.properties$/, 'Base URL, browser, timeouts and credentials keys. System properties / environment variables override it.'],
    [/(^|\/)(env|config)\.(ts|js)$/, 'Reads the environment variables used by the tests (base URL, user, password, headless).'],
    [/(^|\/)playwright\.config\.(ts|js)$/, 'Playwright projects (browsers), timeouts, retries, reporters.'],
    [/(^|\/)cypress\.config\.(ts|js)$/, 'Cypress baseUrl, viewport, retries and reporter.'],
    [/(^|\/)(pytest\.ini|conftest\.py)$/, 'pytest markers, base URL option and browser fixtures.'],
    [/(^|\/)testng\.xml$/, 'TestNG suite: which test packages / groups run.'],
    [/(^|\/)pom\.xml$/, 'Maven dependencies and the test runner configuration.'],
    [/(^|\/)cucumber\.(js|cjs|json)$/, 'Cucumber profile: feature paths, tags, report output.'],
    [/(^|\/)api-definitions\/[^/]+\.json$/, 'One API per file: method, endpoint, headers, query/path params, expected status and assertions.']
  ];

  /**
   * opts: { projectName, combo, readme (markdown), files: [paths], locator: spec|null, dataFile, api: bool, basedOnExisting }
   */
  B.buildGuideHtml = (o) => {
    const files = o.files || [];
    const has = (p) => files.includes(p);
    const configs = [];
    CONFIG_HINTS.forEach(([re, text]) => {
      const matches = files.filter((p) => re.test(p));
      // api-definitions: one entry for the folder, not every file
      if (matches.length && /api-definitions/.test(re.source)) configs.push({ path: 'api-definitions/*.json', text, count: matches.length });
      else matches.slice(0, 3).forEach((p) => configs.push({ path: p, text }));
    });
    const setup = sectionCode(o.readme, 'Setup');
    const run = sectionCode(o.readme, 'Run');
    const date = new Date().toISOString().slice(0, 10);
    const card = (n, title, body) => `<section class="card"><div class="num">${n}</div><div class="body"><h2>${esc(title)}</h2>${body}</div></section>`;
    let step = 0;
    const cards = [];
    if (o.locator) {
      cards.push(card(++step, 'Update the locators (one file)',
        `<p>Every selector is in <code>${esc(o.locator.file)}</code>, grouped per page. The locators were inferred from the requirements, not from your live application, so check each one against the real UI first.</p>` +
        `<pre><code>${esc(o.locator.example)}</code></pre>` +
        `<p>Page objects use them like this, so you never edit page objects or tests just because a selector changed:</p><pre><code>${esc(o.locator.importExample + '\n' + o.locator.usageExample)}</code></pre>` +
        '<ul><li>Keep the locator <strong>name</strong>; change only the selector.</li><li>Prefer <code>data-testid</code>, role + accessible name, label, id.</li><li>Use exact name matching to avoid hitting two similar elements.</li></ul>'));
    } else if (o.api) {
      cards.push(card(++step, 'Update the API definitions',
        '<p>Each API is described in <code>api-definitions/&lt;name&gt;.json</code> (method, endpoint, headers, parameters, body file, expected status, JSONPath assertions). Request bodies are in <code>payloads/</code>. Change these files instead of the Java code.</p>'));
    }
    cards.push(card(++step, 'Set the configuration',
      (configs.length ? '<table><tbody>' + configs.map((c) => `<tr><td><code>${esc(c.path)}</code>${c.count ? ` <span class="muted">(${c.count} file${c.count > 1 ? 's' : ''})</span>` : ''}</td><td>${c.text}</td></tr>`).join('') + '</tbody></table>' : '<p>See the README for configuration.</p>') +
      '<p class="note">Secrets (passwords, tokens) go only into <code>.env</code> / environment variables on your machine or CI — never into the code or this repository.</p>'));
    if (o.dataFile && has(o.dataFile)) {
      cards.push(card(++step, 'Review the test data', `<p><code>${esc(o.dataFile)}</code> holds the values the tests use (plain JSON). Replace sample values with data valid in your test environment. Credentials are read from the environment, not from this file.</p>`));
    }
    cards.push(card(++step, 'Install and run',
      (setup ? `<h3>Setup</h3><pre><code>${esc(setup)}</code></pre>` : '') +
      (run ? `<h3>Run</h3><pre><code>${esc(run)}</code></pre>` : '') +
      '<p>Reports and logs are described in the README below. Start with one smoke test, fix any locator it reports, then run the full suite.</p>'));

    return [
      '<!DOCTYPE html>',
      '<html lang="en"><head><meta charset="utf-8">',
      // No scripts, no external loads: the page can only show static text.
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:\">",
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<title>${esc(o.projectName)} — Guide</title>`,
      '<style>',
      ':root{--bg:#f5f7fb;--card:#fff;--text:#1f2933;--muted:#667085;--line:#e3e8ef;--pri:#1a56db;--soft:#e8f0fe;--code:#0f172a}',
      '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
      '.wrap{max-width:960px;margin:0 auto;padding:32px 20px 60px}',
      'header.hero{background:linear-gradient(135deg,#1a56db,#0e7490);color:#fff;border-radius:16px;padding:28px 28px 24px;margin-bottom:24px;box-shadow:0 10px 30px rgba(26,86,219,.25)}',
      'header.hero h1{margin:0 0 6px;font-size:26px}header.hero p{margin:0;opacity:.92}',
      '.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}.chip{background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:3px 12px;font-size:13px}',
      'h2.section{font-size:19px;margin:34px 0 12px}',
      '.card{display:flex;gap:16px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin-bottom:14px;box-shadow:0 1px 3px rgba(16,24,40,.06)}',
      '.card .num{flex:none;width:34px;height:34px;border-radius:50%;background:var(--soft);color:var(--pri);font-weight:800;display:flex;align-items:center;justify-content:center}',
      '.card .body{min-width:0;flex:1}.card h2{margin:2px 0 8px;font-size:17px}.card h3{font-size:14px;margin:12px 0 4px;color:var(--muted)}',
      'pre{background:var(--code);color:#e2e8f0;border-radius:10px;padding:12px 14px;overflow:auto;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}',
      'code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92em}p code,li code,td code{background:#eef2f7;border-radius:5px;padding:1px 5px}',
      'table{width:100%;border-collapse:collapse;font-size:14px}td{border-top:1px solid var(--line);padding:8px 6px;vertical-align:top}td:first-child{white-space:nowrap;width:1%}',
      '.note{background:#fff7e6;border:1px solid #f5d48a;border-radius:8px;padding:8px 10px;font-size:13.5px}',
      '.muted{color:var(--muted)}',
      '.readme{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:6px 24px 18px}',
      '.readme h2{font-size:18px;margin-top:22px}.readme h3{font-size:16px}blockquote{margin:10px 0;padding:8px 12px;border-left:4px solid var(--pri);background:var(--soft);border-radius:0 8px 8px 0}',
      'footer{margin-top:28px;color:var(--muted);font-size:13px;text-align:center}',
      '</style></head><body><div class="wrap">',
      '<header class="hero">',
      `<h1>${esc(o.projectName)}</h1>`,
      `<p>${o.basedOnExisting ? 'Changes generated into your existing project' : 'Automation project'} by QA's Daily Helper — what to change before the first run, and how to run it.</p>`,
      `<div class="chips"><span class="chip">${esc(o.combo)}</span><span class="chip">Generated ${date}</span>${o.locator ? `<span class="chip">Locators: ${esc(o.locator.file)}</span>` : ''}</div>`,
      '</header>',
      '<h2 class="section">Before the first run</h2>',
      cards.join('\n'),
      '<h2 class="section">Full README</h2>',
      `<div class="readme">${B.markdownToHtml(o.readme)}</div>`,
      "<footer>This page is static (no scripts) and contains no credentials. Generated by QA's Daily Helper.</footer>",
      '</div></body></html>'
    ].join('\n');
  };
})();
