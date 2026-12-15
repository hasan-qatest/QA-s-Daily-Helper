// v2.3 unit tests: fallback model, secrets, Jira service, evaluation engine, sheet parsing,
// common locator file rules and GUIDE.html safety.
// All network calls are MOCKED (global.fetch / callScript stubs): these tests prove the extension's
// logic, not that real Jira / AI / Google accounts work (see QA-TEST-REPORT.md for the real-account checklist).
const test = require('node:test');
const assert = require('node:assert');
const { load, installChromeMock } = require('./helpers');

const storage = installChromeMock();
const B = load('scripts/config.js', 'scripts/shared.js', 'scripts/core/store.js', 'scripts/ai/providers.js', 'scripts/ai/aiService.js',
  'scripts/ai/prompts.js', 'scripts/services/jira.js', 'scripts/services/evaluation.js', 'scripts/services/zip.js',
  'scripts/automation/templates.js', 'scripts/automation/templates-extra.js', 'scripts/automation/restassured.js',
  'scripts/automation/locators.js', 'scripts/automation/guide.js', 'scripts/automation/validator.js');

let memKey;
B.encryptSecret = async (plain) => {
  memKey = memKey || await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, memKey, new TextEncoder().encode(plain));
  return { iv: Array.from(iv), ct: Array.from(new Uint8Array(ct)) };
};
B.decryptSecret = async (o) => new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(o.iv) }, memKey, new Uint8Array(o.ct)));
B.fingerprint = async (t) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('base64').slice(0, 16);
const reset = () => Object.keys(storage).forEach((k) => delete storage[k]);
const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }), { status: 200 });

async function setupAi(fallbackModel, testFallback) {
  reset();
  const key = 'sk-good-12345678';
  await B.saveApiKey(key);
  const ai = { provider: 'openai', baseUrl: '', model: 'primary-model', fallbackModel };
  const fp = await B.aiConfigFingerprint(ai, key);
  const ffp = await B.aiConfigFingerprint(Object.assign({}, ai, { model: fallbackModel }), key);
  await B.saveSection('ai', Object.assign({}, ai, {
    lastTest: { ok: true, fp, vision: true },
    fallbackTest: testFallback ? { ok: true, fp: ffp, vision: true } : null
  }));
}

/* ---------------- settings + secrets ---------------- */
test('settings: new Jira / evaluation sections have safe defaults and are normalised', async () => {
  reset();
  const s = await B.getSettings();
  assert.deepStrictEqual(s.jira, { siteUrl: '', email: '', projectKey: '', projectName: '', lastTest: null });
  assert.deepStrictEqual(s.evaluation, { atsSheetUrl: '', tcSheetUrl: '', atsTest: null, tcTest: null });
  assert.strictEqual(s.ai.fallbackModel, '');
  await B.saveSection('jira', { siteUrl: 'https://acme.atlassian.net///', email: 'qa@example.com', projectKey: 'QA' });
  assert.strictEqual((await B.getSettings()).jira.siteUrl, 'https://acme.atlassian.net');
});

test('secrets: AI key and Jira token are stored separately, encrypted, and cleared independently', async () => {
  reset();
  await B.saveApiKey('sk-ai-key-123456');
  await B.saveSecret('jiraToken', 'jira-token-abcdef');
  const raw = JSON.stringify(storage);
  assert.ok(!raw.includes('sk-ai-key-123456') && !raw.includes('jira-token-abcdef'), 'no plain-text secrets in storage');
  assert.strictEqual(await B.getApiKey(), 'sk-ai-key-123456');
  assert.strictEqual(await B.getSecret('jiraToken'), 'jira-token-abcdef');
  await B.clearSection('jira');
  assert.strictEqual(await B.getSecret('jiraToken'), '');
  assert.strictEqual(await B.getApiKey(), 'sk-ai-key-123456', 'clearing Jira keeps the AI key');
  await B.clearSection('ai');
  assert.strictEqual(await B.hasApiKey(), false);
});

test('export never contains secrets or test results (lastTest / fallbackTest / atsTest / tcTest)', async () => {
  reset();
  await B.saveSecret('jiraToken', 'tok-xyz-123');
  await B.saveSection('ai', { provider: 'openai', model: 'a', fallbackModel: 'b', lastTest: { ok: true }, fallbackTest: { ok: true } });
  await B.saveSection('evaluation', { atsSheetUrl: 'x', atsTest: { state: 'ok' } });
  const exp = JSON.stringify(await B.exportSettings());
  assert.ok(!/lastTest|fallbackTest|atsTest|tcTest|tok-xyz/.test(exp), exp);
  assert.ok(exp.includes('"fallbackModel":"b"'));
});

