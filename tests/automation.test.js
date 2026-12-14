const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { load, installChromeMock } = require('./helpers');

installChromeMock();
const B = load('scripts/config.js', 'scripts/shared.js', 'scripts/core/store.js', 'scripts/services/zip.js', 'scripts/automation/templates.js', 'scripts/automation/templates-extra.js', 'scripts/automation/restassured.js', 'scripts/automation/locators.js', 'scripts/automation/guide.js', 'scripts/automation/validator.js', 'scripts/automation/generator.js');

// Node stand-in for the extension's sandboxed syntax checker (parse only, never executed).
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
B.syntaxCheck = async (code) => { try { new AsyncFunction('require', 'module', 'exports', '__dirname', '__filename', code); return null; } catch (e) { return e.message; } };

// Every UI framework/language combination allowed by the compatibility matrix.
const COMBOS = [];
B.FRAMEWORKS.filter((f) => !f.api).forEach((f) => f.languages.forEach((l) => COMBOS.push([f.id, l])));

test('framework / language compatibility matrix is exactly as specified', () => {
  const m = Object.fromEntries(B.FRAMEWORKS.map((f) => [f.label, f.languages]));
  assert.deepStrictEqual(m, {
    Playwright: ['javascript', 'typescript', 'python', 'java'],
    'Selenium WebDriver': ['java', 'python', 'javascript'],
    Cypress: ['javascript', 'typescript'],
    'Cucumber (BDD)': ['javascript'],
    'Rest Assured (API)': ['java']
  });
  assert.strictEqual(B.framework('cypress').defaultLanguage, 'javascript');
  assert.ok(B.framework('cucumber').locked && B.framework('restassured').locked);
  assert.ok(!B.FRAMEWORKS.some((f) => f.label === 'Selenium'), 'plain "Selenium" replaced by "Selenium WebDriver"');
  assert.strictEqual(B.isCompatible('selenium', 'typescript'), false);
  assert.strictEqual(B.isCompatible('cypress', 'python'), false);
  assert.throws(() => B.automationScaffold('cypress', 'python', {}), /does not support/);
  assert.strictEqual(COMBOS.length, 10);
});

