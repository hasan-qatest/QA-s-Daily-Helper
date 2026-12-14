# QA Test Execution Report — QA's Daily Helper 2.5.0

## 2.5.0 (2026-12-14, manifest 2.5.0, Apps Script 2.1.0 unchanged)

| Suite | Executed | Passed | Failed | Skipped |
|---|---|---|---|---|
| Unit tests (2 new: id removal, remembered profile) | 95 | 94 | 0 | 1 (no TypeScript compiler) |
| End-to-end in Chromium (real extension; AI, models list and Jira **simulated**) | 70 | 70 | 0 | 0 |

| ID | Check | Result |
|---|---|---|
| V25-01 | Daily Status with ATS ticked: the request states the total of **all** ATS (generated + manual + added from evaluation) with the breakdown; the generation-time "Generated N" count is not sent | PASS |
| V25-02 | Settings: save a profile → it is selected; change ATS count + Save → the profile is updated; reopen Settings → the same profile is selected and the tested AI connection is kept | PASS |
| BUGICON-01 / BUG-03 (updated) | Bug icon on a row "TC_002" / "Test Scenario value 2 (covers ATS-2)" fills Test Scenario with "Test Scenario value 2" only; that text is what is sent to the AI | PASS |
| Layout | ATS and Test Case Generate buttons in the Screenshot section (screenshots 21, 27) | PASS (visual check) |

**Defect found while testing:** Daily Status could read the ATS list before the ATS tab finished saving a just-added item. It now saves the ATS and Test Case tabs first (V25-01 failed once in 3 runs before this fix; it passed in the full run after the fix).

---

# QA Test Execution Report — QA's Daily Helper 2.4.0

## 2.4.0 (2026-12-14, manifest 2.4.0, Apps Script 2.1.0 unchanged)

| Suite | Executed | Passed | Failed | Skipped |
|---|---|---|---|---|
| Unit tests (`node --test tests/*.test.js`, 3 new) | 93 | 92 | 0 | 1 (no TypeScript compiler) |
| End-to-end in Chromium (real extension; AI, models list and Jira **simulated**) | 68 | 68 | 0 | 0 |

| ID | Check | Result |
|---|---|---|
| V24-01 | Settings: the Acceptance Test Scenario Sheet Link rejects an invalid URL, saves, persists after reload, and is included in Sheets Test Connection (real OAuth blocker reported, no false success) | PASS |
| V24-02 | ATS Submit, real path: asks for confirmation, reports the Google blocker and keeps the list. With the Apps Script **simulated** in the page: a `submitRows` request to the ATS sheet with the 6 columns; generated, manual and evaluation-added rows all included; the manual row has its category, Story Title and Jira key; a repeat click reuses the submission id (no double write) | PASS |
| V24-03 | ATS: no input → clear message, no AI call; a screenshot alone generates, and the prompt says to treat the screenshot as the story | PASS |
| V24-04 | Test Case: importing ATS sets the count (scenarios rounded up to 5) and the ATS categories, shown as "(from the imported ATS)"; the AI request uses them and the table has that many rows; removing the import restores the Settings count and categories | PASS |
| V24-05 | Test Case generates from Additional Information only; Bug Sheet Filler generates from Actual Result only (the description is sent as "not provided") | PASS |
| ATS-04, TC-05, BUG-06 (updated) | Title, Description and Describe the Bug are optional; with no input at all, each tab shows a clear message and makes no AI call | PASS |
| TC-01…03, SHOT-01, AUT-01 (updated) | With 5 imported ATS scenarios the table now has 5 rows (previously the Settings count, 10) | PASS |

**Not verified with real accounts:** an actual append to your Acceptance Test Scenario sheet. After reloading, set the link in Settings → Connection → Google Sheets, click Test Connection, then Submit a few scenarios and check the new rows.

---

# QA Test Execution Report — QA's Daily Helper 2.3.0

## 2.3.0 (2026-12-13, manifest 2.3.0, Apps Script 2.1.0)

