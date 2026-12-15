# Changelog

## 2.7.1 (2026-12-15)

### Fixed
- **Screenshot check in Test Primary/Fallback Model:** vision models that need a minimum image size (for example `qwen/qwen3.8-27b` on Groq, which needs at least 28 px per side) were wrongly reported as "Screenshots: NOT supported". The cause was the tiny 64 x 24 test image.
  - The test image is now 256 x 96.
  - A size or format complaint from the provider no longer counts as "no vision".
  - When the check says "NOT supported" or "could not be checked", the provider's own reason is now shown.
  - **After updating, test the model again** in Settings > Connection, so the corrected result is saved.

## 2.7.0 (2026-12-14)

### Changed
- **Story search (ATS and Test Case):** the search box and dropdown are replaced by quick filters, a search box and a clickable story list.
  - **Recent:** your last 10 picked stories, kept on this computer with no descriptions. It's the default once you have history.
  - **Assigned to me:** open stories assigned to you. It's the default before you have history.
  - **Current sprint:** stories in the active sprint, with assignees. A project without sprints gets a clear message instead.
  - **All:** the full project, as before.
- Each story row shows key, title, status badge and a detail line. Search highlights matches.
- Typing a key or pasting a Jira link loads that story directly. ↑ ↓ and Enter work.
- After a pick, the list collapses to one line with **Change story** and **Clear**. Clear unlinks the story and keeps the text.
- Jira access is still read-only (searches and issue reads only).

### Fixed
- **Daily Status could count an older ATS or test case list** when an automatic save was still running. Saves now run in order, and reading waits for a running save.

### Verification
- 98 unit tests passed (1 skipped), including 3 new ones:
  - key and link detection
  - filter queries, including a site without sprints
  - recent history
- 74/74 end-to-end Chromium steps passed with a simulated Jira:
  - filters, search highlight, pasted link, Recent order, Clear
  - Test Case default and the no-sprint message
  - read-only Jira calls

## 2.6.0 (2026-12-14)

### Fixed
- **Evaluation ran without any story** and gave a score. Evaluate now needs at least one story input in the tab: Title, Description, Additional Information, a Jira story or a screenshot. Imported ATS scenarios also count in Test Cases.
  - Without one, Evaluate asks for an input and makes no AI call.
  - A Jira key whose Title and Description were cleared does not count.
- **Attached screenshots are now sent with the evaluation** and treated as part of the story.

### Verification
- 95 unit tests passed (1 skipped).
- 72/72 end-to-end Chromium steps passed, including two new ones:
  - no story → asks for input, no AI call, no score
  - screenshot only → evaluated with the image

## 2.5.1 (2026-12-14)

### Changed
- Evaluation ATS / Evaluation Test Cases: the **Evaluate** button is right-aligned, like Generate (position only).
- Verification: 70/70 end-to-end Chromium steps passed.

## 2.5.0 (2026-12-14)

### Changed
- **ATS and Test Case:** the **Generate** button now sits in the Screenshot section, as in Bug Sheet Filler. The footer keeps Clear and Submit.
- **Settings profiles are remembered.** The profile you chose last is selected every time Settings opens.
  - Its settings are already the saved settings, so nothing is re-loaded and tested connections stay valid.
  - While a profile is selected, Save, Clear and Import also update it. "(no profile)" stops that. Deleting the selected profile clears the choice.
- **Bug icon in Test Cases:** the Test Scenario (and Expected Result) carried to Bug Sheet Filler no longer contains ids. The row's test case id, ATS/TC ids, and references such as "(covers ATS-2)" or "[ATS-1, ATS-3]" are removed, and the wording is kept.

### Fixed
- **Daily Status counted only the generated ATS.** It now uses the current totals: generated, added with +, and added from evaluation suggestions, with the breakdown. The same applies to test cases.
  - Generation-time counts from the activity log are no longer sent.
  - Pending edits in the ATS and Test Case tabs are saved before the counts are read.