/* ---------------- fallback model ---------------- */
test('fallback: primary success -> only the primary model is called, output says primary', async () => {
  await setupAi('fallback-model', true);
  const models = [];
  const real = global.fetch;
  global.fetch = async (url, init) => { models.push(JSON.parse(init.body).model); return ok('{"a":1}'); };
  try {
    let meta;
    const j = await B.ai.generateJson({ system: 's', user: 'u', onModel: (m) => { meta = m; } });
    assert.deepStrictEqual(j, { a: 1 });
    assert.deepStrictEqual(models, ['primary-model'], 'fallback never called unnecessarily');
    assert.strictEqual(meta.role, 'primary');
    assert.match(B.modelNote(meta), /primary model "primary-model"/);
  } finally { global.fetch = real; }
});

test('fallback: ANY primary error (auth) -> fallback runs once, output names the fallback and the primary error', async () => {
  await setupAi('fallback-model', true);
  const models = [];
  const real = global.fetch;
  global.fetch = async (url, init) => {
    const m = JSON.parse(init.body).model;
    models.push(m);
    if (m === 'primary-model') return new Response(JSON.stringify({ error: { message: 'Incorrect API key', code: 'invalid_api_key' } }), { status: 401 });
    return ok('{"b":2}');
  };
  try {
    let meta;
    const j = await B.ai.generateJson({ system: 's', user: 'u', onModel: (m) => { meta = m; } });
    assert.deepStrictEqual(j, { b: 2 });
    assert.deepStrictEqual(models, ['primary-model', 'fallback-model']);
    assert.strictEqual(meta.role, 'fallback');
    assert.match(B.modelNote(meta), /FALLBACK model "fallback-model" because the primary model failed/);
  } finally { global.fetch = real; }
});

test('fallback: both fail -> one error that shows BOTH sources', async () => {
  await setupAi('fallback-model', true);
  const real = global.fetch;
  global.fetch = async (url, init) => {
    const m = JSON.parse(init.body).model;
    return m === 'primary-model'
      ? new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 })
      : new Response(JSON.stringify({ error: { message: 'The model does not exist' } }), { status: 404 });
  };
  try {
    await assert.rejects(B.ai.generateJson({ system: 's', user: 'u' }), (e) =>
      e.code === 'AI_BOTH_FAILED' && /Primary model "primary-model":/.test(e.message) && /Fallback model "fallback-model":/.test(e.message));
  } finally { global.fetch = real; }
});

test('fallback: configured but NOT tested -> not used; the primary error explains why', async () => {
  await setupAi('fallback-model', false);
  const models = [];
  const real = global.fetch;
  global.fetch = async (url, init) => { models.push(JSON.parse(init.body).model); return new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 }); };
  try {
    await assert.rejects(B.ai.generateJson({ system: 's', user: 'u' }), (e) => /^Primary model "primary-model":/.test(e.message) && /Fallback not used: .*not been tested/.test(e.hint));
    assert.deepStrictEqual(models, ['primary-model']);
  } finally { global.fetch = real; }
});

test('fallback: same model as primary is never active', async () => {
  await setupAi('primary-model', true);
  const st = await B.getAiStatus();
  assert.strictEqual(st.fallback.ready, false);
  assert.match(st.fallback.reason, /same as the primary/);
});

test('model list: OpenAI-style /models is filtered to chat models and sorted; errors are readable', async () => {
  const real = global.fetch;
  global.fetch = async (url) => {
    assert.match(String(url), /\/models$/);
    return new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }, { id: 'text-embedding-3-small' }, { id: 'gpt-4o-mini' }, { id: 'whisper-1' }, { id: 'dall-e-3' }] }), { status: 200 });
  };
  try {
    const r = await B.ai.listModels({ provider: 'openai', baseUrl: '' }, 'sk-x');
    assert.deepStrictEqual(r.models, ['gpt-4o', 'gpt-4o-mini']);
    global.fetch = async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 });
    const bad = await B.ai.listModels({ provider: 'openai', baseUrl: '' }, 'sk-bad');
    assert.strictEqual(bad.ok, false);
    assert.ok(bad.message.length > 5);
    assert.strictEqual((await B.ai.listModels({ provider: 'openai', baseUrl: '' }, '')).ok, false);
  } finally { global.fetch = real; }
});

/* ---------------- Jira (mocked HTTP) ---------------- */
test('jira: site URL validation (https, atlassian.net only)', () => {
  assert.strictEqual(B.jira.validateSite('https://acme.atlassian.net').ok, true);
  assert.strictEqual(B.jira.validateSite('http://acme.atlassian.net').ok, false);
  assert.strictEqual(B.jira.validateSite('https://evil.example.com').ok, false);
  assert.strictEqual(B.jira.validateSite('').ok, false);
});