> **Read this first.** Every Jira, AI-provider and Google call in the automated suites below is **simulated** (mocked HTTP in unit tests, network routes in the end-to-end run). The mocks prove the extension's requests, error handling, UI and data flow. They do **not** prove that your real Jira site, AI models or Google Sheets work: that needs the checklist at the end of this section, run with your own accounts.

| Suite | Executed | Passed | Failed | Skipped |
|---|---|---|---|---|
| Unit tests (`node --test tests/*.test.js`), incl. new `v23.test.js` (29) | 90 | 89 | 0 | 1 (no TypeScript compiler) |
| End-to-end in Chromium (real MV3 extension; AI, models list and Jira **simulated**) | 63 | 63 | 0 | 0 |
| Generated projects executed for real (section "Real runs") | 4 runs | 4 as expected | 0 | — |

### New unit tests (v23.test.js) — simulated where marked

| Area | What is proven |
|---|---|
| Settings and secrets | Jira and evaluation sections have safe defaults; the AI key and the Jira token are stored **encrypted and separately** (no plain text in storage), and cleared independently; export contains no secrets and no test results. |
| Fallback model (simulated AI) | Primary works → only the primary is called. Primary fails (auth) → the fallback is called once and the note names it. Both fail → `AI_BOTH_FAILED` with both labelled messages. Fallback configured but untested → not used, and the hint says why. Fallback equal to primary → never active. |
| Models list (simulated) | `/models` filtered to chat models and sorted; a rejected key gives a readable message; no key → no request. |
| Jira (simulated HTTP) | Site validation (https, atlassian.net / jira.com); Basic auth header; **all pages** (100 + 37) of **all issue types**, no issue-type filter; only read requests; classic `/search` fallback; error mapping (Authentication failed, Insufficient permissions, Connection timeout, "Signed in, but unable to retrieve projects"); ADF → text with numbered and bulleted lists. |
| Evaluation engine | Exact weighted formula (40/25/25/10) with worked numbers; deterministic; overlapping duplicate groups merged; AI output validated (unknown ids dropped, existing or unknown-category missing items dropped, ids kept, unassessed items flagged); 0–10 ratings converted; test-case types, ID column never rewritten, missing test cases built from the configured headers; prompt fences data and works without story details. |
| Evaluation sheet parsing | ATS columns A/B/C by position with a header warning, blank rows skipped, duplicate ids numbered; test case columns follow the configured headers; an old Apps Script gives an actionable "redeploy" error. |
| Common locator file | Every UI framework/language has a spec and Rest Assured has none; inline locators, a page that does not import the file, and undefined groups/keys are each rejected; correct Python (Selenium) and Java (Playwright) usage passes; Cypress `cy.contains` text checks allowed, literal selectors rejected. |
| GUIDE.html | CSP `default-src 'none'`, no `<script>` or `<img>` even when the README contains them (escaped), install/run commands and locator file listed; every UI README has Overview + Locator maintenance. |

### New end-to-end steps (Chromium, real extension)

