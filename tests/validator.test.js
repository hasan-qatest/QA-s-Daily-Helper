const test = require('node:test');
const assert = require('node:assert');
const { load, installChromeMock } = require('./helpers');

installChromeMock();
const B = load('scripts/config.js', 'scripts/shared.js', 'scripts/core/store.js', 'scripts/services/zip.js', 'scripts/automation/templates.js', 'scripts/automation/templates-extra.js', 'scripts/automation/restassured.js', 'scripts/automation/locators.js', 'scripts/automation/guide.js', 'scripts/automation/validator.js', 'scripts/automation/generator.js');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const syntaxCheck = async (code) => { try { new AsyncFunction('require', 'module', 'exports', '__dirname', '__filename', code); return null; } catch (e) { return e.message; } };

const scaffold = (fw, lang) => B.automationScaffold(fw, lang, { projectName: 'p' }).files.map((f) => ({ path: f.path, content: f.content }));
const rules = (r) => [...new Set(r.errors.map((e) => e.rule))].sort();
const run = (fw, lang, ai, dataFile) => B.validateProject(scaffold(fw, lang).concat(ai), {
  framework: fw, language: lang, dataFile: dataFile || '', checkFiles: new Set(ai.map((f) => f.path)), syntaxCheck
});

/* A reduced copy of the user's real failing spec (tests/login.spec.ts) and page object. */
const BROKEN_SPEC = `import { test, expect } from '../src/fixtures';
import { LoginPage } from '../src/pages/LoginPage';
import { TAGS } from '../src/constants';

test.describe('Login Screen - Functional Tests', () => {
  let loginPage: LoginPage;

  test.beforeEach(async ({ page, testData }) => {
    loginPage = new LoginPage(page);
    await loginPage.open();
  });

  test(\`\${'ATS-1'}: Verify successful sign-in with valid credentials\`, async ({ testData }) => {
    await test.step('Enter valid credentials and submit', async () => {
      await loginPage.login(testData.validEmail, testData.validPassword);
    });
  }).tag(TAGS.smoke);

  test(\`\${'ATS-2'}: Sign In button stays disabled when fields are empty\`, async () => {
    await test.step('Enter email only', async () => {
      await loginPage.fillEmail(testData.validEmail);
      const enabled = await loginPage.isSignInEnabled();
      expect(enabled, 'must be disabled').toBeFalsy();
    });
  }).tag(TAGS.regression);
});
`;
const BROKEN_PAGE = `import { Locator, Page } from '@playwright/test';
import { BasePage } from './BasePage';

export class LoginPage extends BasePage {
  protected readonly path = '/login';
  private readonly emailInput: Locator;
  private readonly signInButton: Locator;

  constructor(page: Page) {
    super(page);
    this.emailInput = page.getByLabel('Email');
    this.signInButton = page.getByRole('button', { name: 'Sign In' });
  }

  async fillEmail(email: string): Promise<void> {
    await this.fill(this.emailInput, email, 'Email input');
  }

  async login(email: string, password: string): Promise<void> {
    await this.fillEmail(email);
    void password;
  }

  async isSignInEnabled(): Promise<boolean> {
    return await this.signInButton.isEnabled();
  }

  async expectEmailFocused(): Promise<void> {
    const isFocused = await this.emailInput.evaluate((el) => (document.activeElement === el));
    expect(isFocused, 'Email field should have focus').toBeTruthy();
  }
}
`;
const BROKEN_DATA = '{ "validEmail": "user@example.com", "validPassword": "Pass1234", "longEmail254": "${\'a\'.repeat(242)}@example.com" }';

const FIXED_SPEC = `import { test, expect } from '../src/fixtures';
import { LoginPage } from '../src/pages/LoginPage';

test.describe('Login Screen - Functional Tests', () => {
  let loginPage: LoginPage;

  test.beforeEach(async ({ page }) => {
    loginPage = new LoginPage(page);
    await loginPage.open();
  });

  test('ATS-1: Verify successful sign-in with valid credentials', { tag: '@smoke' }, async ({ testData }) => {
    await loginPage.login(testData.validEmail, testData.validPassword);
  });

  test('ATS-2: Sign In button stays disabled when fields are empty @regression', async ({ testData }) => {
    await loginPage.fillEmail(testData.validEmail);
    expect(await loginPage.isSignInEnabled(), 'must be disabled').toBeFalsy();
  });
});
`;
const FIXED_PAGE = BROKEN_PAGE.replace("import { Locator, Page } from '@playwright/test';", "import { expect, Locator, Page } from '@playwright/test';");
const FIXED_DATA = '{ "validEmail": "user@example.com", "validPassword": "Pass1234", "longEmail254": "' + 'a'.repeat(242) + '@example.com" }';