### Verification
- 94 unit tests passed (1 skipped), including 2 new ones.
- 70/70 end-to-end Chromium steps passed, including:
  - Daily Status totals with manual and evaluation-added ATS
  - the remembered profile, updated on Save, with the AI connection still tested after reopening
  - bug-icon text without ids

## 2.4.0 (2026-12-14)

### Added
- **ATS Submit.** A new Submit button in the ATS tab appends every scenario with text to the **Acceptance Test Scenario sheet**: generated, manually added and added by evaluation, one row each.
  - Columns: ATS ID, Category, Acceptance Test Scenario, Story Title, Jira Key, Source (Generated / Manual / Added by evaluation). The first three match the Evaluation Input Sheet layout.
  - Missing columns are added to row 1, and existing rows are never changed.
  - A repeat click on unchanged scenarios is not written twice.
  - Uses the existing Apps Script `submitRows` action, so no redeploy is needed.
- **Settings → Connection → Google Sheets: "Acceptance Test Scenario Sheet Link".** It is validated, saved, and included in Test Connection with a check of the ATS columns.

### Changed
- **Test Case count and categories follow the imported ATS.** While ATS scenarios are imported, the count is the number of scenarios rounded up to the next multiple of 5 (5–50), and the coverage categories are the scenarios' categories. The form shows "(from the imported ATS)". Without an import, the Settings values apply unchanged.
- **Generate from any single input.**
  - **ATS and Test Case:** Title, Description, Additional Information, a Jira story or a screenshot. Test Case also accepts imported ATS.
  - **Bug Sheet Filler:** Test Scenario, Expected Result, Actual Result, Describe the Bug or a screenshot. "Describe the Bug" is no longer mandatory.
  - **Screenshot only:** the AI treats what is visible as the story and is told not to invent anything else.

### Verification
- 92 unit tests passed (1 skipped) and 68/68 end-to-end Chromium steps passed, including 5 new v2.4 steps. The ATS sheet append was **simulated**; a real append needs your Google setup (see QA-TEST-REPORT.md).

## 2.3.0 (2026-12-13)

### Added
- **Fallback AI model** (Settings → Connection). It uses the same provider and key as the primary model and must be a different model.
  - **Load models** fills both model fields from the provider's live model list; you can still type any id.
  - **Test Primary Model** and **Test Fallback Model** are separate buttons, and their messages are labelled ("Primary Model: …", "Fallback Model: …").
  - If the primary fails for any reason, the request is sent once to the fallback. The fallback is never called when the primary works.
  - Every result says which model produced it. If both fail, both errors are shown.
- **Jira Cloud, read-only** (Settings → Connection).
  - Fields: site URL, email and API token (masked, stored encrypted). **Test Jira Connection** gives specific errors, and you then pick the project from a dropdown.
  - The ATS and Test Case tabs get a searchable **Stories** dropdown with every issue of every type in that project (all pages), with refresh and loading, empty and error states.
  - Picking an issue fills Title and Description. Both stay editable, and you are asked inline before typed text is replaced.
  - Nothing is ever written to Jira.
- **Evaluation Input Sheets** (Settings → Connection). Two optional Google Sheets links, "Acceptance Test Scenario Evaluation" and "Test Case Evaluation", each with Test Connection and Clear.
  - The sheets are read through the new read-only Apps Script `read` action. **Apps Script 2.1.0 is required: redeploy a New version.**
- **Evaluation ATS / Evaluation Test Cases** (below each output).
  - Pick the source inline: current content or the evaluation sheet.
  - The extension computes a fixed weighted score: Coverage 40%, Relevance 25%, Quality 25%, No duplicates 10%. You see the explanation, counts, a per-category breakdown (test cases: Positive, Negative, Boundary, Validation) and a progress bar.
  - The report lists irrelevant and partially relevant items (id, reason, retain/modify/remove), duplicates, and missing coverage by category.
  - Optional **Remove**, **Apply suggested wording** and **Add selected** buttons each ask for an inline confirmation. Added items are marked "Added by evaluation" and are never written to the sheet. Nothing is removed automatically.