| ID | Check | Result |
|---|---|---|
| V23-01 | Load models from the provider (embeddings hidden); fallback = primary rejected; Primary and Fallback tested separately with labelled messages; fallback active after Save | PASS |
| V23-02 | Jira (simulated): wrong token → "Jira: Authentication failed"; valid → 2 projects in the dropdown; project saved and the test result kept; token never in plain text; only GET requests from Settings | PASS |
| V23-03 | Evaluation Input Sheet: invalid link rejected; Test Connection reports the real OAuth blocker (**no false success**); Clear; links persist after reload | PASS |
| V23-04 | ATS Stories dropdown loads **all 137 issues (2 pages)**; search filters; picking QA-7 asks inline before replacing typed text, then fills Title and the converted Description; fields stay editable | PASS |
| V23-05 | Primary model fails → the fallback produces the ATS, exactly one fallback call, the message names the FALLBACK model; ids ATS-1…ATS-5 | PASS |
| V23-06 | Manual ATS row: category dropdown with all 7 categories, default = first configured | PASS |
| V23-07 | Evaluation ATS (current content): score message, 4 metric tiles, per-category bars, 5 explanation lines, 2 flagged items; the manual row, story and Jira key are in the request; **no modal dialog** | PASS |
| V23-08 | Remove (Cancel keeps the item; confirm removes exactly one) and Apply suggested wording, both inline; remaining ids unchanged | PASS |
| V23-09 | Add missing items: Cancel adds nothing; confirm adds 2 marked "Added by evaluation" with ids ATS-7, ATS-8 | PASS |
| V23-10 | Evaluation from the sheet without Google access: the real error is shown and the list is untouched | PASS |
| V23-11 | Test Case: per-scenario remove; prompt shows the number of related generated test cases; "Remove scenario + N" removes exactly those; "Remove scenario only" keeps them; the manual row is untouched | PASS |
| V23-12 | Evaluation Test Cases: coverage by type, apply a suggested Expected Result, add a missing boundary test case marked as added | PASS |
| V23-13 | A toast raised for ATS is not visible on the Test Case tab and is visible again on ATS | PASS |
| V23-14 | Clear All: inline confirm, Cancel keeps data; confirm clears ATS, test cases, evaluations, draft and screenshots (also after reload) and keeps AI and Jira settings and both secrets | PASS |
| AUT-03 (extended) | The Playwright ZIP contains `src/locators/locators.ts`, the page object uses it, README has Locator maintenance, `GUIDE.html` is static and has no secrets; the repair prompt lists the locator violations | PASS |
| AUT-05 (extended) | The Rest Assured ZIP contains `GUIDE.html` with "Update the API definitions" | PASS |

### Real runs of generated projects (not mocked)

| Project | How it was produced | Command | Result |
|---|---|---|---|
| Playwright + TypeScript | ZIP downloaded from the real extension in the e2e run (common locator file) | `npx playwright test --project=chromium` against a local login page | **1 passed** |
| Same, locator changed to a wrong label in `locators.ts` only | Negative check that tests really use the locator file | same | **1 failed as expected** (`waiting for getByLabel('Email address')`) |
| Selenium WebDriver + Java | Extension generator (AI answer stubbed) with `Locators.java`; validator passed | `mvn -B test`, Chrome | **1 passed** (`LoginTest.loginPageAcceptsEmail`) |
| Rest Assured (Java) | Extension generator from one API configuration (no AI) | `mvn -B test` against a local HTTP server | **1 passed** |

Not executed here: Cypress, Cucumber, Selenium JS/TS, Playwright Java/Python, Selenium Python (runtimes or browsers not installed). Their locator files are covered by the unit tests above.

### Defects found and fixed in this cycle

| # | Defect | Fix |
|---|---|---|
| D23-1 | Settings: testing Jira and then saving discarded the fresh test (the site was not saved yet, so Save treated it as a change) and asked to test again | The test stores site, email and a token hash. Save keeps the result while they match (found by V23-02). |
| D23-2 | Validator stopped at "locator file missing" and hid inline-locator problems from the repair prompt | All locator problems are reported together (validator test 54). |
| D23-3 | Hints still said "Test Connection" for the AI after the button was renamed | Hints now say "Test Primary Model". |
| D23-4 | The new evaluation progress bar reused the class name `.bar`, already used by the panel header and footer. The bars showed no fill, and the header and footer were squashed (seen in the e2e screenshots). | Renamed to `.ev-bar`. V23-07 now measures that every fill matches its value and that header and footer keep their height. |
| D23-5 | Fast consecutive actions stacked up to 5 toasts over the content | At most 3 toasts per tab; the oldest is dropped. |

### Real-account verification checklist (run once with your own accounts)

Use a test Jira project and test sheets. Tick each line; anything that fails, note the exact message.

**A. Apps Script 2.1.0 (needed for evaluation sheets)**
1. Open your Apps Script project, replace `Code.gs` with `apps-script/Code.gs` from this version, Save.
2. Deploy → Manage deployments → Edit → Version: **New version** → Deploy (the `/exec` URL stays the same).
3. Settings → Connection → Sheets **Test Connection**: expect no "older script" warning.

