const test = require('node:test');
const assert = require('node:assert');
const { load, installChromeMock } = require('./helpers');

const storage = installChromeMock();
const B = load('scripts/config.js', 'scripts/shared.js', 'scripts/core/store.js', 'scripts/ai/providers.js', 'scripts/ai/aiService.js', 'scripts/ai/prompts.js', 'scripts/richtext.js');

// Node has WebCrypto but no IndexedDB: replace the key store with an in-memory AES key.
let memKey;
B.encryptSecret = async (plain) => {
  memKey = memKey || await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, memKey, new TextEncoder().encode(plain));
  return { v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') };
};
B.decryptSecret = async (box) => new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(box.iv, 'base64') }, memKey, Buffer.from(box.ct, 'base64')));
B.fingerprint = async (t) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('base64').slice(0, 16);

const reset = () => Object.keys(storage).forEach((k) => delete storage[k]);

/* ---------------- config ---------------- */
test('config: dropdown defaults match the spec', () => {
  assert.deepStrictEqual(B.CONFIG.ASSIGNED_TO, ['Frontend', 'Backend', 'AI', 'Devops', 'FE/BE']);
  assert.deepStrictEqual(B.CONFIG.PRIORITIES, ['P1', 'P2', 'P3', 'P4']);
  assert.deepStrictEqual(B.CONFIG.SEVERITIES, ['Critical', 'High', 'Medium', 'Low']);
  assert.ok(B.CONFIG.BUG_STATUSES.includes('New'));
  assert.deepStrictEqual(B.COUNT_OPTIONS, [5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
  assert.strictEqual(B.DEFAULT_COUNT, 10);
  assert.deepStrictEqual(B.ATS_CATEGORIES, ['Functional', 'Negative', 'Boundary', 'Edge Cases', 'UI', 'Security', 'Usability']);
  assert.strictEqual(B.FIELDS.find((f) => f.id === 'module').type, 'text');
  assert.strictEqual(B.FIELDS.length, 15);
});

/* ---------------- store ---------------- */
test('store: v1 settings migrate (sheet -> Bug sheet) and defaults apply', async () => {
  reset();
  storage.bsfh_settings = { sheetUrl: 'https://docs.google.com/spreadsheets/d/abc/edit#gid=5', scriptUrl: 'https://script.google.com/macros/s/X/exec' };
  const s = await B.getSettings();
  assert.strictEqual(s.sheets.bugSheetUrl, 'https://docs.google.com/spreadsheets/d/abc/edit#gid=5');
  assert.strictEqual(s.sheets.scriptUrl, 'https://script.google.com/macros/s/X/exec');
  assert.deepStrictEqual(s.ats, { categories: ['Functional'], count: 10 });
  assert.strictEqual(s.testCase.count, 10);
  assert.ok(storage.qadh_settings, 'migrated settings persisted');
  assert.ok(storage.bsfh_settings, 'v1 settings kept for rollback');
});

test('store: saving one section never changes another', async () => {
  reset();
  await B.saveSection('ats', { categories: ['Negative', 'UI'], count: 25 });
  await B.saveSection('bug', Object.assign(B.defaultSection('bug'), { assignedTo: ['QA'] }));
  await B.saveSection('testCase', { headers: ['ID', 'Steps'], categories: ['Functional'], count: 5 });
  const s = await B.getSettings();
  assert.deepStrictEqual(s.ats, { categories: ['Negative', 'UI'], count: 25 });
  assert.deepStrictEqual(s.bug.assignedTo, ['QA']);
  assert.deepStrictEqual(s.testCase.headers, ['ID', 'Steps']);
  await B.clearSection('ats');
  const s2 = await B.getSettings();
  assert.deepStrictEqual(s2.ats, { categories: ['Functional'], count: 10 });
  assert.deepStrictEqual(s2.testCase.headers, ['ID', 'Steps'], 'clearing ATS left Test Case intact');
});

test('store: normalization rejects invalid counts, unknown categories, duplicate/formula headers', () => {
  const ats = B.normalizeSection('ats', { categories: ['Functional', 'Hacking', 'functional'], count: 7 });
  assert.deepStrictEqual(ats, { categories: ['Functional'], count: 10 });
  const tc = B.normalizeSection('testCase', { headers: ['A', ' a ', '=cmd()', '', 'B'], count: 50 });
  assert.deepStrictEqual(tc.headers, ['A', 'B']);
  assert.strictEqual(tc.count, 50);
  const empty = B.normalizeSection('bug', { headers: [] });
  assert.strictEqual(empty.headers.length, 15, 'empty list falls back to defaults');
});

test('store: validateLabel messages', () => {
  assert.match(B.validateLabel('', [], 'Header'), /Enter/);
  assert.match(B.validateLabel('Steps', ['steps'], 'Header'), /already/);
  assert.match(B.validateLabel('=HYPERLINK()', [], 'Header'), /formula/);
  assert.strictEqual(B.validateLabel('Environment', ['Steps'], 'Header'), '');
});

test('store: getBugFields keeps built-in types and adds custom headers as text areas', () => {
  const bug = Object.assign(B.defaultSection('bug'), { headers: ['Bug Title', 'Environment', 'Priority', 'Reported Date'] });
  const f = B.getBugFields(bug);
  assert.deepStrictEqual(f.map((x) => x.label), ['Bug Title', 'Environment', 'Priority', 'Reported Date']);
  assert.strictEqual(f[1].type, 'textarea');
  assert.strictEqual(f[1].custom, true);
  assert.deepStrictEqual(f[2].options, ['P1', 'P2', 'P3', 'P4']);
  assert.strictEqual(f[3].type, 'date');
});

test('store: AI gating requires saved key + model + successful test of the SAME config', async () => {
  reset();
  let st = await B.getAiStatus();
  assert.strictEqual(st.ready, false);
  assert.match(st.message, /no model/);
  await B.saveSection('ai', { provider: 'openai', model: 'gpt-x' });
  st = await B.getAiStatus();
  assert.match(st.message, /no API key/);
  await B.saveApiKey('sk-test-123456789');
  assert.strictEqual(storage.qadh_secrets.apiKey.ct.includes('sk-test'), false, 'key not stored in plain text');
  st = await B.getAiStatus();
  assert.match(st.message, /not been tested/);
  const fp = await B.aiConfigFingerprint({ provider: 'openai', baseUrl: '', model: 'gpt-x' }, 'sk-test-123456789');
  await B.saveSection('ai', { provider: 'openai', model: 'gpt-x', lastTest: { ok: true, fp, at: Date.now() } });
  st = await B.getAiStatus();
  assert.strictEqual(st.ready, true);
  assert.strictEqual(st.key, 'sk-test-123456789');
  await B.saveSection('ai', { provider: 'openai', model: 'gpt-other', lastTest: { ok: true, fp, at: Date.now() } });
  st = await B.getAiStatus();
  assert.strictEqual(st.ready, false);
  assert.match(st.message, /changed after the last successful test/);
});

test('store: export excludes API key and test results; import validates and keeps other sections', async () => {
  reset();
  await B.saveApiKey('sk-secret-abcdefghijk');
  await B.saveSection('ats', { categories: ['UI'], count: 15 });
  const exp = await B.exportSettings();
  const text = JSON.stringify(exp);
  assert.ok(!text.includes('sk-secret'));
  assert.ok(!text.includes('lastTest'));
  await assert.rejects(B.importSettings({ foo: 1 }), /not a QA's Daily Helper/);
  await B.importSettings({ app: 'qas-daily-helper', ats: { categories: ['Security'], count: 20 } });
  const s = await B.getSettings();
  assert.deepStrictEqual(s.ats, { categories: ['Security'], count: 20 });
});

test('store: profiles save/load/delete', async () => {
  reset();
  await B.saveSection('ats', { categories: ['UI'], count: 15 });
  await B.saveProfile('Alpha');
  await B.saveSection('ats', { categories: ['Negative'], count: 5 });
  await B.loadProfile('Alpha');
  assert.deepStrictEqual((await B.getSettings()).ats, { categories: ['UI'], count: 15 });
  await B.deleteProfile('Alpha');
  assert.deepStrictEqual(await B.getProfiles(), {});
});

test('store: activity log is per day and capped', async () => {
  reset();
  await B.logActivity('bug', 'Logged bug A');
  await B.logActivity('ats', 'Generated ATS');
  const ws = await B.getWorkspace();
  assert.strictEqual(B.todaysActivity(ws, 'bug').length, 1);
  assert.strictEqual(B.todaysActivity(ws).length, 2);
});

/* ---------------- logging ---------------- */
test('redact removes API keys and tokens from log text', () => {
  const s = B.redact('key sk-proj-ABCDEFGHIJKLMNOP and gsk_ABCDEFGHIJKL and Bearer abc.def and {"api_key":"zzz"} ya29.AAAbbb');
  assert.ok(!/ABCDEFGHIJKLMNOP|gsk_ABC|abc\.def|zzz|ya29\.AAA/.test(s), s);
});

/* ---------------- JSON extraction ---------------- */
test('extractJson handles fences, chatter and nested braces in strings', () => {
  assert.deepStrictEqual(B.extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepStrictEqual(B.extractJson('Sure! Here it is: {"a":"x } y","b":[1,2]} Thanks'), { a: 'x } y', b: [1, 2] });
  assert.strictEqual(B.extractJson('no json here'), undefined);
  assert.strictEqual(B.extractJson('{"a": [1, 2'), undefined);
});

/* ---------------- provider adapters ---------------- */
test('providers: OpenAI request uses max_completion_tokens, Groq uses max_tokens, images as image_url', () => {
  const img = [{ dataUrl: 'data:image/jpeg;base64,AAAA' }];
  const o = B.AI_PROVIDERS.openai.buildRequest({ apiKey: 'k', model: 'm', system: 's', user: 'u', images: img, maxTokens: 100 });
  const ob = JSON.parse(o.init.body);
  assert.strictEqual(o.url, 'https://api.openai.com/v1/chat/completions');
  assert.strictEqual(ob.max_completion_tokens, 100);
  assert.strictEqual(ob.messages[1].content[2].image_url.url, img[0].dataUrl);
  assert.strictEqual(o.init.headers.Authorization, 'Bearer k');
  const g = B.AI_PROVIDERS.groq.buildRequest({ apiKey: 'k', model: 'm', system: 's', user: 'u', images: [], maxTokens: 50 });
  assert.strictEqual(JSON.parse(g.init.body).max_tokens, 50);
  assert.strictEqual(g.url, 'https://api.groq.com/openai/v1/chat/completions');
  const c = B.AI_PROVIDERS.custom.buildRequest({ apiKey: 'k', model: 'm', baseUrl: 'https://x.test/v1/', system: 's', user: 'u', images: [], maxTokens: 50 });
  assert.strictEqual(c.url, 'https://x.test/v1/chat/completions');
});

test('providers: Anthropic request shape and response parsing', () => {
  const a = B.AI_PROVIDERS.anthropic.buildRequest({ apiKey: 'k', model: 'claude-x', system: 'sys', user: 'u', images: [{ dataUrl: 'data:image/png;base64,QQ==' }], maxTokens: 10 });
  const body = JSON.parse(a.init.body);
  assert.strictEqual(a.url, 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(a.init.headers['x-api-key'], 'k');
  assert.strictEqual(body.system, 'sys');
  assert.strictEqual(body.messages[0].content[1].source.media_type, 'image/png');
  assert.match(body.messages[0].content[0].text, /^Screenshot 1/);
  assert.deepStrictEqual(B.AI_PROVIDERS.anthropic.parseResponse({ content: [{ type: 'text', text: 'hi' }], stop_reason: 'max_tokens' }), { text: 'hi', finishReason: 'length' });
});

test('providers: error classification', () => {
  const p = B.AI_PROVIDERS.openai;
  assert.strictEqual(p.parseError(401, {}).code, 'AI_AUTH');
  assert.strictEqual(p.parseError(404, { error: { message: 'The model `x` does not exist' } }).code, 'AI_MODEL');
  assert.strictEqual(p.parseError(400, { error: { code: 'model_not_found', message: 'nope' } }).code, 'AI_MODEL');
  assert.strictEqual(p.parseError(429, {}).code, 'AI_RATE_LIMIT');
  assert.strictEqual(p.parseError(503, {}).code, 'AI_UNAVAILABLE');
  assert.strictEqual(B.AI_PROVIDERS.anthropic.parseError(529, { error: { type: 'overloaded_error' } }).code, 'AI_UNAVAILABLE');
  assert.strictEqual(B.AI_PROVIDERS.anthropic.parseError(401, { error: { type: 'authentication_error' } }).code, 'AI_AUTH');
});

test('providers: custom base URL validation', () => {
  assert.match(B.validateBaseUrl('custom', ''), /Enter/);
  assert.match(B.validateBaseUrl('custom', 'http://evil.test'), /https/);
  assert.strictEqual(B.validateBaseUrl('custom', 'http://localhost:1234/v1'), '');
  assert.strictEqual(B.validateBaseUrl('openai', ''), '');
});

test('aiService.generateJson refuses to run without a tested connection', async () => {
  reset();
  await assert.rejects(B.ai.generateJson({ system: 's', user: 'u' }), (e) => e.code === 'AI_NOT_READY');
});

test('aiService.testConnection reports auth failures with guidance (mocked fetch)', async () => {
  const realFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key', code: 'invalid_api_key' } }), { status: 401 });
  try {
    const r = await B.ai.testConnection({ provider: 'openai', baseUrl: '', model: 'gpt-x' }, 'sk-bad');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'AI_AUTH');
    assert.match(r.hint, /API key/);
  } finally { global.fetch = realFetch; }
});

test('aiService.testConnection succeeds on a well-formed response (mocked fetch)', async () => {
  const realFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }), { status: 200 });
  try {
    const r = await B.ai.testConnection({ provider: 'groq', baseUrl: '', model: 'llama' }, 'gsk_x');
    assert.strictEqual(r.ok, true);
  } finally { global.fetch = realFetch; }
});

test('aiService.generateJson retries a non-JSON answer once, then parses (mocked fetch)', async () => {
  reset();
  await B.saveSection('ai', { provider: 'openai', model: 'gpt-x' });
  await B.saveApiKey('sk-good-12345678');
  const fp = await B.aiConfigFingerprint({ provider: 'openai', baseUrl: '', model: 'gpt-x' }, 'sk-good-12345678');
  await B.saveSection('ai', { provider: 'openai', model: 'gpt-x', lastTest: { ok: true, fp } });
  const answers = ['Sorry, here you go', '{"scenarios":[{"category":"Functional","scenario":"Verify that a"}]}'];
  let calls = 0;
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    assert.ok(!String(init.body).includes('sk-good'), 'key never placed in the body');
    return new Response(JSON.stringify({ choices: [{ message: { content: answers[calls++] }, finish_reason: 'stop' }] }), { status: 200 });
  };
  try {
    const j = await B.ai.generateJson({ system: 's', user: 'u' });
    assert.strictEqual(calls, 2);
    assert.strictEqual(j.scenarios.length, 1);
  } finally { global.fetch = realFetch; }
});