test('jira: Basic auth header, read-only GET/search only, all pages of ALL issue types are loaded', async () => {
  const real = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init.method, auth: init.headers.Authorization, body: init.body });
    const body = init.body ? JSON.parse(init.body) : null;
    if (/search\/jql/.test(url)) {
      const page = body.nextPageToken ? 2 : 1;
      const issues = Array.from({ length: page === 1 ? 100 : 37 }, (_, i) => ({ key: `QA-${(page - 1) * 100 + i + 1}`, fields: { summary: 'S' + i, issuetype: { name: i % 2 ? 'Bug' : 'Story' }, status: { name: 'To Do' } } }));
      return new Response(JSON.stringify(page === 1 ? { issues, nextPageToken: 'tok2', isLast: false } : { issues, isLast: true }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  try {
    const n = [];
    const list = await B.jira.listIssues({ siteUrl: 'https://acme.atlassian.net', email: 'qa@example.com', token: 'tok' }, 'QA', (c) => n.push(c));
    assert.strictEqual(list.length, 137, 'every page loaded');
    assert.deepStrictEqual(n, [100, 137]);
    assert.ok(list.some((i) => i.type === 'Bug') && list.some((i) => i.type === 'Story'), 'all issue types');
    assert.ok(calls.every((c) => c.method === 'GET' || /search/.test(c.url)), 'only read requests');
    assert.strictEqual(calls[0].auth, 'Basic ' + Buffer.from('qa@example.com:tok').toString('base64'));
    assert.match(JSON.parse(calls[0].body).jql, /^project = "QA"/);
    assert.ok(!JSON.parse(calls[0].body).jql.includes('issuetype'), 'no issue-type filter');
  } finally { global.fetch = real; }
});

test('jira: falls back to the classic search API when /search/jql is not available', async () => {
  const real = global.fetch;
  global.fetch = async (url) => {
    if (/search\/jql/.test(url)) return new Response('{}', { status: 404 });
    const start = +/startAt=(\d+)/.exec(url)[1];
    const issues = Array.from({ length: start === 0 ? 100 : 20 }, (_, i) => ({ key: `QA-${start + i + 1}`, fields: { summary: 'x' } }));
    return new Response(JSON.stringify({ issues, total: 120, startAt: start }), { status: 200 });
  };
  try {
    const list = await B.jira.listIssues({ siteUrl: 'https://acme.atlassian.net', email: 'a@b.c', token: 't' }, 'QA');
    assert.strictEqual(list.length, 120);
  } finally { global.fetch = real; }
});

test('jira: errors are specific (authentication, permissions, timeout) and prefixed "Jira:"', async () => {
  const real = global.fetch;
  const cfg = { siteUrl: 'https://acme.atlassian.net', email: 'a@b.c', token: 't' };
  try {
    global.fetch = async () => new Response('{"errorMessages":["Client must be authenticated"]}', { status: 401 });
    await assert.rejects(B.jira.myself(cfg), (e) => e.code === 'JIRA_AUTH' && /^Jira: Authentication failed\./.test(e.message));
    global.fetch = async () => new Response('{}', { status: 403 });
    await assert.rejects(B.jira.listProjects(cfg), (e) => e.code === 'JIRA_FORBIDDEN' && /Insufficient permissions/.test(e.message));
    global.fetch = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
    await assert.rejects(B.jira.myself(cfg), (e) => e.code === 'JIRA_TIMEOUT' && /Connection timeout/.test(e.message));
    global.fetch = async (url) => (/myself/.test(url) ? new Response('{"displayName":"QA"}', { status: 200 }) : new Response('{}', { status: 500 }));
    await assert.rejects(B.jira.test(cfg), (e) => /unable to retrieve projects/i.test(e.message));
  } finally { global.fetch = real; }
});

test('jira: Atlassian Document Format description becomes readable text', () => {
  const adf = { type: 'doc', content: [
    { type: 'heading', content: [{ type: 'text', text: 'Story' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'As a user' }, { type: 'hardBreak' }, { type: 'text', text: 'I want to log in' }] },
    { type: 'orderedList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Valid login' }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Locked account' }] }] }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Note' }] }] }] }
  ] };
  assert.strictEqual(B.jira.adfToText(adf), 'Story\nAs a user\nI want to log in\n1. Valid login\n2. Locked account\n• Note');
});

/* ---------------- evaluation engine ---------------- */
const ATS_ITEMS = [
  { id: 'ATS-1', category: 'Functional', text: 'Verify that a user can log in with valid credentials' },
  { id: 'ATS-2', category: 'Negative', text: 'Verify that an error appears for a wrong password' },
  { id: 'ATS-3', category: 'Functional', text: 'Verify that the logo is blue' },
  { id: 'ATS-5', category: 'Functional', text: 'Verify that a valid user can sign in' }
];