- **ATS.**
  - Scenarios keep stable ids (`ATS-1` …).
  - Manually added rows have a dropdown with all 7 categories, defaulting to the first configured category.
- **Test Case.** Each imported ATS scenario has its own remove icon. If generated test cases reference it, an inline prompt asks whether to remove those test cases too or keep them. Manual test cases are never touched.
- **Common locator file** in every generated UI project, one group per page, for all frameworks and languages (for example `src/locators/locators.ts`, `Locators.java`, `locators/locators.py`, `cypress/support/locators.js`).
  - Page objects import their locators from it.
  - Verification rejects page objects that create locators themselves or use undefined keys, and the existing repair loop fixes them.
  - Rest Assured keeps its API definition files instead.
- **`GUIDE.html`** inside every generated ZIP, including Rest Assured. It explains what to change before the first run (locators or API definitions, configuration, test data) and how to install and run, followed by the full README. It is static, with no scripts, a strict CSP, escaped content and no secrets. It is not opened automatically.
- **README** of generated projects: new Overview and Locator maintenance sections, with examples.
- **Clear All** (eraser icon next to Settings). After an inline confirmation it clears all work data in every tab: ATS, test cases, bug form, automation result, daily status, screenshots, evaluations and notifications. Settings, keys and links are kept.
- **Tab-specific notifications.** A message appears only on the tab that raised it.

### Fixed
- Testing the Jira connection and then saving no longer throws the fresh test result away. A result is kept while the site, email and token (compared only as a hash) are unchanged.
- Notifications: at most 3 are stacked per tab (the oldest is dropped).

### Security
- The Jira token is stored and handled like the AI key: encrypted, never exported, never logged, sent only to the configured https Jira site. Permission is requested only for that site.
- Generated projects, `GUIDE.html` and ZIPs never contain keys or tokens.

### Verification
- 89 unit tests passed (1 skipped), including 29 new v2.3 tests. Jira, AI and sheet calls in them are **simulated** with mocked HTTP.
- 63 end-to-end Chromium tests passed with the real extension, including 14 new v2.3 steps. AI, models list and Jira are **simulated** with network mocks. Google returns the real "OAuth Client ID is not set" blocker.
- Generated projects executed for real: Playwright TypeScript with the locator file (pass, plus a negative run with a broken locator that fails as expected), Selenium Java with `Locators.java` in Chrome (pass), and Rest Assured against a local API (pass).
- Not verified here: real Jira Cloud, real AI fallback behaviour and real Google Sheets reading. See the checklist in `QA-TEST-REPORT.md`.

## 2.2.0 (2026-12-04)

### Fixed
- **Generated automation scripts failed at run time.** The reported error was `TypeError: Cannot read properties of undefined (reading 'tag')`. The user's generated project actually contained four problems:
  1. `test(...).tag(...)` chaining, which is not a Playwright API.
  2. `testData` used inside a test that did not receive it.
  3. `expect` used in a page object without being imported.
  4. JavaScript inside the JSON test data (`${'a'.repeat(242)}`).

  Now:
  - Every generated project is **verified before the ZIP is created** (`scripts/automation/validator.js`) and **automatically repaired**: problems go back to the AI with the affected files, up to 2 rounds. If problems remain, **no ZIP is produced** and the problems are listed.
  - JavaScript files are syntax-parsed in a sandboxed extension page (`sandbox/syntax.html`). They are parsed only, never executed.
  - The AI instructions now spell out the valid Playwright test shapes (tags in the title or `{ tag }`), fixture parameters, public page methods, literal-only JSON, and exact accessible-name locators.
  - The generated Playwright README warns not to run `npm init playwright` in the project, because it replaces the config.