**B. AI primary and fallback**
1. Enter your key, click **Load models**: expect your real models in both model fields.
2. Choose a primary model → **Test Primary Model**: expect "Primary Model: … OK" (and the screenshot capability).
3. Choose a *different* fallback model → **Test Fallback Model**: expect "Fallback Model: … OK". Save: expect "Fallback model "…" is active".
4. Generate an ATS: the message should name the **primary** model.
5. *Live fallback (optional).* The fallback runs only when the tested primary really fails during Generate, for example on a rate limit, quota, timeout or provider outage. If you have a low-quota or free-tier primary, Generate repeatedly until it is rate-limited. Expected: the result names the **FALLBACK** model and shows the primary's error. If both fail, both errors are listed. Changing the primary model in Settings is *not* a way to test this: the primary must then be tested again before Generate is allowed.
6. Set the fallback to the same id as the primary: expect "must be different".

**C. Jira Cloud (read-only)**
1. Create an API token at https://id.atlassian.com/manage-profile/security/api-tokens.
2. Settings → Jira: site `https://<your-site>.atlassian.net`, your Atlassian email, the token → **Test Jira Connection**. Allow the site in Chrome's prompt. Expect "Connected as <your name>. N project(s) found".
3. Wrong token → expect "Jira: Authentication failed". Wrong site (for example `https://no-such-site-123.atlassian.net`) → expect a site-not-found or network message.
4. Select the project → **Save**: expect "Stories are loaded from project <KEY>".
5. ATS tab: the Stories dropdown shows "N issue(s) in <KEY>". Compare N with Jira's issue count for that project (Issues → filter project = KEY). Expect stories, bugs, tasks and sub-tasks.
6. Search by key and by a title word; pick an issue with a formatted description (lists). Expect Title = summary and readable Description. Edit both fields (they must stay editable).
7. Test Case tab: same dropdown and the same result.
8. In Jira, confirm the issue's history shows **no change** by the extension.

**D. Evaluation Input Sheets**
1. Create a sheet tab: row 1 `ID | Category | Scenario`, then a few rows (include one irrelevant and one duplicate scenario). Paste its address-bar link (with `gid=`) into "Acceptance Test Scenario Evaluation" → **Test Connection**: expect the spreadsheet, tab and row count.
2. Create a Test Case tab whose row 1 is exactly your configured Test Case headers, in order, and do the same for "Test Case Evaluation".
3. ATS tab → Evaluation ATS → **Evaluation Input Sheet** → Evaluate. Expect the score, the irrelevant item and the duplicate flagged by id, and missing coverage. **Remove / Apply buttons must not be offered for sheet items.**
4. Confirm the sheet itself is unchanged (no new rows, no edits).
5. Clear each link: evaluation falls back to "Current content" and still works.

**E. Generated scripts**
1. Generate a UI project for your real app, unzip, open `GUIDE.html`: check the locator file path, config values and run commands.
2. Update selectors only in the locator file, run the suite as GUIDE.html says.

**F. Clear All**
1. Fill every tab, then Clear All → confirm. Every tab is empty; Settings still shows your key as saved, the Jira project and the sheet links.

---

# QA Test Execution Report — QA's Daily Helper 2.2.0

## 2.2.0 regression (2026-12-04, manifest 2.2.0)

| Suite | Executed | Passed | Failed | Skipped |
|---|---|---|---|---|
| Unit tests (`node --test tests/*.test.js`, now including `validator.test.js`) | 61 | 60 | 0 | 1 (no TypeScript compiler) |
| End-to-end in Chromium (real extension, mocked AI) | 49 | 49 | 0 | 0 |

New or changed end-to-end checks:

| ID | Check | Result |
|---|---|---|
| TC-05 | Title and Description optional. With no Title, Description or ATS, a clear message is shown and no AI call is made. | PASS |
| TC-01 | **Import from ATS** shows all 5 scenarios, fills Title and Description, and the scenarios are sent to the AI with "cover every scenario". | PASS |
| BUGICON-01 | The bug icon focuses **Actual Result**. The tab's own focus does not override it. | PASS |
| BUG-07 | Opening the Bug tab directly focuses **Describe the Bug**. | PASS |
| BUG-03 | Screen, Application Type and Comments are filled (Comments carries the missing context). | PASS |
| AUT-03 | The first AI answer reproduces the user's real bug (`test(...).tag(...)`, `testData` not received). The validator catches it, the repair prompt lists both problems, the fixed code is packaged, and the README records "passed after 1 automatic fix round". | PASS |
| AUT-06 | Cypress JavaScript with a syntax error: the **sandboxed parser inside the real extension** reports it, the AI repairs it, and the ZIP becomes available. | PASS |
| DS-02 | The status starts with "Today, …" ("Yesterday" from the AI is rewritten). There is no greeting, and plans read "Next, …". | PASS |

**The user's real failing project** (`D:\Hasan_Apps\Script\playwright-typescript-automation`, tested on a copy; the original was not modified):