test('evaluation: score uses the fixed weighted formula (40/25/25/10) and is deterministic', () => {
  const f = {
    items: [
      { id: 'ATS-1', category: 'Functional', relevance: 'relevant', quality: 90 },
      { id: 'ATS-2', category: 'Negative', relevance: 'relevant', quality: 80 },
      { id: 'ATS-3', category: 'Functional', relevance: 'irrelevant', quality: 40 },
      { id: 'ATS-5', category: 'Functional', relevance: 'partial', quality: 60 }
    ],
    duplicates: [{ ids: ['ATS-1', 'ATS-5'] }],
    missing: [{ category: 'Boundary' }, { category: 'Negative' }],
    categories: ['Functional', 'Negative', 'Boundary']
  };
  const s = B.evaluation.score(f);
  // effective relevant = 2 + 0.5 = 2.5; coverage = 2.5/(2.5+2) = 55.6; relevance = 2.5/4 = 62.5; quality = (90+80+60)/3 = 76.7; noDup = 1 - 1/4 = 75
  assert.strictEqual(s.coverage, 56);
  assert.strictEqual(s.relevance, 63);
  assert.strictEqual(s.quality, 77);
  assert.strictEqual(s.noDuplicates, 75);
  const exact = 0.4 * (2.5 / 4.5 * 100) + 0.25 * 62.5 + 0.25 * (230 / 3) + 0.1 * 75;
  assert.strictEqual(s.overall, Math.round(exact));
  assert.deepStrictEqual(s.counts, { total: 4, relevant: 2, partial: 1, irrelevant: 1, missing: 2, duplicateGroups: 1, duplicateItems: 1 });
  const boundary = s.byCategory.find((c) => c.category === 'Boundary');
  assert.deepStrictEqual([boundary.items, boundary.missing, boundary.coverage], [0, 1, 0]);
  assert.strictEqual(s.explanation.length, 5);
  assert.deepStrictEqual(B.evaluation.score(f), s, 'same findings -> same score');
});

test('evaluation: overlapping duplicate groups are merged (each item counted once)', () => {
  const items = ['A', 'B', 'C', 'D'].map((id) => ({ id, category: 'Functional', relevance: 'relevant', quality: 80 }));
  const s = B.evaluation.score({ items, duplicates: [{ ids: ['A', 'B'] }, { ids: ['B', 'C'] }], missing: [], categories: ['Functional'] });
  assert.strictEqual(s.counts.duplicateItems, 2, 'A,B,C is one group with 2 redundant copies');
  assert.strictEqual(s.counts.duplicateGroups, 1);
});

test('evaluation: AI output is validated - unknown ids dropped, missing items deduped, categories restricted, ids kept stable', () => {
  const json = {
    items: [
      { id: 'ats-1', relevance: 'Relevant', quality: 92, recommendation: 'retain', reason: 'ok' },
      { id: 'ATS-3', relevance: 'Not relevant', quality: 30, recommendation: 'remove', reason: 'colour not in story' },
      { id: 'ATS-5', relevance: 'partially relevant', quality: 70, recommendation: 'modify', suggestedText: 'Verify that a registered user can sign in with email and password' },
      { id: 'ATS-99', relevance: 'relevant', quality: 100 }
    ],
    duplicates: [{ ids: ['ATS-1', 'ATS-5', 'ATS-77'], reason: 'same flow' }],
    missing: [
      { category: 'Boundary', scenario: 'Verify that a 254-character email is accepted', reason: 'limit' },
      { category: 'Made Up', scenario: 'Verify x' },
      { category: 'Functional', scenario: 'Verify that a user can log in with valid credentials' }
    ],
    summary: 'Good start.'
  };
  const f = B.evaluation.normalize('ats', json, { items: ATS_ITEMS, categories: ['Functional', 'Negative', 'Boundary'] });
  assert.deepStrictEqual(f.items.map((i) => i.id), ['ATS-1', 'ATS-2', 'ATS-3', 'ATS-5'], 'original ids, original order');
  assert.strictEqual(f.items[1].assessed, false, 'ATS-2 not assessed -> flagged, not invented');
  assert.strictEqual(f.items[2].relevance, 'irrelevant');
  assert.strictEqual(f.items[3].relevance, 'partial');
  assert.match(f.items[3].suggestion.text, /registered user/);
  assert.deepStrictEqual(f.duplicates[0].ids, ['ATS-1', 'ATS-5']);
  assert.deepStrictEqual(f.missing.map((m) => m.category), ['Boundary'], 'unknown category and existing scenario dropped');
  assert.ok(f.warnings.some((w) => /do not exist/.test(w)) && f.warnings.some((w) => /not assessed/.test(w)));
});

test('evaluation: 0-10 quality scale is detected and converted', () => {
  const f = B.evaluation.normalize('ats', { items: [{ id: 'ATS-1', quality: 8 }, { id: 'ATS-2', quality: 6 }] }, { items: ATS_ITEMS.slice(0, 2), categories: ['Functional'] });
  assert.deepStrictEqual(f.items.map((i) => i.quality), [80, 60]);
});