- **Daily Status** now starts with "Today". The greeting and intro are removed, the activities sentence is normalised to begin with "Today, …", and plans read "Next, our focus will be on …".

### Added / changed
- **Test Case tab.**
  - **Import from ATS** brings in **all** ATS scenarios (shown in full, with a remove ×) and fills Title, Description and Additional Information from the ATS story.
  - **Title and Description are now optional.** Generate needs a Title or Description, or imported ATS scenarios.
  - When scenarios are imported, every scenario is covered by at least one test case and referenced by its ATS id.
- **Bug Sheet Filler.**
  - The 🐞 icon on a test case now focuses **Actual Result**. Opening the tab directly focuses **Describe the Bug**.
  - Generation now fills **every field it can**: Module, Screen, Application Type, Assigned To (by the team most likely to fix it), Priority, Severity, Bug Status (defaults to "New") and Comments (useful developer notes; missing context when nothing else applies). It still never invents a Bug ID or Reported Date.

### Verification
- 60 unit tests passed (1 skipped).
- 49 end-to-end Chromium tests passed, including the repair loop with the user's exact bug and the sandbox syntax check inside the real extension.
- The user's real generated project was also checked. Before the fix it loaded **0 tests** (TypeError). After the validator's fixes it loaded all **20 tests**. Run against a local login app: 17 passed, 2 skipped by design, and 1 failed on a contradictory requirement (ATS-2 vs TC-5).

## 2.1.0 (2026-12-04)

### Fixed
- **Screenshots disappeared after visiting Settings.** *Root cause:* the screenshot picker kept images only in page memory, and opening Settings (or Preview) reloads the side-panel page. *Fix:* images are saved per record in `chrome.storage.local` (`qadh_attach_ats`, `qadh_attach_testcase`, `qadh_attach_bug`) with the `unlimitedStorage` permission, and restored when the tab loads. They are removed only by an explicit remove or Clear, or after a successful bug submission.
- **Image-based generation error.** *Root causes:*
  1. OpenAI's "image_url is only supported by certain models" error was misclassified as "model not found", because the model-error rule ran first.
  2. Groq text models reject image content with "content must be a string", which was not recognised at all.
  3. Nothing checked up front whether the model supports images.
  4. The prompts did not ask the model to analyse the screenshot.

  *Fixes:*
  1. Image rejections are recognised for all providers (`B.isImageRejection`) and classified before model errors.
  2. Test Connection now probes **vision support** with a tiny image and reports it.
  3. Generate stops early with clear guidance when the model has no vision. User input and screenshots are always kept.
  4. Images are sent as labelled base64 parts (OpenAI `detail: "high"`).
  5. Prompts now require OCR, UI-element recognition (buttons, fields, labels, dropdowns, messages) and screen understanding, with a `screenshotAnalysis` that is summarised for the user.

### Added
- **Multiple screenshots.** Up to 5 per ATS, Test Case or Bug record: upload (multi-select), capture tab, paste, per-image replace and remove, BMP support, and re-encoding up to 2000 px for readable OCR.
- **Bug icon on every test case row.** It opens Bug Sheet Filler and fills Test Scenario (`<ID> - <scenario>`) and Expected Result from **that row**, clears Actual and Describe, and focuses Describe the Bug. It asks before replacing existing bug context.
- **Bug context inputs** above the existing fields: Test Scenario, Expected Result and Actual Result (optional), and Describe the Bug (mandatory). They are saved in the draft.
- **Smarter bug generation.** Generation analyses the scenario, the expected-vs-actual difference, the description and the screenshots together. Missing optional inputs are marked "not provided" and the AI is told not to assume them. Important gaps are reported as "Missing context (not invented)". The output fields, Generate, Submit and the Preview flow are unchanged.
- **Script Generation frameworks.**
  - Frameworks: Playwright, **Selenium WebDriver** (renamed from "Selenium"), **Cypress**, **Cucumber (BDD)** and **Rest Assured (API)**.
  - Exact language matrix. Unsupported languages are shown but disabled, and switching framework selects its default.
  - Cucumber and Rest Assured lock the language.
  - Cypress offers separate JavaScript (default) and TypeScript options.