/* ---------------- prompts + normalizers ---------------- */
test('ATS: prompt states count/categories; normalizer enforces categories, dedupes and trims to count', () => {
  const input = { title: 'Reset password', description: 'desc', additional: '', categories: ['Functional', 'Negative'], count: 3, hasImage: false };
  const p = B.buildAtsPrompt(input);
  assert.match(p.user, /exactly 3/);
  assert.match(p.user, /Functional, Negative/);
  const r = B.normalizeAts({ scenarios: [
    { category: 'functional', scenario: '1. Verify that A' },
    { category: 'Security', scenario: 'Verify that S' },
    { category: 'Negative', scenario: 'Verify that A' },
    { category: 'Negative', scenario: 'Verify that B' },
    { category: 'Functional', scenario: 'Verify that C' },
    { category: 'Functional', scenario: 'Verify that D' }
  ] }, input);
  assert.deepStrictEqual(r.scenarios.map((s) => s.text), ['Verify that A', 'Verify that B', 'Verify that C']);
  assert.strictEqual(r.scenarios[0].category, 'Functional');
  assert.ok(r.warnings.some((w) => /not configured/.test(w)));
  assert.strictEqual(B.formatAts(r.scenarios).split('\n')[0], '1. [Functional] Verify that A');
});

test('Test cases: only configured headers, ids filled, arrays become numbered steps', () => {
  const input = { title: 't', description: 'd', headers: ['Test Case ID', 'Test Steps', 'Expected Result'], categories: ['Functional'], count: 2 };
  const r = B.normalizeTestCases({ testCases: [
    { 'test case id': '', 'Test Steps': ['Open page', 'Click save'], 'Expected Result': 'Saved', Extra: 'x' },
    { 'Test Case ID': 'TC_009', 'Test Steps': '1. a', 'Expected Result': 'b' },
    { 'Test Case ID': 'TC_010', 'Test Steps': '1. a', 'Expected Result': 'b' }
  ] }, input);
  assert.strictEqual(r.rows.length, 2, 'duplicate (ignoring id) removed');
  assert.deepStrictEqual(Object.keys(r.rows[0]), input.headers);
  assert.strictEqual(r.rows[0]['Test Case ID'], 'TC_001');
  assert.strictEqual(r.rows[0]['Test Steps'], '1. Open page\n2. Click save');
  assert.ok(r.warnings.some((w) => /not configured/.test(w)));
  const tsv = B.rowsToTsv(input.headers, r.rows);
  assert.strictEqual(tsv.split('\n')[0], 'Test Case ID\tTest Steps\tExpected Result');
  assert.match(tsv, /"1\. Open page\n2\. Click save"/);
});