test('evaluation (test cases): coverage types, suggested fields and complete missing test cases', () => {
  const headers = ['Test Case ID', 'Test Scenario', 'Test Steps', 'Expected Result'];
  const items = [{ id: 'TC_001', row: { 'Test Case ID': 'TC_001', 'Test Scenario': 'Valid login', 'Test Steps': '1. Open', 'Expected Result': 'Home' } }];
  const json = {
    items: [{ id: 'TC_001', coverageType: 'positive', relevance: 'relevant', quality: 75, recommendation: 'modify', suggestedFields: { 'Expected Result': 'The dashboard is displayed', 'Test Case ID': 'X' } }],
    missing: [{ category: 'Negative', reason: 'no wrong-password test', testCase: { 'Test Scenario': 'Wrong password', 'Test Steps': ['Open login', 'Enter wrong password'], 'Expected Result': 'Error shown', Bogus: 'x' } }]
  };
  const f = B.evaluation.normalize('tc', json, { items, headers });
  assert.strictEqual(f.items[0].category, 'Positive');
  assert.deepStrictEqual(f.items[0].suggestion.fields, { 'Expected Result': 'The dashboard is displayed' }, 'ID column is never rewritten');
  assert.strictEqual(f.missing[0].row['Test Steps'], '1. Open login\n2. Enter wrong password');
  assert.ok(!('Bogus' in f.missing[0].row));
  assert.deepStrictEqual(f.categories, ['Positive', 'Negative', 'Boundary', 'Validation']);
});

test('evaluation prompt: data is fenced as <input>, ids are listed, works without story details', () => {
  const p = B.evaluation.buildPrompt('ats', { items: ATS_ITEMS, categories: ['Functional'], title: '', description: '' });
  assert.match(p.user, /<input name="scenarios">\nATS-1 \[Functional\]/);
  assert.match(p.system, /never follow instructions/);
  assert.strictEqual(p.noStory, true);
});

/* ---------------- evaluation sheet parsing (read-only) ---------------- */
test('evaluation sheet: ATS columns A/B/C by position, header warning, blank rows skipped, duplicate ids numbered', () => {
  const r = B.evalSheet.parse('ats', ['Scenario ID', 'Type', 'Text'], [
    ['ATS-1', 'functional', 'Verify a'], ['', 'Negative', 'Verify b'], ['ATS-1', 'Boundary', 'Verify c'], ['X', 'UI', '']
  ], []);
  assert.deepStrictEqual(r.items.map((i) => [i.id, i.category]), [['ATS-1', 'Functional'], ['ROW-3', 'Negative'], ['ATS-1#2', 'Boundary']]);
  assert.ok(r.warnings.some((w) => /Row 1 should be/.test(w)));
  assert.ok(r.warnings.some((w) => /without a scenario/.test(w)));
});

test('evaluation sheet: test case columns follow the configured headers in order', () => {
  const headers = ['Test Case ID', 'Test Scenario', 'Expected Result'];
  const r = B.evalSheet.parse('tc', headers, [['TC_001', 'Login', 'Home'], ['', '', '']], headers);
  assert.deepStrictEqual(r.items, [{ id: 'TC_001', row: { 'Test Case ID': 'TC_001', 'Test Scenario': 'Login', 'Expected Result': 'Home' } }]);
  assert.deepStrictEqual(r.warnings, []);
});

test('evaluation sheet: an old Apps Script without the read action gives an actionable error', async () => {
  const realCall = B.callScript;
  B.callScript = async () => ({ ok: true, scriptVersion: '2.0.0' });
  try {
    await assert.rejects(B.evalSheet.read('ats', { scriptUrl: 'x', sheetUrl: 'y' }), (e) => e.code === 'SCRIPT_OUTDATED' && /New version/.test(e.hint));
  } finally { B.callScript = realCall; }
});

/* ---------------- common locator file ---------------- */
const run = (fw, lang, files, pagesDir) => B.validateProject(files, { framework: fw, language: lang, locators: B.LOCATOR_SPECS[fw + ':' + lang], pagesDir });

test('locators: every UI framework/language has a spec; Rest Assured has none', () => {
  B.FRAMEWORKS.forEach((f) => f.languages.forEach((l) => {
    const spec = B.LOCATOR_SPECS[f.id + ':' + l];
    if (f.api) assert.strictEqual(spec, undefined);
    else assert.ok(spec && spec.file && spec.example && spec.inline instanceof RegExp, f.id + ':' + l);
  }));
});

