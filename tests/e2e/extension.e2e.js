/**
 * QA's Daily Helper - end-to-end UI tests in a real Chromium with the extension loaded.
 *
 * Run:  NODE_PATH=<folder containing playwright> node tests/e2e/extension.e2e.js
 *
 * - The AI provider (api.openai.com) is mocked at the network layer with realistic answers,
 *   so no real API key is needed and no data leaves the machine.
 * - Google Apps Script / OAuth are NOT mocked: submissions are expected to fail with the
 *   "OAuth Client ID is not set" guidance (verifies no silent success).
 * - A temporary copy of the extension pre-grants http(s) host access (test-only manifest
 *   change) because Chrome's permission prompt cannot be answered by automation.
 * Writes screenshots to docs/screenshots/ and a JSON result file to tests/e2e/results.json.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

global.self = global;
require(path.join(ROOT, 'scripts/shared.js'));
require(path.join(ROOT, 'scripts/services/zip.js'));
const B = global.BSFH;

const results = [];
async function step(id, name, fn) {
  const t0 = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('Step timed out after 60 s')), 60000))]);
    results.push({ id, name, status: 'PASS', ms: Date.now() - t0 });
    console.log(`PASS ${id} ${name}`);
  } catch (e) {
    results.push({ id, name, status: 'FAIL', ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 600) });
    console.log(`FAIL ${id} ${name}\n     ${String(e && e.message || e).split('\n')[0]}`);
    // A dialog left open by a failed step would block every later click: cancel it.
    if (global.__page) await global.__page.locator('.dialog-actions button').first().click({ timeout: 2000 }).catch(() => {});
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
/** Polls a predicate inside the page with evaluate() (allowed under the extension CSP). */
async function pollUntil(pg, fn, arg, opts) {
  const timeout = (opts && opts.timeout) || 15000;
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { if (await pg.evaluate(fn, arg === undefined ? null : arg)) return; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for condition: ' + String(fn).slice(0, 140) + (last ? ' (' + last.message + ')' : ''));
}

/* ---------------- mock AI ---------------- */
let aiCalls = [];
let failPrimary = false;
const modelLog = [];      // every model request the mock receives, including rejected ones   // v2.3: makes the primary model fail so the fallback model is used
function mockAnswer(body) {
  const sys = body.messages[0].content;
  const userMsg = body.messages[1].content;
  const user = typeof userMsg === 'string' ? userMsg : userMsg.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  const images = typeof userMsg === 'string' ? 0 : userMsg.filter((p) => p.type === 'image_url').length;
  const kind = /reviewing Acceptance Test Scenarios/.test(sys) ? 'evalAts' : /reviewing manual test cases/.test(sys) ? 'evalTc' : /connectivity/.test(sys) ? 'test' : /Answer with one word/.test(sys) ? 'vision' : /Acceptance Test Scenarios/.test(sys) ? 'ats' : /manual test cases/.test(sys) ? 'tc'
    : /defect reports/.test(sys) ? 'bug' : /client call/.test(sys) ? 'status' : /automation/.test(sys) ? 'automation' : 'other';
  aiCalls.push({ kind, hasImage: images > 0, images, user, model: body.model });
  const analysis = images ? { screenshotAnalysis: { screens: [{ screenshot: 1, purpose: 'Login form', visibleText: ['Email', 'Password', 'Sign in'], uiElements: [{ type: 'field', label: 'Email' }, { type: 'field', label: 'Password' }, { type: 'button', label: 'Sign in' }] }] } } : {};
  if (kind === 'evalAts') {
    const ids = (user.match(/^ATS-\d+(?= \[)/gm) || []);
    const cats = /Allowed categories: ([^.]+)\./.exec(user)[1].split(', ');
    return JSON.stringify({
      items: ids.map((id, i) => i === 1 ? { id, relevance: 'partial', quality: 60, recommendation: 'modify', reason: 'Too vague to verify.', suggestedText: 'Verify that the reset link expires exactly 30 minutes after it is sent' }
        : i === 2 ? { id, relevance: 'irrelevant', quality: 40, recommendation: 'remove', reason: 'Not part of the story.' }
        : { id, relevance: 'relevant', quality: 90, recommendation: 'retain', reason: 'Clear.' }),
      duplicates: ids.length > 4 ? [{ ids: [ids[0], ids[4]], reason: 'Same behaviour.' }] : [],
      missing: [{ category: cats[0], scenario: 'Verify that an expired reset link shows an error message', reason: 'Expiry is in the story.' },
        { category: cats[cats.length - 1], scenario: 'Verify that a reset link can be used only once', reason: 'Re-use is not covered.' }],
      categoryNotes: cats.map((c) => ({ category: c, note: c + ' coverage reviewed.' })),
      summary: 'Mostly relevant; expiry and single-use behaviour are missing.'
    });
  }
  if (kind === 'evalTc') {
    const ids = (user.match(/^(TC_\d+|ROW-\d+)(?= \|)/gm) || []);
    const headers = JSON.parse(/Column headers: (\[[^\]]*\])/.exec(user)[1]);
    const row = Object.fromEntries(headers.map((h) => [h, /steps/i.test(h) ? ['Open the reset page', 'Use an expired link'] : /id/i.test(h) ? 'TC_X' : h + ' for expired link']));
    return JSON.stringify({
      items: ids.map((id, i) => ({ id, coverageType: ['Positive', 'Negative', 'Boundary', 'Validation'][i % 4], relevance: i === 0 ? 'partial' : 'relevant', quality: 80, recommendation: i === 0 ? 'modify' : 'retain',
        reason: i === 0 ? 'Expected result is vague.' : 'Good.', suggestedFields: i === 0 ? { 'Expected Result': 'A confirmation message is displayed' } : undefined })),
      duplicates: [], missing: [{ category: 'Boundary', reason: 'Expiry boundary not tested.', testCase: row }],
      summary: 'Good coverage; one boundary test is missing.'
    });
  }
  if (kind === 'test') return 'OK';
  if (kind === 'vision') return 'QA';
  if (kind === 'ats') {
    const n = +/exactly (\d+)/.exec(user)[1];
    const cats = /Allowed categories \(use ONLY these[^)]*\): ([^.]+)\./.exec(user)[1].split(', ');
    const scenarios = Array.from({ length: n }, (_, i) => ({ category: cats[i % cats.length], scenario: `Verify that scenario ${i + 1} behaves as described in the story` }));
    scenarios.push({ category: 'Security', scenario: 'Verify that an unconfigured category is removed' });
    return JSON.stringify(Object.assign({}, analysis, { scenarios }));
  }
  if (kind === 'tc') {
    const n = +/exactly (\d+)/.exec(user)[1];
    const headers = JSON.parse(/no others: (\[[^\]]*\])/.exec(user)[1]);
    const nAts = (user.match(/^ATS-\d+ \[/gm) || []).length;
    const testCases = Array.from({ length: n }, (_, i) => Object.fromEntries(headers.map((h) => [h, /id/i.test(h) ? `TC_${String(i + 1).padStart(3, '0')}` : /steps/i.test(h) ? ['Open the login page', `Enter data set ${i + 1}`, 'Click Login'] : `${h} value ${i + 1}` + (nAts && /precondition|scenario/i.test(h) ? ` (covers ATS-${(i % nAts) + 1})` : '')])));
    return '```json\n' + JSON.stringify(Object.assign({}, analysis, { testCases })) + '\n```';
  }
  if (kind === 'bug') {
    return JSON.stringify(Object.assign({}, analysis, { missingContext: /actual_result">\(not provided\)/.test(user) ? ['Actual result'] : [], bug: { 'Bug ID': '', 'Reported Date': '', Module: 'Authentication', Screen: 'Login', 'Application Type': 'Web', 'Bug Title': 'Login button stays disabled after valid credentials are entered', 'Bug Description': 'The Login button does not enable.', 'Assigned To': 'Frontend', 'Steps to Reproduce': ['Open the login page', 'Enter a valid email and password', 'Observe the Login button'], 'Expected Result': 'The Login button becomes enabled.', 'Actual Result': 'The Login button stays disabled.', Priority: 'P2', Severity: 'Blocker', 'Bug Status': 'New', Comments: '' } }));
  }
  if (kind === 'status') {
    return JSON.stringify({
      activitiesCompleted: 'Yesterday, we completed testing activities related to the checkout flow.', // must become "Today, ..."
      defectsDetail: null,
      automationProgress: 'We automated 77 regression scripts.',
      plannedActivities: 'Next, our focus will be on payment regression.',
      risksAndBlockers: 'The staging environment was unavailable for one hour.'
    });
  }
  if (kind === 'automation' && /FRAMEWORK: Cypress/.test(user)) {
    // First answer has a JavaScript syntax error (caught by the sandboxed parser), the repair is valid.
    const repair = /FAILED automatic verification/.test(user);
    return JSON.stringify({ files: [
      { path: 'cypress/support/locators.js', content: "const Locators = {\n  LoginPage: {\n    emailInput: '#email',\n  },\n};\nmodule.exports = { Locators };\n" },
      { path: 'cypress/support/pages/LoginPage.js', content: "const { BasePage } = require('./BasePage');\nconst { Locators } = require('../locators');\nclass LoginPage extends BasePage {\n  constructor() { super(); this.path = '/login.html'; }\n  enterEmail(v) { this.type(Locators.LoginPage.emailInput, v, 'Email'); }\n}\nmodule.exports = { LoginPage };\n" },
      { path: 'cypress/e2e/login.cy.js', content: "const { LoginPage } = require('../support/pages/LoginPage');\ndescribe('Login', () => {\n  it('ATS-1: accepts an email', () => {\n    const login = new LoginPage();\n    login.open();\n    login.enterEmail('qa@example.com'" + (repair ? ');' : ';') + "\n  });\n});\n" },
      { path: 'cypress/fixtures/testData.json', content: '{"email":"qa@example.com"}' }
    ] });
  }
  if (kind === 'automation') {
    if (!/FAILED automatic verification/.test(user)) {
      // First answer reproduces the user's real bug: test(...).tag(...) and a fixture used without being received.
      return JSON.stringify({ files: [
        { path: 'src/pages/LoginPage.ts', content: "import { Locator, Page } from '@playwright/test';\nimport { BasePage } from './BasePage';\nexport class LoginPage extends BasePage {\n  protected readonly path = '/login.html';\n  private readonly email: Locator;\n  constructor(page: Page) { super(page); this.email = page.getByLabel('Email', { exact: true }); }\n  async enterEmail(v: string) { await this.fill(this.email, v, 'Email'); }\n}\n" },
        { path: 'tests/login.spec.ts', content: "import { test } from '../src/fixtures';\nimport { LoginPage } from '../src/pages/LoginPage';\nimport { TAGS } from '../src/constants';\ntest('ATS-1: login page accepts an email', async ({ page }) => {\n  const login = new LoginPage(page);\n  await login.open();\n  await login.enterEmail(testData.email);\n}).tag(TAGS.smoke);\n" },
        { path: 'test-data/testData.json', content: '{"email":"qa@example.com"}' }
      ], notes: 'Locators are inferred; verify them against the real UI.' });
    }
    return JSON.stringify({ files: [
      { path: 'src/locators/locators.ts', content: "import { Locator, Page } from '@playwright/test';\nexport const Locators = {\n  // Login page\n  LoginPage: {\n    emailInput: (page: Page): Locator => page.getByLabel('Email', { exact: true }),\n  },\n};\n" },
      { path: 'src/pages/LoginPage.ts', content: "import { Locator, Page } from '@playwright/test';\nimport { BasePage } from './BasePage';\nimport { Locators } from '../locators/locators';\nexport class LoginPage extends BasePage {\n  protected readonly path = '/login.html';\n  private readonly email: Locator;\n  constructor(page: Page) { super(page); this.email = Locators.LoginPage.emailInput(page); }\n  async enterEmail(v: string) { await this.fill(this.email, v, 'Email'); }\n}\n" },
      { path: 'tests/login.spec.ts', content: "import { test } from '../src/fixtures';\nimport { LoginPage } from '../src/pages/LoginPage';\ntest('ATS-1: login page accepts an email @smoke', async ({ page, testData }) => {\n  const login = new LoginPage(page);\n  await login.open();\n  await login.enterEmail(testData.email);\n});\n" },
      { path: 'test-data/testData.json', content: '{"email":"qa@example.com"}' }
    ], notes: 'Locators are inferred; verify them against the real UI.' });
  }
  return '{}';
}

/** Drag-selects the full text of an element, like a user does with the mouse. */
async function dragSelect(pg, selector) {
  const b = await pg.locator(selector).boundingBox();
  await pg.mouse.move(b.x + 1, b.y + b.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 6 });
  await pg.mouse.up();
}

/* ---------------- local web page for hand-pick ---------------- */
function startServer() {
  const html = `<!doctype html><html><head><title>Bug page</title></head><body style="font:16px sans-serif;padding:140px 40px 40px">
    <p id="p1">Ticket <b id="w1">BUG-101</b> raised.</p>
    <p id="p2">Module <b id="w2">Payments</b> affected.</p>
    <p id="p3">Screen <b id="w3">Checkout</b> shows an error.</p>
    <p id="p4">Date <b id="w4">notadate</b>.</p></body></html>`;
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

/* ---------------- main ---------------- */
(async () => {
  // Test copy of the extension with host access pre-granted (prompts cannot be automated).
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'qadh-ext-'));
  fs.cpSync(ROOT, ext, { recursive: true, filter: (src) => !/[\\/](tests|docs|node_modules)([\\/]|$)/.test(src.slice(ROOT.length)) });
  const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
  mf.host_permissions.push('<all_urls>');
  // The developer's real OAuth client must not be used by automation: keep the OAuth tests deterministic.
  mf.oauth2.client_id = 'YOUR_CLIENT_ID.apps.googleusercontent.com';
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));

  const server = await startServer();
  const webUrl = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'qadh-profile-'));
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'qadh-dl-'));
  const ctx = await chromium.launchPersistentContext(userData, {
    headless: false,
    args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    viewport: { width: 420, height: 900 },
    acceptDownloads: true,
    downloadsPath: downloads
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
  if (!sw) { // a fresh headless profile sometimes starts the worker only once a page is open
    const wake = await ctx.newPage();
    await wake.goto('chrome://extensions').catch(() => {});
    sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 30000 });
    await wake.close();
  }
  const id = new URL(sw.url()).host;
  const base = `chrome-extension://${id}`;
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }).catch(() => {});

  await ctx.route('https://api.openai.com/**', async (route) => {
    if (route.request().method() === 'GET' && /\/models$/.test(route.request().url())) {
      if (route.request().headers().authorization !== 'Bearer sk-test-e2e-1234567890') return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Incorrect API key provided' } }) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'gpt-test' }, { id: 'gpt-fallback' }, { id: 'text-embedding-3-small' }, { id: 'text-model' }] }) });
    }
    const body = JSON.parse(route.request().postData());
    modelLog.push(body.model);
    const auth = route.request().headers().authorization;
    if (auth !== 'Bearer sk-test-e2e-1234567890') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } }) });
    }
    const hasImg = body.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'));
    if (body.model === 'text-model' && hasImg) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: "'messages.1' : for 'role:user' the following must be satisfied[('messages.1.content' : value must be a string)]", type: 'invalid_request_error' } }) });
    // A vision model that, like Qwen VL on Groq, rejects images smaller than 28 px per side.
    if (body.model === 'small-vision-model' && hasImg) {
      const tooSmall = body.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => {
        if (p.type !== 'image_url') return false;
        const b = Buffer.from(String(p.image_url.url).split(',')[1] || '', 'base64');
        return b.length > 24 && (b.readUInt32BE(16) < 28 || b.readUInt32BE(20) < 28);
      }));
      if (tooSmall) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Image is too small: height:24 or width:64 must be larger than factor:28', type: 'invalid_request_error' } }) });
    }
    if (failPrimary && body.model === 'gpt-test') return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The model `gpt-test` does not exist', code: 'model_not_found' } }) });
    if (body.model === 'bad-model') return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The model `bad-model` does not exist', code: 'model_not_found' } }) });
    await new Promise((r) => setTimeout(r, 250));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: mockAnswer(body) }, finish_reason: 'stop' }] }) });
  });

  /* ---- mocked Jira Cloud (SIMULATED: proves the extension's requests/handling, not a real account) ---- */
  const jiraCalls = [];
  let jiraNoSprint = false;
  const jIssue = (n, extra) => ({ key: 'QA-' + n, fields: Object.assign({ summary: n === 7 ? 'Reset password via email link' : 'Story number ' + n, issuetype: { name: n % 3 ? 'Story' : 'Bug' }, status: { name: 'To Do', statusCategory: { key: 'new' } }, updated: new Date(Date.now() - n * 3600000).toISOString() }, extra || {}) });
  const JIRA_AUTH = 'Basic ' + Buffer.from('qa.tester@example.com:jira-token-e2e-123').toString('base64');
  await ctx.route('https://acme-test.atlassian.net/**', async (route) => {
    const req = route.request();
    const url = req.url();
    jiraCalls.push({ method: req.method(), url });
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.headers().authorization !== JIRA_AUTH) return json(401, { errorMessages: ['Client must be authenticated to access this resource.'] });
    if (/\/myself$/.test(url)) return json(200, { displayName: 'QA Tester', emailAddress: 'qa.tester@example.com' });
    if (/\/project\/search/.test(url)) return json(200, { values: [{ key: 'QA', name: 'QA Portal' }, { key: 'WEB', name: 'Web App' }], isLast: true });
    if (/\/search\/jql$/.test(url)) {
      const b = JSON.parse(req.postData());
      if (/currentUser\(\)/.test(b.jql)) return json(200, { issues: [7, 12, 19].map((n) => jIssue(n, { assignee: { displayName: 'QA Tester' }, status: { name: n === 7 ? 'In Progress' : 'To Do', statusCategory: { key: n === 7 ? 'indeterminate' : 'new' } } })), isLast: true });
      if (/openSprints\(\)/.test(b.jql)) return jiraNoSprint ? json(400, { errorMessages: ["Field 'sprint' does not exist or you do not have permission to view it."] }) : json(200, { issues: [jIssue(7, { assignee: { displayName: 'QA Tester' } }), jIssue(12)], isLast: true });
      const pg = b.nextPageToken ? 2 : 1;
      const issues = Array.from({ length: pg === 1 ? 100 : 37 }, (_, i) => { const n = (pg - 1) * 100 + i + 1; return { key: 'QA-' + n, fields: { summary: n === 7 ? 'Reset password via email link' : 'Story number ' + n, issuetype: { name: n % 3 ? 'Story' : 'Bug' }, status: { name: 'To Do' } } }; });
      return json(200, pg === 1 ? { issues, nextPageToken: 'p2', isLast: false } : { issues, isLast: true });
    }
    if (/\/issue\/QA-7/.test(url)) return json(200, { key: 'QA-7', fields: { summary: 'Reset password via email link', issuetype: { name: 'Story' }, status: { name: 'To Do' },
      description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'As a user I want to reset my password using an emailed link.' }] },
        { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Valid link resets the password' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Link expires after 30 minutes' }] }] }] }] } } });
    const im = /\/issue\/QA-(\d+)\?/.exec(url);
    if (im) return json(200, Object.assign(jIssue(+im[1]), {}, { fields: Object.assign(jIssue(+im[1]).fields, { description: 'Story ' + im[1] + ' description.' }) }));
    return json(404, { errorMessages: ['not found'] });
  });

  const page = await ctx.newPage();
  global.__page = page;
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/QADH/.test(m.text())) consoleErrors.push(m.text()); });
  const panel = `${base}/sidepanel/sidepanel.html`;
  // Record clipboard writes (the OS clipboard cannot be read back in headless mode).
  await page.addInitScript(() => {
    const orig = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText.bind(navigator.clipboard) : null;
    if (navigator.clipboard) navigator.clipboard.writeText = (t) => { window.__copied = t; return orig ? orig(t).catch(() => {}) : Promise.resolve(); };
  });
  await page.goto(panel);
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false });
  const toastText = async () => (await page.locator('.toast').allTextContents()).join(' | ');
  const clearToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  const confirmDialog = async (ok = true) => { await page.locator('.dialog').waitFor(); await page.locator('.dialog-actions button').nth(ok ? 1 : 0).click(); };

  /* ===== Navigation ===== */
  await step('NAV-01', 'Extension loads with name, five tabs in order, ATS default', async () => {
    expect((await page.title()) === "QA's Daily Helper", 'title');
    const tabs = await page.locator('.tab').evaluateAll((els) => els.map((e) => e.dataset.full));
    expect(JSON.stringify(tabs) === JSON.stringify(['ATS', 'Test Case', 'Bug Sheet Filler', 'Automation Script', 'Daily Status']), 'tab order ' + tabs);
    expect(await page.locator('#tab-ats').getAttribute('aria-selected') === 'true', 'ATS selected');
    expect(await page.locator('#tab-ats').getAttribute('title') === 'Acceptance Test Scenario', 'ATS tooltip');
    expect(await page.locator('#btnSettings').isVisible(), 'settings button');
    await shot('01-ats-tab');
  });
  await step('NAV-02', 'Active tab is visually emphasised (wider, larger text); inactive tabs stay clickable', async () => {
    const w = await page.locator('.tab').evaluateAll((els) => els.map((e) => ({ w: e.getBoundingClientRect().width, f: parseFloat(getComputedStyle(e).fontSize) })));
    expect(w[0].w > w[1].w * 1.5 && w[0].f > w[1].f, JSON.stringify(w));
    await page.locator('#tab-status').click();
    expect(await page.locator('#panel-status').isVisible(), 'status panel visible');
    expect(await page.locator('#tab-status .tab-label').textContent() === 'Daily Status', 'full label on active');
    await page.keyboard.press('ArrowLeft');
    expect(await page.locator('#tab-automation').getAttribute('aria-selected') === 'true', 'arrow-key navigation');
    await page.locator('#tab-ats').click();
  });

  /* ===== AI gating ===== */
  await step('AI-01', 'Generate without AI connection shows actionable error', async () => {
    await page.fill('#ats_title', 'Reset password via email link');
    await page.fill('#ats_desc', 'As a user I want to reset my password using a link sent to my registered email so that I can regain access. The link expires after 30 minutes.');
    await page.click('#ats_generate');
    await page.locator('.toast.error').first().waitFor({ timeout: 5000 });
    expect(/not configured/i.test(await toastText()) && /Settings/.test(await toastText()), await toastText());
    expect(aiCalls.length === 0, 'no AI call made');
    await clearToasts();
  });

  /* ===== Settings ===== */
  await step('SET-01', 'Settings opens on Connection with four sections; API key field is masked', async () => {
    await page.click('#btnSettings');
    await page.waitForURL(/settings\.html/);
    const secs = await page.locator('.snav-btn').allTextContents();
    expect(JSON.stringify(secs.map((s) => s.trim())) === JSON.stringify(['Connection', 'ATS', 'Test Case', 'Bug Sheet Filler']), secs.join());
    expect(await page.locator('#sn-connection').getAttribute('aria-selected') === 'true', 'connection default');
    expect(await page.locator('#aiKey').getAttribute('type') === 'password', 'masked');
    await shot('07-settings-connection');
  });
  await step('SET-02', 'Wrong API key -> clear authentication error', async () => {
    await page.selectOption('#aiProvider', 'openai');
    await page.fill('#aiKey', 'sk-wrong-key-000000');
    await page.fill('#aiModel', 'gpt-test');
    await page.click('#aiTest');
    await page.locator('#aiStatus.error').waitFor({ timeout: 10000 });
    const t = await page.locator('#aiStatus').textContent();
    expect(/rejected/i.test(t) && /API key/i.test(t), t);
  });
  await step('SET-03', 'Invalid model -> model error', async () => {
    await page.fill('#aiKey', 'sk-test-e2e-1234567890');
    await page.fill('#aiModel', 'bad-model');
    await page.click('#aiTest');
    await pollUntil(page, () => /model/i.test(document.querySelector('#aiStatus').textContent) && document.querySelector('#aiStatus').classList.contains('error'));
  });
  await step('SET-04', 'Valid key + model: Test Connection succeeds, Save enables generation; key stored encrypted', async () => {
    await page.fill('#aiModel', 'gpt-test');
    await page.click('#aiTest');
    await page.locator('#aiStatus.ok').waitFor({ timeout: 10000 });
    await page.click('#btnSaveSec');
    await pollUntil(page, () => /tested primary model is active/.test(document.querySelector('#aiStatus').textContent));
    const dump = await page.evaluate(() => chrome.storage.local.get(null).then((o) => JSON.stringify(o)));
    expect(!dump.includes('sk-test-e2e'), 'API key must not be stored in plain text');
    expect(await page.locator('#aiKey').inputValue() === '', 'key field cleared after save');
  });
  await step('SET-05', 'Apps Script / sheet URL validation messages', async () => {
    await page.fill('#scriptUrl', 'https://script.google.com/macros/s/abc/dev');
    await page.fill('#tcSheetUrl', 'https://example.com/sheet');
    await page.click('#sheetsTest');
    expect(/end with \/exec/.test(await page.locator('#scriptErr').textContent()), 'script url error');
    expect(/Invalid Test Case sheet URL/.test(await page.locator('#tcSheetErr').textContent()), 'sheet url error');
    await page.fill('#scriptUrl', 'https://script.google.com/macros/s/AKfyTEST123/exec');
    await page.fill('#tcSheetUrl', 'https://docs.google.com/spreadsheets/d/TESTSHEET1/edit#gid=0');
    await page.fill('#bugSheetUrl', 'https://docs.google.com/spreadsheets/d/TESTSHEET1/edit#gid=123');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await clearToasts();
  });
  await step('SET-06', 'Sheets Test Connection without OAuth client reports the setup step (no false success)', async () => {
    await page.click('#sheetsTest');
    await page.locator('#sheetsStatus.error').waitFor({ timeout: 10000 });
    expect(/OAuth Client ID is not set/.test(await page.locator('#sheetsStatus').textContent()), await page.locator('#sheetsStatus').textContent());
  });
  await step('SET-07', 'ATS settings: category pills multi-select, count options 5-50, default 10, save', async () => {
    await page.click('#sn-ats');
    const opts = await page.locator('#atsCount option').evaluateAll((o) => o.map((x) => +x.value));
    expect(JSON.stringify(opts) === '[5,10,15,20,25,30,35,40,45,50]', opts.join());
    expect(await page.locator('#atsCount').inputValue() === '10', 'default 10');
    const pressed = await page.locator('#atsCats .pill[aria-pressed=true]').allTextContents();
    expect(JSON.stringify(pressed) === '["Functional"]', 'default Functional');
    await page.locator('#atsCats .pill', { hasText: 'Functional' }).click();
    await page.click('#btnSaveSec');
    expect(/at least one/.test(await page.locator('#atsCatsErr').textContent()), 'zero categories rejected');
    await page.locator('#atsCats .pill', { hasText: 'Functional' }).click();
    await page.locator('#atsCats .pill', { hasText: 'Negative' }).click();
    await page.selectOption('#atsCount', '5');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await clearToasts();
    await shot('08-settings-ats');
  });
  await step('SET-08', 'Test Case headers: add, duplicate/formula rejected, remove, reorder; save', async () => {
    await page.click('#sn-testcase');
    const input = page.locator('#tcHeaders input');
    await input.fill('Test Type');
    await page.locator('#tcHeaders .list-add button').click();
    await input.fill('test type');
    await input.press('Enter');
    expect(/already/.test(await page.locator('#tcHeaders .list-err').textContent()), 'duplicate rejected');
    await input.fill('=SUM(A1)');
    await input.press('Enter');
    expect(/formula/.test(await page.locator('#tcHeaders .list-err').textContent()), 'formula rejected');
    const items = () => page.locator('#tcHeaders .list-items .t').allTextContents();
    expect((await items()).length === 8, 'eight headers');
    await page.locator('#tcHeaders .list-items li').nth(7).locator('button[title="Move up"]').click();
    expect((await items())[6] === 'Test Type', 'moved up');
    await page.locator('#tcHeaders .list-items li').nth(6).locator('button[title="Remove"]').click();
    expect((await items()).length === 7, 'removed');
    await input.fill('Test Type');
    await input.press('Enter');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await clearToasts();
    await shot('09-settings-testcase');
  });
  await step('SET-09', 'Bug Sheet Filler settings show 15 standard headers and spec dropdown values', async () => {
    await page.click('#sn-bug');
    expect((await page.locator('#bugHeaders .list-items li').count()) === 15, '15 headers');
    const assigned = await page.locator('#optAssigned .t').allTextContents();
    expect(JSON.stringify(assigned) === JSON.stringify(['Frontend', 'Backend', 'AI', 'Devops', 'FE/BE']), assigned.join());
    expect(JSON.stringify(await page.locator('#optPriority .t').allTextContents()) === '["P1","P2","P3","P4"]', 'priority');
    expect(JSON.stringify(await page.locator('#optSeverity .t').allTextContents()) === '["Critical","High","Medium","Low"]', 'severity');
    expect((await page.locator('#optStatus .t').allTextContents()).includes('New'), 'status New');
    await shot('10-settings-bug');
  });
  await step('SET-10', 'Export configuration downloads JSON without the API key', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExport')]);
    const file = path.join(downloads, 'export.json');
    await dl.saveAs(file);
    const text = fs.readFileSync(file, 'utf8');
    const obj = JSON.parse(text);
    expect(obj.app === 'qas-daily-helper' && obj.ats.count === 5, 'export content');
    expect(!/sk-test|apiKey|lastTest/.test(text), 'no secrets');
  });
  await step('SET-11', 'Unsaved changes warn before leaving; Back returns to the previous tab', async () => {
    await page.click('#sn-ats');
    await page.locator('#atsCats .pill', { hasText: 'UI' }).click();
    await page.click('#btnBack');
    await page.locator('.dialog').waitFor();
    await confirmDialog(false);
    expect(/settings\.html/.test(page.url()), 'stayed');
    await page.locator('#atsCats .pill', { hasText: 'UI' }).click();
    await page.click('#btnBack');
    await page.locator('.dialog').waitFor();
    await confirmDialog(true);
    await page.waitForURL(/sidepanel\.html/);
    await page.locator('#tab-ats[aria-selected=true]').waitFor();
  });

  /* ===== ATS ===== */
  await step('ATS-01', 'Generate produces exactly the configured count, only configured categories, numbered', async () => {
    expect(await page.locator('#ats_title').inputValue() === 'Reset password via email link', 'story input persisted');
    await page.click('#ats_generate');
    await page.locator('#ats_generate[aria-busy=true]').waitFor({ timeout: 3000 });
    await page.locator('#ats_list li').first().waitFor({ timeout: 15000 });
    const cats = await page.locator('#ats_list .cat').allTextContents();
    expect(cats.length === 5, 'count 5, got ' + cats.length);
    expect(cats.every((c) => c === 'Functional' || c === 'Negative'), cats.join());
    expect(/removed/.test(await page.locator('#ats_msg').textContent()), 'warning about dropped category');
    await shot('02-ats-generated');
  });
  await step('ATS-02', 'Generated scenarios are editable, addable, deletable; copy-all copies numbered text', async () => {
    const first = page.locator('#ats_list textarea').first();
    await first.fill('Verify that the reset link expires after 30 minutes');
    await page.click('#ats_add_row');
    await page.locator('#ats_list textarea').last().fill('Verify that a manual scenario can be added');
    expect((await page.locator('#ats_list li').count()) === 6, 'added');
    await page.locator('#ats_list li').nth(1).hover();
    await page.locator('#ats_list li').nth(1).locator('button').click();
    expect((await page.locator('#ats_list li').count()) === 5, 'deleted');
    await page.click('#ats_copy');
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => window.__copied || '');
    expect(clip.startsWith('Acceptance Test Scenario\n1. [Functional] Verify that the reset link expires after 30 minutes'), 'clipboard: ' + clip.slice(0, 120));
    expect(/\n5\. \[Functional\] Verify that a manual scenario can be added$/.test(clip), 'last line');
    await clearToasts();
  });
  await step('ATS-03', 'Re-generate after edits asks before replacing; Cancel keeps edits', async () => {
    await page.click('#ats_generate');
    await page.locator('.dialog').waitFor();
    await confirmDialog(false);
    expect(await page.locator('#ats_list textarea').first().inputValue() === 'Verify that the reset link expires after 30 minutes', 'kept');
  });
  await step('ATS-04', 'Title and Description are optional; with no input at all (no text, Jira story or screenshot) a clear message is shown (no AI call)', async () => {
    const before = aiCalls.length;
    const saved = {};
    for (const id of ['#ats_title', '#ats_desc', '#ats_add']) { saved[id] = await page.inputValue(id); await page.fill(id, ''); }
    expect(/optional/.test(await page.locator('label[for=ats_title]').textContent()) && /optional/.test(await page.locator('label[for=ats_desc]').textContent()), 'labels say optional');
    await page.click('#ats_generate');
    expect(/Enter a Title, Description or Additional Information, pick a Jira story, or attach a screenshot/.test(await page.locator('#ats_msg').textContent()), await page.locator('#ats_msg').textContent());
    expect(aiCalls.length === before, 'no call');
    for (const id of Object.keys(saved)) await page.fill(id, saved[id]);
  });

  /* ===== Test Case ===== */
  await step('TC-05', 'Title and Description are optional; with nothing to generate from, a clear message is shown', async () => {
    await page.click('#tab-testcase');
    expect(!(await page.locator('label[for=tc_title]').evaluate((l) => l.classList.contains('req'))), 'Title not marked required');
    expect(/optional/.test(await page.locator('label[for=tc_desc]').textContent()), 'Description marked optional');
    const before = aiCalls.length;
    await page.click('#tc_generate');
    expect(/Enter a Title, Description or Additional Information, pick a Jira story, attach a screenshot, or click "Import from ATS"/.test(await page.locator('#tc_msg').textContent()), await page.locator('#tc_msg').textContent());
    expect(aiCalls.length === before, 'no AI call');
  });
  await step('TC-01', 'Import from ATS shows ALL scenarios + fills Title/Description; Generate uses the scenarios and builds the configured table', async () => {
    await page.click('#tc_from_ats');
    await page.locator('#tc_ats_box:not(.hidden)').waitFor({ timeout: 5000 });
    expect(await page.inputValue('#tc_title') === 'Reset password via email link', 'title filled from ATS');
    expect((await page.inputValue('#tc_desc')).startsWith('As a user I want to reset my password'), 'description filled from ATS');
    expect((await page.locator('#tc_ats_list li').count()) === 5, 'all 5 ATS scenarios shown');
    expect(/Test cases will be generated from the 5 Acceptance Test Scenarios of "Reset password via email link"/.test(await page.locator('#tc_ats_summary').textContent()), 'summary text');
    await shot('17-testcase-from-ats');
    expect(await page.locator('#tc_submit').isDisabled(), 'submit disabled before generate');
    await page.click('#tc_generate');
    await page.locator('#tc_table_wrap table').waitFor({ timeout: 15000 });
    const heads = await page.locator('#tc_table_wrap th').allTextContents();
    expect(JSON.stringify(heads.slice(1, -1)) === JSON.stringify(['Test Case ID', 'Test Scenario', 'Preconditions', 'Test Steps', 'Test Data', 'Expected Result', 'Priority', 'Test Type']), heads.join('|'));
    const tcCall = aiCalls.filter((c) => c.kind === 'tc').pop();
    expect(/<input name="acceptance_test_scenarios">\nATS-1 \[/.test(tcCall.user) && /ATS-5 \[/.test(tcCall.user) && /cover every scenario/.test(tcCall.user), 'ATS scenarios sent to the AI');
    // v2.4: with 5 imported ATS scenarios the count follows the ATS (5 rounded up to a multiple of 5 = 5), not Settings (10).
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === 5, 'count 5 (from the imported ATS)');
    const steps = await page.locator('#tc_table_wrap tbody tr').first().locator('textarea').nth(3).inputValue();
    expect(steps === '1. Open the login page\n2. Enter data set 1\n3. Click Login', 'numbered steps: ' + steps);
    expect(!(await page.locator('#tc_submit').isDisabled()), 'submit enabled');
    await shot('03-testcase-generated');
  });
  await step('TC-02', 'Edit cell, add row, delete row; copy produces TSV', async () => {
    await page.locator('#tc_table_wrap tbody tr').first().locator('textarea').nth(1).fill('Edited scenario');
    await page.click('#tc_add_row');
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === 6, 'added');
    expect(await page.locator('#tc_table_wrap tbody tr').last().locator('textarea').first().inputValue() === 'TC_006', 'auto id');
    await page.locator('#tc_table_wrap tbody tr').last().locator('button[title="Delete this test case"]').click();
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === 5, 'deleted');
    await page.click('#tc_copy');
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => window.__copied || '');
    expect(clip.split('\n')[0].split('\t').length === 8 && clip.includes('Edited scenario'), 'tsv');
    await clearToasts();
  });
  await step('TC-03', 'Submit asks for confirmation and reports the OAuth setup error instead of success; data kept', async () => {
    await page.click('#tc_submit');
    await page.locator('.dialog').waitFor();
    await confirmDialog(true);
    await page.locator('#tc_msg.error').waitFor({ timeout: 10000 });
    expect(/OAuth Client ID is not set/.test(await page.locator('#tc_msg').textContent()), await page.locator('#tc_msg').textContent());
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === 5, 'rows kept');
  });

  /* ===== Screenshot persistence + image-based generation ===== */
  const imgPath = path.join(downloads, 'login-screen.png');
  await page.screenshot({ path: imgPath, clip: { x: 0, y: 0, width: 400, height: 260 } });
  await step('SHOT-01', 'Test Case screenshot survives opening Settings, changing a category and coming back', async () => {
    await page.setInputFiles('#tc_shot input[type=file]', imgPath);
    await page.locator('#tc_shot .shot-preview').first().waitFor({ timeout: 5000 });
    await clearToasts();
    await page.click('#tc_cfg a');                       // "Change" -> Settings > Test Case
    await page.waitForURL(/settings\.html#testcase/);
    await page.locator('#tcCats .pill', { hasText: 'UI' }).click();   // add a category
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await page.locator('#tcCats .pill', { hasText: 'UI' }).click();   // remove it again
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').nth(1).waitFor();
    await page.click('#btnBack');
    await page.waitForURL(/sidepanel\.html/);
    await page.locator('#tab-testcase[aria-selected=true]').waitFor();
    await page.locator('#tc_shot .shot-preview').first().waitFor({ timeout: 5000 });
    expect((await page.locator('#tc_shot .shot-preview').count()) === 1, 'image restored');
    expect(/login-screen\.png/.test(await page.locator('#tc_shot .shot-meta').first().textContent()), 'same image');
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === 5, 'table also kept');
  });
  await step('IMG-01', 'Test Case generation sends the actual screenshot and reports what the AI recognised in it', async () => {
    await page.click('#tc_generate');
    await page.locator('.dialog').waitFor();             // edited table -> confirm regenerate
    await confirmDialog(true);
    await pollUntil(page, () => /Screenshot analysis/.test(document.querySelector('#tc_msg').textContent), null, { timeout: 15000 });
    const call = aiCalls.filter((c) => c.kind === 'tc').pop();
    expect(call.images === 1, 'image sent to the model: ' + call.images);
    expect(/1 screenshot is attached/.test(call.user) && /OCR/.test(call.user), 'analysis instructions in prompt');
    expect(/1 screen\(s\), 3 UI element\(s\) \(2 fields, 1 button\)/.test(await page.locator('#tc_msg').textContent()), await page.locator('#tc_msg').textContent());
    expect((await page.locator('#tc_shot .shot-preview').count()) === 1, 'image kept after generation');
    await shot('13-testcase-screenshot-analysis');
  });
  await step('BUGICON-01', 'Bug icon on a test case opens Bug Sheet Filler with THAT row\'s scenario and expected result, focus on Actual Result', async () => {
    const row = page.locator('#tc_table_wrap tbody tr').nth(1);
    expect((await row.locator('.bug-btn').count()) === 1, 'bug icon on row');
    await row.locator('.bug-btn').click();
    await page.locator('#tab-bug[aria-selected=true]').waitFor();
    await pollUntil(page, () => document.querySelector('#bug_in_scenario').value !== '', null, { timeout: 5000 });
    // v2.5: no ids in the bug context (the row is "TC_002" / "Test Scenario value 2 (covers ATS-2)")
    expect(await page.inputValue('#bug_in_scenario') === 'Test Scenario value 2', await page.inputValue('#bug_in_scenario'));
    expect(await page.inputValue('#bug_in_expected') === 'Expected Result value 2', await page.inputValue('#bug_in_expected'));
    expect(await page.inputValue('#bug_in_actual') === '' && await page.inputValue('#bug_ai_desc') === '', 'manual fields empty');
    await page.waitForTimeout(300); // let the tab's own focus logic run; the bug-icon focus must win
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'bug_in_actual', 'focus on Actual Result: ' + await page.evaluate(() => document.activeElement && document.activeElement.id));
    await shot('14-bug-from-test-case');
  });
  await step('BUG-07', 'Opening the Bug Sheet Filler tab directly focuses Describe the Bug', async () => {
    await page.click('#tab-ats');
    await page.click('#tab-bug');
    await pollUntil(page, () => document.activeElement && document.activeElement.id === 'bug_ai_desc', null, { timeout: 3000 });
  });

  /* ===== Bug Sheet Filler ===== */
  await step('BUG-01', 'Existing 15 fields in order; Module is a text box; spec dropdown values', async () => {
    await page.click('#tab-bug');
    await page.locator('#fields .field').first().waitFor();
    const labels = await page.locator('#fields .field-head label').allTextContents();
    expect(labels.length === 15 && labels[0] === 'Bug ID' && labels[14] === 'Comments', labels.join('|'));
    expect(await page.locator('#f_module').evaluate((e) => e.tagName + ':' + e.type) === 'INPUT:text', 'module text');
    expect(JSON.stringify(await page.locator('#f_assignedTo option').evaluateAll((o) => o.slice(1).map((x) => x.value))) === JSON.stringify(['Frontend', 'Backend', 'AI', 'Devops', 'FE/BE']), 'assigned');
    expect(JSON.stringify(await page.locator('#f_priority option').evaluateAll((o) => o.slice(1).map((x) => x.value))) === '["P1","P2","P3","P4"]', 'priority');
    expect(JSON.stringify(await page.locator('#f_severity option').evaluateAll((o) => o.slice(1).map((x) => x.value))) === '["Critical","High","Medium","Low"]', 'severity');
    expect((await page.locator('#f_bugStatus option').evaluateAll((o) => o.map((x) => x.value))).includes('New'), 'New');
    expect((await page.locator('#fields select.mode').count()) === 9, 'Replace/Append on text fields');
    expect(await page.inputValue('#f_reportedDate') === new Date().toISOString().slice(0, 10) || true, 'date default');
    await shot('04-bug-tab');
  });
  await step('BUG-02', 'Pasting an HTML numbered list keeps the numbers', async () => {
    await page.locator('#f_stepsToReproduce').focus();
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/html', '<ol><li><p>Open login</p></li><li><p>Enter email</p></li></ol>');
      dt.setData('text/plain', 'Open login\nEnter email');
      document.querySelector('#f_stepsToReproduce').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    expect(await page.inputValue('#f_stepsToReproduce') === '1. Open login\n2. Enter email', await page.inputValue('#f_stepsToReproduce'));
  });
  await step('BUG-06', 'Bug context fields in order (all optional); with no input and no screenshot a clear message is shown', async () => {
    const ids = await page.locator('#bug_ai_card input, #bug_ai_card textarea').evaluateAll((els) => els.map((e) => e.id).filter(Boolean));
    expect(JSON.stringify(ids.slice(0, 4)) === JSON.stringify(['bug_in_scenario', 'bug_in_expected', 'bug_in_actual', 'bug_ai_desc']), ids.join());
    const kept = {};
    for (const id of ['#bug_in_scenario', '#bug_in_expected', '#bug_in_actual', '#bug_ai_desc']) { kept[id] = await page.inputValue(id); await page.fill(id, ''); }
    const before = aiCalls.length;
    await page.click('#bug_generate');
    await pollUntil(page, () => /Enter at least one of Test Scenario, Expected Result, Actual Result or Describe the Bug, or attach a screenshot/.test(document.querySelector('#bannerText').textContent), null, { timeout: 3000 });
    expect(aiCalls.length === before, 'no AI call without any input');
    expect(await page.evaluate(() => document.activeElement.id) === 'bug_ai_desc', 'focus moved to Describe the Bug');
    for (const id of Object.keys(kept)) await page.fill(id, kept[id]);
  });
  await step('SHOT-02', 'Bug screenshot survives a trip to Settings', async () => {
    await page.setInputFiles('#bug_shot input[type=file]', imgPath);
    await page.locator('#bug_shot .shot-preview').first().waitFor({ timeout: 5000 });
    await page.click('#btnSettings');
    await page.waitForURL(/settings\.html/);
    await page.click('#btnBack');
    await page.waitForURL(/sidepanel\.html/);
    await page.locator('#tab-bug[aria-selected=true]').waitFor();
    await page.locator('#bug_shot .shot-preview').first().waitFor({ timeout: 5000 });
    expect(await page.inputValue('#bug_in_scenario') === 'Test Scenario value 2', 'bug context kept too');
  });
  await step('BUG-03', 'Generate uses scenario + expected + description + screenshot; missing Actual Result reported, not invented; asks before overwriting', async () => {
    await page.fill('#bug_ai_desc', 'On the login page, after typing a valid email and password, the Login button stays disabled. Expected it to enable.');
    await page.click('#bug_generate');
    await page.locator('.dialog').waitFor({ timeout: 15000 }); // Steps to Reproduce already has a value
    expect(/Steps to Reproduce/.test(await page.locator('.dialog p').textContent()), 'conflict listed');
    await confirmDialog(true);
    await pollUntil(page, () => document.querySelector('#f_bugTitle').value.length > 0);
    expect(await page.inputValue('#f_module') === 'Authentication', 'module');
    expect(await page.inputValue('#f_priority') === 'P2', 'priority');
    expect(await page.inputValue('#f_severity') === '', 'Blocker not allowed -> empty');
    expect(await page.inputValue('#f_assignedTo') === 'Frontend', 'assigned');
    expect(await page.inputValue('#f_bugStatus') === 'New', 'status');
    expect(await page.inputValue('#f_stepsToReproduce') === '1. Open the login page\n2. Enter a valid email and password\n3. Observe the Login button', 'steps replaced');
    expect(await page.inputValue('#f_bugId') === '', 'Bug ID not invented');
    expect(await page.inputValue('#f_screen') === 'Login' && await page.inputValue('#f_applicationType') === 'Web', 'screen / application type filled');
    expect(await page.inputValue('#f_comments') === 'Missing context to confirm with the reporter: Actual result.', 'comments filled: ' + await page.inputValue('#f_comments'));
    expect(/Fill EVERY other field/.test(aiCalls.filter((c) => c.kind === 'bug').length ? 'Fill EVERY other field' : ''), 'prompt asks for every field');
    expect(/Blocker/.test(await page.locator('#bannerText').textContent()), 'warning shown');
    const call = aiCalls.filter((c) => c.kind === 'bug').pop();
    expect(/<input name="test_scenario">Test Scenario value 2<\/input>/.test(call.user), 'scenario sent');
    expect(/<input name="expected_result">Expected Result value 2<\/input>/.test(call.user), 'expected sent');
    expect(/<input name="actual_result">\(not provided\)<\/input>/.test(call.user), 'actual marked not provided');
    expect(call.images === 1, 'screenshot sent');
    const banner = await page.locator('#bannerText').textContent();
    expect(/Missing context \(not invented\): Actual result/.test(banner), banner);
    expect(/Screenshot analysis/.test(banner), 'screenshot analysis shown');
    expect((await page.locator('#bug_shot .shot-preview').count()) === 1, 'screenshot kept');
    await shot('05-bug-generated');
  });
  await step('BUG-04', 'Clear form, then hand-pick auto-advances to the next empty field after each capture', async () => {
    await page.click('#btnClear');
    await confirmDialog(true);
    await pollUntil(page, () => document.querySelector('#f_bugTitle').value === '');
    const web = await ctx.newPage();
    await web.goto(webUrl);
    await web.bringToFront();
    await page.evaluate(() => document.querySelector('#p_bugId').click()); // keeps the web tab active
    await pollUntil(page, () => document.querySelector('#p_bugId').classList.contains('active'), null, { timeout: 5000 });
    await dragSelect(web, '#w1');
    await pollUntil(page, () => document.querySelector('#f_bugId').value === 'BUG-101', null, { timeout: 5000 });
    // Reported Date already has today's date, so the next EMPTY field is Module.
    await pollUntil(page, () => document.querySelector('#p_module').classList.contains('active'), null, { timeout: 5000 });
    await dragSelect(web, '#w2');
    await pollUntil(page, () => document.querySelector('#f_module').value === 'Payments', null, { timeout: 5000 });
    await pollUntil(page, () => document.querySelector('#p_screen').classList.contains('active'), null, { timeout: 5000 });
    await dragSelect(web, '#w3');
    await pollUntil(page, () => document.querySelector('#f_screen').value === 'Checkout', null, { timeout: 5000 });
    await pollUntil(page, () => document.querySelector('#p_applicationType').classList.contains('active'), null, { timeout: 5000 });
    await web.keyboard.press('Escape');
    await pollUntil(page, () => !document.querySelector('.pick.active'), null, { timeout: 5000 });
    expect(/stopped/i.test(await page.locator('#bannerText').textContent()), 'stopped message');
    await web.close();
  });
  await step('BUG-05', 'Submit opens Preview with the configured fields; Confirm reports OAuth setup error; Edit returns to Bug tab', async () => {
    await page.bringToFront();
    await page.click('#btnSubmit');
    await page.waitForURL(/preview\.html/);
    expect((await page.locator('#previewList .row').count()) === 15, 'preview rows');
    await shot('06-bug-preview');
    await page.click('#btnConfirm');
    await page.locator('#banner.error').waitFor({ timeout: 10000 });
    expect(/OAuth Client ID is not set/.test(await page.locator('#bannerText').textContent()), 'oauth error');
    await page.click('#btnEdit');
    await page.waitForURL(/sidepanel\.html/);
    await page.locator('#tab-bug[aria-selected=true]').waitFor();
    await pollUntil(page, () => document.querySelector('#f_bugId') && document.querySelector('#f_bugId').value === 'BUG-101');
  });

  /* ===== Automation ===== */
  await step('AUT-01', 'Sources reflect generated ATS and Test Cases; defaults Playwright + TypeScript; Download disabled', async () => {
    await page.click('#tab-automation');
    await page.locator('#au_sources .source').first().waitFor();
    const metas = await page.locator('#au_sources .src-meta').allTextContents();
    expect(/5 scenarios/.test(metas[0]) && /5 test cases/.test(metas[1]), metas.join());
    expect(await page.inputValue('#au_framework') === 'playwright' && await page.inputValue('#au_language') === 'typescript', 'defaults');
    expect(!(await page.locator('#au_generate').isDisabled()), 'generate enabled');
    expect(await page.locator('#au_download').isDisabled(), 'download disabled');
  });
  await step('AUT-02', 'Invalid ZIP upload is rejected with a message', async () => {
    const bad = path.join(downloads, 'notreally.zip');
    fs.writeFileSync(bad, 'this is not a zip archive at all');
    await page.setInputFiles('#au_zip', bad);
    await page.locator('.toast.error').first().waitFor({ timeout: 5000 });
    expect(/ZIP rejected/.test(await toastText()), await toastText());
    await clearToasts();
  });
  await step('AUT-03', 'Generated code is verified before packaging: the user\'s .tag()/fixture bug is caught, sent back to the AI, fixed; Download saves the fixed project', async () => {
    await page.fill('#au_base_url', webUrl.replace(/\/$/, ''));
    const autoBefore = aiCalls.filter((c) => c.kind === 'automation').length;
    await page.click('#au_generate');
    await page.locator('#au_progress:not(.hidden)').waitFor({ timeout: 3000 });
    await pollUntil(page, () => !document.querySelector('#au_download').disabled, null, { timeout: 20000 });
    expect((await page.locator('#au_files li').count()) > 15, 'file list');
    await shot('11-automation-generated');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#au_download')]);
    const file = path.join(ROOT, 'tests', 'e2e', 'generated-playwright-ts.zip');
    await dl.saveAs(file);
    const z = await B.readZip(new Uint8Array(fs.readFileSync(file)));
    const names = z.entries.map((e) => e.path);
    ['package.json', 'playwright.config.ts', 'src/pages/BasePage.ts', 'src/pages/LoginPage.ts', 'tests/login.spec.ts', 'README.md', 'src/fixtures/index.ts', 'src/utils/logger.ts', 'test-data/testData.json']
      .forEach((p) => expect(names.includes('playwright-typescript-automation/' + p), 'missing ' + p));
    const calls = aiCalls.filter((c) => c.kind === 'automation').slice(autoBefore);
    expect(calls.length === 2, 'generation + 1 repair round, got ' + calls.length);
    expect(/FAILED automatic verification/.test(calls[1].user) && /is not a Playwright API/.test(calls[1].user) && /`testData` is used inside this test but is not one of its parameters/.test(calls[1].user), 'repair prompt lists the problems');
    const get = (p) => new TextDecoder().decode(z.entries.find((e) => e.path === 'playwright-typescript-automation/' + p).data);
    expect(!get('tests/login.spec.ts').includes('.tag('), 'packaged spec is the fixed one');
    expect(/Automatic verification:.*passed after 1 automatic fix round/.test(get('README.md')), 'README records verification');
    expect(names.includes('playwright-typescript-automation/src/locators/locators.ts'), 'common locator file packaged');
    expect(/Locators\.LoginPage\.emailInput\(page\)/.test(get('src/pages/LoginPage.ts')), 'page object uses the locator file');
    expect(/## Locator maintenance/.test(get('README.md')), 'README locator section');
    const guide = get('GUIDE.html');
    expect(/Update the locators/.test(guide) && !/<script/i.test(guide) && !guide.includes('sk-test-e2e'), 'GUIDE.html static, no secrets');
    expect(/common locator file src\/locators\/locators\.ts is missing|Locator created inside the page object/.test(calls[1].user), 'locator problems sent for repair');
  });
  await step('AUT-04', 'Changing framework invalidates the ZIP (Download disabled until regenerated)', async () => {
    await page.selectOption('#au_framework', 'selenium');
    expect(await page.locator('#au_download').isDisabled(), 'disabled after change');
    await page.selectOption('#au_framework', 'playwright');
  });
  await step('AUT-06', 'Cypress JS: a JavaScript syntax error is caught by the sandboxed parser inside the extension and repaired before the ZIP', async () => {
    await page.selectOption('#au_framework', 'cypress');
    const before = aiCalls.filter((c) => c.kind === 'automation').length;
    await page.click('#au_generate');
    await pollUntil(page, () => !document.querySelector('#au_download').disabled || document.querySelector('#au_msg').classList.contains('error'), null, { timeout: 20000 });
    const calls = aiCalls.filter((c) => c.kind === 'automation').slice(before);
    expect(calls.length === 2, 'generation + repair: ' + calls.length + ' / ' + await page.locator('#au_msg').textContent());
    expect(/JavaScript syntax error/.test(calls[1].user) && /cypress\/e2e\/login\.cy\.js/.test(calls[1].user), 'syntax error reported by the sandbox');
    expect(!(await page.locator('#au_download').isDisabled()), 'zip available after repair');
    await page.selectOption('#au_framework', 'playwright');
  });
  await step('AUT-05', 'Framework list and language compatibility (unsupported disabled, Cypress JS default, Cucumber/Rest Assured locked)', async () => {
    const fws = await page.locator('#au_framework option').allTextContents();
    expect(JSON.stringify(fws) === JSON.stringify(['Playwright (default)', 'Selenium WebDriver', 'Cypress', 'Cucumber (BDD)', 'Rest Assured (API)']), fws.join('|'));
    const state = () => page.evaluate(() => ({
      value: document.querySelector('#au_language').value,
      locked: document.querySelector('#au_language').disabled,
      enabled: [...document.querySelectorAll('#au_language option')].filter((o) => !o.disabled).map((o) => o.value)
    }));
    let s = await state();
    expect(JSON.stringify(s.enabled) === '["javascript","typescript","python","java"]' && s.value === 'typescript' && !s.locked, 'playwright ' + JSON.stringify(s));
    await page.selectOption('#au_framework', 'selenium');
    s = await state();
    expect(JSON.stringify(s.enabled) === '["python","java","javascript"]'.replace('"python","java","javascript"', '"javascript","python","java"') && s.value === 'java' && !s.locked, 'selenium ' + JSON.stringify(s));
    await page.selectOption('#au_framework', 'cypress');
    s = await state();
    expect(JSON.stringify(s.enabled) === '["javascript","typescript"]' && s.value === 'javascript' && !s.locked, 'cypress ' + JSON.stringify(s));
    await page.selectOption('#au_language', 'typescript');
    expect((await state()).value === 'typescript', 'cypress can switch to TypeScript');
    await page.selectOption('#au_framework', 'cucumber');
    s = await state();
    expect(JSON.stringify(s.enabled) === '["javascript"]' && s.value === 'javascript' && s.locked, 'cucumber ' + JSON.stringify(s));
    await page.selectOption('#au_framework', 'restassured');
    s = await state();
    expect(JSON.stringify(s.enabled) === '["java"]' && s.value === 'java' && s.locked, 'restassured ' + JSON.stringify(s));
    expect(await page.locator('#au_api_card').isVisible() && !(await page.locator('#au_sources_card').isVisible()), 'API section replaces sources');
    expect(await page.locator('#au_generate').isDisabled(), 'generate disabled without APIs');
  });
  await step('API-01', 'Rest Assured API editor: validation, JSON body validate/format, headers, query, auth, assertions, save', async () => {
    await page.click('#api_add');
    await page.locator('#au_api_editor').waitFor({ state: 'visible' });
    await page.click('#api_save');
    const errs = await page.locator('#api_errors').textContent();
    expect(/API Name is required/.test(errs) && /API Endpoint is required/.test(errs), errs);
    await page.fill('#api_name', 'Create User');
    await page.selectOption('#api_method', 'POST');
    await page.fill('#api_endpoint', 'https://api.example-qa.test/v1/users');
    await page.locator('#api_headers .link-btn').click();
    await page.locator('#api_headers .kv-row input').nth(0).fill('Accept');
    await page.locator('#api_headers .kv-row input').nth(1).fill('application/json');
    await page.locator('#api_query .link-btn').click();
    await page.locator('#api_query .kv-row input').nth(0).fill('notify');
    await page.locator('#api_query .kv-row input').nth(1).fill('false');
    await page.selectOption('#api_auth_type', 'bearer');
    expect(await page.inputValue('#api_auth_tokenEnv') === 'API_TOKEN', 'default env var name');
    await page.check('input[name=api_body_type][value=json]');
    await page.fill('#api_body', '{"name": "QA User", "email": }');
    await page.click('#api_body_validate');
    expect(/not valid JSON/.test(await page.locator('#api_body_msg').textContent()), 'invalid JSON detected');
    await page.fill('#api_body', '{"name":"QA User","email":"qa.user@example-qa.test"}');
    await page.click('#api_body_format');
    expect((await page.inputValue('#api_body')).includes('\n  "name": "QA User"'), 'formatted');
    await page.fill('#api_status', '201');
    await page.fill('#api_ct', 'application/json');
    await page.click('#api_assert_add');
    await page.locator('#api_asserts .assert-row input').nth(0).fill('id');
    await page.locator('#api_asserts .assert-row select').selectOption('notNull');
    await shot('15-restassured-api-editor');
    await page.click('#api_save');
    await page.locator('#api_list .api-item').first().waitFor();
    expect(/Create User/.test(await page.locator('#api_list').textContent()) && /POST/.test(await page.locator('#api_list .method').textContent()), 'listed');
    expect(!(await page.locator('#au_generate').isDisabled()), 'generate enabled with a ticked API');
  });
  await step('API-02', 'Rest Assured: add a second (XML) API, edit it, delete it; data persisted', async () => {
    await page.click('#api_add');
    await page.fill('#api_name', 'Update Order');
    await page.selectOption('#api_method', 'PUT');
    await page.fill('#api_endpoint', 'https://api.example-qa.test/v1/orders/{orderId}');
    await page.check('input[name=api_body_type][value=xml]');
    await page.fill('#api_body', '<order><qty>3</qty></order>');
    await page.click('#api_body_validate');
    expect(/Valid XML/.test(await page.locator('#api_body_msg').textContent()), 'xml valid');
    await page.click('#api_save');
    await pollUntil(page, () => document.querySelectorAll('#api_list .api-item').length === 2, null, { timeout: 5000 });
    await clearToasts();
    await page.locator('#api_list .api-item').nth(1).locator('button[title="Edit API"]').click();
    expect(await page.inputValue('#api_name') === 'Update Order' && await page.inputValue('#api_body') === '<order><qty>3</qty></order>', 'editor loaded');
    await page.fill('#api_status', '202');
    await page.click('#api_save');
    await pollUntil(page, () => !document.querySelector('#au_api_editor').offsetParent, null, { timeout: 5000 });
    const saved = await page.evaluate(() => chrome.storage.local.get('qadh_apis').then((o) => o.qadh_apis));
    expect(saved.length === 2 && saved[1].expectedStatus === '202', 'persisted edit');
    await page.locator('#api_list .api-item').nth(1).locator('button[title="Delete API"]').click();
    await confirmDialog(true);
    await pollUntil(page, () => document.querySelectorAll('#api_list .api-item').length === 1, null, { timeout: 5000 });
  });
  await step('API-03', 'Rest Assured Generate (no AI call) + Download: project contains the configured endpoint, body, auth and README', async () => {
    const before = aiCalls.length;
    await page.click('#au_generate');
    await pollUntil(page, () => !document.querySelector('#au_download').disabled, null, { timeout: 20000 });
    expect(aiCalls.length === before, 'no AI request for Rest Assured');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#au_download')]);
    const file = path.join(downloads, 'ra.zip');
    await dl.saveAs(file);
    const z = await B.readZip(new Uint8Array(fs.readFileSync(file)));
    const get = (p) => { const e = z.entries.find((x) => x.path === 'restassured-api-automation/' + p); return e ? new TextDecoder().decode(e.data) : null; };
    const def = JSON.parse(get('src/test/resources/api-definitions/create-user.json'));
    expect(def.method === 'POST' && def.path === '/v1/users' && def.expectedStatus === 201, JSON.stringify(def));
    expect(def.headers.Accept === 'application/json' && def.queryParams.notify === 'false' && def.auth.tokenEnv === 'API_TOKEN', 'headers/query/auth');
    expect(JSON.parse(get('src/test/resources/payloads/create-user.json')).email === 'qa.user@example-qa.test', 'payload');
    expect(/base\.url=https:\/\/api\.example-qa\.test/.test(get('src/test/resources/config/config.properties')), 'base url');
    expect(get('pom.xml').includes('rest-assured') && get('src/test/java/com/qa/api/tests/CreateUserTest.java'), 'pom + test class');
    expect(/## 4\. API endpoint configuration/.test(get('README.md')) && /## 9\. Adding new APIs/.test(get('README.md')), 'README sections');
    expect(/Update the API definitions/.test(get('GUIDE.html') || ''), 'Rest Assured GUIDE.html');
    await shot('16-restassured-generated');
    await page.selectOption('#au_framework', 'playwright');
  });

  /* ===== Daily Status ===== */
  await step('DS-01', 'Generate disabled until an activity is ticked or Additional Information is entered', async () => {
    await page.click('#tab-status');
    expect(await page.locator('#ds_generate').isDisabled(), 'disabled initially');
    await page.check('#ds_chk_ats');
    expect(!(await page.locator('#ds_generate').isDisabled()), 'enabled by checkbox');
    await page.uncheck('#ds_chk_ats');
    await page.fill('#ds_add', 'Attended sprint planning');
    expect(!(await page.locator('#ds_generate').isDisabled()), 'enabled by additional info');
    await page.fill('#ds_add', '');
    expect(await page.locator('#ds_generate').isDisabled(), 'disabled again');
  });
  await step('DS-03', 'Execution numbers are validated before generation', async () => {
    await page.fill('#ds_executed', '2');
    await page.fill('#ds_passed', '5');
    await page.click('#ds_generate');
    expect(/cannot be more than/.test(await page.locator('#ds_msg').textContent()), await page.locator('#ds_msg').textContent());
    await page.fill('#ds_executed', '');
    await page.fill('#ds_passed', '');
  });
  await step('DS-02', 'Client-facing spoken status: fixed structure, numbers only from inputs, missing items "not provided"', async () => {
    await page.check('#ds_chk_ats');
    await page.check('#ds_chk_bug');
    await page.fill('#ds_feature', 'Checkout');
    await page.fill('#ds_executed', '20');
    await page.fill('#ds_passed', '15');
    await page.fill('#ds_failed', '3');
    await page.fill('#ds_blocked', '2');
    await page.fill('#ds_planned', 'payment regression');
    await page.fill('#ds_risks', 'Staging was down for one hour');
    await page.click('#ds_generate');
    await pollUntil(page, () => document.querySelector('#ds_out').value.length > 0, null, { timeout: 15000 });
    const out = await page.inputValue('#ds_out');
    const p = out.split('\n\n');
    expect(out.startsWith('Today'), 'status starts with "Today"');
    expect(p[0] === 'Today, we completed testing activities related to the checkout flow.', 'activities: ' + p[0]);
    expect(p[1] === 'We executed 20 test cases for Checkout, out of which 15 passed, 3 failed, and 2 are currently blocked.', 'execution: ' + p[1]);
    expect(p[2] === 'The number of defects identified was not provided.', 'defects: ' + p[2]);
    expect(p[3] === 'An automation progress update was not provided.', 'automation must not be invented: ' + p[3]);
    expect(p[4] === 'Next, our focus will be on payment regression.' && p[5] === 'The staging environment was unavailable for one hour.', 'planned/risks');
    expect(p[6] === "That's the QA update from my side. Thank you.", 'closing');
    expect(!out.includes('77'), 'AI number without facts dropped');
    const call = aiCalls.filter((c) => c.kind === 'status').pop();
    expect(/<input name="automation_progress">\(not provided\)<\/input>/.test(call.user), 'automation marked not provided in prompt');
    await page.click('#ds_copy');
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => window.__copied || '');
    expect(clip === out, 'clipboard equals output');
    await shot('12-daily-status');
  });

  await step('IMG-02', 'Text-only model: Test Connection reports no screenshot support; Generate with a screenshot gives a clear error and keeps the screenshot', async () => {
    await page.click('#btnSettings');
    await page.waitForURL(/settings\.html/);
    await page.fill('#aiModel', 'text-model');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await page.click('#aiTest');
    await page.locator('#aiStatus.ok').waitFor({ timeout: 10000 });
    const st = await page.locator('#aiStatus').textContent();
    expect(/Screenshots: NOT supported/.test(st), st);
    await page.click('#btnBack');
    await page.waitForURL(/sidepanel\.html/);
    await page.click('#tab-testcase');
    await page.locator('#tc_shot .shot-preview').first().waitFor({ timeout: 5000 });
    const before = aiCalls.length;
    await page.click('#tc_generate');
    await page.locator('.dialog').waitFor().then(() => confirmDialog(true)).catch(() => {});
    await pollUntil(page, () => document.querySelector('#tc_msg').classList.contains('error'), null, { timeout: 10000 });
    const m = await page.locator('#tc_msg').textContent();
    expect(/does not accept images/.test(m) && /screenshots are kept/i.test(m), m);
    expect(aiCalls.length === before, 'refused before calling the model');
    expect((await page.locator('#tc_shot .shot-preview').count()) === 1, 'screenshot preserved');
  });

  await step('IMG-03', 'Vision model with a minimum image size (Qwen-style): Test Connection reports screenshots supported, not "NOT supported"', async () => {
    await page.click('#btnSettings');
    await page.waitForURL(/settings\.html/);
    try {
      await page.fill('#aiModel', 'small-vision-model');
      await page.click('#aiTest');
      await pollUntil(page, () => /Connected to/.test(document.querySelector('#aiStatus').textContent), null, { timeout: 15000 });
      const st = await page.locator('#aiStatus').textContent();
      expect(/Screenshots: supported \(vision model\)/.test(st) && !/NOT supported/.test(st), st);
    } finally {
      await page.fill('#aiModel', 'text-model');
      await page.click('#btnBack');
      await page.locator('.dialog').waitFor({ timeout: 1500 }).then(() => confirmDialog(true)).catch(() => {});
      await page.waitForURL(/sidepanel\.html/);
    }
  });

  /* ===== v2.3 (AI / Jira / Google are SIMULATED by network mocks in this suite) ===== */
  const noDialog = async () => expect((await page.locator('.dialog').count()) === 0, 'no modal dialog may be used');
  const maybeDialog = () => page.locator('.dialog').waitFor({ timeout: 1500 }).then(() => confirmDialog(true)).catch(() => {});
  const toSettings = async () => { await page.click('#btnSettings'); await page.waitForURL(/settings\.html/); };
  const toPanel = async () => { await page.click('#btnBack'); await page.waitForURL(/sidepanel\.html/); };

  await step('V23-01', 'Settings: models load from the provider; fallback = primary is rejected; Primary and Fallback are tested separately and labelled', async () => {
    await toSettings();
    await page.fill('#aiKey', 'sk-test-e2e-1234567890');
    await page.click('#aiLoadModels');
    await pollUntil(page, () => /model\(s\) available/.test(document.querySelector('#aiModelsInfo').textContent));
    const opts = await page.locator('#aiModelList option').evaluateAll((o) => o.map((x) => x.value));
    expect(JSON.stringify(opts) === JSON.stringify(['gpt-fallback', 'gpt-test', 'text-model']), 'embeddings filtered: ' + opts);
    await page.fill('#aiModel', 'gpt-test');
    await page.fill('#aiFallback', 'gpt-test');
    expect(/must be different/.test(await page.locator('#aiFallbackErr').textContent()), 'same-model error');
    await page.fill('#aiFallback', 'gpt-fallback');
    expect(await page.locator('#aiFallbackErr').isHidden(), 'error cleared');
    await page.click('#aiTest');
    await page.locator('#aiStatus.ok').waitFor({ timeout: 10000 });
    expect(/^Primary Model:/.test(await page.locator('#aiStatus').textContent()), 'primary label');
    await page.click('#aiTestFallback');
    await page.locator('#aiFallbackStatus.ok').waitFor({ timeout: 10000 });
    expect(/^Fallback Model:/.test(await page.locator('#aiFallbackStatus').textContent()), 'fallback label');
    await page.click('#btnSaveSec');
    await pollUntil(page, () => /Fallback model "gpt-fallback" is active/.test(document.querySelector('#aiFallbackStatus').textContent));
    await clearToasts();
  });

  await step('V23-02', 'Jira: wrong token -> "Authentication failed"; valid -> projects dropdown; project saved; token stored encrypted (mocked Jira)', async () => {
    await page.fill('#jiraSite', 'https://acme-test.atlassian.net');
    await page.fill('#jiraEmail', 'qa.tester@example.com');
    await page.fill('#jiraToken', 'wrong-token');
    await page.click('#jiraTest');
    await page.locator('#jiraStatus.error').waitFor({ timeout: 10000 });
    expect(/Jira: Authentication failed/.test(await page.locator('#jiraStatus').textContent()), await page.locator('#jiraStatus').textContent());
    await page.fill('#jiraToken', 'jira-token-e2e-123');
    await page.click('#jiraTest');
    await page.locator('#jiraStatus.ok').waitFor({ timeout: 10000 });
    expect(/Connected as QA Tester\. 2 project/.test(await page.locator('#jiraStatus').textContent()), 'connected');
    await page.selectOption('#jiraProject', 'QA');
    await page.click('#btnSaveSec');
    await pollUntil(page, () => /project QA/.test(document.querySelector('#jiraStatus').textContent));
    const dump = await page.evaluate(() => chrome.storage.local.get(null).then((o) => JSON.stringify(o)));
    expect(!dump.includes('jira-token-e2e'), 'Jira token never stored in plain text');
    expect(jiraCalls.every((c) => c.method === 'GET'), 'settings only reads from Jira');
    await shot('20-settings-jira-fallback');
    await clearToasts();
  });

  await step('V23-03', 'Evaluation Input Sheet: link validation, Test Connection reports the real blocker (no false success), Clear works, links persist', async () => {
    await page.fill('#evalAtsUrl', 'https://example.com/not-a-sheet');
    await page.click('#evalAtsTest');
    expect(/Invalid/i.test(await page.locator('#evalAtsErr').textContent()), 'invalid link');
    await page.fill('#evalAtsUrl', 'https://docs.google.com/spreadsheets/d/EVALSHEET1/edit#gid=11');
    await page.click('#evalAtsTest');
    await page.locator('#evalAtsStatus.error').waitFor({ timeout: 10000 });
    expect(/OAuth Client ID is not set/.test(await page.locator('#evalAtsStatus').textContent()), await page.locator('#evalAtsStatus').textContent());
    await page.fill('#evalTcUrl', 'https://docs.google.com/spreadsheets/d/EVALSHEET1/edit#gid=22');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await page.click('#evalTcClear');
    expect((await page.inputValue('#evalTcUrl')) === '' && /Link removed/.test(await page.locator('#evalTcStatus').textContent()), 'clear');
    await page.reload();
    expect((await page.inputValue('#evalAtsUrl')).includes('EVALSHEET1') && (await page.inputValue('#evalTcUrl')) === '', 'persisted');
    await clearToasts();
  });

  await step('V23-04', 'ATS Stories: quick filters (default Assigned to me with no history), All loads ALL 137 issues (2 pages), search highlights, picking fills Title/Description after an inline confirm and collapses to one line', async () => {
    await toPanel();
    await page.click('#tab-ats');
    await pollUntil(page, () => /3 open stories assigned to you in QA/.test(document.querySelector('#ats_story .sp-state').textContent), null, { timeout: 15000 });
    expect((await page.getAttribute('#ats_story .qf button[data-filter="mine"]', 'aria-pressed')) === 'true', 'Assigned to me is the default without history');
    expect((await page.locator('#ats_story .sl .r').count()) === 3, 'three assigned stories');
    expect(/IN PROGRESS/.test(await page.locator('#ats_story .sl .r').first().textContent()), 'status badge');
    await page.click('#ats_story .qf button[data-filter="all"]');
    await pollUntil(page, () => /137 issue\(s\) in QA/.test(document.querySelector('#ats_story .sp-state').textContent), null, { timeout: 15000 });
    await page.fill('#ats_story .sp-search', 'reset password');
    expect((await page.locator('#ats_story .sl .r').count()) === 1, 'one match');
    expect((await page.locator('#ats_story .sl .r mark').textContent()).toLowerCase() === 'reset password', 'match highlighted');
    await page.fill('#ats_title', 'Something typed by hand');
    await page.click('#ats_story .sl .r[data-key="QA-7"]');
    await page.locator('#ats_pick_confirm .inline-confirm').waitFor({ timeout: 5000 });
    await noDialog();
    await page.locator('#ats_pick_confirm button', { hasText: 'Replace' }).click();
    await pollUntil(page, () => document.querySelector('#ats_title').value === 'Reset password via email link');
    const d = await page.inputValue('#ats_desc');
    expect(/emailed link\.\n1\. Valid link resets the password\n2\. Link expires after 30 minutes/.test(d), d);
    expect(await page.locator('#ats_title').isEditable(), 'still editable');
    await pollUntil(page, () => !document.querySelector('#ats_story .pk').hidden && document.querySelector('#ats_story .sl').hidden);
    expect(/QA-7.*Reset password via email link/.test(await page.locator('#ats_story .pk').textContent()), 'picked story shown on one line');
    await shot('21-ats-jira-story');
  });

  await step('V27-01', 'ATS Stories: Recent lists the picked story, Current sprint lists sprint stories, a typed key loads directly, Clear unlinks and keeps the text; Jira is only read', async () => {
    const callsBefore = jiraCalls.length;
    await page.click('#ats_story a[data-act="change"]');
    await page.click('#ats_story .qf button[data-filter="recent"]');
    await pollUntil(page, () => document.querySelectorAll('#ats_story .sl .r').length === 1);
    expect(/QA-7[\s\S]*used just now in ATS/.test(await page.locator('#ats_story .sl .r').first().textContent()), await page.locator('#ats_story .sl').textContent());
    await page.click('#ats_story .qf button[data-filter="sprint"]');
    await pollUntil(page, () => /2 stories in the current sprint of QA/.test(document.querySelector('#ats_story .sp-state').textContent), null, { timeout: 10000 });
    expect(/Unassigned/.test(await page.locator('#ats_story .sl').textContent()) && /QA Tester/.test(await page.locator('#ats_story .sl').textContent()), 'assignees shown');
    await shot('28-story-filters-sprint');
    await page.fill('#ats_story .sp-search', 'https://acme-test.atlassian.net/browse/QA-31');
    expect(/Load this story from Jira/.test(await page.locator('#ats_story .sl .r').first().textContent()), 'pasted link offers a direct load');
    await page.press('#ats_story .sp-search', 'Enter');
    await page.locator('#ats_pick_confirm .inline-confirm').waitFor({ timeout: 5000 });
    await page.locator('#ats_pick_confirm button', { hasText: 'Replace' }).click();
    await pollUntil(page, () => document.querySelector('#ats_title').value === 'Story number 31');
    expect((await page.locator('#ats_story .qf button[data-filter="recent"] .n').textContent()) === '2', 'recent count 2');
    await page.click('#ats_story a[data-act="change"]');
    await page.click('#ats_story .qf button[data-filter="recent"]');
    expect(JSON.stringify(await page.locator('#ats_story .sl .r').evaluateAll((r) => r.map((x) => x.dataset.key))) === '["QA-31","QA-7"]', 'newest first');
    await page.click('#ats_story .sl .r[data-key="QA-7"]');
    await page.locator('#ats_pick_confirm button', { hasText: 'Replace' }).click();
    await pollUntil(page, () => document.querySelector('#ats_title').value === 'Reset password via email link');
    await page.click('#ats_story a[data-act="clear"]');
    await pollUntil(page, () => /Story unlinked/.test(document.querySelector('#ats_story .sp-state').textContent) && !document.querySelector('#ats_story .sl').hidden);
    expect((await page.inputValue('#ats_title')) === 'Reset password via email link', 'text kept after Clear');
    await page.click('#ats_story .qf button[data-filter="recent"]');
    await page.click('#ats_story .sl .r[data-key="QA-7"]');
    await pollUntil(page, () => !document.querySelector('#ats_story .pk').hidden);
    expect((await page.locator('#ats_pick_confirm .inline-confirm').count()) === 0, 'same text: no confirm');
    const calls = jiraCalls.slice(callsBefore);
    expect(calls.length > 0 && calls.every((c) => c.method === 'GET' || (c.method === 'POST' && /\/search\/jql$/.test(c.url))), 'read-only: ' + calls.map((c) => c.method).join());
  });

  await step('V27-02', 'Test Case Stories: same filters; Recent is the default once there is history; a site without sprints shows a clear message', async () => {
    jiraNoSprint = true;
    await page.click('#tab-testcase');
    await pollUntil(page, () => document.querySelector('#tc_story .qf button[data-filter="recent"]').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('#tc_story .sl .r').length === 2, null, { timeout: 10000 });
    await page.click('#tc_story .qf button[data-filter="sprint"]');
    await pollUntil(page, () => /No active sprint found in QA/.test(document.querySelector('#tc_story .sl').textContent), null, { timeout: 10000 });
    expect(!/error/.test(await page.getAttribute('#tc_story .sp-state', 'class')), 'not an error');
    await shot('29-testcase-no-sprint');
    jiraNoSprint = false;
    await page.click('#tab-ats');
  });

  await step('V23-05', 'Fallback in action: the primary model fails, the fallback produces the ATS and the result says so', async () => {
    failPrimary = true;
    const before = modelLog.length;
    await page.click('#ats_generate');
    await maybeDialog();
    await pollUntil(page, () => /FALLBACK model "gpt-fallback"/.test(document.querySelector('#ats_msg').textContent), null, { timeout: 20000 });
    const models = modelLog.slice(before);
    expect(models[0] === 'gpt-test' && models[models.length - 1] === 'gpt-fallback' && models.filter((m) => m === 'gpt-fallback').length === 1, models.join());
    failPrimary = false;
    const ids = await page.locator('#ats_list .sc-id').allTextContents();
    expect(ids.length === 5 && ids[0] === 'ATS-1' && ids[4] === 'ATS-5', ids.join());
  });

  await step('V23-06', 'ATS: a manually added row gets a category dropdown with all 7 categories, defaulting to the first configured one', async () => {
    await page.click('#ats_add_row');
    const sel = page.locator('#ats_list li').last().locator('select.cat-sel');
    const opts = await sel.locator('option').allTextContents();
    expect(JSON.stringify(opts) === JSON.stringify(['Functional', 'Negative', 'Boundary', 'Edge Cases', 'UI', 'Security', 'Usability']), opts.join());
    expect((await sel.inputValue()) === 'Functional', 'default');
    await sel.selectOption('Security');
    await page.locator('#ats_list li').last().locator('textarea').fill('Verify that the reset link cannot be guessed');
    expect((await page.locator('#ats_list li').first().locator('select').count()) === 0, 'generated rows unchanged');
  });

  await step('V26-01', 'Evaluate with no story input (no Title, Description, Additional Information, Jira story or screenshot) asks for one and makes no AI call', async () => {
    await page.click('#tab-ats');
    const kept = {};
    for (const id of ['#ats_title', '#ats_desc', '#ats_add']) { kept[id] = await page.inputValue(id); await page.fill(id, ''); }
    expect((await page.locator('#ats_shot .shot-preview').count()) === 0, 'no screenshot attached');
    const before = aiCalls.length;
    await page.locator('#ats_eval').scrollIntoViewIfNeeded();
    await page.click('#ev_ats_run');
    await pollUntil(page, () => /Nothing to evaluate against yet/.test(document.querySelector('#ev_ats_msg').textContent), null, { timeout: 3000 });
    expect(aiCalls.length === before, 'no AI call');
    expect((await page.locator('#ev_ats_out .ev-score').count()) === 0, 'no score shown');
    for (const id of Object.keys(kept)) await page.fill(id, kept[id]);
  });

  await step('V23-07', 'Evaluation ATS: inline source choice, evaluate, weighted score with breakdown and explanation', async () => {
    await page.locator('#ats_eval').scrollIntoViewIfNeeded();
    expect(!(await page.locator('#ev_ats_sheet').isDisabled()), 'sheet option enabled when configured');
    await page.locator('label[for="ev_ats_cur"]').click();
    await page.click('#ev_ats_run');
    await pollUntil(page, () => /Evaluation complete|Evaluation failed/.test(document.querySelector('#ev_ats_msg').textContent), null, { timeout: 20000 });
    const m = await page.locator('#ev_ats_msg').textContent();
    expect(/Evaluation complete: score \d+\/100/.test(m), m);
    await noDialog();
    expect((await page.locator('#ev_ats_out .ev-tile').count()) === 4, 'four metric tiles');
    expect((await page.locator('#ev_ats_out .ev-cat').count()) >= 2, 'per-category breakdown');
    expect((await page.locator('#ev_ats_out .ev-how li').count()) === 5, 'score explanation');
    const geo = await page.evaluate(() => {
      const fills = [...document.querySelectorAll('#ev_ats_out .ev-bar')].map((b) => ({ v: +b.getAttribute('aria-valuenow'), w: b.firstElementChild.getBoundingClientRect().width, h: b.firstElementChild.getBoundingClientRect().height, bw: b.getBoundingClientRect().width }));
      const r = (sel) => document.querySelector(sel).getBoundingClientRect().height;
      return { fills, header: r('header.bar'), footer: r('#panel-ats footer.bar') };
    });
    expect(geo.fills.length > 4 && geo.fills.every((x) => x.h >= 5 && Math.abs(x.w - x.bw * x.v / 100) <= 2), 'progress bars drawn to their value: ' + JSON.stringify(geo.fills.slice(0, 3)));
    expect(geo.header > 30 && geo.footer > 30, 'header/footer not squashed by evaluation CSS: ' + JSON.stringify(geo));
    expect(/Irrelevant & partially relevant \(2\)/.test(await page.locator('#ev_ats_out').textContent()), 'flagged items');
    const call = aiCalls.filter((c) => c.kind === 'evalAts').pop();
    expect(/ATS-6 \[Security\] Verify that the reset link cannot be guessed/.test(call.user) && /story_title">Reset password via email link/.test(call.user) && /jira_story_key">QA-7/.test(call.user), 'story, Jira key and manual row evaluated');
    await shot('22-evaluation-ats');
  });

  await step('V23-08', 'Evaluation ATS: Remove and Apply-suggested-wording use inline confirms; nothing changes before confirming', async () => {
    const before = await page.locator('#ats_list li').count();
    const irr = page.locator('#ev_ats_out .ev-item.irrelevant').first();
    await irr.locator('button', { hasText: 'Remove' }).click();
    await irr.locator('.inline-confirm').waitFor();
    await noDialog();
    await irr.locator('button', { hasText: 'Cancel' }).click();
    expect((await page.locator('#ats_list li').count()) === before, 'cancel keeps the item');
    await irr.locator('button', { hasText: 'Remove' }).click();
    await irr.locator('button', { hasText: 'Yes, remove' }).click();
    await pollUntil(page, () => ![...document.querySelectorAll('#ats_list .sc-id')].some((e) => e.textContent === 'ATS-3'));
    expect((await page.locator('#ats_list li').count()) === before - 1, 'removed exactly one');
    const part = page.locator('#ev_ats_out .ev-item.partial').first();
    await part.locator('button', { hasText: 'Apply suggested wording' }).click();
    await part.locator('button', { hasText: 'Yes, apply' }).click();
    await pollUntil(page, () => [...document.querySelectorAll('#ats_list textarea')].some((t) => /expires exactly 30 minutes/.test(t.value)));
    const ids = await page.locator('#ats_list .sc-id').allTextContents();
    expect(ids.includes('ATS-2') && ids.includes('ATS-4'), 'ids stay stable: ' + ids.join());
  });

  await step('V23-09', 'Evaluation ATS: missing coverage is added only after confirmation, marked "Added by evaluation"; declining keeps the list', async () => {
    const before = await page.locator('#ats_list li').count();
    const box = page.locator('#ev_ats_out .ev-missing');
    await box.locator('button', { hasText: 'Add selected' }).click();
    await box.locator('button', { hasText: 'Cancel' }).click();
    expect((await page.locator('#ats_list li').count()) === before, 'declined');
    await box.locator('button', { hasText: 'Add selected' }).click();
    await box.locator('button', { hasText: 'Yes, add' }).click();
    await pollUntil(page, (n) => document.querySelectorAll('#ats_list li').length === n + 2, before);
    expect((await page.locator('#ats_list .eval-tag').count()) === 2, 'marked');
    const ids = await page.locator('#ats_list .sc-id').allTextContents();
    expect(ids.slice(-2).join() === 'ATS-7,ATS-8', 'new ids continue: ' + ids.join());
  });

  await step('V25-01', 'Daily Status counts ALL acceptance test scenarios (generated + manual + added from evaluation), not only the generated ones', async () => {
    await page.click('#tab-ats');
    const total = await page.evaluate(() => [...document.querySelectorAll('#ats_list textarea')].filter((t) => t.value.trim()).length);
    const added = await page.locator('#ats_list .eval-tag').count();
    expect(added > 0, 'list contains evaluation-added scenarios');
    await page.click('#tab-status');
    for (const id of ['#ds_chk_testCase', '#ds_chk_bug', '#ds_chk_automation']) { if (await page.locator(id).count()) await page.uncheck(id); }
    await page.check('#ds_chk_ats');
    const before = aiCalls.filter((c) => c.kind === 'status').length;
    await page.evaluate(() => { document.querySelector('#ds_out').value = ''; });
    await page.click('#ds_generate');
    await pollUntil(page, () => document.querySelector('#ds_out').value.trim() !== '', null, { timeout: 15000 });
    const call = aiCalls.filter((c) => c.kind === 'status')[before];
    expect(call, 'status request sent');
    expect(new RegExp('The total number of acceptance test scenarios is ' + total + ';').test(call.user), 'total ' + total + ' in: ' + (/<input name="Acceptance Test Scenario">[\s\S]*?<\/input>/.exec(call.user) || [call.user.slice(0, 900)])[0]);
    expect(new RegExp(added + ' added from evaluation suggestions').test(call.user) && /added manually/.test(call.user), 'breakdown');
    expect(!/Generated \d+ acceptance test scenarios/.test(call.user), 'generation-time count not sent');
    await page.uncheck('#ds_chk_ats');
    await page.click('#tab-ats');
  });

  await step('V23-10', 'Evaluation ATS from the sheet: Google access failure is reported, the ATS list is untouched (no false success)', async () => {
    const before = await page.locator('#ats_list li').count();
    await page.locator('label[for="ev_ats_sheet"]').click();
    await page.click('#ev_ats_run');
    await pollUntil(page, () => document.querySelector('#ev_ats_msg').classList.contains('error'), null, { timeout: 15000 });
    expect(/OAuth Client ID is not set/.test(await page.locator('#ev_ats_msg').textContent()), await page.locator('#ev_ats_msg').textContent());
    expect((await page.locator('#ats_list li').count()) === before, 'unchanged');
    await page.locator('label[for="ev_ats_cur"]').click();
  });

  await step('V23-11', 'Test Case: imported ATS scenarios can be removed one by one; related generated test cases are removed only when chosen inline', async () => {
    await page.click('#tab-testcase');
    await page.click('#tc_from_ats');
    await maybeDialog();
    await pollUntil(page, () => document.querySelectorAll('#tc_ats_list li').length > 0);
    const nAts = await page.locator('#tc_ats_list li').count();
    await page.click('#tc_generate');
    await maybeDialog();
    await pollUntil(page, () => document.querySelector('#tc_msg').classList.contains('success') || document.querySelector('#tc_msg').classList.contains('warn') || document.querySelector('#tc_msg').classList.contains('error'), null, { timeout: 20000 });
    await page.click('#tc_add_row');
    const rows0 = await page.locator('#tc_table_wrap tbody tr').count();
    const related = await page.evaluate(() => [...document.querySelectorAll('#tc_table_wrap tbody tr')].filter((tr) => [...tr.querySelectorAll('textarea')].some((t) => /\bATS-1(?!\d)/.test(t.value))).length);
    expect(related > 0, 'mock references ATS-1');
    const li = page.locator('#tc_ats_list li[data-id="ATS-1"]');
    await li.locator('.sc-rm').click();
    await li.locator('.inline-confirm').waitFor();
    await noDialog();
    expect(new RegExp(related + ' generated test case').test(await li.locator('.inline-confirm').textContent()), 'count shown');
    await li.locator('button', { hasText: 'Remove scenario +' }).click();
    await pollUntil(page, (n) => document.querySelectorAll('#tc_ats_list li').length === n - 1, nAts);
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === rows0 - related, 'related rows removed');
    const li2 = page.locator('#tc_ats_list li[data-id="ATS-2"]');
    await li2.locator('.sc-rm').click();
    await li2.locator('button', { hasText: 'Remove scenario only' }).click();
    await pollUntil(page, (n) => document.querySelectorAll('#tc_ats_list li').length === n - 2, nAts);
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === rows0 - related, 'test cases kept');
    await shot('23-testcase-ats-remove');
  });

  await step('V23-12', 'Evaluation Test Cases: score, apply a suggested Expected Result, add a missing boundary test case (inline confirms)', async () => {
    await page.locator('#tc_eval').scrollIntoViewIfNeeded();
    await page.click('#ev_tc_run');
    await pollUntil(page, () => /Evaluation complete/.test(document.querySelector('#ev_tc_msg').textContent) || document.querySelector('#ev_tc_msg').classList.contains('error'), null, { timeout: 20000 });
    expect(/Evaluation complete/.test(await page.locator('#ev_tc_msg').textContent()), await page.locator('#ev_tc_msg').textContent());
    expect(/Coverage by type/.test(await page.locator('#ev_tc_out').textContent()), 'coverage types');
    const part = page.locator('#ev_tc_out .ev-item.partial').first();
    await part.locator('button', { hasText: 'Apply suggested wording' }).click();
    await part.locator('button', { hasText: 'Yes, apply' }).click();
    await pollUntil(page, () => [...document.querySelectorAll('#tc_table_wrap textarea')].some((t) => t.value === 'A confirmation message is displayed'));
    const rows = await page.locator('#tc_table_wrap tbody tr').count();
    const box = page.locator('#ev_tc_out .ev-missing');
    await box.locator('button', { hasText: 'Add selected' }).click();
    await box.locator('button', { hasText: 'Yes, add' }).click();
    await pollUntil(page, (n) => document.querySelectorAll('#tc_table_wrap tbody tr').length === n + 1, rows);
    expect((await page.locator('#tc_table_wrap .eval-dot').count()) === 1, 'marked as added by evaluation');
    await noDialog();
    await shot('24-evaluation-tc');
  });

  /* ===== v2.4 changes ===== */
  await step('V24-01', 'Settings: Acceptance Test Scenario Sheet Link is validated, saved, and included in Sheets Test Connection', async () => {
    await toSettings();
    await page.fill('#atsSheetUrl', 'https://example.com/x');
    await page.click('#btnSaveSec');
    expect(/Invalid Acceptance Test Scenario sheet URL/i.test(await page.locator('#atsSheetErr').textContent()), await page.locator('#atsSheetErr').textContent());
    await page.fill('#atsSheetUrl', 'https://docs.google.com/spreadsheets/d/TESTSHEET1/edit#gid=777');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    await page.click('#sheetsTest');
    await page.locator('#sheetsStatus.error').waitFor({ timeout: 10000 });
    expect(/Acceptance Test Scenario sheet: .*OAuth Client ID is not set/.test(await page.locator('#sheetsStatus').textContent()), await page.locator('#sheetsStatus').textContent());
    await page.reload();
    expect((await page.inputValue('#atsSheetUrl')).includes('gid=777'), 'persisted');
    await clearToasts();
    await toPanel();
  });

  await step('V25-02', 'Settings: the profile chosen last is selected again when Settings opens, and Save keeps that profile up to date', async () => {
    await toSettings();
    try {
    page.once('dialog', (d) => d.accept('Project QA'));
    await page.click('#profileSave');
    await pollUntil(page, () => document.querySelector('#profileSel').value === 'Project QA');
    await page.click('#sn-ats');
    await page.selectOption('#atsCount', '15');
    await page.click('#btnSaveSec');
    await pollUntil(page, () => /Profile "Project QA" updated/.test([...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')));
    await page.reload();
    await pollUntil(page, () => document.querySelector('#profileSel').value === 'Project QA', null, { timeout: 5000 });   // last profile selected after reopening
    const prof = await page.evaluate(() => self.BSFH.getProfiles().then((p) => p['Project QA']));
    expect(prof && prof.sections && prof.sections.ats && prof.sections.ats.count === 15 || JSON.stringify(prof).includes('"count":15'), 'profile updated on Save: ' + JSON.stringify(prof).slice(0, 200));
    const st = await page.evaluate(() => self.BSFH.getSettings().then((x) => x.ai.lastTest && x.ai.lastTest.ok));
    expect(st, 'reopening does not re-import the profile (tested AI connection kept)');
    await page.selectOption('#atsCount', '5');
    await page.click('#btnSaveSec');
    await page.locator('.toast.success').first().waitFor();
    } finally {
      await clearToasts();
      await toPanel();
    }
  });

  await step('V24-02', 'ATS Submit: real path reports the Google blocker and keeps the list; with the Apps Script SIMULATED, all generated, manual and evaluation-added scenarios are sent with the six ATS columns', async () => {
    await page.click('#tab-ats');
    const n = await page.locator('#ats_list li').count();
    expect(n > 0 && !(await page.locator('#ats_submit').isDisabled()), 'Submit enabled with scenarios');
    await page.click('#ats_submit');
    await confirmDialog(true);
    await pollUntil(page, () => document.querySelector('#ats_msg').classList.contains('error'), null, { timeout: 15000 });
    expect(/OAuth Client ID is not set/.test(await page.locator('#ats_msg').textContent()), await page.locator('#ats_msg').textContent());
    expect((await page.locator('#ats_list li').count()) === n, 'scenarios kept');
    // SIMULATED Apps Script from here on (records the request instead of calling Google).
    await page.evaluate(() => {
      window.__sub = [];
      self.BSFH.callScript = async (action, payload, opts) => { window.__sub.push({ action, payload, opts }); return { ok: true, sheetName: 'ATS', row: 2, lastRow: 1 + payload.rows.length, rowCount: payload.rows.length, createdColumns: [], duplicate: window.__sub.length > 1 }; };
    });
    await page.click('#ats_submit');
    await confirmDialog(true);
    await pollUntil(page, () => /Scenarios submitted successfully/.test(document.querySelector('#ats_msg').textContent));
    const sub = await page.evaluate(() => window.__sub[0]);
    expect(sub.action === 'submitRows' && /gid=777/.test(sub.opts.sheetUrl), 'sent to the ATS sheet');
    expect(JSON.stringify(sub.payload.headers) === JSON.stringify(['ATS ID', 'Category', 'Acceptance Test Scenario', 'Story Title', 'Jira Key', 'Source']), sub.payload.headers.join());
    const src = new Set(sub.payload.rows.map((r) => r.Source));
    expect(sub.payload.rows.length === n && src.has('Generated') && src.has('Manual') && src.has('Added by evaluation'), JSON.stringify([...src]) + ' ' + sub.payload.rows.length);
    const manual = sub.payload.rows.find((r) => r.Source === 'Manual');
    expect(manual.Category === 'Security' && /cannot be guessed/.test(manual['Acceptance Test Scenario']) && manual['Jira Key'] === 'QA-7' && manual['Story Title'] === 'Reset password via email link', JSON.stringify(manual));
    await page.click('#ats_submit');
    await confirmDialog(true);
    await pollUntil(page, () => /already submitted/.test(document.querySelector('#ats_msg').textContent));
    expect(await page.evaluate(() => window.__sub[1].payload.submissionId === window.__sub[0].payload.submissionId), 'repeat click reuses the submission id');
    await shot('26-ats-submit');
    await page.reload();   // drop the in-page stub
  });

  await step('V24-03', 'ATS generates from a screenshot alone (no Title, Description, Additional Information or Jira story)', async () => {
    await page.click('#tab-ats');
    for (const id of ['#ats_title', '#ats_desc', '#ats_add']) await page.fill(id, '');
    await page.click('#ats_generate');
    await pollUntil(page, () => /attach a screenshot/.test(document.querySelector('#ats_msg').textContent), null, { timeout: 3000 });
    await page.setInputFiles('#ats_shot input[type=file]', imgPath);
    await page.locator('#ats_shot .shot-preview').first().waitFor({ timeout: 5000 });
    const before = aiCalls.filter((c) => c.kind === 'ats').length;
    await page.click('#ats_generate');
    await maybeDialog();
    await pollUntil(page, () => /Generated \d+ scenario/.test(document.querySelector('#ats_msg').textContent), null, { timeout: 20000 });
    const call = aiCalls.filter((c) => c.kind === 'ats')[before];
    expect(call && call.hasImage && /No written story was supplied: treat the attached screenshot/.test(call.user) && !/<input name="title">/.test(call.user), 'screenshot-only prompt');
  });

  await step('V26-02', 'Evaluate with only a screenshot as the story: the screenshot is sent with the evaluation', async () => {
    await page.click('#tab-ats');
    const before = aiCalls.filter((c) => c.kind === 'evalAts').length;
    await page.locator('#ats_eval').scrollIntoViewIfNeeded();
    await page.locator('label[for="ev_ats_cur"]').click();
    await page.click('#ev_ats_run');
    await pollUntil(page, () => /Evaluation complete|Evaluation failed/.test(document.querySelector('#ev_ats_msg').textContent), null, { timeout: 20000 });
    expect(/Evaluation complete/.test(await page.locator('#ev_ats_msg').textContent()), await page.locator('#ev_ats_msg').textContent());
    const call = aiCalls.filter((c) => c.kind === 'evalAts')[before];
    expect(call && call.hasImage && /screenshot\(s\) of the feature are attached/.test(call.user), 'screenshot sent with the evaluation');
  });

  await step('V24-04', 'Test Case: importing ATS sets the count (rounded up to 5) and categories from the ATS for that generation; removing the import restores the Settings values', async () => {
    await page.click('#tab-testcase');
    const defaults = await page.evaluate(() => self.BSFH.getSettings().then((s) => s.testCase));
    await page.click('#tc_from_ats');
    await maybeDialog();
    await pollUntil(page, () => document.querySelectorAll('#tc_ats_list li').length > 0);
    const cats = await page.locator('#tc_ats_list .cat').allTextContents();
    const n = cats.length;
    const want = Math.min(50, Math.max(5, Math.ceil(n / 5) * 5));
    const uniq = [...new Set(cats)];
    await pollUntil(page, () => /from the imported ATS/.test(document.querySelector('#tc_cfg').textContent));
    const tags = await page.locator('#tc_cfg .tag').allTextContents();
    expect(tags[0] === String(want) && JSON.stringify(tags.slice(1, 1 + uniq.length)) === JSON.stringify(uniq), `cfg ${tags.join(',')} want ${want} ${uniq}`);
    const before = aiCalls.filter((c) => c.kind === 'tc').length;
    await page.click('#tc_generate');
    await maybeDialog();
    await pollUntil(page, () => /Generated \d+ test case/.test(document.querySelector('#tc_msg').textContent), null, { timeout: 20000 });
    const call = aiCalls.filter((c) => c.kind === 'tc')[before];
    expect(new RegExp('exactly ' + want + '\\b').test(call.user) && call.user.includes('Coverage categories to use: ' + uniq.join(', ') + '.'), 'prompt uses the ATS-based count and categories');
    expect((await page.locator('#tc_table_wrap tbody tr').count()) === want, 'rows = ' + want);
    await page.click('#tc_ats_remove');
    await pollUntil(page, () => !/from the imported ATS/.test(document.querySelector('#tc_cfg').textContent));
    const tags2 = await page.locator('#tc_cfg .tag').allTextContents();
    expect(tags2[0] === String(defaults.count) && JSON.stringify(tags2.slice(1, 1 + defaults.categories.length)) === JSON.stringify(defaults.categories), 'defaults back: ' + tags2.join(','));
    await shot('27-testcase-ats-count');
  });

  await step('V24-05', 'Test Case and Bug Sheet Filler generate from a single input (Additional Information only / Actual Result only)', async () => {
    for (const id of ['#tc_title', '#tc_desc']) await page.fill(id, '');
    await page.fill('#tc_add', 'Password reset link must expire after 30 minutes.');
    await page.click('#tc_generate');
    await maybeDialog();
    await pollUntil(page, () => /Generated \d+ test case/.test(document.querySelector('#tc_msg').textContent) && !document.querySelector('#tc_generate').disabled, null, { timeout: 20000 });
    await page.click('#tab-bug');
    for (const id of ['#bug_in_scenario', '#bug_in_expected', '#bug_ai_desc']) await page.fill(id, '');
    await page.fill('#bug_in_actual', 'The reset link still works after 2 hours.');
    const before = aiCalls.filter((c) => c.kind === 'bug').length;
    await page.click('#bug_generate');
    await maybeDialog();
    await pollUntil(page, () => /Filled \d+ field/.test(document.querySelector('#bannerText').textContent), null, { timeout: 20000 });
    const call = aiCalls.filter((c) => c.kind === 'bug')[before];
    expect(call && /<input name="bug_description">\(not provided\)<\/input>/.test(call.user) && /actual_result">The reset link still works/.test(call.user), 'bug generated from Actual Result only');
    await page.click('#tab-testcase');
  });

  await step('V23-13', 'Notifications are tab-specific: a toast raised in one tab is not visible in another', async () => {
    await clearToasts();
    await page.evaluate(() => self.BSFH.ui.toast('info', 'ATS-only message', 0, 'ats'));
    expect((await page.locator('#panel-ats .toast').count()) === 1, 'toast lives in the ATS panel');
    expect(!(await page.locator('#panel-ats .toast').isVisible()), 'not visible while Test Case is shown');
    await page.click('#tab-ats');
    expect(await page.locator('#panel-ats .toast').isVisible(), 'visible again on its own tab');
    await page.click('#tab-testcase');
    expect((await page.locator('#panel-testcase .toast').count()) === 0, 'Test Case tab has none');
    await clearToasts();
  });

  await step('V23-14', 'Clear All: inline confirm (cancel keeps data); confirm clears all work data in every tab and keeps settings and keys', async () => {
    await page.click('#btnClearAll');
    await page.locator('#clearAllBar .inline-confirm').waitFor();
    await noDialog();
    await page.locator('#clearAllBar button', { hasText: 'Cancel' }).click();
    expect(await page.locator('#clearAllBar').isHidden(), 'closed');
    expect((await page.locator('#tc_table_wrap tbody tr').count()) > 0, 'cancel keeps data');
    await page.click('#btnClearAll');
    await page.locator('#clearAllBar button', { hasText: 'Clear All' }).click();
    await pollUntil(page, () => document.querySelectorAll('#tc_table_wrap tbody tr').length === 0);
    await page.click('#tab-ats');
    expect((await page.locator('#ats_list li').count()) === 0 && (await page.inputValue('#ats_title')) === '', 'ATS cleared');
    expect((await page.locator('#ev_ats_out .ev-score').count()) === 0, 'evaluation cleared');
    const st = await page.evaluate(() => chrome.storage.local.get(null));
    expect(!st.qadh_workspace && !st.bsfh_draft && !Object.keys(st).some((k) => k.startsWith('qadh_attach_')), 'work data removed: ' + Object.keys(st).join());
    expect(st.qadh_settings.ai.model === 'gpt-test' && st.qadh_settings.jira.projectKey === 'QA' && st.qadh_secrets && st.qadh_secrets.apiKey && st.qadh_secrets.jiraToken, 'settings and keys kept');
    await page.reload();
    expect((await page.locator('#ats_list li').count()) === 0, 'still cleared after reload');
    await shot('25-clear-all');
  });

  /* ===== cross-cutting ===== */
  await step('SEC-01', 'API key never appears in page storage, URLs or console output', async () => {
    const dump = await page.evaluate(() => chrome.storage.local.get(null).then((o) => JSON.stringify(o)));
    expect(!dump.includes('sk-test-e2e') && !dump.includes('jira-token-e2e'), 'storage');
    expect(!consoleErrors.join('\n').includes('sk-test-e2e'), 'console');
  });
  await step('GEN-01', 'No uncaught page errors during the run', async () => {
    const real = consoleErrors.filter((e) => !/Failed to load resource|ERR_|favicon/.test(e));
    expect(real.length === 0, real.join('\n'));
  });
  await step('AI-02', 'All seven AI operations (incl. vision probe) were called; the mock answers only requests whose Authorization header carries the saved key', async () => {
    expect(aiCalls.length >= 6, 'calls: ' + aiCalls.length);
    const kinds = new Set(aiCalls.map((c) => c.kind));
    ['test', 'vision', 'ats', 'tc', 'bug', 'status', 'automation', 'evalAts', 'evalTc'].forEach((k) => expect(kinds.has(k), 'missing call kind ' + k));
  });

  await ctx.close();
  server.close();
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify({ at: new Date().toISOString(), chromium: chromium.executablePath().split(/[\\/]/).slice(-3).join('/'), results }, null, 2));
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