test('Bug: only allowed dropdown values are kept; dates validated', () => {
  const fields = [
    { label: 'Bug Title', type: 'text' }, { label: 'Priority', type: 'select', options: ['P1', 'P2'] },
    { label: 'Severity', type: 'select', options: ['High', 'Low'] }, { label: 'Reported Date', type: 'date' },
    { label: 'Steps to Reproduce', type: 'textarea' }
  ];
  const r = B.normalizeBug({ bug: { 'bug title': 'Login\n button broken', Priority: 'p1', Severity: 'Blocker', 'Reported Date': '25/11/2026', 'Steps to Reproduce': ['Open', 'Click'] } }, { fields });
  assert.strictEqual(r.values['Bug Title'], 'Login button broken');
  assert.strictEqual(r.values.Priority, 'P1');
  assert.strictEqual(r.values.Severity, '');
  assert.strictEqual(r.values['Reported Date'], '2026-11-25');
  assert.strictEqual(r.values['Steps to Reproduce'], '1. Open\n2. Click');
  assert.ok(r.warnings.some((w) => /Blocker/.test(w)));
  const p = B.buildBugPrompt({ description: 'x', fields, hasImage: false });
  assert.match(p.user, /"P1", "P2"/);
});

test('Daily status: execution numbers are rendered from inputs only, missing ones say "not provided"', () => {
  const full = B.executionSentences({ feature: 'Checkout', executed: '40', passed: '35', failed: '3', blocked: '2', defects: '4' });
  assert.strictEqual(full.execution, 'We executed 40 test cases for Checkout, out of which 35 passed, 3 failed, and 2 are currently blocked.');
  assert.strictEqual(full.defects, 'During testing, we identified 4 defects.');
  const partial = B.executionSentences({ executed: '10', passed: '9' });
  assert.match(partial.execution, /^We executed 10 test cases, out of which 9 passed\. The failed and blocked counts were not provided\.$/);
  const none = B.executionSentences({});
  assert.strictEqual(none.execution, 'Test execution numbers were not provided for this update.');
  assert.strictEqual(none.defects, 'The number of defects identified was not provided.');
  assert.strictEqual(B.executionSentences({ defects: '0' }).defects, 'No new defects were identified during this testing cycle.');
  assert.strictEqual(B.executionSentences({ executed: '1', passed: '1' }).execution.startsWith('We executed 1 test case,'), true);
});