test('every framework/language scaffold has valid JSON, syntactically valid JS, and required parts', () => {
  for (const [fw, lang] of COMBOS) {
    const s = B.automationScaffold(fw, lang, { projectName: 'demo', baseUrl: 'https://app.test' });
    const paths = s.files.map((f) => f.path);
    const all = paths.join('\n');
    assert.ok(s.api.includes('YOU WRITE'), `${fw}/${lang} api text`);
    assert.ok(paths.some((p) => /base_?page/i.test(p)), `${fw}/${lang} base page`);
    assert.ok(/logger|log4j2\.xml/.test(all) || s.files.some((f) => /LOG_FILE/.test(f.content)), `${fw}/${lang} logging`);
    assert.ok(/environments\.json$|config\.properties$/m.test(all), `${fw}/${lang} environment config`);
    assert.ok(paths.includes('.gitignore') || fw === 'cypress', `${fw}/${lang} .gitignore`);
    assert.strictEqual(new Set(paths).size, paths.length, `${fw}/${lang} duplicate paths`);
    if (lang === 'python') assert.ok(paths.includes('requirements.txt') && paths.includes('conftest.py') && paths.includes('pytest.ini'));
    else if (lang === 'java') assert.ok(paths.includes('pom.xml') && paths.includes('testng.xml') && paths.some((p) => /BaseTest\.java$/.test(p)));
    else assert.ok(paths.includes('package.json'));
    if (fw === 'selenium' && lang === 'javascript') assert.ok(paths.some((p) => /DriverFactory/.test(p)) && paths.includes('.mocharc.json'));
    if (fw === 'selenium' && lang === 'java') assert.ok(paths.some((p) => /DriverFactory\.java$/.test(p)));
    if (fw === 'playwright' && (lang === 'javascript' || lang === 'typescript')) assert.ok(paths.some((p) => /playwright\.config/.test(p)));
    if (fw === 'cypress') assert.ok(paths.some((p) => /^cypress\.config\.(js|ts)$/.test(p)) && paths.some((p) => /cypress\/support\/e2e\./.test(p)));
    if (fw === 'cucumber') assert.ok(paths.includes('cucumber.js') && paths.includes('features/support/hooks.js') && paths.includes('features/support/world.js'));
    assert.ok(s.dataFile || lang === 'python' || fw === 'playwright' || fw === 'selenium', `${fw}/${lang} data file`);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qadh-${fw}-${lang}-`));
    for (const f of s.files) {
      if (f.path.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(f.content), `${fw}/${lang} ${f.path} JSON`);
      if (/\.js$/.test(f.path)) {
        const file = path.join(dir, f.path.replace(/\//g, '_'));
        fs.writeFileSync(file, f.content);
        execFileSync(process.execPath, ['--check', file]); // throws on syntax error
      }
      assert.ok(!/\bundefined\b/.test(f.content.split('\n').filter((l) => !/=== undefined|\| undefined|: undefined[,;]|driver = undefined/.test(l)).join('\n')), `${fw}/${lang} ${f.path} contains a stray "undefined"`);
    }
    const readme = s.readme({ tree: paths.join('\n'), notes: '', sourcesText: '3 acceptance test scenarios' });
    assert.match(readme, /## Setup/);
    assert.match(readme, lang === 'python' ? /pip install -r requirements\.txt/ : lang === 'java' ? /mvn/ : /npm install/);
  }
});

/* ---------------- Rest Assured ---------------- */
const API = (o) => Object.assign({ id: 'a1', name: 'Get Users', method: 'GET', endpoint: 'https://api.test/v1/users', headers: [], query: [], auth: { type: 'none' }, bodyType: 'none', body: '', expectedStatus: '200', validation: {}, assertions: [] }, o);

test('Rest Assured: API validation messages', () => {
  const v = (o, others) => B.restAssured.validateApi(API(o), others);
  assert.deepStrictEqual(v({}).errors, []);
  assert.match(v({ name: '' }).errors.join(), /API Name is required/);
  assert.match(v({ endpoint: 'api.test/users' }).errors.join(), /full URL/);
  assert.match(v({ expectedStatus: '42' }).errors.join(), /between 100 and 599/);
  assert.match(v({ bodyType: 'json', body: '{bad' }).errors.join(), /not valid JSON/);
  assert.match(v({ bodyType: 'json', body: '' }).errors.join(), /body is empty/);
  assert.match(v({ headers: [{ key: 'bad header', value: 'x' }] }).errors.join(), /not a valid header name/);
  assert.match(v({ headers: [{ key: 'Authorization', value: 'Bearer abc' }] }).warnings.join(), /literal secret/);
  assert.match(v({ assertions: [{ path: '', operator: 'equals', expected: '1' }] }).errors.join(), /JSONPath is empty/);
  assert.match(v({ assertions: [{ path: 'a', operator: 'size', expected: 'x' }] }).errors.join(), /must be a number/);
  assert.deepStrictEqual(v({ assertions: [{ path: 'a', operator: 'notNull', expected: '' }] }).errors, []);
  assert.match(v({ endpoint: 'https://api.test/users/{id}' }).warnings.join(), /path parameter/);
  assert.match(v({ auth: { type: 'bearer', tokenEnv: 'bad name' } }).errors.join(), /environment variable/);
  assert.match(v({ id: 'a2', name: 'get users' }, [API({})]).errors.join(), /already uses the name/);
});

test('Rest Assured: project uses the configured endpoints, bodies, auth and assertions (nothing invented)', () => {
  const apis = [
    API({ query: [{ key: 'size', value: '2' }], endpoint: 'https://api.test/v1/users?page=1', auth: { type: 'bearer', tokenEnv: 'MY_TOKEN' }, assertions: [{ path: 'users', operator: 'size', expected: '2' }], validation: { contentType: 'application/json', maxResponseMs: '3000', bodyContains: 'users\nAsha' } }),
    API({ id: 'a2', name: 'Create Order', method: 'POST', endpoint: 'https://other.test/orders/{orderId}', bodyType: 'xml', body: '<order><qty>3</qty></order>', expectedStatus: '201' }),
    API({ id: 'a3', name: 'Add Item', method: 'PUT', endpoint: 'https://api.test/v1/items', bodyType: 'json', body: '{"a":1}' })
  ];
  const { files, baseUrl, testCount } = B.restAssured.buildProject(apis, { projectName: 'ra' });
  const get = (p) => (files.find((f) => f.path === p) || {}).content;
  assert.strictEqual(baseUrl, 'https://api.test');
  assert.strictEqual(testCount, 3);
  const d1 = JSON.parse(get('src/test/resources/api-definitions/get-users.json'));
  assert.strictEqual(d1.path, '/v1/users');
  assert.deepStrictEqual(d1.queryParams, { page: '1', size: '2' });
  assert.deepStrictEqual(d1.auth, { type: 'bearer', tokenEnv: 'MY_TOKEN' });
  assert.deepStrictEqual(d1.validation, { contentType: 'application/json', maxResponseTimeMs: 3000, bodyContains: ['users', 'Asha'] });
  assert.deepStrictEqual(d1.assertions, [{ path: 'users', operator: 'size', expected: '2' }]);
  const d2 = JSON.parse(get('src/test/resources/api-definitions/create-order.json'));
  assert.strictEqual(d2.path, 'https://other.test/orders/{orderId}', 'other host kept as absolute URL');
  assert.deepStrictEqual(d2.pathParams, { orderId: '' });
  assert.strictEqual(d2.contentType, 'application/xml');
  assert.strictEqual(get('src/test/resources/payloads/create-order.xml').trim(), '<order><qty>3</qty></order>');
  assert.strictEqual(get('src/test/resources/payloads/add-item.json'), '{\n  "a": 1\n}\n');
  assert.match(get('src/test/resources/config/config.properties'), /^base\.url=https:\/\/api\.test$/m);
  assert.match(get('testng.xml'), /com\.qa\.api\.tests\.GetUsersTest[\s\S]*CreateOrderTest[\s\S]*AddItemTest/);
  assert.match(get('src/test/java/com/qa/api/tests/CreateOrderTest.java'), /DEFINITION = "create-order\.json"/);
  ['pom.xml', 'README.md', 'src/main/java/com/qa/api/client/ApiClient.java', 'src/main/java/com/qa/api/specs/RequestSpecFactory.java', 'src/main/java/com/qa/api/specs/ResponseSpecFactory.java', 'src/main/java/com/qa/api/auth/AuthProvider.java', 'src/main/java/com/qa/api/assertions/JsonPathAssertions.java', 'src/test/java/com/qa/api/base/BaseApiTest.java', 'src/test/resources/log4j2.xml']
    .forEach((p) => assert.ok(get(p), 'missing ' + p));
  const all = files.map((f) => f.content).join('\n');
  assert.ok(!/example\.com/.test(all.replace(get('README.md'), '')), 'no sample endpoints in code/config');
  const readme = get('README.md');
  for (let i = 1; i <= 9; i++) assert.match(readme, new RegExp('^## ' + i + '\\. ', 'm'), 'README section ' + i);
  assert.match(readme, /MY_TOKEN/);
  assert.match(readme, /mvn clean test/);
});

test('Rest Assured: invalid selection is rejected with the API name', () => {
  assert.throws(() => B.restAssured.buildProject([API({ name: 'Broken', endpoint: 'nope' })]), /Broken: .*full URL/);
  assert.throws(() => B.restAssured.buildProject([]), /at least one API/);
});

test('generator: Rest Assured needs no AI and no ATS/TC; incompatible combos are rejected', async () => {
  B.ai = { generateJson: async () => { throw new Error('AI must not be called for Rest Assured'); } };
  const res = await B.automation.generate({ framework: 'restassured', language: 'java', sources: {}, apis: [API({})] });
  const z = await B.readZip(res.zipBytes);
  assert.ok(z.entries.some((e) => e.path === 'restassured-api-automation/pom.xml'));
  assert.strictEqual(res.testCount, 1);
  await assert.rejects(B.automation.generate({ framework: 'cypress', language: 'python', sources: {} }), /does not support/);
  await assert.rejects(B.automation.generate({ framework: '', language: 'java', sources: {} }), /Select a framework/);
});

test('generator: new Cypress / Cucumber / Java projects keep scaffold files and accept AI pages/tests', async () => {
  const cases = [
    ['cypress', 'typescript', 'cypress/e2e/login.cy.ts', "import { LoginPage } from '../support/pages/LoginPage';\ndescribe('x', () => { it('ATS-1: a', () => { new LoginPage().open(); }); });", 'cypress/support/pages/LoginPage.ts',
      "import { BasePage } from './BasePage';\nexport class LoginPage extends BasePage { protected path = '/login'; }\n"],
    ['cucumber', 'javascript', 'features/login.feature', 'Feature: Login\n  Scenario: ATS-1: valid login\n    Given I am on the login page', 'pages/LoginPage.js',
      "const { BasePage } = require('./BasePage');\nclass LoginPage extends BasePage {}\nmodule.exports = { LoginPage };\n",
      { path: 'features/step_definitions/login.steps.js', content: "const { Given } = require('@cucumber/cucumber');\nconst { LoginPage } = require('../../pages/LoginPage');\nGiven('I am on the login page', async function () { await new LoginPage(this.page).open(); });\n" }],
    ['selenium', 'java', 'src/test/java/com/qa/automation/tests/LoginTest.java',
      'package com.qa.automation.tests;\n\nimport com.qa.automation.base.BaseTest;\nimport com.qa.automation.pages.LoginPage;\nimport org.testng.annotations.Test;\n\npublic class LoginTest extends BaseTest {\n  @Test\n  public void a() { new LoginPage(driver).open(); }\n}\n',
      'src/main/java/com/qa/automation/pages/LoginPage.java',
      'package com.qa.automation.pages;\n\nimport org.openqa.selenium.WebDriver;\n\npublic class LoginPage extends BasePage {\n  public LoginPage(WebDriver d) { super(d); }\n  @Override protected String path() { return "/login"; }\n}\n']
  ];
  for (const [fw, lang, testPath, testBody, pagePath, pageBody0, extraFile] of cases) {
    const spec = B.LOCATOR_SPECS[fw + ':' + lang];
    const ref = spec.style === 'java' ? 'Locators.LoginPage.EMAIL_INPUT' : 'Locators.LoginPage.emailInput';
    // page objects take their locators from the common locator file
    const pageBody = pageBody0.replace(/\n\}\n?$/, `\n  // uses ${ref}\n  Object x = ${ref};\n}\n`).replace(/ \}\n$/, ` private readonly x = ${ref}; }\n`).replace('class LoginPage extends BasePage {}', `class LoginPage extends BasePage { get x() { return ${ref}; } }`);
    B.ai = { generateJson: async () => ({ files: [
      { path: testPath, content: testBody },
      { path: pagePath, content: pageBody },
      { path: spec.file, content: spec.example },
      { path: 'features/support/hooks.js', content: 'hacked' }
    ].concat(extraFile ? [extraFile] : []) }) };
    const res = await B.automation.generate({ framework: fw, language: lang, sources: { ats: { input: { title: 'Login' }, scenarios: [{ category: 'Functional', text: 'Verify login' }] } } });
    const z = await B.readZip(res.zipBytes);
    const names = z.entries.map((e) => e.path.split('/').slice(1).join('/'));
    assert.ok(names.includes(testPath) && names.includes(pagePath), `${fw}: AI files kept`);
    assert.ok(res.testCount >= 1, `${fw}: tests counted`);
    assert.ok(names.includes(spec.file), `${fw}: common locator file packaged`);
    assert.ok(names.includes('GUIDE.html'), `${fw}: GUIDE.html packaged`);
    if (fw === 'cucumber') {
      const hooks = new TextDecoder().decode(z.entries.find((e) => e.path.endsWith('features/support/hooks.js')).data);
      assert.ok(!hooks.includes('hacked'), 'reserved support files cannot be overwritten');
    }
  }
});

