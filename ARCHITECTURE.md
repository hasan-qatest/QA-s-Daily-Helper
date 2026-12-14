# QA's Daily Helper — Architecture

## 1. Starting point (assessment of Bug Sheet Fill Helper v1.1.1)

| Area | Finding | Decision |
|---|---|---|
| Stack | MV3 side panel, vanilla JS, no build, Google Apps Script backend, `chrome.identity` OAuth plus server-side tokeninfo check | **Kept.** It is secure, dependency-free and already working. |
| Hand-pick | background ↔ content-script session in `chrome.storage.session`, on-demand injection, optional host permission | **Kept**, plus auto-advance in the panel. No protocol change. |
| Draft / preview / submit flow | Stable and well tested | **Kept**. Fields now come from settings. |
| Apps Script | Single-row write, fixed 15 headers, per-cell format, no idempotency | **Extended to 2.0.0**: multi-row writes, configurable headers, creation of missing columns, idempotent `submissionId`, column-level typed-column handling, rollback on failure. Old clients still work. |
| Settings | One flat object (sheet + script URL) | **Replaced** by independent sections with automatic migration. |
| Technical debt | Single-purpose side panel script; `confirm()` dialogs; no shared UI layer | Split into a shell plus one module per tab, with shared `core/ui.js`. |

## 2. Component view

```
┌──────────────────────────────── Side panel (sidepanel.html) ────────────────────────────────┐
│ sidepanel.js (shell: tabs, banner, settings link, AI gate)                                   │
│  tabs/ats.js  tabs/testcase.js  tabs/bug.js  tabs/automation.js  tabs/status.js              │
│        │             │              │              │                 │                       │
│        └───── B.ai.generateJson ────┴──────────────┘                 │                       │
│                      │          B.callScript (sheets)                │                       │
│  core/store.js  ◄────┴── workspace: ats / testCases / automation / activity ──┘             │
│  core/ui.js · core/crypto.js · services/screenshot.js · services/zip.js · automation/*      │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
        │ chrome.runtime messages (hand-pick)                │ fetch (HTTPS)
        ▼                                                    ▼
 background.js (service worker) ──inject──► content.js   AI provider (OpenAI / Anthropic / Groq / compatible)
                                                          Apps Script web app ──► Google Sheets
 settings/ (4 sections, profiles, import/export)      preview/ (bug review + submit)
```

### Responsibilities

| Layer | Files | Responsibility |
|---|---|---|
| Configuration | `scripts/config.js`, `core/store.js` | Defaults, normalisation and validation per section, v1 migration, profiles, import/export, getting bug fields from settings |
| Data management | `core/store.js` (workspace) | Data shared across tabs: ATS, test cases, automation summary, 14-day activity log |
| Security | `core/crypto.js`, `shared.js` (`redact`) | Encrypted API key (non-extractable AES-GCM key in IndexedDB), log redaction |
| AI integration | `ai/providers.js`, `ai/aiService.js` | Provider adapters (request/response/error mapping), connection test, gated generation, retry/back-off, JSON extraction |
| Domain logic | `ai/prompts.js`, `automation/*` | Prompts and **normalisers that enforce Settings** (categories, headers, counts, dropdown values), framework scaffolds, generator |
| Integrations | `shared.js` (`callScript`), `apps-script/Code.gs` | Google sign-in, Apps Script protocol, sheet writes |
| Browser APIs | `background.js`, `content.js`, `services/screenshot.js`, `ui.download` | Side panel, hand-pick, tab capture, file download (no `downloads` permission) |
| UI | `core/ui.js`, `sidepanel/*`, `settings/*`, `preview/*` | Components, notifications, dialogs, busy states. Text only, no untrusted HTML. |
| Errors | `AppError` (`shared.js`), per-module hints | Classified codes (`AI_AUTH`, `AI_MODEL`, `AI_RATE_LIMIT`, `NETWORK`, `ZIP_*`, `WRITE_FAILED`, …), each with a message and recovery guidance |

## 3. Key flows