test('Daily status: fact validation', () => {
  assert.match(B.validateStatusFacts({ executed: '5', passed: '4', failed: '3' }), /cannot be more than/);
  assert.match(B.validateStatusFacts({ passed: '-1' }), /whole number/);
  assert.match(B.validateStatusFacts({ executed: '2.5' }), /whole number/);
  assert.strictEqual(B.validateStatusFacts({ executed: '5', passed: '3', failed: '1', blocked: '1' }), '');
});

test('Daily status: spoken structure, AI text ignored where no facts, invented numbers flagged', () => {
  const input = { activities: [{ label: 'Manual Test Case', context: 'Prepared login test cases' }], facts: { executed: '12', passed: '10', failed: '2', planned: 'regression of payments' }, defectDetails: '', automationContext: '', additional: '', hour: 9 };
  const p = B.buildDailyStatusPrompt(input);
  assert.match(p.user, /<input name="risks_and_blockers">\(not provided\)<\/input>/);
  assert.match(p.system, /Do not invent numbers/);
  const r = B.composeDailyStatus({
    activitiesCompleted: 'Yesterday, we completed testing of the login feature and executed 99 extra checks.',
    automationProgress: 'We automated 50 scripts.',          // no automation facts -> must be ignored
    plannedActivities: 'Next, our focus will be on regression of payments.',
    risksAndBlockers: 'There is a major outage.',            // no risk facts -> must be ignored
    defectsDetail: 'They were shared with developers.'       // no defect details -> ignored
  }, input);
  const parts = r.text.split('\n\n');
  assert.ok(r.text.startsWith('Today'), 'status starts with "Today"');
  assert.strictEqual(parts[0], 'Today, we completed testing of the login feature and executed 99 extra checks.', '"Yesterday" rewritten to "Today"');
  assert.match(parts[1], /^We executed 12 test cases, out of which 10 passed, and 2 failed\. The blocked count was not provided\.$/);
  assert.strictEqual(parts[2], 'The number of defects identified was not provided.');
  assert.strictEqual(parts[3], 'An automation progress update was not provided.');
  assert.strictEqual(parts[4], 'Next, our focus will be on regression of payments.');
  assert.strictEqual(parts[5], 'No risks or blockers were provided for this update.');
  assert.strictEqual(parts[6], "That's the QA update from my side. Thank you.");
  assert.ok(!/Good (morning|afternoon|evening)/.test(r.text), 'no greeting before "Today"');
  assert.ok(!r.text.includes('50 scripts') && !r.text.includes('outage'));
  assert.ok(r.warnings.some((w) => /99/.test(w)), 'invented number flagged');
  assert.ok(B.composeDailyStatus({}, Object.assign({}, input, { activities: [], facts: {} })).text.startsWith('Today, details of the testing activities completed were not provided.'));
  assert.strictEqual(B.startWithToday('I tested the login page.'), 'Today, I tested the login page.');
  assert.strictEqual(B.startWithToday('We completed QA.'), 'Today, we completed QA.');
});