test('validator: the user\'s real failing Playwright project is rejected with the exact causes', async () => {
  const r = await run('playwright', 'typescript', [
    { path: 'tests/login.spec.ts', content: BROKEN_SPEC },
    { path: 'src/pages/LoginPage.ts', content: BROKEN_PAGE },
    { path: 'test-data/testData.json', content: BROKEN_DATA }
  ], 'test-data/testData.json');
  assert.deepStrictEqual(rules(r), ['json-code', 'pw-fixture-param', 'pw-missing-import', 'pw-tag-chain']);
  const tag = r.errors.find((e) => e.rule === 'pw-tag-chain');
  assert.strictEqual(tag.file, 'tests/login.spec.ts');
  assert.strictEqual(tag.line, 17);
  assert.match(tag.message, /\{ tag: '@smoke' \}/);
  const fx = r.errors.find((e) => e.rule === 'pw-fixture-param');
  assert.match(fx.message, /`testData` is used inside this test but is not one of its parameters/);
  assert.strictEqual(r.errors.find((e) => e.rule === 'pw-missing-import').file, 'src/pages/LoginPage.ts');
});

test('validator: the corrected version of the same project passes', async () => {
  const r = await run('playwright', 'typescript', [
    { path: 'tests/login.spec.ts', content: FIXED_SPEC },
    { path: 'src/pages/LoginPage.ts', content: FIXED_PAGE },
    { path: 'test-data/testData.json', content: FIXED_DATA }
  ], 'test-data/testData.json');
  assert.deepStrictEqual(r.errors, []);
});

test('validator: scaffolds of every UI framework/language pass with no AI files', async () => {
  for (const f of B.FRAMEWORKS.filter((x) => !x.api)) {
    for (const lang of f.languages) {
      const files = scaffold(f.id, lang);
      const r = await B.validateProject(files, { framework: f.id, language: lang, checkFiles: new Set(files.map((x) => x.path)), syntaxCheck });
      assert.deepStrictEqual(r.errors, [], `${f.id}/${lang}: ` + B.formatIssues(r.errors));
    }
  }
});

test('validator: imports, exports, page-object methods, protected methods and data keys', async () => {
  const r = await run('playwright', 'typescript', [
    { path: 'src/pages/CartPage.ts', content: "import { BasePage } from './BasePage';\nexport class CartPage extends BasePage {\n  protected readonly path = '/cart';\n  async checkout(): Promise<void> {}\n}\n" },
    { path: 'tests/cart.spec.ts', content: "import { test, expect } from '../src/fixtures';\nimport { CartPage, Missing } from '../src/pages/CartPage';\nimport { Nope } from '../src/pages/NoSuchPage';\ntest('ATS-1: cart', async ({ page, testData }) => {\n  const cart = new CartPage(page);\n  await cart.open();\n  await cart.checkout();\n  await cart.pay();\n  await cart.click(page.locator('x'), 'x');\n  expect(testData.coupon).toBeTruthy();\n});\n" },
    { path: 'test-data/testData.json', content: '{ "user": "x" }' }
  ], 'test-data/testData.json');
  const msgs = r.errors.map((e) => e.rule + ': ' + e.message).join('\n');
  assert.match(msgs, /import-name: 'Missing' is not exported by src\/pages\/CartPage\.ts/);
  assert.match(msgs, /import-missing: Cannot find module '\.\.\/src\/pages\/NoSuchPage'/);
  assert.match(msgs, /po-missing-method: CartPage has no method pay\(\)/);
  assert.match(msgs, /po-not-public: CartPage\.click\(\) is protected/);
  assert.match(msgs, /data-missing-key: testData\.coupon is used but "coupon" is not defined/);
  assert.ok(!/open\(\)|checkout\(\)/.test(msgs), 'inherited public and own methods are accepted');
});