### 3.1 AI generation (all tabs)
```
Tab → validate inputs → B.panel.requireAi()
      → B.getAiStatus(): model set? key saved? lastTest.ok? fingerprint(provider|url|model|key) == tested?
      → prompts.buildXPrompt(input + Settings)
      → aiService.generateJson → provider.buildRequest → fetch
           ├─ 429 / 5xx / network → retry (≤2, back-off, honours Retry-After)
           ├─ 401/403/404/400 → classified AppError + hint (no retry)
           └─ 200 → parseResponse → extractJson (fences/chatter) → non-JSON? ask once more
      → prompts.normalizeX(json, Settings)  (enforce categories/headers/count/options, dedupe)
      → editable UI → workspace + activity log
```

### 3.2 Sheet submission (Test Case rows / Bug row)
```
Confirm dialog → submissionId (kept while content unchanged)
→ callScript(action, {rows|data, headers, createMissingColumns, submissionId})
→ chrome.identity token → Apps Script doPost
   → tokeninfo: aud == OAUTH_CLIENT_ID, email == ALLOWED_EMAIL
   → validate payload (lengths, date format, limits) → LockService
   → cache hit on submissionId? return previous result (duplicate:true)
   → map headers; duplicates → error; missing used headers → append at end of row 1
   → per column: setNumberFormat('@') + flush (typed column → skip, apostrophe-guard formulas)
     setValues + flush; any failure → clear this request's cells, error names column
   → cache result 6 h → JSON
AUTH_FAILED (before any write) → one retry with a fresh token; other errors are never retried automatically.
```

### 3.3 Hand-pick auto-advance
```
👆 click (user gesture: permissions.request) → START → background injects richtext.js + content.js → ACTIVATE
page mouse selection → CONTENT_RESULT → background endCapture → RESULT → panel applyCapture
   success → next EMPTY visible field after this one? → START(next) (no prompt needed) : stop
   invalid date/option → re-arm the same field
   Esc / tab switch / navigation / click active 👆 → stop (no loop: advances only forward, only after a capture)
```

### 3.4 Automation generation
```
Sources (workspace ATS/TC, ≤30 each) + framework/language + notes
 ├─ no ZIP:  scaffold(framework, language) + API description → AI writes pages/tests/data only
 │           (paths limited to pages/tests/data dirs, scaffold files cannot be overwritten)
 └─ ZIP:     readZip (traversal/encryption/zip64/bomb/limits) → skip deps/build dirs → detect stack
             → choose context files (configs, base page, fixtures, pages, ≤3 tests; ≤60k chars)
             → AI returns add/modify (modify only files seen in full) → merge, keep everything else byte-for-byte
→ README / QA_DAILY_HELPER_CHANGES.md → createZip → readZip verification → Download enabled
```