test('Test Case prompt: Title/Description optional; imported ATS scenarios drive generation', () => {
  const p = B.buildTestCasePrompt({ title: '', description: '', atsScenarios: [{ category: 'Functional', text: 'Verify that login works' }, { category: 'Negative', text: 'Verify that a wrong password is rejected' }], headers: ['ID', 'Scenario'], categories: ['Functional'], count: 5 });
  assert.ok(!/<input name="title">/.test(p.user) && !/<input name="description">/.test(p.user), 'empty story fields omitted');
  assert.match(p.user, /ATS-1 \[Functional\] Verify that login works\nATS-2 \[Negative\] Verify that a wrong password is rejected/);
  assert.match(p.user, /cover every scenario with at least one test case/);
  const q = B.buildTestCasePrompt({ title: 'Login', description: 'User logs in', headers: ['ID'], categories: ['Functional'], count: 5 });
  assert.match(q.user, /<input name="title">Login<\/input>/);
  assert.ok(!/acceptance_test_scenarios/.test(q.user));
});

test('Bug generation fills Module/Screen/Assigned To/Comments; Bug Status defaults to New; Comments carry missing context', () => {
  const fields = [{ label: 'Module', type: 'text' }, { label: 'Screen', type: 'text' }, { label: 'Assigned To', type: 'select', options: ['Frontend', 'Backend'] }, { label: 'Bug Status', type: 'select', options: ['New', 'Open'] }, { label: 'Comments', type: 'textarea' }];
  const p = B.buildBugPrompt({ description: 'x', fields });
  assert.match(p.system, /Fill EVERY other field/);
  assert.match(p.system, /"Module"/);
  assert.match(p.system, /"Screen"/);
  assert.match(p.system, /Assigned To = the team most likely to fix it/);
  assert.match(p.system, /"Comments"/);
  const r = B.normalizeBug({ missingContext: ['Browser version'], bug: { Module: 'Authentication', Screen: 'Login', 'Assigned To': 'frontend' } }, { fields });
  assert.strictEqual(r.values['Assigned To'], 'Frontend');
  assert.strictEqual(r.values['Bug Status'], 'New');
  assert.strictEqual(r.values.Comments, 'Missing context to confirm with the reporter: Browser version.');
  const r2 = B.normalizeBug({ bug: { Comments: 'Seen on every attempt.' } }, { fields });
  assert.strictEqual(r2.values.Comments, 'Seen on every attempt.');
});