test('validator: Cucumber undefined / ambiguous steps, cucumber expressions and outlines', async () => {
  const r = await run('cucumber', 'javascript', [
    { path: 'features/login.feature', content: 'Feature: Login\n  Scenario Outline: ATS-1: login\n    Given I am on the login page\n    When I sign in as "<user>" with 3 attempts\n    Then I see the dashboard\n    And I see the banner\n  Examples:\n    | user |\n    | a@b.c |\n' },
    { path: 'features/step_definitions/login.steps.js', content: "const { Given, When, Then } = require('@cucumber/cucumber');\nGiven('I am on the login page', async function () {});\nWhen('I sign in as {string} with {int} attempt(s)', async function (u, n) {});\nThen(/^I see the (dashboard|home)$/, async function () {});\nThen('I see the {word}', async function () {});\nThen('I see the dashboard', async function () {});\n" },
    { path: 'pages/LoginPage.js', content: "const { BasePage } = require('./BasePage');\nclass LoginPage extends BasePage {}\nmodule.exports = { LoginPage };\n" }
  ]);
  const msgs = r.errors.map((e) => e.rule + ': ' + e.message);
  assert.deepStrictEqual(msgs.filter((m) => /undefined-step/.test(m)), [], 'all steps defined (outline + {string}/{int} + optional text)');
  assert.ok(msgs.some((m) => /ambiguous-step: Ambiguous step: "I see the dashboard" matches 3/.test(m)), msgs.join('\n'));
  const r2 = await run('cucumber', 'javascript', [
    { path: 'features/a.feature', content: 'Feature: A\n  Scenario: x\n    Given something nobody defined\n' },
    { path: 'features/step_definitions/a.steps.js', content: "const { Given } = require('@cucumber/cucumber');\nGiven('something else', function () {});\n" }
  ]);
  assert.match(B.formatIssues(r2.errors), /Undefined step: "something nobody defined"/);
});

test('validator: JavaScript syntax errors (sandbox parse), Cypress await, Java and Python structure', async () => {
  const js = await run('cypress', 'javascript', [
    { path: 'cypress/e2e/a.cy.js', content: "describe('a', () => {\n  it('ATS-1: x', async () => {\n    await cy.visit('/');\n  });\n  it('ATS-2: y', () => { cy.get('#a').click(; });\n});\n" }
  ]);
  const msgs = B.formatIssues(js.errors);
  assert.match(msgs, /JavaScript syntax error/);
  assert.match(msgs, /Cypress commands are not promises/);
  const java = await run('selenium', 'java', [
    { path: 'src/test/java/com/qa/automation/tests/LoginTest.java', content: 'package com.qa.automation.test;\n\nimport com.qa.automation.pages.LoginPage;\n\npublic class LoginTests {}\n' }
  ]);
  const jm = B.formatIssues(java.errors);
  assert.match(jm, /Package "com\.qa\.automation\.test" does not match the folder/);
  assert.match(jm, /Public class LoginTests must be in a file named LoginTests\.java/);
  assert.match(jm, /Import com\.qa\.automation\.pages\.LoginPage does not exist/);
  const py = await run('playwright', 'python', [
    { path: 'pages/login_page.py', content: 'from pages.base_page import BasePage\n\nclass LoginPage(BasePage):\n    PATH = "/login"\n' },
    { path: 'tests/test_login.py', content: 'from pages.login_page import LoginPage, CartPage\nfrom pages.nope import X\n' }
  ]);
  const pm = B.formatIssues(py.errors);
  assert.match(pm, /CartPage is not defined in pages\/login_page\.py/);
  assert.match(pm, /Module pages\.nope does not exist/);
  assert.ok(!/LoginPage is not defined/.test(pm));
});