- **New scaffolds.** Playwright Java, Selenium WebDriver Java (Maven, TestNG, Log4j 2, Jackson), Cypress JS and TS (mochawesome report, custom commands, page objects), and Cucumber JS (Gherkin, World and hooks, Playwright driver, HTML/JSON reports).
- **Rest Assured (API).**
  - **API configuration management**: add, edit, delete, tick to select, saved for reuse.
  - Each API holds a method, endpoint, headers, query parameters, authentication (bearer, basic or API key via environment variable names, never secret values), a JSON or XML body editor with Validate and Format, the expected status, response validation, and JSONPath assertions.
  - A deterministic Maven, Rest Assured 5 and TestNG project with one JSON definition and one test class per API, reusable request/response specs, an API client, auth provider, assertion engine, logging, config management and a 9-section README.
- **Daily Status.**
  - Client-facing spoken format: greeting, activities, executed/passed/failed/blocked, defects, automation, plans, risks, closing.
  - An optional execution-summary card. Counts come from your inputs only, so the AI cannot invent them, and anything missing is said to be "not provided".
  - Numbers in the AI's wording that are not in your inputs are flagged.
  - Inputs persist for the day.

### Changed
- `manifest.json`: version 2.1.0, and the `unlimitedStorage` permission was added (no install warning).
- Daily Status no longer produces "10 lines per activity". It follows the client-call structure above.
- Generator: Java, Cypress and Cucumber stack detection for existing ZIPs. Test counting covers `@Test`, `Scenario:`, `.cy.*` and `*Test.java`.

### Verification
- 50 unit tests (1 skipped).
- 46 end-to-end Chromium tests.
- Generated Rest Assured, Selenium Java and Playwright Java projects compiled with Maven. Rest Assured (3/3) and Selenium Java (1/1) were executed.

See `QA-TEST-REPORT.md`.

## 2.0.0 — QA's Daily Helper (2026-11-29)

This release turns Bug Sheet Fill Helper 1.1.1 into a five-tab QA productivity extension.

### Existing functionality retained
- **Bug Sheet Filler** works as before:
  - the 15 fields in the same order and layout;
  - Replace/Append on text fields;
  - hand-pick capture with on-demand injection;
  - draft autosave;
  - Preview → Confirm → Apps Script;
  - success/failure messages.
- **Paste handling:** pasting HTML lists keeps their numbers (from 1.1.0).
- **Apps Script security model:** OAuth token + tokeninfo + `ALLOWED_EMAIL`, unchanged.
- **Typed-column fix:** the Google Sheets Table typed-column fix from 1.1.1 is kept and moved to column level.
- **Settings and draft migration:** v1 settings migrate automatically (the old sheet becomes the Bug sheet). The v1 draft key is reused, so unfinished bug drafts survive the upgrade.

### New features
- **Rename and navigation:** the extension is now "QA's Daily Helper". It has five tabs (ATS (default, with the tooltip "Acceptance Test Scenario"), Test Case, Bug Sheet Filler, Automation Script, Daily Status). The active tab is emphasised, the tabs support arrow-key navigation, and the panel returns to the previous tab after Settings or Preview.
- **AI provider layer:**
  - providers: OpenAI, Anthropic Claude, Groq and OpenAI-compatible (custom base URL);
  - Test Connection with classified errors (key, model, rate limit, network, provider, malformed response);
  - generation is gated on a successful test of the exact saved configuration.
- **ATS:**
  - manual story input and screenshot (upload, capture tab, or paste);
  - generation limited to the configured categories and count;
  - an editable numbered list (about 13 lines before scrolling) with add, delete and copy-all.