/* ---------------- screenshots / image generation ---------------- */
test('image rejections are classified as AI_IMAGES (not "model not found")', () => {
  const o = B.AI_PROVIDERS.openai;
  assert.strictEqual(o.parseError(400, { error: { message: 'Invalid content type. image_url is only supported by certain models.', code: null } }).code, 'AI_IMAGES');
  const g = B.AI_PROVIDERS.groq;
  assert.strictEqual(g.parseError(400, { error: { message: "'messages.1' : for 'role:user' the following must be satisfied[('messages.1.content' : value must be a string)]" } }).code, 'AI_IMAGES');
  assert.strictEqual(g.parseError(413, {}).code, 'AI_IMAGES');
  assert.strictEqual(o.parseError(404, { error: { message: 'The model `x` does not exist' } }).code, 'AI_MODEL');
  assert.strictEqual(B.AI_PROVIDERS.anthropic.parseError(400, { error: { message: 'This model does not support image input' } }).code, 'AI_IMAGES');
});

test('screenshot analysis is requested and summarised; prompts state the image count', () => {
  const p = B.buildAtsPrompt({ title: 't', description: 'd', categories: ['UI'], count: 5, imageCount: 2 });
  assert.match(p.user, /2 screenshots are attached/);
  assert.match(p.user, /read all visible text \(OCR\)/);
  assert.match(p.user, /"screenshotAnalysis"/);
  assert.ok(!/screenshot/i.test(B.buildAtsPrompt({ title: 't', description: 'd', categories: ['UI'], count: 5 }).user));
  const s = B.summarizeScreenshotAnalysis({ screenshotAnalysis: { screens: [{ purpose: 'Login page', visibleText: ['Email', 'Password', 'Sign in'], uiElements: [{ type: 'field', label: 'Email' }, { type: 'field', label: 'Password' }, { type: 'button', label: 'Sign in' }] }] } }, { imageCount: 1 });
  assert.match(s.summary, /1 screen\(s\), 3 UI element\(s\) \(2 fields, 1 button\), 3 text item\(s\) read\. Recognised: Login page\./);
  assert.match(B.summarizeScreenshotAnalysis({}, { imageCount: 1 }).warning, /did not report/);
  assert.deepStrictEqual(B.summarizeScreenshotAnalysis({}, { imageCount: 0 }), { summary: '', warning: '' });
});

