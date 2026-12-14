/**
 * QA's Daily Helper - common locator file conventions (one spec per UI framework + language).
 *
 *   B.LOCATOR_SPECS['playwright:typescript'] -> {
 *     file          the ONE file that holds every UI locator, grouped per page/module
 *     style         'object' (JS/TS/Cypress: Locators.Page.key) | 'java' (Locators.Page.KEY / key(page)) | 'python' (PageLocators.key)
 *     importExample how a page object imports the locators
 *     usageExample  how a page object uses one locator
 *     example       a short example of the locator file
 *     inline        RegExp: locator creation that is NOT allowed inside page objects (must live in the file)
 *     extraFiles    infrastructure files the convention needs (e.g. Python __init__.py)
 *   }
 * Rest Assured has no UI locators (it uses api-definitions/*.json), so it has no spec.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const L = (...a) => a.join('\n');

  const pwTs = {
    file: 'src/locators/locators.ts', style: 'object',
    importExample: "import { Locators } from '../locators/locators';",
    usageExample: 'this.emailInput = Locators.LoginPage.emailInput(page);',
    example: L(
      "import { Locator, Page } from '@playwright/test';",
      '',
      '/** Every UI locator of the suite, grouped per page. Change selectors HERE only. */',
      'export const Locators = {',
      '  LoginPage: {',
      "    emailInput: (page: Page): Locator => page.getByLabel('Email', { exact: true }),",
      "    signInButton: (page: Page): Locator => page.getByRole('button', { name: 'Sign in', exact: true }),",
      "    errorMessage: (page: Page, text: string): Locator => page.getByText(text, { exact: true }),",
      '  },',
      '};'),
    inline: /\b(?:this\.)?page\.(?:getBy[A-Z]\w*|locator|frameLocator)\(/
  };
  const pwJs = Object.assign({}, pwTs, {
    file: 'src/locators/locators.js',
    importExample: "const { Locators } = require('../locators/locators');",
    example: L(
      '/** Every UI locator of the suite, grouped per page. Change selectors HERE only. */',
      'const Locators = {',
      '  LoginPage: {',
      "    emailInput: (page) => page.getByLabel('Email', { exact: true }),",
      "    signInButton: (page) => page.getByRole('button', { name: 'Sign in', exact: true }),",
      "    errorMessage: (page, text) => page.getByText(text, { exact: true }),",
      '  },',
      '};',
      '',
      'module.exports = { Locators };')
  });
  const pwPy = {
    file: 'locators/locators.py', style: 'python',
    importExample: 'from locators.locators import LoginPageLocators',
    usageExample: 'self.email_input = LoginPageLocators.email_input(page)',
    example: L(
      '"""Every UI locator of the suite, one class per page. Change selectors HERE only."""',
      '',
      '',
      'class LoginPageLocators:',
      '    @staticmethod',
      '    def email_input(page):',
      '        return page.get_by_label("Email", exact=True)',
      '',
      '    @staticmethod',
      '    def sign_in_button(page):',
      '        return page.get_by_role("button", name="Sign in", exact=True)'),
    inline: /\bpage\.(?:get_by_\w+|locator|frame_locator)\(/,
    extraFiles: [['locators/__init__.py', '']]
  };
  const seTs = {
    file: 'src/locators/locators.ts', style: 'object',
    importExample: "import { Locators } from '../locators/locators';",
    usageExample: "await this.type(Locators.LoginPage.emailInput, email, 'Email');",
    example: L(
      "import { By } from 'selenium-webdriver';",
      '',
      '/** Every UI locator of the suite, grouped per page. Change selectors HERE only. */',
      'export const Locators = {',
      '  LoginPage: {',
      "    emailInput: By.css('[data-testid=\"email\"]'),",
      "    signInButton: By.css('button[type=\"submit\"]'),",
      "    errorMessage: By.css('[role=\"alert\"]'),",
      '  },',
      '};'),
    inline: /\bBy\.(?:css|id|name|xpath|className|linkText|partialLinkText|tagName|js)\(/
  };
  const seJs = Object.assign({}, seTs, {
    file: 'src/locators/locators.js',
    importExample: "const { Locators } = require('../locators/locators');",
    example: L(
      "const { By } = require('selenium-webdriver');",
      '',
      '/** Every UI locator of the suite, grouped per page. Change selectors HERE only. */',
      'const Locators = {',
      '  LoginPage: {',
      "    emailInput: By.css('[data-testid=\"email\"]'),",
      "    signInButton: By.css('button[type=\"submit\"]'),",
      '  },',
      '};',
      '',
      'module.exports = { Locators };')
  });
  const sePy = {
    file: 'locators/locators.py', style: 'python',
    importExample: 'from locators.locators import LoginPageLocators',
    usageExample: 'self.type(LoginPageLocators.EMAIL_INPUT, email, "Email")',
    example: L(
      '"""Every UI locator of the suite, one class per page. Change selectors HERE only."""',
      'from selenium.webdriver.common.by import By',
      '',
      '',
      'class LoginPageLocators:',
      '    EMAIL_INPUT = (By.ID, "email")',
      '    SIGN_IN_BUTTON = (By.CSS_SELECTOR, "button[type=\'submit\']")'),
    inline: /\(\s*By\.[A-Z_]+\s*,/,
    extraFiles: [['locators/__init__.py', '']]
  };
  const JP = 'src/main/java/com/qa/automation';
  const pwJava = {
    file: JP + '/locators/Locators.java', style: 'java',
    importExample: 'import com.qa.automation.locators.Locators;',
    usageExample: 'emailInput = Locators.LoginPage.emailInput(page);',
    example: L(
      'package com.qa.automation.locators;',
      '',
      'import com.microsoft.playwright.Locator;',
      'import com.microsoft.playwright.Page;',
      'import com.microsoft.playwright.options.AriaRole;',
      '',
      '/** Every UI locator of the suite, one nested class per page. Change selectors HERE only. */',
      'public final class Locators {',
      '    private Locators() { }',
      '',
      '    public static final class LoginPage {',
      '        private LoginPage() { }',
      '        public static Locator emailInput(Page page) { return page.getByLabel("Email", new Page.GetByLabelOptions().setExact(true)); }',
      '        public static Locator signInButton(Page page) { return page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Sign in").setExact(true)); }',
      '    }',
      '}'),
    inline: /\bpage\.(?:getBy[A-Z]\w*|locator)\(/
  };
  const seJava = {
    file: JP + '/locators/Locators.java', style: 'java',
    importExample: 'import com.qa.automation.locators.Locators;',
    usageExample: 'type(Locators.LoginPage.EMAIL_INPUT, email, "Email");',
    example: L(
      'package com.qa.automation.locators;',
      '',
      'import org.openqa.selenium.By;',
      '',
      '/** Every UI locator of the suite, one nested class per page. Change selectors HERE only. */',
      'public final class Locators {',
      '    private Locators() { }',
      '',
      '    public static final class LoginPage {',
      '        private LoginPage() { }',
      '        public static final By EMAIL_INPUT = By.id("email");',
      '        public static final By SIGN_IN_BUTTON = By.cssSelector("button[type=\'submit\']");',
      '    }',
      '}'),
    inline: /\bBy\.(?:id|cssSelector|xpath|name|className|linkText|partialLinkText|tagName)\(/
  };
  const cyJs = {
    file: 'cypress/support/locators.js', style: 'object',
    importExample: "const { Locators } = require('../locators');",
    usageExample: "this.type(Locators.LoginPage.emailInput, email, 'Email');",
    example: L(
      '/** Every UI selector of the suite, grouped per page. Change selectors HERE only. */',
      'const Locators = {',
      '  LoginPage: {',
      "    emailInput: '[data-testid=\"email\"]',",
      "    signInButton: 'button[type=\"submit\"]',",
      '  },',
      '};',
      '',
      'module.exports = { Locators };'),
    inline: /\bcy\.(?:get|getByTestId|find)\(\s*['"`]/
  };
  const cyTs = Object.assign({}, cyJs, {
    file: 'cypress/support/locators.ts',
    importExample: "import { Locators } from '../locators';",
    example: L(
      '/** Every UI selector of the suite, grouped per page. Change selectors HERE only. */',
      'export const Locators = {',
      '  LoginPage: {',
      "    emailInput: '[data-testid=\"email\"]',",
      "    signInButton: 'button[type=\"submit\"]',",
      '  },',
      '};')
  });
  const cuke = Object.assign({}, pwJs, {
    file: 'locators/locators.js',
    importExample: "const { Locators } = require('../locators/locators');"
  });

  B.LOCATOR_SPECS = {
    'playwright:typescript': pwTs, 'playwright:javascript': pwJs, 'playwright:python': pwPy, 'playwright:java': pwJava,
    'selenium:typescript': seTs, 'selenium:javascript': seJs, 'selenium:python': sePy, 'selenium:java': seJava,
    'cypress:javascript': cyJs, 'cypress:typescript': cyTs, 'cucumber:javascript': cuke
  };

  /** Prompt rules sent to the AI for new projects. */
  B.locatorRules = (spec) => L(
    'COMMON LOCATOR FILE (mandatory):',
    `- Write ONE file ${spec.file} that holds EVERY UI locator of the suite, grouped per page/module (one group per page object, named after the page class).`,
    `- Page objects import it (${spec.importExample}) and use it (${spec.usageExample}). Page objects and tests must NOT create locators/selectors themselves.`,
    '- A locator that needs a runtime value (e.g. a message text or a row name) is a function with a parameter in the locator file.',
    '- Keep every locator name descriptive (emailInput / EMAIL_INPUT) and add a short comment above each page group.',
    'Format of the locator file (example):',
    spec.example);

  /* ---------------- static analysis helpers (used by validator.js) ---------------- */
  function stripStringsAndComments(src, py) {
    // Keeps line structure; replaces string/comment contents with spaces so braces in them do not count.
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      const two = src.slice(i, i + 2);
      if (!py && two === '//') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
      if (!py && two === '/*') { while (i < n && src.slice(i, i + 2) !== '*/') { out += src[i] === '\n' ? '\n' : ' '; i++; } out += '  '; i += 2; continue; }
      if (py && c === '#') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
      if (c === '"' || c === "'" || c === '`') {
        const q = py && src.slice(i, i + 3) === c.repeat(3) ? c.repeat(3) : c;
        out += q; i += q.length;
        while (i < n && src.slice(i, i + q.length) !== q) {
          if (src[i] === '\\') { out += '  '; i += 2; continue; }
          out += src[i] === '\n' ? '\n' : ' '; i++;
        }
        out += q; i += q.length;
        continue;
      }
      out += c; i++;
    }
    return out;
  }

  /** Map page group -> Set(keys) defined in the locator file. */
  B.parseLocatorFile = (spec, content) => {
    const groups = new Map();
    if (spec.style === 'python') {
      let cur = null;
      content.split('\n').forEach((line) => {
        let m = /^class\s+(\w+)\s*[:(]/.exec(line);
        if (m) { cur = m[1]; groups.set(cur, new Set()); return; }
        if (!cur) return;
        if (/^\S/.test(line) && line.trim()) { cur = null; return; }
        m = /^\s{4}(?:def\s+(\w+)\s*\(|([A-Za-z_]\w*)\s*(?::[^=]+)?=)/.exec(line);
        if (m) groups.get(cur).add(m[1] || m[2]);
      });
      return groups;
    }
    const src = stripStringsAndComments(content, false);
    if (spec.style === 'java') {
      // public static final class LoginPage { ... public static final By X = ...; public static Locator y(Page page) ...
      const re = /static\s+(?:final\s+)?class\s+(\w+)\s*\{/g;
      let m;
      while ((m = re.exec(src))) {
        let depth = 1;
        let j = re.lastIndex;
        const start = j;
        while (j < src.length && depth > 0) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
        const body = src.slice(start, j - 1);
        const keys = new Set();
        let d = 0;
        let flat = '';
        for (const ch of body) { if (ch === '{') d++; if (d === 0) flat += ch; if (ch === '}') d--; }
        flat.replace(/\bstatic\s+(?:final\s+)?[\w.<>[\]]+\s+(\w+)\s*[=(]/g, (x, k) => { keys.add(k); return x; });
        groups.set(m[1], keys);
      }
      return groups;
    }
    // object style: "Locators = { Page: { key: ..., key2: ... }, Page2: { ... } }"
    const start = /\bLocators\b[^=\n]*=\s*\{/.exec(src);
    if (!start) return groups;
    const body = blockAt(src, start.index + start[0].length);
    const re = /(?:^|[,{]|\n)\s*([A-Za-z_$][\w$]*)\s*:\s*\{/g;
    const top = flattenKeepTop(body);
    let m;
    while ((m = re.exec(top.text))) {
      const open = top.map[m.index + m[0].length - 1];
      const inner = blockAt(body, open + 1);
      const flat = flatten(inner);
      const keys = new Set();
      flat.replace(/(?:^|[,\n])\s*([A-Za-z_$][\w$]*)\s*:/g, (x, k) => { keys.add(k); return x; });
      groups.set(m[1], keys);
    }
    return groups;
  };

  /** Text of the block that starts right after an opening brace at index i (until the matching close). */
  function blockAt(src, i) {
    let depth = 1;
    let j = i;
    while (j < src.length && depth > 0) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
    return src.slice(i, j - 1);
  }
  /** Removes everything nested inside (), [] and {} (keeps the brackets), so only this level remains. */
  function flatten(text) {
    let out = '';
    let d = 0;
    for (const ch of text) {
      if ('([{'.includes(ch)) { if (d === 0) out += ch; d++; continue; }
      if (')]}'.includes(ch)) { d--; if (d === 0) out += ch; continue; }
      if (d === 0) out += ch;
    }
    return out;
  }
  /** Like flatten, but keeps opening braces at this level and records their index in the original text. */
  function flattenKeepTop(text) {
    let out = '';
    const map = [];
    let d = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if ('([{'.includes(ch)) { if (d === 0) { out += ch; map.push(i); } d++; continue; }
      if (')]}'.includes(ch)) { d--; if (d === 0) { out += ch; map.push(i); } continue; }
      if (d === 0) { out += ch; map.push(i); }
    }
    return { text: out, map };
  }

  /** References a page object makes to the locator file: [{group, key, line}]. */
  B.locatorRefs = (spec, content) => {
    const out = [];
    const lines = content.split('\n');
    const re = spec.style === 'python' ? /\b(\w+Locators)\.(\w+)/g : /\bLocators\.(\w+)\.(\w+)/g;
    lines.forEach((ln, i) => {
      if (/^\s*(\/\/|#|\*)/.test(ln)) return;
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(ln))) out.push({ group: m[1], key: m[2], line: i + 1 });
    });
    return out;
  };

  B.locatorStrip = stripStringsAndComments;
})();