test('TypeScript scaffold files are valid TypeScript syntax (transpile check when typescript is available)', (t) => {
  let ts;
  const candidates = [process.env.TS_PATH, 'typescript'].filter(Boolean);
  for (const c of candidates) { try { ts = require(c); break; } catch (e) { /* try next */ } }
  if (!ts) return t.skip('typescript package not available locally; JS output of the same templates was checked');
  for (const fw of ['playwright', 'selenium']) {
    const s = B.automationScaffold(fw, 'typescript', {});
    for (const f of s.files.filter((x) => x.path.endsWith('.ts'))) {
      const out = ts.transpileModule(f.content, { reportDiagnostics: true, compilerOptions: { module: 1, target: 7 } });
      assert.deepStrictEqual((out.diagnostics || []).map((d) => d.messageText), [], `${fw} ${f.path}`);
    }
  }
});

const ATS = { input: { title: 'Login' }, scenarios: [{ category: 'Functional', text: 'Verify that a user can log in' }, { category: 'Negative', text: 'Verify that a wrong password shows an error' }] };
const TCS = { input: { title: 'Login' }, headers: ['Test Case ID', 'Test Scenario', 'Test Steps'], rows: [{ 'Test Case ID': 'TC_001', 'Test Scenario': 'Valid login', 'Test Steps': '1. Open\n2. Login' }] };