test('bug prompt uses all four inputs; empty optional ones are "not provided"; missingContext returned', () => {
  const fields = [{ label: 'Bug Title', type: 'text' }, { label: 'Expected Result', type: 'textarea' }];
  const p = B.buildBugPrompt({ testScenario: 'TC_001 - Valid login', expected: 'Dashboard opens', actual: '', description: 'Login button does nothing', fields, imageCount: 1 });
  assert.match(p.user, /<input name="test_scenario">TC_001 - Valid login<\/input>/);
  assert.match(p.user, /<input name="expected_result">Dashboard opens<\/input>/);
  assert.match(p.user, /<input name="actual_result">\(not provided\)<\/input>/);
  assert.match(p.user, /<input name="bug_description">Login button does nothing<\/input>/);
  assert.match(p.user, /1 screenshot is attached/);
  assert.match(p.system, /compare the expected behaviour with the actual behaviour/);
  assert.match(p.system, /do NOT assume it/);
  const r = B.normalizeBug({ missingContext: ['Actual result', ' ', 'Browser'], bug: { 'Bug Title': 'X' } }, { fields });
  assert.deepStrictEqual(r.missingContext, ['Actual result', 'Browser']);
});

test('image payloads: labelled parts, OpenAI high detail, Anthropic base64', () => {
  const img = [{ dataUrl: 'data:image/jpeg;base64,AAAA', name: 'login.png' }];
  const o = JSON.parse(B.AI_PROVIDERS.openai.buildRequest({ apiKey: 'k', model: 'm', system: 's', user: 'u', images: img, maxTokens: 1 }).init.body);
  assert.deepStrictEqual(o.messages[1].content.map((c) => c.type), ['text', 'text', 'image_url']);
  assert.strictEqual(o.messages[1].content[1].text, 'Screenshot 1 (login.png):');
  assert.strictEqual(o.messages[1].content[2].image_url.detail, 'high');
  const g = JSON.parse(B.AI_PROVIDERS.groq.buildRequest({ apiKey: 'k', model: 'm', system: 's', user: 'u', images: img, maxTokens: 1 }).init.body);
  assert.strictEqual(g.messages[1].content[2].image_url.detail, undefined);
});

