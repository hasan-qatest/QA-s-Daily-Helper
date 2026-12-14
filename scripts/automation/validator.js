/**
 * QA's Daily Helper - generated-code verification (runs BEFORE the ZIP is created)
 *
 *   await B.validateProject(files, { framework, language, dataFile, checkFiles, syntaxCheck })
 *     -> { errors:[{file, line, rule, message}], warnings:[...], checked, rules }
 *
 * The extension cannot run Node/Java/Python inside Chrome, so it verifies the generated project
 * statically. The rules target the mistakes that make generated suites fail at load/run time:
 *  - every relative import / require resolves to a file in the project, and every imported name is exported
 *  - Playwright: no `test(...).tag(...)` chaining (not an API), fixtures (testData, log, page, ...) used
 *    inside a test are received as that test's parameters, `test`/`expect` are imported where used,
 *    page-object methods called from tests exist and are public (TypeScript)
 *  - test data JSON is valid, contains only literal values (no `${...}` / `.repeat()`), and every
 *    testData.<key> used by the tests exists
 *  - Cypress: no async/await around cy commands
 *  - Cucumber: every Given/When/Then step in the .feature files has exactly one step definition
 *  - Java: package matches folder, public class matches file name, project imports resolve
 *  - Python: `from pages.x import Y` resolves to a file that defines Y
 *  - JavaScript files: real syntax parse (via the injected syntaxCheck; a sandboxed page in the extension)
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});

  /* ---------------- helpers ---------------- */
  const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
  const lineAt = (code, idx) => code.slice(0, idx).split('\n').length;

  function normPath(p) {
    const out = [];
    p.split('/').forEach((seg) => {
      if (!seg || seg === '.') return;
      if (seg === '..') out.pop(); else out.push(seg);
    });
    return out.join('/');
  }

  /**
   * Replaces the contents of strings, template literals and comments with spaces (same length,
   * newlines kept), so rule regexes do not match text inside them. Template ${...} expressions are
   * kept as code.
   */
  function mask(code) {
    const out = code.split('');
    let i = 0;
    const n = code.length;
    const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
    const tplStack = [];
    let depth = 0;
    while (i < n) {
      const c = code[i];
      const d = code[i + 1];
      if (c === '/' && d === '/') { const e = code.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue; }
      if (c === '/' && d === '*') { const e = code.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; blank(i, end); i = end; continue; }
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < n && code[j] !== c && code[j] !== '\n') { if (code[j] === '\\') j++; j++; }
        blank(i + 1, j); i = j + 1; continue;
      }
      if (c === '`' || (c === '}' && tplStack.length && tplStack[tplStack.length - 1] === depth)) {
        if (c === '}') { tplStack.pop(); }
        let j = i + 1;
        let start = j;
        while (j < n) {
          if (code[j] === '\\') { j += 2; continue; }
          if (code[j] === '`') break;
          if (code[j] === '$' && code[j + 1] === '{') break;
          j++;
        }
        blank(start, j);
        if (code[j] === '$') { tplStack.push(depth); i = j + 2; continue; }
        i = j + 1; continue;
      }
      if (c === '{') depth++;
      if (c === '}') depth--;
      i++;
    }
    return out.join('');
  }

  /** Index of the bracket that closes the one at `open` (in masked code), or -1. */
  function matchBracket(m, open) {
    const o = m[open];
    const c = o === '(' ? ')' : o === '{' ? '}' : ']';
    let depth = 0;
    for (let i = open; i < m.length; i++) {
      if (m[i] === o) depth++;
      else if (m[i] === c && --depth === 0) return i;
    }
    return -1;
  }

  /* ---------------- JS / TS module graph ---------------- */
  function parseImports(code) {
    const list = [];
    const re = /\bimport\s+(type\s+)?([\s\S]*?)\s*from\s*(['"])([^'"]+)\3|\bimport\s*(['"])([^'"]+)\5|(?:const|let|var)\s+(\{[^}]*\}|\w+)\s*=\s*require\(\s*(['"])([^'"]+)\8\s*\)|\brequire\(\s*(['"])([^'"]+)\10\s*\)/g;
    let m;
    while ((m = re.exec(code))) {
      if (m[4]) {
        const clause = m[2];
        const names = [];
        const braces = /\{([\s\S]*?)\}/.exec(clause);
        if (braces) braces[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => names.push(x.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()));
        const def = clause.replace(/\{[\s\S]*?\}/, '').replace(/,/g, ' ').trim();
        list.push({ spec: m[4], names, hasDefault: !!def && !/^\*/.test(def), typeOnly: !!m[1], idx: m.index });
      } else if (m[6]) list.push({ spec: m[6], names: [], idx: m.index });
      else if (m[9]) {
        const names = m[7].startsWith('{') ? m[7].slice(1, -1).split(',').map((x) => x.trim().split(':')[0].trim()).filter(Boolean) : [];
        list.push({ spec: m[9], names, idx: m.index });
      } else if (m[11]) list.push({ spec: m[11], names: [], idx: m.index });
    }
    return list;
  }

  function parseExports(code) {
    const names = new Set();
    let m;
    const re1 = /\bexport\s+(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:class|function\*?|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
    while ((m = re1.exec(code))) names.add(m[1]);
    const re2 = /\bexport\s*\{([^}]*)\}/g;
    while ((m = re2.exec(code))) m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => names.add(x.split(/\s+as\s+/).pop().trim()));
    const re3 = /module\.exports\s*=\s*\{([^}]*)\}/g;
    while ((m = re3.exec(code))) m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => names.add(x.split(':')[0].trim()));
    const re4 = /(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g;
    while ((m = re4.exec(code))) names.add(m[1]);
    if (/module\.exports\s*=\s*(?!\{)/.test(code) || /\bexport\s+default\b/.test(code)) names.add('default');
    return names;
  }

  function resolve(fromFile, spec, has) {
    const base = normPath(dirOf(fromFile) + spec);
    const cands = [base, base + '.ts', base + '.tsx', base + '.js', base + '.mjs', base + '.cjs', base + '.json', base + '/index.ts', base + '/index.js'];
    return cands.find((c) => has(c)) || null;
  }

  /** Class methods with visibility (TS/JS), from masked code. */
  function classInfo(masked, raw) {
    const info = {};
    const re = /\bclass\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([A-Za-z_$][\w$]*))?[^{]*\{/g;
    let m;
    while ((m = re.exec(masked))) {
      const open = m.index + m[0].length - 1;
      const close = matchBracket(masked, open);
      const body = masked.slice(open + 1, close < 0 ? masked.length : close);
      const methods = {};
      // Only top-level members of the class body (depth 0).
      let depth = 0;
      let lineStart = 0;
      let depthAtLineStart = 0;
      for (let i = 0; i <= body.length; i++) {
        const ch = body[i];
        if (i === body.length || ch === '\n') {
          if (depthAtLineStart === 0) {
            const line = body.slice(lineStart, i);
            const mm = /^\s*(?:(public|protected|private)\s+)?(?:static\s+)?(?:readonly\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(line);
            if (mm && !['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'super', 'constructor'].includes(mm[2])) methods[mm[2]] = mm[1] || 'public';
          }
          lineStart = i + 1;
          depthAtLineStart = depth;
          continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      info[m[1]] = { ext: m[2] || null, methods };
    }
    void raw;
    return info;
  }

  /* ---------------- rules: Playwright (JS/TS) ---------------- */
  const FIXTURES = ['testData', 'log', 'page', 'context', 'request', 'browser', 'browserName'];

  function playwrightRules(f, masked, ctx, add) {
    const code = f.content;
    const isSpec = /\.(spec|test)\.[jt]s$/.test(f.path);
    let m;
    const reTag = /\)\s*\.\s*tag\s*\(/g;
    while ((m = reTag.exec(masked))) {
      add('error', f.path, lineAt(code, m.index), 'pw-tag-chain',
        "`test(...).tag(...)` is not a Playwright API (test() returns nothing). Put the tag in the title, e.g. test('ATS-1: ... @smoke', ...), or pass details: test('ATS-1: ...', { tag: '@smoke' }, async ({ page }) => { ... }).");
    }
    const imported = new Set();
    parseImports(code).forEach((imp) => imp.names.forEach((n) => imported.add(n)));
    const declared = (name) => new RegExp('\\b(?:let|const|var|function)\\s+' + name + '\\b').test(masked) || imported.has(name) ||
      new RegExp('\\{[^}]*\\b' + name + '\\b[^}]*\\}\\s*=\\s*require\\(').test(code);
    (isSpec ? ['test', 'expect'] : ['expect']).forEach((name) => {
      const use = new RegExp('(^|[^.\\w$])' + name + '\\s*[.(]').exec(masked);
      if (use && !declared(name)) {
        add('error', f.path, lineAt(code, use.index), 'pw-missing-import', isSpec
          ? `\`${name}\` is used but not imported. Import it from the project fixtures: import { test, expect } from '${ctx.fixturesImport}';`
          : `\`expect\` is used but not imported. Add: import { expect } from '@playwright/test'; (or use the BasePage expect* helpers).`);
      }
    });
    if (!isSpec) return;
    // Fixtures used inside a test callback must be received as that callback's parameters.
    const reCall = /(^|[^.\w$])test(?:\.(only|skip|fixme|fail|slow|beforeEach|afterEach|beforeAll|afterAll))?\s*\(/g;
    while ((m = reCall.exec(masked))) {
      const open = m.index + m[0].length - 1;
      const close = matchBracket(masked, open);
      if (close < 0) continue;
      const call = masked.slice(open, close);
      const cb = /async\s*\(\s*(\{[^}]*\})?\s*(?:,\s*[\w$]+)?\s*\)\s*=>\s*\{/.exec(call);
      if (!cb) continue;
      const params = new Set((cb[1] || '').replace(/[{}]/g, '').split(',').map((x) => x.trim().split(':')[0].trim()).filter(Boolean));
      const bodyStart = open + cb.index + cb[0].length - 1;
      const bodyEnd = matchBracket(masked, bodyStart);
      const body = masked.slice(bodyStart, bodyEnd < 0 ? close : bodyEnd);
      FIXTURES.forEach((fx) => {
        if (params.has(fx) || declared(fx)) return;
        const use = new RegExp('(^|[^.\\w$])' + fx + '\\s*[.\\[]').exec(body);
        if (use) {
          add('error', f.path, lineAt(code, bodyStart + use.index), 'pw-fixture-param',
            `\`${fx}\` is used inside this test but is not one of its parameters. Change the callback to async ({ ${[...params, fx].join(', ')} }) => { ... }.`);
        }
      });
    }
  }

  /** Page-object method calls from tests must exist (and be public in TypeScript). */
  function pageObjectRules(f, masked, ctx, add) {
    const code = f.content;
    const vars = {};
    let m;
    const reNew = /\b([A-Za-z_$][\w$]*)\s*=\s*new\s+([A-Z][\w$]*)\s*\(/g;
    while ((m = reNew.exec(masked))) vars[m[1]] = m[2];
    const reTyped = /\b([A-Za-z_$][\w$]*)\s*:\s*([A-Z][\w$]*Page)\b/g;
    while ((m = reTyped.exec(masked))) vars[m[1]] = vars[m[1]] || m[2];
    Object.entries(vars).forEach(([v, cls]) => {
      const def = ctx.classes[cls];
      if (!def) return; // not a project class (e.g. a library class)
      const lookup = (name) => {
        let c = cls;
        for (let guard = 0; c && guard < 6; guard++) {
          const d = ctx.classes[c];
          if (!d) return null;
          if (d.methods[name]) return d.methods[name];
          c = d.ext;
        }
        return null;
      };
      const reCallM = new RegExp('(^|[^.\\w$])' + v.replace(/\$/g, '\\$') + '\\.([A-Za-z_$][\\w$]*)\\s*\\(', 'g');
      let c2;
      while ((c2 = reCallM.exec(masked))) {
        const vis = lookup(c2[2]);
        if (!vis) add('error', f.path, lineAt(code, c2.index), 'po-missing-method', `${cls} has no method ${c2[2]}(). Add it to the page object or call an existing method.`);
        else if (ctx.ts && vis !== 'public') add('error', f.path, lineAt(code, c2.index), 'po-not-public', `${cls}.${c2[2]}() is ${vis}, so the test cannot call it. Expose a public business method on the page object instead.`);
      }
    });
  }

  function testDataRules(files, ctx, add) {
    const data = files.find((x) => x.path === ctx.dataFile);
    if (!data) return;
    let obj;
    try { obj = JSON.parse(data.content); } catch (e) { return; } // reported by jsonRules
    if (!obj || typeof obj !== 'object') return;
    files.filter((x) => ctx.aiPaths.has(x.path) && /\.(ts|js)$/.test(x.path)).forEach((x) => {
      const masked = mask(x.content);
      const re = /\btestData\s*\.\s*([A-Za-z_$][\w$]*)|\btestData\s*\[\s*(['"])([^'"]+)\2\s*\]/g;
      let m;
      const seen = new Set();
      while ((m = re.exec(x.content))) {
        if (masked[m.index] === ' ') continue; // inside a string/comment
        const key = m[1] || m[3];
        if (seen.has(key) || key in obj) continue;
        seen.add(key);
        add('error', x.path, lineAt(x.content, m.index), 'data-missing-key', `testData.${key} is used but "${key}" is not defined in ${ctx.dataFile}.`);
      }
    });
  }

  function jsonRules(f, add) {
    let obj;
    try { obj = JSON.parse(f.content); } catch (e) { add('error', f.path, 1, 'json-invalid', 'Not valid JSON: ' + e.message); return; }
    const walk = (v, p) => {
      if (typeof v === 'string' && /\$\{[^}]*\}|\.repeat\(|\bMath\.|Date\.now\(/.test(v)) {
        add('error', f.path, 1, 'json-code', `"${p}" contains code ("${v.slice(0, 40)}...") but JSON cannot run code. Write the literal value (e.g. the full long string) or build it in a helper.`);
      } else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, p ? p + '.' + k : k));
    };
    walk(obj, '');
  }

  function cypressRules(f, masked, add) {
    const m = /\bawait\s+cy\./.exec(masked);
    if (m) add('error', f.path, lineAt(f.content, m.index), 'cy-await', 'Cypress commands are not promises: remove async/await around cy.* calls and chain them instead.');
  }

  /* ---------------- rules: Cucumber ---------------- */
  function cucumberRules(files, ctx, add) {
    const defs = [];
    files.filter((x) => /step_definitions\/.*\.[jt]s$/.test(x.path)).forEach((x) => {
      const re = /\b(?:Given|When|Then|defineStep)\s*\(\s*(?:(['"`])((?:\\.|(?!\1)[^\\])*)\1|\/((?:\\.|[^/\\])+)\/[a-z]*)/g;
      let m;
      while ((m = re.exec(x.content))) {
        let rx;
        if (m[3]) { try { rx = new RegExp(m[3]); } catch (e) { continue; } }
        else {
          const expr = m[2];
          let src = '';
          let i = 0;
          while (i < expr.length) {
            const rest = expr.slice(i);
            const tok = /^\{(string|int|float|word|)\}/.exec(rest);
            if (tok) {
              src += { string: '(?:"[^"]*"|\'[^\']*\')', int: '-?\\d+', float: '-?\\d*\\.?\\d+', word: '[^\\s]+', '': '.*' }[tok[1]];
              i += tok[0].length; continue;
            }
            const opt = /^\(([^)]*)\)/.exec(rest);
            if (opt) { src += '(?:' + opt[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')?'; i += opt[0].length; continue; }
            src += expr[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            i++;
          }
          rx = new RegExp('^' + src + '$');
        }
        defs.push({ rx, file: x.path, text: m[2] || m[3] });
      }
    });
    files.filter((x) => /\.feature$/.test(x.path)).forEach((x) => {
      x.content.split('\n').forEach((line, i) => {
        const m = /^\s*(Given|When|Then|And|But|\*)\s+(.+?)\s*$/.exec(line);
        if (!m) return;
        const text = m[2];
        const variants = /<[^>]+>/.test(text) ? [text.replace(/<[^>]+>/g, 'sample'), text.replace(/<[^>]+>/g, '1')] : [text];
        const hits = defs.filter((d) => variants.some((v) => d.rx.test(v)));
        if (!hits.length) add('error', x.path, i + 1, 'cuke-undefined-step', `Undefined step: "${text}". Add a matching Given/When/Then in features/step_definitions.`);
        else if (hits.length > 1) add('error', x.path, i + 1, 'cuke-ambiguous-step', `Ambiguous step: "${text}" matches ${hits.length} step definitions.`);
      });
    });
    void ctx;
  }

  /* ---------------- rules: Java / Python ---------------- */
  function javaRules(f, has, add) {
    const m = /^src\/(?:main|test)\/java\/(.+)\/([A-Za-z_$][\w$]*)\.java$/.exec(f.path);
    if (!m) return;
    const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(f.content);
    const want = m[1].replace(/\//g, '.');
    if (!pkg) add('error', f.path, 1, 'java-package', `Missing "package ${want};".`);
    else if (pkg[1] !== want) add('error', f.path, 1, 'java-package', `Package "${pkg[1]}" does not match the folder (expected "${want}").`);
    const cls = /\bpublic\s+(?:final\s+|abstract\s+)*(?:class|interface|enum)\s+([A-Za-z_$][\w$]*)/.exec(f.content);
    if (cls && cls[1] !== m[2]) add('error', f.path, 1, 'java-class-name', `Public class ${cls[1]} must be in a file named ${cls[1]}.java.`);
    const re = /^\s*import\s+(com\.qa\.[\w.]+)\s*;/gm;
    let im;
    while ((im = re.exec(f.content))) {
      const rel = im[1].replace(/\./g, '/') + '.java';
      if (!has('src/main/java/' + rel) && !has('src/test/java/' + rel)) add('error', f.path, lineAt(f.content, im.index), 'java-import', `Import ${im[1]} does not exist in the project.`);
    }
  }

  function pythonRules(f, files, add) {
    const re = /^\s*from\s+((?:pages|utils|config|core)(?:\.\w+)*)\s+import\s+([\w, ()]+)/gm;
    let m;
    while ((m = re.exec(f.content))) {
      const base = m[1].replace(/\./g, '/');
      const target = files.find((x) => x.path === base + '.py') || files.find((x) => x.path === base + '/__init__.py');
      if (!target) { add('error', f.path, lineAt(f.content, m.index), 'py-import', `Module ${m[1]} does not exist in the project.`); continue; }
      const isPackage = target.path.endsWith('/__init__.py');
      m[2].replace(/[()]/g, '').split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach((name) => {
        if (isPackage && files.some((x) => x.path === base + '/' + name + '.py' || x.path === base + '/' + name + '/__init__.py')) return; // sub-module
        if (!new RegExp('^\\s*(?:class|def)\\s+' + name + '\\b|^' + name + '\\s*=', 'm').test(target.content)) {
          add('error', f.path, lineAt(f.content, m.index), 'py-import-name', `${name} is not defined in ${target.path}.`);
        }
      });
    }
  }

  /** Turns ESM syntax into something a Function body can parse (syntax check only, never executed). */
  function esmToScript(code) {
    return code
      .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?/gm, '')
      .replace(/^\s*import\s+['"][^'"]+['"]\s*;?/gm, '')
      .replace(/^\s*export\s+\*\s+from\s+['"][^'"]+['"]\s*;?/gm, '')
      .replace(/^\s*export\s*\{[^}]*\}\s*(from\s+['"][^'"]+['"])?\s*;?/gm, '')
      .replace(/\bexport\s+default\s+/g, 'const __default__ = ')
      .replace(/\bexport\s+(?=(async\s+)?(class|function|const|let|var)\b)/g, '');
  }

  /* ---------------- main ---------------- */
  B.validateProject = async (files, opts) => {
    const o = Object.assign({ framework: '', language: '', dataFile: '', checkFiles: null, syntaxCheck: null, locators: null, pagesDir: '' }, opts || {});
    const errors = [];
    const warnings = [];
    const add = (sev, file, line, rule, message) => (sev === 'error' ? errors : warnings).push({ file, line, rule, message });
    const byPath = new Map(files.map((f) => [f.path, f]));
    const has = (p) => byPath.has(p);
    const check = (o.checkFiles ? files.filter((f) => o.checkFiles.has(f.path)) : files).filter((f) => typeof f.content === 'string');
    const isJs = (p) => /\.(ts|tsx|js|mjs|cjs)$/.test(p) && !/\.d\.ts$/.test(p);

    // classes across the project (for page-object rules)
    const classes = {};
    files.filter((f) => typeof f.content === 'string' && isJs(f.path)).forEach((f) => Object.assign(classes, classInfo(mask(f.content), f.content)));
    const ctx = {
      classes,
      ts: o.language === 'typescript',
      dataFile: o.dataFile,
      aiPaths: new Set(check.map((f) => f.path)),
      fixturesImport: '../src/fixtures'
    };

    for (const f of check) {
      if (/\.json$/.test(f.path)) { jsonRules(f, add); continue; }
      if (isJs(f.path)) {
        const masked = mask(f.content);
        parseImports(f.content).forEach((imp) => {
          if (!imp.spec.startsWith('.')) return;
          const target = resolve(f.path, imp.spec, has);
          if (!target) { add('error', f.path, lineAt(f.content, imp.idx), 'import-missing', `Cannot find module '${imp.spec}' (no such file in the project).`); return; }
          if (imp.typeOnly || /\.json$/.test(target)) return;
          const exp = parseExports(byPath.get(target).content || '');
          imp.names.forEach((n) => { if (!exp.has(n)) add('error', f.path, lineAt(f.content, imp.idx), 'import-name', `'${n}' is not exported by ${target}.`); });
        });
        if (o.framework === 'playwright') { playwrightRules(f, masked, ctx, add); if (/\.(spec|test)\.[jt]s$/.test(f.path)) pageObjectRules(f, masked, ctx, add); }
        if (o.framework === 'cypress') cypressRules(f, masked, add);
        if (o.syntaxCheck && /\.(js|mjs|cjs)$/.test(f.path)) {
          const err = await o.syntaxCheck(esmToScript(f.content));
          if (err) add('error', f.path, 0, 'js-syntax', 'JavaScript syntax error: ' + err);
        }
      }
      if (/\.java$/.test(f.path)) javaRules(f, has, add);
      if (/\.py$/.test(f.path)) pythonRules(f, files, add);
    }
    if (o.framework === 'playwright' || o.framework === 'cypress' || o.framework === 'cucumber') testDataRules(files, ctx, add);
    if (o.framework === 'cucumber') cucumberRules(files, ctx, add);
    if (o.locators) locatorRules(files, o, add);
    return { errors, warnings, checked: check.length };
  };

  /**
   * Common locator file rules (new projects):
   *  locator-file-missing  the one locator file does not exist
   *  locator-not-imported  a page object does not use the locator file
   *  locator-inline        a page object creates a locator itself instead of taking it from the file
   *  locator-missing-key   a page object uses Locators.Page.key that the file does not define
   */
  function locatorRules(files, o, add) {
    const spec = o.locators;
    const file = files.find((f) => f.path === spec.file);
    const present = !!(file && String(file.content || '').trim());
    if (!present) add('error', spec.file, 0, 'locator-file-missing', `The common locator file ${spec.file} is missing. Put every locator there, grouped per page.`);
    const groups = present ? B.parseLocatorFile(spec, file.content) : new Map();
    if (present && !groups.size) add('error', spec.file, 0, 'locator-file-empty', 'The locator file defines no page groups (see the required format).');
    const isBase = (p) => /(^|\/)(base_?page|BasePage)\.\w+$/i.test(p) || /__init__\.py$/.test(p);
    const pageFiles = files.filter((f) => o.pagesDir && f.path.startsWith(o.pagesDir) && !isBase(f.path) && f.path !== spec.file && /\.(ts|js|py|java)$/.test(f.path));
    pageFiles.forEach((f) => {
      const code = String(f.content || '');
      const py = spec.style === 'python';
      const masked = py ? B.locatorStrip(code, true) : mask(code);
      const refs = B.locatorRefs(spec, masked);
      if (!refs.length && /\bclass\s+\w+/.test(code)) {
        add('error', f.path, 0, 'locator-not-imported', `Page object does not use the common locator file. Import it (${spec.importExample}) and take every locator from it.`);
      }
      const lines = masked.split('\n');
      lines.forEach((ln, i) => {
        if (spec.inline.test(ln)) add('error', f.path, i + 1, 'locator-inline', `Locator created inside the page object: "${code.split('\n')[i].trim().slice(0, 120)}". Move it to ${spec.file} and use it from there.`);
      });
      if (present) refs.forEach((r) => {
        const g = groups.get(r.group);
        if (!g) add('error', f.path, r.line, 'locator-missing-key', `${spec.style === 'python' ? r.group : 'Locators.' + r.group} is not defined in ${spec.file}.`);
        else if (!g.has(r.key)) add('error', f.path, r.line, 'locator-missing-key', `${spec.style === 'python' ? r.group : 'Locators.' + r.group}.${r.key} is not defined in ${spec.file}.`);
      });
    });
  }

  B.formatIssues = (list, max) => list.slice(0, max || 25).map((x) => `${x.file}${x.line ? ':' + x.line : ''}: ${x.message}`).join('\n') +
    (list.length > (max || 25) ? `\n... and ${list.length - (max || 25)} more` : '');

  B.validator = { mask, parseImports, parseExports, classInfo, esmToScript };
})();