test('generator (new project): scaffold + AI files, reserved/unsafe paths rejected, verified ZIP', async () => {
  let prompt = '';
  B.ai = { generateJson: async (o) => { prompt = o.user; return {
    files: [
      { path: 'src/pages/LoginPage.ts', content: "import { BasePage } from './BasePage';\nimport { Locators } from '../locators/locators';\nexport class LoginPage extends BasePage {\n  protected readonly path = '/login';\n  async signIn(): Promise<void> { await this.click(Locators.LoginPage.signInButton(this.page), 'Sign in'); }\n}\n" },
      { path: 'src/locators/locators.ts', content: B.LOCATOR_SPECS['playwright:typescript'].example },
      { path: 'tests/login.spec.ts', content: "import { test } from '../src/fixtures';\nimport { LoginPage } from '../src/pages/LoginPage';\ntest('ATS-1: login @smoke', async ({ page, testData }) => { const login = new LoginPage(page); await login.open(); await login.signIn(); void testData.user; });\ntest('TC-1: valid', async () => {});" },
      { path: 'test-data/testData.json', content: '{"user":"x"}' },
      { path: 'src/pages/BasePage.ts', content: 'hacked' },
      { path: '../evil.ts', content: 'x' },
      { path: 'package.json', content: '{}' }
    ], notes: 'Verify locators.' }; } };
  const res = await B.automation.generate({ framework: 'playwright', language: 'typescript', sources: { ats: ATS, testCases: TCS }, additional: 'Use SSO', baseUrl: 'https://app.test' });
  assert.match(prompt, /ATS-1 \[Functional\] Verify that a user can log in/);
  assert.match(prompt, /COMMON LOCATOR FILE \(mandatory\)[\s\S]*src\/locators\/locators\.ts/);
  assert.match(prompt, /TC-1:/);
  assert.match(prompt, /Use SSO/);
  const z = await B.readZip(res.zipBytes);
  const map = Object.fromEntries(z.entries.map((e) => [e.path, new TextDecoder().decode(e.data)]));
  const root = 'playwright-typescript-automation/';
  assert.ok(map[root + 'src/pages/LoginPage.ts']);
  assert.ok(map[root + 'README.md'].includes('Verify locators.'));
  assert.ok(!map[root + 'src/pages/BasePage.ts'].includes('hacked'), 'scaffold file not overwritten');
  assert.ok(!Object.keys(map).some((p) => p.includes('evil')));
  assert.strictEqual(map[root + 'package.json'].includes('@playwright/test'), true, 'package.json is the scaffold one');
  assert.strictEqual(res.testCount, 2);
  assert.ok(res.warnings.some((w) => /ignored/.test(w)));
  assert.match(res.zipName, /^playwright-typescript-automation-\d{4}-\d{2}-\d{2}\.zip$/);
});