test('generateJson refuses images early when Test Connection found the model has no vision', async () => {
  reset();
  await B.saveSection('ai', { provider: 'openai', model: 'text-only' });
  await B.saveApiKey('sk-vision-12345678');
  const fp = await B.aiConfigFingerprint({ provider: 'openai', baseUrl: '', model: 'text-only' }, 'sk-vision-12345678');
  await B.saveSection('ai', { provider: 'openai', model: 'text-only', lastTest: { ok: true, fp, vision: false } });
  let called = false;
  const realFetch = global.fetch;
  global.fetch = async () => { called = true; throw new Error('should not be called'); };
  try {
    await assert.rejects(B.ai.generateJson({ system: 's', user: 'u', images: [{ dataUrl: 'data:image/jpeg;base64,AAAA' }] }), (e) => e.code === 'AI_IMAGES' && /screenshots are kept/i.test(e.hint));
    assert.strictEqual(called, false);
  } finally { global.fetch = realFetch; }
});

/* ---------------- rich text (paste numbering) ---------------- */
test('richtext: ordered lists keep their numbers', () => {
  const T = (v) => ({ nodeType: 3, nodeValue: v });
  const E = (tag, kids = [], attrs = {}) => ({ nodeType: 1, tagName: tag, childNodes: kids.map((k) => (typeof k === 'string' ? T(k) : k)), getAttribute: (a) => attrs[a] ?? null, hidden: false });
  const body = E('BODY', [E('OL', [E('LI', [E('P', ['Open app'])]), E('LI', ['Click'])], { start: '3' })]);
  assert.strictEqual(self.BSFH_htmlToText(body), '3. Open app\n4. Click');
});