### 3.5 Daily Status
The selected activities are combined with facts from the workspace (current ATS and test-case summaries, the automation summary, today's activity log) and the user's Additional Information. The prompt asks for one section per selected activity, 10 lines each. The normaliser keeps only the selected headings, in order.

## 4. Storage map (`chrome.storage.local`)

| Key | Content |
|---|---|
| `qadh_settings` | `{schema:2, ai, sheets, jira, evaluation, ats, testCase, bug}`, with no secrets. `ai` has `model`, `fallbackModel`, `lastTest`, `fallbackTest`; `jira` has `siteUrl`, `email`, `projectKey`, `projectName`, `lastTest` (the token only as a SHA-256 fingerprint); `evaluation` has `atsSheetUrl`, `tcSheetUrl`, `atsTest`, `tcTest` |
| `qadh_secrets` | Named secrets `{apiKey, jiraToken}`, each `{iv, ct}` (AES-GCM ciphertext) |
| `qadh_jira_cache` | Last loaded issue list of the selected project (key, title, type, status), cleared when the Jira settings or project change |
| `qadh_profiles` | Named exports (no secrets) |
| `qadh_workspace` | `{ats, testCases, automation, dailyStatus, activity[], evaluations: {ats, tc}}`. ATS scenarios carry stable ids (`ATS-n`) and flags `manual` / `addedBy: 'evaluation'`; test case rows carry hidden `_uid` / `_manual` / `_eval` keys that are stripped before copy and submit |
| `bsfh_draft` | Bug form draft (unchanged key from v1), including the bug context inputs (`context`: testScenario, expected, actual) |
| `qadh_attach_ats` / `qadh_attach_testcase` / `qadh_attach_bug` | Screenshots attached to each record (up to 5 JPEG data URLs, `unlimitedStorage`), restored after any page reload (Settings, Preview) |
| `qadh_apis` | Rest Assured API configuration collection |
| `bsfh_settings` | v1 settings, kept read-only for rollback |
| `qadh_ui` | Tab to restore after Settings or Preview (30-minute expiry) |

`chrome.storage.session` holds `bsfh_capture` (the active hand-pick session). IndexedDB `qadh_keys` holds the non-extractable AES key.

## 5. Permission model

| Permission | Why |
|---|---|
| `sidePanel`, `storage`, `scripting`, `identity` | Panel UI, settings and workspace, on-demand content script, Google token |
| Hosts: `script.google.com`, `script.googleusercontent.com` | Apps Script (with redirect) |
| Hosts: `api.openai.com`, `api.anthropic.com`, `api.groq.com` | AI providers called from extension pages |
| Optional `<all_urls>` | Requested per origin only: first hand-pick, first Capture tab, a custom AI base URL, or the Jira site (on Test Jira Connection) |

## 5b. Additions in 2.1.0

- **Screenshots.** `services/screenshot.js` keeps a per-record gallery and persists it under `qadh_attach_<record>`. The root cause of lost images was that Settings and Preview navigation reloads the panel page, which wiped the in-memory state.
- **Vision.**
  - Test Connection sends a tiny generated image (`probeVision`) and stores `lastTest.vision`.
  - `generateJson` refuses images early when `vision === false`, and also checks the total size and format.
  - Provider adapters label each image part. `B.isImageRejection` classifies "images not supported" errors from every provider before model errors.
  - Prompts add a screenshot task (OCR, UI elements, screen purpose) and request a `screenshotAnalysis`, which `B.summarizeScreenshotAnalysis` shows to the user.
- **Bug from a test case.** `testcase.js` `reportBug(row)` calls `B.panel.select('bug')` and then `B.tabs.bug.prefillFromTestCase({id, scenario, expected})`, which awaits the Bug tab's `initPromise`, confirms before replacing, fills the fields and focuses Describe the Bug.
- **Frameworks.**
  - `B.FRAMEWORKS` holds the compatibility matrix (`languages`, `defaultLanguage`, `locked`, `api`), checked by `B.isCompatible` in the UI, the scaffold dispatcher and the generator.
  - `automation/templates-extra.js` registers `B.EXTRA_SCAFFOLDS['fw:lang']` for Playwright Java, Selenium Java, Cypress JS/TS and Cucumber JS.
  - `automation/restassured.js` builds the Rest Assured project deterministically from `qadh_apis` (no AI): `normalizeApi`, `validateApi`, `buildProject`.
- **Daily Status.** `prompts.js` renders the count sentences with `executionSentences` (never AI). The AI only phrases the supplied narrative facts. `composeDailyStatus` assembles the fixed structure, forces "not provided" wherever there were no facts, and flags numbers that were not in the inputs.

## 5c. Additions in 2.3.0

- **Fallback model** (`ai/aiService.js`). `generateJson` runs the primary through `runModel`. On **any** error it runs the fallback once, if `getAiStatus().fallback.ready` holds: a different model id, tested with a fingerprint of `{...ai, model: fallbackModel}`. While a fallback is waiting, the primary makes 2 attempts and timeouts are not retried. `onModel(meta)` / `B.ai.lastRun` report `{model, role, primaryError}`, and `B.modelNote` renders it for the user. If both fail, the error is `AI_BOTH_FAILED` with both labelled messages. `listModels` reads `/models` and never throws.
- **Jira Cloud** (`services/jira.js`). REST v3 with Basic auth (email:token), `credentials: 'omit'` and a 20 s timeout; the host permission is requested at click time. Calls: `/myself`, paged `/project/search`, `POST /search/jql` with `nextPageToken` (falling back to the classic `/search` on 404/405/410; this is a read-only query), and `/issue/{key}`. Descriptions in Atlassian Document Format are converted to text by `adfToText`. HTTP and network errors map to `JIRA_AUTH`, `JIRA_FORBIDDEN`, `JIRA_NOT_FOUND`, `JIRA_RATE_LIMIT`, `JIRA_UNAVAILABLE`, `JIRA_TIMEOUT`, `JIRA_NETWORK` and `JIRA_PERMISSION`, with messages that start "Jira:". Nothing is ever written to Jira.
- **Story picker** (`sidepanel/components.js`, `B.createStoryPicker`). It shows the cached list at once, then loads all pages with progress. Search filters by key or title, refresh reloads, and picking fetches the issue and fills the form (inline confirm before replacing typed text).
- **Evaluation** (`services/evaluation.js` + `B.createEvaluationPanel`).
  - **Read.** `B.evalSheet.read` calls the Apps Script `read` action (Code.gs 2.1.0, read-only, at most 2,000 rows × 40 columns). `parse` maps fixed columns (ATS: A/B/C; TC: configured headers in order) and numbers duplicate ids.
  - **Classify.** `buildPrompt` fences the items as `<input>` data. The AI returns per-item relevance, quality, recommendation and suggestions, plus duplicates and missing items. `normalize` validates ids, categories and fields, converts 0–10 quality ratings, drops existing or unknown missing items, and never rewrites the ID column.
  - **Score.** `score` is pure: 0.40 coverage + 0.25 relevance + 0.25 quality + 0.10 no-duplicates, with overlapping duplicate groups merged (union-find), plus a per-category breakdown and explanation lines.
  - **Apply.** The tabs apply Remove / Apply suggested wording / Add only through inline confirmations. Evaluation results are stored in `workspace.evaluations`.
- **Per-scenario removal** (`tabs/testcase.js`). `relatedRows(atsId)` finds generated rows that mention the id with `\bATS[-_ ]?n(?!\d)`; manual rows are excluded. The inline prompt removes the scenario with or without those rows.
- **Shell.**
  - `B.ui.toast(kind, text, ms, scope)` mounts the toast inside the owning tab's panel (the default scope is the visible tab), so a message never shows on another tab.
  - `B.panel.clearAll()` calls every tab's `clearAll()` and removes `qadh_workspace`, `bsfh_draft`, the flash message and all `qadh_attach_*`; settings, secrets, `qadh_apis` and profiles stay.
- **Common locator file** (`automation/locators.js`).
  - `B.LOCATOR_SPECS['fw:lang']` defines, for each of the 11 UI combinations, the file path, the style (object / Java / Python), an example and an inline-locator pattern. `B.locatorRules` adds the convention to the AI prompt.
  - `validator.js` reports `locator-file-missing`, `locator-file-empty`, `locator-not-imported`, `locator-inline` and `locator-missing-key` (`B.parseLocatorFile` / `B.locatorRefs`). Any of these sends the files back through the existing repair loop.
- **GUIDE.html** (`automation/guide.js`). `buildGuideHtml` writes a static page: CSP `default-src 'none'`, no scripts, every README character escaped by `B.markdownToHtml`. It covers what to change (locators or API definitions, configuration from `CONFIG_HINTS`, test data) and how to install and run. `generator.addGuide` adds it to every ZIP, including Rest Assured; for an existing project it is added only if the project has none.

## 6. Extending

- **New AI provider:** add an adapter in `B.AI_PROVIDERS` (`buildRequest`, `parseResponse`, `parseError`) and its host in `manifest.json`. No tab changes are needed. OpenAI-compatible APIs already work through "custom".
- **New framework or language:** add a scaffold and an API description in `automation/templates.js` and list it in `B.FRAMEWORKS` / `B.LANGUAGES`.
- **New tab:** add a panel section and register it as `B.tabs[id] = { init, onShow, beforeLeave, clearAll }` (`clearAll` is called by the header's Clear All).
- **New framework or language (locators):** add its entry to `B.LOCATOR_SPECS` so the prompt, validator, README and GUIDE know where its selectors live.