| Step | Result |
|---|---|
| `playwright test --list` before the fix | TypeError `reading 'tag'`, **0 tests** loaded |
| Validator on the original files | 4 real problems: 20 × `.tag()` chaining, `testData` not received in ATS-2, `expect` not imported in `LoginPage.ts`, 2 JSON values containing code. 0 false positives on the scaffold files. |
| `--list` after applying exactly those fixes | **20 tests** loaded, validator reports 0 problems |
| Full run against a local login app (Chromium) | 6 passed and 12 failed: all 12 failures came from the substring match of `name: 'Sign In'` hitting "Sign in with Google" too. After adding `exact: true` (now part of the generator's instructions): **17 passed, 2 skipped (intended), 1 failed**. The remaining failure is an assertion on app behaviour: ATS-2 expects a disabled button while TC-5 expects errors after clicking it. |

---

# QA Test Execution Report — QA's Daily Helper 2.1.0

**Date:** 2026-12-04 · **Build:** working tree packaged as `QAs-Daily-Helper.zip` (manifest 2.1.0)
**Environment:** Windows 11, Node.js 22.16, Playwright 1.53 with Chromium build 1179 (real MV3 extension loaded), Java 17, Maven 3.9.6, Google Chrome 157 (for the generated Selenium project)

## 1. Summary

| Suite | Executed | Passed | Failed | Skipped / Not executed |
|---|---|---|---|---|
| Unit tests (`node --test tests/*.test.js`) | 51 | 50 | 0 | 1 skipped (TypeScript compiler not installed) |
| End-to-end UI tests in Chromium (`tests/e2e/extension.e2e.js`) | 46 | 46 | 0 | 0 |
| Generated projects compiled (`mvn test-compile`) | 3 | 3 | 0 | |
| Generated projects executed for real | 3 suites (Rest Assured 3 tests; Selenium Java 1; plus the negative runs) | all | 0 | Cypress, Cucumber, Playwright Java (browser download), Python stacks |
| Real external services | 0 | — | — | blocked (section 5) |

> **Mocked AI.** In the end-to-end suite the AI provider is replaced at the network layer by realistic responses, including a vision-model and a text-only-model behaviour. The suite proves the extension's requests, gating, parsing, normalisation, UI, persistence and error handling. It does not prove the quality of a real model's screenshot analysis.

## 2. Requirement coverage

| Req | Requirement | Verified by | Result |
|---|---|---|---|
| R1 | Screenshots persist across Settings and category changes, stay with their record, multiple images, removed only explicitly | SHOT-01 (Test Case: upload, then Settings via "Change", add and remove a category, Save, Back: image and table still present), SHOT-02 (Bug: Settings round trip), IMG-01 and IMG-02 (image kept after successful and failed generation), BUG-05 | PASS |
| R2 | Image-based generation: the actual image is sent, OCR/UI analysis is requested and shown, clear errors, image preserved | IMG-01 (1 image in the request, OCR instructions, "Screenshot analysis: 1 screen(s), 3 UI element(s) (2 fields, 1 button)"), IMG-02 (text-only model: "Screenshots: NOT supported", Generate refused before any request, screenshot kept), unit tests for OpenAI, Groq, Anthropic and 413 image-rejection classification, payload shape and the early vision refusal | PASS |
| R3 | Bug icon on every test case opens Bug Details with the selected row's data and focuses Describe the Bug | BUGICON-01 (row 2: "TC_002 - Test Scenario value 2", "Expected Result value 2", Actual and Describe empty, focus = `bug_ai_desc`) | PASS |
| R4 | Four input fields in order, the last one mandatory, output fields and buttons unchanged | BUG-06 (field order; empty Describe blocked with no AI call; focus moved), BUG-01 (15 output fields unchanged), BUG-05 (Preview and Submit flow unchanged) | PASS |
| R5 | Generation uses all inputs and screenshots, compares expected vs actual, does not invent missing data | BUG-03 (scenario, expected, "actual: (not provided)", description and 1 image in the request; "Missing context (not invented): Actual result" shown), bug prompt unit test | PASS |
| R6 | Frameworks Playwright, Selenium WebDriver, Cypress, Cucumber (BDD), Rest Assured (API); exact language matrix; unsupported disabled; Cypress JS default with TS option; Cucumber and Rest Assured locked | AUT-05, matrix unit test, scaffold unit test for all 10 UI combinations, generator rejects incompatible combinations | PASS |
| R7 | Rest Assured: API configuration (name, endpoint, method, headers, query, auth, JSON/XML body with validation, status, response validation, JSONPath); add, edit, delete, save, reuse, select; professional multi-class project with no invented endpoints or credentials | API-01, API-02, API-03, Rest Assured unit tests (validation, project content, rejection), and a real Maven run (section 4) | PASS |
| R8 | Rest Assured README with sections 1–9 | Unit test (all 9 numbered sections, env var names, Maven commands), API-03 | PASS |
| R9 | Downloadable project ZIP per framework and language; basic validation | AUT-03, API-03, generator unit tests (Cypress TS, Cucumber, Selenium Java, Rest Assured), framework/language/input validation messages | PASS |
| R10 | Client-facing daily status: fixed structure, no invented counts, "not provided" for missing items | DS-01, DS-03 (number validation), DS-02 (exact sentences for counts; an unprovided automation update stays "not provided" even though the mock AI answered with "77 scripts"), three unit tests for Daily Status | PASS |
| R11–R13 | UI consistency, existing functionality protected, error handling | Full regression of every 2.0.0 end-to-end test (NAV, SET, ATS, TC, BUG, AUT, SEC, GEN), screenshots in `docs/screenshots/` | PASS |

## 3. End-to-end tests — 46 / 46 passed

| ID | Scenario | Status |
|---|---|---|
| NAV-01/02 | Five tabs, ATS default, emphasis, keyboard navigation | PASS |
| AI-01 | Generate without an AI connection: actionable error | PASS |
| SET-01…11 | Settings sections, wrong key, wrong model, valid connection (with vision probe), URL validation, OAuth not configured, ATS/Test Case/Bug settings, export, unsaved-changes guard | PASS |
| ATS-01…04 | Count and categories, edit/add/delete/copy, regenerate confirmation, required fields | PASS |
| TC-01…03 | Use ATS story, table, edit/add/delete/TSV, submit reports the OAuth setup error | PASS |
| SHOT-01 | Test Case screenshot survives Settings, category add and remove, Back | PASS |
| IMG-01 | Screenshot sent and analysis summary shown | PASS |
| BUGICON-01 | Bug icon pre-fills from the selected row, focus on Describe the Bug | PASS |
| BUG-01/02/06 | 15 fields unchanged, list paste numbering, context field order and mandatory Describe | PASS |
| SHOT-02 | Bug screenshot survives Settings | PASS |
| BUG-03 | Generation with all inputs, screenshot and missing-context report | PASS |
| BUG-04/05 | Hand-pick auto-advance on a real page; Preview, Confirm, Edit | PASS |
| AUT-01…05 | Sources, invalid ZIP, Playwright TS ZIP download, invalidation on change, framework/language matrix | PASS |
| API-01…03 | API editor validation and JSON tools; second XML API edit and delete with persistence; no-AI generation and download with the configured content | PASS |
| DS-01/03/02 | Enablement, number validation, client-facing structure | PASS |
| IMG-02 | Text-only model: no-vision detection and early, clear refusal with the screenshot kept | PASS |
| SEC-01, GEN-01, AI-02 | Key not in storage or logs; no page errors; 7 AI operation kinds exercised | PASS |

Raw results: `tests/e2e/results.json`, `tests/e2e/last-run.log`. Screenshots: `docs/screenshots/` (including 13 to 16 for the new features).

## 4. Generated projects: real compile and execution

| ID | Project | Steps | Result |
|---|---|---|---|
| GEN-RA-1 | Rest Assured (3 APIs: GET with bearer auth + query params + 4 JSONPath assertions; POST with JSON body, expecting 201; PUT with XML body + API-key auth + `{orderId}` path parameter) | Generated by `B.restAssured.buildProject`, path parameter set to 7, `mvn clean test` against a local mock API that enforces the auth, query and body | **3/3 passed**. TestNG reports in `target/surefire-reports`; `logs/api-tests.log` written. |
| GEN-RA-2 | Same project, `API_TOKEN` not set | `mvn test -Dtest=GetUsersTest` | Failed as designed with "Bearer token is not set. Provide it as the environment variable API_TOKEN…" |
| GEN-RA-3 | Same project, assertion changed to a wrong value | `mvn test` | Failed as designed with "JSONPath 'users[0].name' expected to equal 'Zed' but was 'Asha'" |
| GEN-SEL-J | Selenium WebDriver + Java scaffold + sample page and test | `mvn test` against a local page in headless Chrome 157 | **1/1 passed** (Selenium printed harmless SLF4J and CDP-version warnings). Log written. |
| GEN-PW-J | Playwright + Java scaffold + sample page and test | `mvn test-compile` | **Compiled.** Not executed: Playwright Java browsers were not downloaded in this environment. |
| GEN-CY / GEN-CU | Cypress JS/TS, Cucumber JS | JSON validity, JS syntax checks and structure tests (unit) | Not executed: Cypress and Cucumber are not installed here. |
| GEN-PY | Playwright Python, Selenium Python | Structure tests | Not executed: no Python runtime here. |

Playwright TypeScript and JavaScript projects were executed in the 2.0.0 cycle. Their templates are unchanged in 2.1.0.

## 5. Blocked (need external credentials or infrastructure)

| ID | Scenario | Why blocked |
|---|---|---|
| BLK-01 | Real AI quality, especially screenshot OCR and UI recognition | No real API keys in this environment |
| BLK-02 | Real Google Sheets submission | Needs your OAuth client, Apps Script deployment and sheets |
| BLK-03 | "Capture tab" in the real side panel | Chrome's permission prompt cannot be automated. Upload and paste were tested. |

## 6. Defects found during this cycle

| ID | Severity | Description | Fix | Regression |
|---|---|---|---|---|
| QA-D5 | High | Screenshots were lost when navigating to Settings (reported by the user) | Images saved per record and restored on load | SHOT-01, SHOT-02 |
| QA-D6 | High | Image generation errors were misreported as "model not found" (OpenAI) or a generic error (Groq) (reported by the user) | Image-rejection classification first, vision probe, early refusal with guidance | IMG-02 and unit tests |
| QA-D7 | Low (test harness) | Two row buttons made the e2e delete-row locator ambiguous | Specific locator | TC-02 |

No known open defects.

## 7. Known limitations
- Screenshot analysis quality depends on the vision model chosen. Text-only models are detected and refused, not worked around.
- Up to 5 screenshots per record. They are stored in the browser (`unlimitedStorage`) until removed or the record is submitted or cleared.
- Rest Assured path-parameter values are set in the generated definition files. Existing-project ZIP integration applies to UI frameworks only.
- Selenium 4.25 prints a CDP-version warning on Chrome 157. It is harmless for WebDriver tests, and you can raise `selenium-java` in the generated `pom.xml` if preferred.