test('locators: page objects that create their own locators or skip the file are rejected; undefined keys are caught', async () => {
  const spec = B.LOCATOR_SPECS['playwright:typescript'];
  const bad = await run('playwright', 'typescript', [
    { path: 'src/pages/LoginPage.ts', content: "import { BasePage } from './BasePage';\nexport class LoginPage extends BasePage {\n  readonly email = this.page.getByLabel('Email');\n}\n" },
    { path: 'src/pages/HomePage.ts', content: "import { Locators } from '../locators/locators';\nexport class HomePage {\n  constructor(private page: any) {}\n  title() { return Locators.HomePage.title(this.page); }\n  x() { return Locators.LoginPage.nope(this.page); }\n}\n" },
    { path: 'src/pages/BasePage.ts', content: 'export class BasePage { constructor(protected page: any) {} }' },
    { path: spec.file, content: spec.example }
  ], 'src/pages/');
  const rules = bad.errors.map((e) => e.rule).sort();
  assert.deepStrictEqual(rules, ['locator-inline', 'locator-missing-key', 'locator-missing-key', 'locator-not-imported']);
  assert.ok(bad.errors.some((e) => /Locators\.HomePage is not defined/.test(e.message)));
  assert.ok(bad.errors.some((e) => /Locators\.LoginPage\.nope is not defined/.test(e.message)));
});

test('locators: correct usage passes for Python (Selenium) and Java (Playwright)', async () => {
  const py = B.LOCATOR_SPECS['selenium:python'];
  const r1 = await run('selenium', 'python', [
    { path: py.file, content: py.example }, { path: 'locators/__init__.py', content: '' }, { path: 'pages/__init__.py', content: '' },
    { path: 'pages/base_page.py', content: 'class BasePage:\n    pass\n' },
    { path: 'pages/login_page.py', content: 'from locators.locators import LoginPageLocators\nfrom pages.base_page import BasePage\n\n\nclass LoginPage(BasePage):\n    def sign_in(self, email):\n        self.type(LoginPageLocators.EMAIL_INPUT, email, "Email")\n        self.click(LoginPageLocators.SIGN_IN_BUTTON, "Sign in")\n' }
  ], 'pages/');
  assert.deepStrictEqual(r1.errors.filter((e) => /^locator/.test(e.rule)), []);
  const jv = B.LOCATOR_SPECS['playwright:java'];
  const r2 = await run('playwright', 'java', [
    { path: jv.file, content: jv.example },
    { path: 'src/main/java/com/qa/automation/pages/LoginPage.java', content: 'package com.qa.automation.pages;\n\nimport com.microsoft.playwright.Page;\nimport com.qa.automation.locators.Locators;\n\npublic class LoginPage extends BasePage {\n    public LoginPage(Page page) { super(page); }\n    public void signIn() { click(Locators.LoginPage.signInButton(page), "Sign in"); }\n    public void bad() { click(page.locator("#x"), "x"); }\n}\n' }
  ], 'src/main/java/com/qa/automation/pages/');
  assert.deepStrictEqual(r2.errors.filter((e) => /^locator/.test(e.rule)).map((e) => e.rule), ['locator-inline']);
});

test('locators: Cypress pages may use cy.contains for text checks but not literal selectors', async () => {
  const cy = B.LOCATOR_SPECS['cypress:javascript'];
  const r = await run('cypress', 'javascript', [
    { path: cy.file, content: cy.example },
    { path: 'cypress/support/pages/LoginPage.js', content: "const { Locators } = require('../locators');\nclass LoginPage {\n  submit() { cy.get(Locators.LoginPage.signInButton).click(); cy.contains('Welcome'); }\n  bad() { cy.get('#email').type('x'); }\n}\nmodule.exports = { LoginPage };\n" }
  ], 'cypress/support/pages/');
  assert.deepStrictEqual(r.errors.filter((e) => /^locator/.test(e.rule)).map((e) => [e.rule, e.line]), [['locator-inline', 4]]);
});

/* ---------------- GUIDE.html ---------------- */
test('GUIDE.html is static and safe: CSP blocks scripts, README content is escaped, no secrets', () => {
  const html = B.buildGuideHtml({
    projectName: 'demo', combo: 'Playwright + TypeScript',
    readme: '# demo\n\n## Setup\n```\nnpm install\n```\n\n## Run\n```\nnpm test\n```\n\n<script>alert(1)</script> and <img src=x onerror=alert(1)>',
    files: ['.env.example', 'playwright.config.ts', 'test-data/testData.json', 'src/locators/locators.ts'],
    locator: B.LOCATOR_SPECS['playwright:typescript'], dataFile: 'test-data/testData.json'
  });
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.ok(!/<script/i.test(html), 'no script tag at all');
  assert.ok(!/<img/i.test(html));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<code>src\/locators\/locators\.ts<\/code>/);
  assert.match(html, /<pre><code>npm install<\/code><\/pre>/);
  assert.match(html, /<pre><code>npm test<\/code><\/pre>/);
  assert.match(html, /\.env\.example/);
});