- **Test Case:**
  - "Use ATS story";
  - generation with the configured headers, categories and count;
  - an editable table with add/delete rows and TSV copy;
  - Submit appends rows to the Test Case sheet, with confirmation and idempotency.
- **Bug Sheet Filler:**
  - AI Generate from a description, filling only configured fields with allowed dropdown values, and asking before overwriting;
  - hand-pick auto-advances to the next empty field;
  - extra configured headers become fields;
  - missing sheet columns are created on submit.
- **Automation Script:**
  - Playwright or Selenium, in TypeScript, JavaScript or Python;
  - tested local scaffolds (POM, base page, config/environments, constants, helpers, logger, test data, reporting, README) plus AI-written pages and tests;
  - existing-project ZIP analysis and integration (add/modify, nothing deleted, binaries preserved, change log);
  - verified ZIP before Download.
- **Daily Status:**
  - activity checkboxes and additional information;
  - Generate is enabled only when something is selected or entered;
  - output covers only the selected sections, 10 lines each, from recorded activity, with copy-all.
- **Settings:**
  - Connection, ATS, Test Case and Bug Sheet Filler sections, each with its own Save/Clear (with confirmation);
  - header and option list editors with reorder and validation;
  - profiles, import/export (secrets excluded) and an unsaved-changes guard.
- **Dropdown defaults:**
  - Assigned To: Frontend, Backend, AI, Devops, FE/BE;
  - Priority: P1–P4;
  - Severity: Critical, High, Medium, Low;
  - Bug Status: New and others;
  - Module: a free-text field.

### Improvements
- **Apps Script 2.0.0:**
  - `submitRows`;
  - a client-defined header list;
  - `createMissingColumns`;
  - `submissionId` idempotency (6 h);
  - column-level writes with fewer flushes;
  - rollback of the cells written by a failed request;
  - version reporting.
- **UI layer:** a shared UI layer with toasts, an accessible confirm dialog (replacing `window.confirm`), busy buttons with spinners, icons and a consistent theme. Generate buttons are green and Submit buttons are sky blue.
- **Logging:** structured logs with secret redaction.
- **Encrypted API key:** the key is stored encrypted, with a non-extractable WebCrypto key.

### Defects found and fixed during QA of this release
| ID | Defect | Fix |
|---|---|---|
| QA-D1 | Buttons stayed disabled after the first Test or Generate (`setBusy(false)` did not re-enable them) | `ui.setBusy` re-enables. Callers re-apply their own rules. |
| QA-D2 | ATS and Test Case inputs typed less than 300 ms before opening Settings were lost (debounced save) | Immediate flush in `beforeLeave` and `pagehide` |
| QA-D3 | Copy could hang when the async clipboard stalls (panel not focused) | 1.5 s timeout, then `execCommand` fallback |
| QA-D4 | Selenium TypeScript `BasePage.log` had an implicit `any` (fails `strict`) | Typed as `Logger` |

### Dependencies
- **Runtime:** none added. ZIP handling uses built-in Compression Streams.
- **Development only (not shipped):** the Node built-in test runner, and Playwright plus Chromium for end-to-end tests.

### Technical decisions
- **No Jira and no PowerPoint**, by the Test Lead's decision.
- **Google Sheets via Apps Script** instead of Microsoft Excel, to reuse the working, secured backend.
- **Scaffold plus AI for automation** instead of fully AI-generated projects. The infrastructure always runs, and model output limits only affect pages and tests.
- **Generated ZIP kept in memory only.** Large blobs are not persisted in extension storage.

### Removed
- `docs/TEST_CASES.md` (the v1 manual checklist). Its dropdown values were outdated. It is superseded by `QA-TEST-REPORT.md` and the automated suites.

### Known limitations
See README section 10 and `QA-TEST-REPORT.md` (tests that are blocked or not executed).