test('generator (new project): no test files -> error, no ZIP', async () => {
  B.ai = { generateJson: async () => ({ files: [{ path: 'src/pages/A.ts', content: 'x' }] }) };
  await assert.rejects(B.automation.generate({ framework: 'playwright', language: 'typescript', sources: { ats: ATS } }), (e) => e.code === 'AUTOMATION_EMPTY');
});

test('generator: no source -> error', async () => {
  await assert.rejects(B.automation.generate({ framework: 'selenium', language: 'python', sources: {} }), (e) => e.code === 'AUTOMATION_NO_SOURCE');
});

test('generator (existing project): keeps every original file, only modifies files the AI saw, adds new files', async () => {
  const original = await B.createZip([
    { path: 'proj/package.json', data: JSON.stringify({ devDependencies: { '@playwright/test': '1.0' } }) },
    { path: 'proj/src/pages/BasePage.ts', data: 'export class BasePage {}' },
    { path: 'proj/src/pages/HomePage.ts', data: 'export class HomePage {}' },
    { path: 'proj/tests/home.spec.ts', data: "test('home', () => {})" },
    { path: 'proj/assets/logo.png', data: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) },
    { path: 'proj/node_modules/x/index.js', data: 'module.exports = 1' }
  ]);
  let prompt = '';
  B.ai = { generateJson: async (o) => { prompt = o.user; return {
    files: [
      { path: 'proj/src/pages/LoginPage.ts', action: 'add', content: 'export class LoginPage {}' },
      { path: 'proj/tests/login.spec.ts', action: 'add', content: "import { test } from '@playwright/test';\ntest('ATS-1: login', async () => {})" },
      { path: 'proj/src/pages/HomePage.ts', action: 'modify', content: 'export class HomePage { goLogin() {} }' },
      { path: 'proj/tests/home.spec.ts', action: 'add', content: 'overwrite attempt via add' }
    ], summary: 'Added login.', notes: '' }; } };
  const res = await B.automation.generate({ framework: 'selenium', language: 'python', sources: { ats: ATS }, existingZip: original });
  assert.match(prompt, /framework=playwright, language=typescript/);
  assert.ok(!/node_modules/.test(prompt), 'dependency folders not sent to the AI');
  assert.ok(res.warnings.some((w) => /follows the existing project/.test(w)), 'framework mismatch warned');
  const z = await B.readZip(res.zipBytes);
  const map = Object.fromEntries(z.entries.map((e) => [e.path, e.data]));
  const txt = (p) => new TextDecoder().decode(map[p]);
  assert.deepStrictEqual(Array.from(map['proj/assets/logo.png']), [137, 80, 78, 71, 1, 2, 3], 'binary kept byte-for-byte');
  assert.strictEqual(txt('proj/src/pages/BasePage.ts'), 'export class BasePage {}');
  assert.match(txt('proj/src/pages/HomePage.ts'), /goLogin/);
  assert.strictEqual(txt('proj/tests/home.spec.ts'), "test('home', () => {})", 'existing test not overwritten by an "add"');
  assert.ok(map['proj/src/pages/LoginPage.ts'] && map['proj/tests/login.spec.ts']);
  assert.ok(!Object.keys(map).some((p) => p.includes('node_modules')));
  assert.match(txt('proj/QA_DAILY_HELPER_CHANGES.md'), /src\/pages\/HomePage\.ts/);
  assert.strictEqual(res.basedOnExisting, true);
});