const LOCATOR_FILE = "import { Locator, Page } from '@playwright/test';\n\nexport const Locators = {\n  // Login page\n  LoginPage: {\n    emailInput: (page: Page): Locator => page.getByLabel('Email', { exact: true }),\n    signInButton: (page: Page): Locator => page.getByRole('button', { name: 'Sign In', exact: true }),\n  },\n};\n";
const FIXED_PAGE_LOC = FIXED_PAGE
  .replace("import { BasePage } from './BasePage';", "import { BasePage } from './BasePage';\nimport { Locators } from '../locators/locators';")
  .replace("this.emailInput = page.getByLabel('Email');", 'this.emailInput = Locators.LoginPage.emailInput(page);')
  .replace("this.signInButton = page.getByRole('button', { name: 'Sign In' });", 'this.signInButton = Locators.LoginPage.signInButton(page);');

test('generator: broken AI code is sent back with the problem list, the fixed code is packaged, README records the verification', async () => {
  const prompts = [];
  B.ai = { generateJson: async (o) => {
    prompts.push(o.user);
    if (prompts.length === 1) {
      return { files: [{ path: 'tests/login.spec.ts', content: BROKEN_SPEC }, { path: 'src/pages/LoginPage.ts', content: BROKEN_PAGE }, { path: 'test-data/testData.json', content: BROKEN_DATA }] };
    }
    return { files: [{ path: 'tests/login.spec.ts', content: FIXED_SPEC }, { path: 'src/pages/LoginPage.ts', content: FIXED_PAGE_LOC }, { path: 'src/locators/locators.ts', content: LOCATOR_FILE }, { path: 'test-data/testData.json', content: FIXED_DATA }] };
  } };
  const progress = [];
  const res = await B.automation.generate({ framework: 'playwright', language: 'typescript', sources: { ats: { input: { title: 'Login' }, scenarios: [{ category: 'Functional', text: 'Verify login' }] } }, onProgress: (t) => progress.push(t) });
  assert.strictEqual(prompts.length, 2, 'one repair round');
  assert.match(prompts[1], /FAILED automatic verification\. PROBLEMS FOUND:/);
  assert.match(prompts[1], /tests\/login\.spec\.ts:17: `test\(\.\.\.\)\.tag\(\.\.\.\)` is not a Playwright API/);
  assert.match(prompts[1], /<input name="file" path="tests\/login\.spec\.ts">/);
  assert.match(prompts[0], /COMMON LOCATOR FILE \(mandatory\)/, 'locator rules are part of the generation prompt');
  assert.match(prompts[1], /common locator file src\/locators\/locators\.ts is missing/);
  assert.match(prompts[1], /Locator created inside the page object/);
  assert.ok(progress.some((p) => /Found \d+ problem\(s\).*asking the AI to fix them/.test(p)), progress.join(' | '));
  const z = await B.readZip(res.zipBytes);
  const get = (p) => new TextDecoder().decode(z.entries.find((e) => e.path === 'playwright-typescript-automation/' + p).data);
  assert.ok(!get('tests/login.spec.ts').includes('.tag('), 'fixed spec packaged');
  assert.match(get('README.md'), /Automatic verification:.*passed after 1 automatic fix round\(s\)/);
  assert.match(get('README.md'), /## Locator maintenance[\s\S]*src\/locators\/locators\.ts/);
  assert.match(get('src/pages/LoginPage.ts'), /Locators\.LoginPage\.emailInput\(page\)/);
  const guide = get('GUIDE.html');
  assert.match(guide, /Update the locators \(one file\)/);
  assert.ok(!/<script/i.test(guide), 'GUIDE.html has no scripts');
});

test('generator: code that still fails after 2 repair rounds produces NO zip and lists the problems', async () => {
  let calls = 0;
  B.ai = { generateJson: async () => { calls++; return { files: [{ path: 'tests/login.spec.ts', content: BROKEN_SPEC }, { path: 'src/pages/LoginPage.ts', content: BROKEN_PAGE }, { path: 'test-data/testData.json', content: BROKEN_DATA }] }; } };
  await assert.rejects(
    B.automation.generate({ framework: 'playwright', language: 'typescript', sources: { ats: { input: { title: 'Login' }, scenarios: [{ category: 'Functional', text: 'Verify login' }] } } }),
    (e) => e.code === 'AUTOMATION_INVALID' && /no ZIP was created/.test(e.message) && /\.tag\(/.test(e.message) && /Generate again/.test(e.hint)
  );
  assert.strictEqual(calls, 3, 'initial generation + 2 repair rounds');
});