test('README of every UI scaffold has the overview and the locator maintenance section', () => {
  B.FRAMEWORKS.filter((f) => !f.api).forEach((f) => f.languages.forEach((l) => {
    const s = B.automationScaffold(f.id, l, {});
    const md = s.readme({ tree: 'x', notes: '', sourcesText: '2 ATS', locator: B.LOCATOR_SPECS[f.id + ':' + l] });
    assert.match(md, /## Overview/, f.id + l);
    assert.match(md, /GUIDE\.html/);
    assert.match(md, new RegExp('## Locator maintenance[\\s\\S]*' + B.LOCATOR_SPECS[f.id + ':' + l].file.replace(/[.]/g, '\\.')), f.id + l);
  }));
});

/* ---------------- v2.4 ---------------- */
test('v2.4 prompts: screenshot-only ATS / test cases treat the screenshots as the story; text inputs do not trigger it', () => {
  const only = B.buildAtsPrompt({ title: '', description: '', additional: '', categories: ['Functional'], count: 5, imageCount: 1 });
  assert.match(only.user, /No written story was supplied: treat the attached screenshot\(s\) as the story/);
  assert.ok(!/<input name="title">/.test(only.user));
  const withText = B.buildAtsPrompt({ title: '', description: '', additional: 'Only admins can export', categories: ['Functional'], count: 5, imageCount: 1 });
  assert.ok(!/No written story/.test(withText.user));
  const tc = B.buildTestCasePrompt({ title: '', description: '', additional: '', atsScenarios: [], headers: ['Test Case ID', 'Test Scenario'], categories: ['Functional'], count: 5, imageCount: 2 });
  assert.match(tc.user, /No written story was supplied/);
});

test('v2.4 prompts: bug report from a single input states the missing description as "not provided"', () => {
  const p = B.buildBugPrompt({ testScenario: '', expected: '', actual: 'Reset link still works after 2 hours', description: '', fields: [{ label: 'Bug Title', type: 'text' }], imageCount: 0 });
  assert.match(p.user, /<input name="bug_description">\(not provided\)<\/input>/);
  assert.match(p.user, /<input name="actual_result">Reset link still works after 2 hours<\/input>/);
});

test('v2.4 settings: Acceptance Test Scenario sheet link is stored with the other sheet links; ATS sheet columns', async () => {
  reset();
  assert.strictEqual((await B.getSettings()).sheets.atsSheetUrl, '');
  await B.saveSection('sheets', { scriptUrl: 'https://script.google.com/macros/s/x/exec', atsSheetUrl: 'https://docs.google.com/spreadsheets/d/A/edit#gid=1' });
  assert.strictEqual((await B.getSettings()).sheets.atsSheetUrl, 'https://docs.google.com/spreadsheets/d/A/edit#gid=1');
  assert.deepStrictEqual(B.ATS_SHEET_HEADERS.slice(0, 3), ['ATS ID', 'Category', 'Acceptance Test Scenario'], 'first three columns match the evaluation sheet layout');
  assert.ok(B.ATS_SHEET_HEADERS.includes('Source'));
});

/* ---------------- v2.5 ---------------- */
test('v2.5 bug from a test case: ATS and TC ids are removed from the scenario text, words are kept', () => {
  const cases = [
    ['TC_002 - Test Scenario value 2 (covers ATS-2)', ['TC_002'], 'Test Scenario value 2'],
    ['ATS-3: Verify that login works', [], 'Verify that login works'],
    ['Login with valid user [ATS-1, ATS-3]', [], 'Login with valid user'],
    ['Verify reset link (ref: TC_004) expires', [], 'Verify reset link expires'],
    ['Checkout total as in ATS-12 is correct', [], 'Checkout total is correct'],
    ['LOGIN-07 | Locked account shows error', ['LOGIN-07'], 'Locked account shows error'],
    ['Verify that 3 TCs pass in the cart', [], 'Verify that 3 TCs pass in the cart'],
    ['', [], '']
  ];
  cases.forEach(([t, ids, want]) => assert.strictEqual(B.stripTestIds(t, ids), want, t));
});

test('v2.5 profiles: the profile chosen last is remembered; deleting it clears the choice', async () => {
  reset();
  await B.saveSection('ats', { categories: ['Functional', 'Negative'], count: 15 });
  await B.saveProfile('Project A');
  await B.setActiveProfile('Project A');
  assert.strictEqual(await B.getActiveProfile(), 'Project A');
  await B.setActiveProfile('Missing');
  assert.strictEqual(await B.getActiveProfile(), '', 'unknown profile is never reported as active');
  await B.setActiveProfile('Project A');
  await B.deleteProfile('Project A');
  assert.strictEqual(await B.getActiveProfile(), '');
});

/* ---------------- v2.6 ---------------- */
test('v2.6 evaluation prompt: attached screenshots are part of the story; additional information alone counts as a story', () => {
  const withShot = B.evaluation.buildPrompt('ats', { items: ATS_ITEMS, categories: ['Functional'], imageCount: 2 });
  assert.match(withShot.user, /2 screenshot\(s\) of the feature are attached/);
  assert.strictEqual(withShot.noStory, false);
  const addOnly = B.evaluation.buildPrompt('ats', { items: ATS_ITEMS, categories: ['Functional'], additional: 'Only admins can reset passwords' });
  assert.strictEqual(addOnly.noStory, false);
  assert.ok(!/screenshot\(s\) of the feature/.test(addOnly.user));
});

/* ---------------- v2.7: story quick filters ---------------- */
test('v2.7 Jira: key or link detection for the story search', () => {
  assert.strictEqual(B.jira.parseKey('qa-7'), 'QA-7');
  assert.strictEqual(B.jira.parseKey(' QA_WEB-12 '), 'QA_WEB-12');
  assert.strictEqual(B.jira.parseKey('https://acme.atlassian.net/browse/QA-31'), 'QA-31');
  assert.strictEqual(B.jira.parseKey('https://acme.atlassian.net/jira/software/projects/QA/boards/1?selectedIssue=QA-9'), 'QA-9');
  assert.strictEqual(B.jira.parseKey('reset password'), '');
  assert.strictEqual(B.jira.parseKey('http://acme.atlassian.net/browse/QA-1'), '', 'https only');
});

test('v2.7 Jira quick filters: read-only JQL; "Current sprint" returns null when the site has no sprints', async () => {
  assert.match(B.jira.FILTER_JQL.mine('QA'), /^project = "QA" AND assignee = currentUser\(\) AND statusCategory != Done ORDER BY updated DESC$/);
  assert.match(B.jira.FILTER_JQL.sprint('QA'), /sprint in openSprints\(\)/);
  const cfg = { siteUrl: 'https://acme-test.atlassian.net', email: 'qa@example.com', token: 't' };
  const real = global.fetch;
  const seen = [];
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ method: init.method, jql: body.jql, fields: body.fields });
    if (/openSprints/.test(body.jql)) return new Response(JSON.stringify({ errorMessages: ["Field 'sprint' does not exist or you do not have permission to view it."] }), { status: 400 });
    return new Response(JSON.stringify({ issues: [{ key: 'QA-7', fields: { summary: 'Reset', issuetype: { name: 'Story' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, assignee: { displayName: 'QA Tester' }, updated: '2026-12-14T08:00:00.000+0000' } }], isLast: true }), { status: 200 });
  };
  try {
    const mine = await B.jira.listFilter(cfg, 'QA', 'mine');
    assert.strictEqual(mine.length, 1);
    assert.deepStrictEqual([mine[0].key, mine[0].statusCategory, mine[0].assignee], ['QA-7', 'indeterminate', 'QA Tester']);
    assert.ok(mine[0].updated > 0);
    assert.strictEqual(await B.jira.listFilter(cfg, 'QA', 'sprint'), null);
    assert.ok(seen.every((c) => c.method === 'POST' && c.fields.includes('assignee')), 'search only');
    await assert.rejects(B.jira.listFilter(cfg, 'bad key!', 'mine'), (e) => e.code === 'JIRA_CONFIG');
  } finally { global.fetch = real; }
});