test('generator internals: stack detection and test-file detection', () => {
  const I = B.automation._internal;
  const enc = (s) => new TextEncoder().encode(s);
  assert.deepStrictEqual(I.detectStack([{ path: 'requirements.txt', data: enc('selenium\npytest') }, { path: 'tests/test_a.py', data: enc('') }], ''), { framework: 'selenium', language: 'python', runner: 'pytest' });
  assert.deepStrictEqual(I.detectStack([{ path: 'pom.xml', data: enc('<artifactId>selenium-java</artifactId><artifactId>testng</artifactId>') }, { path: 'src/test/java/A.java', data: enc('') }], ''), { framework: 'selenium', language: 'java', runner: 'testng' });
  assert.deepStrictEqual(I.detectStack([{ path: 'pom.xml', data: enc('<artifactId>rest-assured</artifactId><artifactId>junit</artifactId>') }], ''), { framework: 'restassured', language: 'java', runner: 'junit' });
  assert.deepStrictEqual(I.detectStack([{ path: 'package.json', data: enc('{"devDependencies":{"cypress":"13"}}') }, { path: 'cypress/e2e/a.cy.ts', data: enc('') }], ''), { framework: 'cypress', language: 'typescript', runner: 'cypress' });
  assert.ok(I.isTestFile('cypress/e2e/login.cy.js') && I.isTestFile('features/login.feature') && I.isTestFile('src/test/java/com/x/LoginTest.java'));
  assert.ok(I.isTestFile('tests/login.spec.ts'));
  assert.ok(I.isTestFile('tests/test_login.py'));
  assert.ok(!I.isTestFile('src/pages/LoginPage.ts'));
  assert.strictEqual(I.commonRoot(['a/x', 'a/y/z']), 'a/');
  assert.strictEqual(I.commonRoot(['a/x', 'b']), '');
});