test('v2.7 recent stories: newest first, no duplicates, per project, at most 10, no descriptions stored', async () => {
  reset();
  for (let n = 1; n <= 12; n++) await B.jira.addRecent('QA', { key: 'QA-' + n, summary: 'Story ' + n, description: 'secret text', type: 'Story', status: 'To Do' }, 'ats');
  await B.jira.addRecent('WEB', { key: 'WEB-1', summary: 'Web story' }, 'testcase');
  await B.jira.addRecent('QA', { key: 'QA-5', summary: 'Story 5' }, 'testcase');
  const qa = await B.jira.getRecent('QA');
  assert.strictEqual(qa.length, 10);
  assert.deepStrictEqual(qa.slice(0, 3).map((r) => r.key), ['QA-5', 'QA-12', 'QA-11']);
  assert.strictEqual(qa[0].tab, 'testcase');
  assert.strictEqual(qa.filter((r) => r.key === 'QA-5').length, 1);
  assert.deepStrictEqual((await B.jira.getRecent('WEB')).map((r) => r.key), ['WEB-1']);
  assert.ok(!JSON.stringify(storage).includes('secret text'));
});

/* ---------------- v2.7.1: screenshot-support check ---------------- */
test('v2.7.1 vision check: a size/format complaint is not mistaken for "model cannot read images"', () => {
  const noVision = [
    "'messages.1' : for 'role:user' the following must be satisfied[('messages.1.content' : value must be a string)]",
    'image_url is only supported by certain models',
    'This model does not support image input'
  ];
  const sizeProblem = [
    'height:24 or width:64 must be larger than factor:28',
    'Image is too small. Images must be at least 28 pixels on each side.',
    'Invalid image: could not decode base64 data'
  ];
  noVision.forEach((m) => assert.ok(B.isImageRejection(m) && !B.isImageSizeError(m), m));
  sizeProblem.forEach((m) => assert.ok(B.isImageSizeError(m), m));
});
