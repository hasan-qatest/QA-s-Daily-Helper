# QA's Daily Helper

A Chrome (Manifest V3) side-panel extension that removes repetitive daily QA work. It combines five AI-assisted modules in one integrated panel:

| Tab | What it does |
|---|---|
| **ATS** (Acceptance Test Scenario) | Generates acceptance test scenarios from any of: a story title, description, additional information, a Jira story or screenshots that the AI analyses. You get an editable numbered list: copy it into Jira and/or **Submit** it to your Acceptance Test Scenario Google Sheet. |
| **Test Case** | Generates manual test cases with *your* configured columns in an editable table, using any attached screenshots. Copy as a table, submit the rows to your Test Case Google Sheet, or report a bug straight from a row with its bug icon. |
| **Bug Sheet Filler** | The original 15-field bug form, with hand-pick capture from web pages (it now moves on to the next field automatically) and AI generation of a full bug report from Test Scenario, Expected Result, Actual Result, Describe the Bug and screenshots. Submits to your Bug Google Sheet. |
| **Automation Script** | Builds a runnable project ZIP. **UI frameworks:** Playwright, Selenium WebDriver, Cypress or Cucumber (BDD), in each framework's supported languages, from the generated ATS and test cases, or by extending your existing project ZIP. **API:** Rest Assured (Java), built from the API configurations you manage in the extension. |
| **Daily Status** | Writes a client-facing, spoken daily QA update in a fixed structure (activities, executed/passed/failed/blocked, defects, automation, plans, risks). It uses only what you entered or recorded, and says "not provided" for the rest. Copy with one click. |

**Business goal:** less time on scenario writing, test-case drafting, bug documentation, framework boilerplate and status reporting, with consistent quality ("Senior Quality Specialist, 10+ years" prompt standards) across deliverables.

> **What's new in 2.3:** a **fallback AI model**, **read-only Jira Cloud** story picker (ATS and Test Case), **Evaluation ATS / Evaluation Test Cases** with a weighted score, per-scenario removal in the Test Case tab, a category dropdown on manual ATS rows, tab-specific notifications, **Clear All**, a **common locator file** in every generated UI project and a **`GUIDE.html`** inside every generated ZIP. See `CHANGELOG.md`.

> **Scope decisions (by the Test Lead):** Jira is **read-only** (stories are read to fill Title/Description; nothing is ever written back, and the ATS is still copied into Jira manually). The "Excel" destinations are **Google Sheets** through the existing Apps Script web app. No PowerPoint deliverable.

---

## 1. Technology stack

| Layer | Technology |
|---|---|
| Extension | Chrome Manifest V3, side panel, service worker. Vanilla JavaScript (ES2020), HTML and CSS. **No build step and no third-party runtime libraries.** |
| AI | Provider-independent adapter layer: OpenAI (ChatGPT), Anthropic Claude, Groq, and any OpenAI-compatible API (custom base URL). Calls go directly from the extension to the provider. |
| Backend | Google Apps Script web app (`apps-script/Code.gs`), which writes to Google Sheets. |
| Auth to the backend | Google OAuth access token via `chrome.identity`, verified server-side (token audience + allowed email). |
| ZIP read/write | Built-in browser `CompressionStream` / `DecompressionStream` (deflate-raw) with a custom ZIP container (`scripts/services/zip.js`). |
| Secret storage | AES-GCM with a non-extractable WebCrypto key kept in the extension's IndexedDB. |
| Tests | Node.js built-in test runner (unit tests), plus Playwright with Chromium for end-to-end tests of the real extension. These are development tools only, not shipped dependencies. |

There is no server to start and nothing to `npm install` for the extension itself.

---

## 2. Installation

### 2.1 Load the extension
1. Unzip `QAs-Daily-Helper.zip` to a permanent folder (for example `C:\Tools\QAs-Daily-Helper`). The extension ID depends on the folder path, so do not move or rename it later.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Copy the 32-letter **extension ID** shown on the card, then pin the extension. Clicking its icon opens the side panel.

> **Upgrading from Bug Sheet Fill Helper?** Copy these files **over your existing extension folder** and keep your `manifest.json` `oauth2.client_id`. That keeps the same extension ID, so your existing Google OAuth client keeps working. Your saved Apps Script URL and sheet link are migrated automatically: the old sheet becomes the **Bug sheet**. Then click reload on `chrome://extensions`.

### 2.2 Google Cloud OAuth (needed only for Google Sheets submission)
1. Go to <https://console.cloud.google.com> and create or select a project.
2. Open **APIs & Services → OAuth consent screen**: choose External, add the scope `.../auth/userinfo.email`, add yourself as a test user and leave it in Testing.
3. Open **Credentials → Create credentials → OAuth client ID**. Choose type **Chrome Extension** and set **Item ID** = your extension ID.
4. Put the Client ID into `manifest.json` → `oauth2.client_id`, then reload the extension.

### 2.3 Apps Script (Google Sheets backend)
1. At <https://script.google.com>, create a **New project** and paste `apps-script/Code.gs`. Optionally, show and paste `appsscript.json` too.
2. In **Project Settings → Script properties**, add:
   - `ALLOWED_EMAIL` = your Google email
   - `OAUTH_CLIENT_ID` = the Client ID from step 2.2
3. Run `doGet` once and approve the permissions.
4. Go to **Deploy → New deployment → Web app**, with Execute as **Me** and Who has access **Anyone**. Copy the `/exec` URL.
5. After any later change, go to **Deploy → Manage deployments → Edit → Version: New version → Deploy**. The URL stays the same.
   **Version check:** Settings → Connection → Test Connection warns you if an older script is still deployed. This version needs Apps Script **2.1.0** (it adds the read-only `read` action used by the Evaluation Input Sheets). **Upgrading from 2.2: paste the new `Code.gs` and deploy a New version.**

### 2.4 Google Sheets
Create the Test Case sheet and the Bug sheet (they can be two tabs of one spreadsheet). Put headers in **row 1**. Header matching ignores case and extra spaces. Missing configured headers are **added at the end of row 1** on the first submit, and existing headers are never edited. Rows are only ever appended.

---

## 3. Settings

Open **⚙ Settings** (top right of the panel; the eraser icon next to it is **Clear All**, see section 4). There are four sections. **Save** and **Clear** act on the visible section only, so changing one section never resets another. Clear always asks for confirmation.

### Connection (default section)
| Field | Notes |
|---|---|
| **Provider** | OpenAI (ChatGPT), Anthropic Claude, Groq, or OpenAI-compatible (custom URL). |
| **API base URL** | Only for the OpenAI-compatible option, for example `https://generativelanguage.googleapis.com/v1beta/openai` (Gemini), OpenRouter, Mistral or a local server. Must be https (http is allowed only for localhost). Chrome asks permission for that host on Test Connection. |
| **API Key** | Masked, with a show/hide toggle. Stored encrypted. Leave it empty to keep the saved key. |
| **Load models** | Lists the models your key can use (`/models` of the provider; non-chat models such as embeddings are hidden). Both model fields then offer them as suggestions, and you can still type any id by hand. |
| **Primary Model** | The exact model id the provider expects, for example `gpt-4o`, `claude-sonnet-5-5` or `llama-3.3-70b-versatile`. |
| **Fallback Model** (optional) | A second model of the **same provider and key**. It must differ from the primary. If the primary fails for **any** reason (key, model, rate limit, timeout, provider error, invalid answer), the request is sent once to the fallback. The fallback is never called when the primary succeeds. Each result says which model produced it; if both fail, both errors are shown. **Test Fallback Model** tests it separately, and it is used only after a successful test. |
| **Test Primary Model** | Sends a tiny request and explains any failure: wrong key, unknown model, rate limit, network or provider error. It also sends a tiny test image and reports whether the model can read **screenshots** (vision). If it cannot, any Generate that has screenshots attached stops with a clear message instead of failing at the provider. **Every Generate button stays blocked until the saved Provider, URL, Model and Key exactly match a successful test.** Changing any of them requires a new test. |
| **Apps Web Script URL** | The `/exec` URL from step 2.3. |
| **Acceptance Test Scenario Sheet Link** | Where ATS **Submit** appends rows, with the columns `ATS ID`, `Category`, `Acceptance Test Scenario`, `Story Title`, `Jira Key`, `Source` (Generated / Manual / Added by evaluation). Missing columns are added to row 1 on the first submit. |
| **Test Case Sheet Link / Bug Sheet Link** | Copy the address-bar URL of the worksheet tab. `gid=` selects the tab. |
| **Test Connection (Sheets)** | Signs in with Google and, for each sheet, reports the spreadsheet and tab, which configured headers are missing or duplicated, and the Apps Script version. |
| **Clear Google sign-in** | Use this if you switched Google accounts. |
| **Jira Cloud** (optional, read-only) | **Site URL** (`https://<your-site>.atlassian.net`), **Email** and **API token** (create one at <https://id.atlassian.com/manage-profile/security/api-tokens>; masked and stored encrypted, like the AI key). **Test Jira Connection** asks Chrome for permission to contact that site only, signs in, and lists your projects with specific errors (authentication failed, insufficient permissions, site not found, timeout, rate limit). Choose the **Project**, then **Save**. The Stories picker in the ATS and Test Case tabs then searches that project (its **All** filter covers **all issues of all types**). |
| **Evaluation Input Sheet** (optional) | Two Google Sheets links: **Acceptance Test Scenario Evaluation** and **Test Case Evaluation**, each with **Test Connection** and **Clear**. The worksheet tab (`gid=`) is one story. Row 1 holds headers. ATS sheet columns: **A = ID, B = Category, C = Scenario**. Test Case sheet columns: your configured Test Case headers, in the same order. These sheets are only **read** (through the Apps Script `read` action); nothing is written to them. Evaluation also works without them. |

### ATS
- **Categories**: multi-select pills (Functional, Negative, Boundary, Edge Cases, UI, Security, Usability). The default is Functional, and at least one is required.
- **Acceptance Test Scenario Count**: 5–50 in steps of 5, default 10.

### Test Case
- **Headers**: type a header and press **+** or Enter. You can remove headers and reorder them with ↑↓. Duplicates and formula-like values (`=`, `+`, `-`, `@` at the start) are rejected. Generated test cases contain exactly these columns. The default is Test Case ID, Test Scenario, Preconditions, Test Steps, Test Data, Expected Result, Priority.
- **Coverage categories**: same pills as ATS. The default is Functional, Negative, Boundary and Edge Cases.
- **Test Case Count**: 5–50, default 10.

### Bug Sheet Filler
- **Headers**: the 15 standard fields, labelled "standard", keep their type (date, dropdown, text). Extra headers appear as extra text fields on the form. Removing a header hides that field. The configured headers drive AI generation and sheet mapping.
- **Dropdown options**: add or remove options for **Assigned To** (default Frontend, Backend, AI, Devops, FE/BE), **Priority** (P1–P4), **Severity** (Critical, High, Medium, Low) and **Bug Status** (New, Open, In Progress, Fixed, Closed, Reopened).

### Profiles, import and export (bar under the section tabs)
- **Profiles**: **+** saves the current saved settings under a name (for example one profile per project). Choosing a profile loads it. 🗑 deletes it.
  - **The profile you chose last stays selected** every time you open Settings (its settings are already the saved ones, so nothing is re-loaded and your tested connections stay valid).
  - While a profile is selected, **Save** (and Clear / Import) also updates that profile, so it never goes out of date. Choose **(no profile)** to stop updating it. Profiles never contain the API key or Jira token.
- **Export** downloads a `.json` file of all sections. **The API key and test results are never exported.** **Import** validates the file and replaces only the sections it contains. Connections must then be tested again.

---

## 4. Using the five tabs

**Screenshots (ATS, Test Case, Bug Sheet Filler).** Attach up to **5 images** per record:
- **Upload** from your PC (PNG, JPG, WEBP, GIF or BMP, up to 10 MB each)
- **Capture tab** (the visible part of the active browser tab)
- **Paste** with Ctrl+V

Each image shows a preview with **replace** and **remove**. Images are **saved with their record**, so they stay attached when you open Settings (for example to add or remove a category), go to Preview, or close and reopen the panel. They are removed only when you remove them, use **Clear**, or successfully submit the bug. During Generate, the AI receives the actual images. It is told to read the visible text (OCR) and recognise buttons, fields, labels, dropdowns, messages and the screen's purpose. A short summary of what it recognised is shown, for example "Screenshot analysis: 1 screen(s), 3 UI element(s) (2 fields, 1 button)…".

**Notifications and Clear All.** Messages (toasts) belong to the tab that raised them and are shown only on that tab. The eraser icon next to ⚙ is **Clear All**: after an inline confirmation it clears all **work data** in every tab (ATS, test cases, bug form and draft, automation result, daily status, screenshots, evaluations, notifications). Settings, keys, the Jira connection and sheet links are kept.

**Jira Stories picker (ATS and Test Case).** When Jira is connected, the Stories section has quick filters, a search box and a clickable story list (key, title, status badge and a detail line):
- **Recent**: the last 10 stories you picked in ATS or Test Case, newest first. It's kept on this computer (key, title, type and status only; no descriptions) and needs no Jira call. It's the default filter once you have history.
- **Assigned to me**: open stories assigned to you in the project (not Done), recently updated first. This is the default before you have history.
- **Current sprint**: stories in the project's active sprint, with the assignee. If the project doesn't use sprints (no Jira Software), it says so and suggests the other filters.
- **All**: every issue of the project (all issue types, all pages), as before.
- **Search** filters the current list and highlights the match. Typing a key (`QA-7`) or pasting a Jira link loads that story directly. Use ↑ ↓ and Enter, or click.
- Each filter shows its count. **Refresh** reloads the current filter from Jira.
- Picking a story fills Title and Description (Jira's rich text becomes plain text with numbered lists). If you already typed something, an inline confirmation asks first. Both fields stay editable.
- The list then collapses to one line with the story. **Change story** reopens it; **Clear** unlinks the story and keeps the text.
- All filters are read-only Jira searches.

**Generate from any input (ATS, Test Case, Bug Sheet Filler).** No single field is mandatory. Generate needs at least **one** of: Title, Description, Additional Information, a Jira story (it fills Title and Description), or a screenshot (Test Case: or imported ATS; Bug Sheet Filler: any of Test Scenario, Expected Result, Actual Result, Describe the Bug, or a screenshot). With screenshots only, the AI treats what is visible as the story and is told not to invent anything else; this needs a vision-capable model.

**ATS.** Enter a Title, Description or Additional Information, pick a Jira story, or attach a screenshot, then click **Generate** (green, under the Screenshot section, as in Bug Sheet Filler; the footer holds Clear and Submit).
- The result is a numbered, editable list under the heading *Acceptance Test Scenario*. About 13 lines are visible before the list scrolls. Each row shows its category.
- Each scenario keeps a stable id (`ATS-1`, `ATS-2`, …) that never changes when others are removed.
- Add a row with **+** (it gets a **category dropdown** with all 7 categories, defaulting to the first configured one) or delete one with 🗑.
- **Copy-all** copies `Acceptance Test Scenario` followed by `1. [Category] …` lines. Paste that into the Jira story.
- If you have edited the result, generating again asks before replacing your edits.
- **Submit** (sky blue) asks for confirmation, then appends **every** scenario with text (generated, manually added and added by evaluation) to the Acceptance Test Scenario sheet, one row each. Nothing is overwritten, and a repeated click on unchanged scenarios never writes twice.

**Evaluation ATS / Evaluation Test Cases** (below each output). The items are judged **against the story**, so Evaluate needs at least one story input in the tab: Title, Description, Additional Information, a Jira story (it fills Title and Description) or a screenshot (Test Case: or imported ATS). Without any of these it asks for one and does not call the AI. Attached screenshots are sent with the evaluation. Choose the source inline: **Current content** (the list or table in the tab) or **Evaluation Input Sheet** (enabled when that link is set in Settings), then **Evaluate**. The AI only classifies each item; the extension computes the score itself, so the same findings always give the same score:

| Part of the score | Weight | How it is measured |
|---|---|---|
| Coverage | 40% | effective relevant items ÷ (effective relevant + missing items); a partially relevant item counts half |
| Relevance | 25% | effective relevant items ÷ all items |
| Quality | 25% | average 0–100 quality of the items that are not irrelevant |
| No duplicates | 10% | 1 − redundant copies ÷ all items |

The result shows the overall score with a progress bar, the four parts, counts, a per-category breakdown (test cases: Positive, Negative, Boundary, Validation), **irrelevant / partially relevant items** with id, reason and recommendation (retain, modify, remove), **duplicates**, and **missing coverage** by category. Optional buttons, each with an inline confirmation and only for the current content: **Remove**, **Apply suggested wording**, and **Add selected** for missing items (added items are marked "Added by evaluation", get the next id, and are never written to the evaluation sheet). Nothing is ever removed automatically.

**Test Case.** There are two ways to generate:
- **Independent test cases:** enter a Title and/or Description. Both are optional, but at least one is needed when no ATS scenarios are imported.
- **From the ATS tab:** **Import from ATS** brings in **all** the Acceptance Test Scenarios, shown in full in a list, and fills the Title, Description and Additional Information from the ATS story. Every imported scenario is covered by at least one test case and referenced by its ATS id. The × removes all imported scenarios; each scenario also has its own remove icon. If generated test cases reference that scenario (for example `ATS-3`), an inline prompt asks whether to remove those test cases too or keep them. Manually added test cases are never touched.

**Count and coverage categories.** Normally they come from Settings > Test Case. **Only while ATS scenarios are imported**, they follow the ATS: the count is the number of imported scenarios rounded up to the next multiple of 5 (5–50; e.g. 7 → 10), and the categories are the categories of those scenarios. The line under the form shows the values and "(from the imported ATS)". Removing the import brings back the Settings values; Settings itself is never changed.

**Generate** produces an editable table with your configured columns. Steps are numbered on separate lines.
- Edit any cell, add rows (IDs continue automatically) and delete rows.
- **Copy** copies a tab-separated table that pastes cleanly into Sheets or Excel.
- **🐞 Bug icon** (on every row): opens Bug Sheet Filler with **that row's** scenario in *Test Scenario* and its expected result in *Expected Result*. Test case and ATS ids (for example `TC_002`, `ATS-3`, "(covers ATS-2)") are removed, so only the behaviour is carried over. *Actual Result* and *Describe the Bug* are left empty for you, and the cursor is placed in **Actual Result**. (Opening the Bug Sheet Filler tab directly places the cursor in *Describe the Bug*.) If the bug context already has other values, you are asked before they are replaced.
- **Submit** (sky blue) asks for confirmation, then appends the rows to the Test Case sheet. Missing columns are created, nothing is overwritten, and a repeated click never writes twice.

**Bug Sheet Filler.** The same 15 output fields, layout and Submit flow as before, plus:
- **Bug context** (above the fields):
  1. **Test Scenario** (optional)
  2. **Expected Result** (optional)
  3. **Actual Result** (optional)
  4. **Describe the Bug** (optional; any one of the four, or a screenshot, is enough to generate)

  The first two are filled automatically from a test case's 🐞 icon, or you type them yourself when you open the tab directly.
- **Generate** analyses all of the context and the screenshots together:
  - It understands the scenario and compares expected with actual behaviour to state the defect.
  - It fills the existing fields using only allowed dropdown values.
  - Empty optional inputs are sent as *not provided*, and the AI is told not to assume them. Anything important that was missing is listed as **"Missing context (not invented): …"**.
  - It fills **every field it can**:
    - **Module** and **Screen** (from the scenario, description and screenshot names)
    - **Application Type**, **Priority** and **Severity**
    - **Assigned To**: the team most likely to fix it, for example UI to Frontend, API or data to Backend
    - **Bug Status**: "New" for a new bug
    - **Comments**: useful notes for the developer, or the missing context
  - It never invents a Bug ID or Reported Date.
  - If fields already have values, it asks whether to replace them or fill only the empty ones.
  - If generation fails, your inputs and screenshots are kept for a retry.
- **Hand-pick 👆** auto-advances. Click 👆 on a field and select text on the web page. The value is captured and the **next empty field is armed automatically**.
  - It stops when no empty field is left below, when you press **Esc**, when you click the active 👆 again, or when you switch tabs or navigate.
  - An invalid date or dropdown value keeps the same field armed so you can select again.
- Pasting a numbered or bulleted list (for example from ChatGPT) keeps the `1.` `2.` numbers and `•` bullets.
- **Submit** opens the review page. **Confirm** appends the row to the Bug sheet, and **Edit** goes back to the form.

**Automation Script.**
- **Framework and Language.** The Language dropdown shows all languages, and the ones the framework does not support are disabled. Switching framework selects that framework's default language.

  | Framework | Languages | Default |
  |---|---|---|
  | Playwright | JavaScript, TypeScript, Python, Java | TypeScript |
  | Selenium WebDriver | Java, Python, JavaScript | Java |
  | Cypress | JavaScript, TypeScript | JavaScript |
  | Cucumber (BDD) | JavaScript (locked) | JavaScript |
  | Rest Assured (API) | Java (locked) | Java |

- **UI frameworks** (Playwright, Selenium WebDriver, Cypress, Cucumber):
  - The **Sources** list shows the ATS and Test Cases generated in the other tabs, and Generate needs at least one.
  - Optional inputs: an application URL, an existing project `.zip`, and additional information.
- **Rest Assured (API)**: the Sources section is replaced by **API Configurations**.
  - **Add API** opens the editor for:
    - API Name, HTTP Method (GET, POST, PUT, PATCH, DELETE) and API Endpoint (full URL; `{id}`-style path parameters are allowed)
    - Headers and Query Parameters
    - Authentication: None, Bearer, Basic or API-key header. You give **environment variable names**, never secret values.
    - Request Body: None, JSON or XML, with **Validate** and **Format**
    - Expected HTTP Status Code
    - Response Validation (content type, maximum response time, body text)
    - JSONPath Assertions (equals, not equals, contains, not null, is null, size, greater than, less than)
  - Saved APIs are listed with edit and delete. Tick the ones to generate. Each API keeps its own settings, and the list is saved in the browser for reuse.
  - Rest Assured generation uses **no AI**: the project is built exactly from your configurations.
- **Generate** builds the project, **verifies the generated code**, and only then creates and verifies the ZIP. Only after that does **Download Script** become available. Changing any option disables Download until you generate again.
- **Verification before the ZIP (UI frameworks).** The extension cannot run Node, Java or Python inside Chrome, so it checks the generated code statically for the mistakes that make suites fail at load or run time:
  - Every relative import resolves to a file, and every imported name is exported.
  - Playwright:
    - no `test(...).tag(...)` (tags go in the title or `{ tag: '@smoke' }`)
    - every fixture a test uses (`page`, `testData`, `log`) is received as that test's parameter
    - `test` and `expect` are imported where used
    - page-object methods called from tests exist and are public
  - Test-data JSON is valid, has literal values only, and every `testData.<key>` used exists.
  - Cypress: no `await cy.…`.
  - Cucumber: every step has exactly one step definition.
  - Java: packages, class names and imports are consistent.
  - Python: `from pages.x import Y` resolves.
  - JavaScript files are syntax-parsed in an isolated sandbox page (parsed only, never executed).

  If anything fails, the problem list and the affected files go back to the AI for a fix, up to 2 rounds. If problems remain, **no ZIP is created** and the problems are shown. The generated README records the verification result. TypeScript types are still checked by the compiler when you run the tests.

**Daily Status (client-facing).** Tick the activities to report and fill in any of the optional **Execution summary** items:
- Module/Feature
- Executed, Passed, Failed and Blocked counts
- Defects identified. If you submitted bugs today, a **Use n** shortcut offers that count.
- Planned activities
- Risks and blockers

You can also add Additional Information. Generate is enabled once anything is ticked or entered. Numbers are validated (whole numbers, and Passed + Failed + Blocked must not exceed Executed). The output is a natural spoken update in this fixed order:
1. Testing activities completed. The status always **starts with "Today, …"**.
2. Test cases executed, passed, failed and blocked
3. Defects identified
4. Automation progress
5. Planned activities ("Next, our focus will be on …")
6. Risks and blockers
7. Closing

**ATS and test case totals** count everything currently in those tabs: generated items, items you added with **+**, and items added from evaluation suggestions (the status names the breakdown).

**Counts are written from your inputs only, never by the AI.** Anything you did not provide is stated as "… was not provided". If the AI's wording contains a number you did not enter, a warning asks you to verify it. The copy icon copies the whole update.

---

## 5. How the integrations work

- **AI.** Each tab builds a prompt (`scripts/ai/prompts.js`) and calls `B.ai.generateJson`, which:
  1. Checks the tested-connection fingerprint.
  2. Sends the request through the selected provider adapter (`scripts/ai/providers.js`).
  3. Retries rate limits, 5xx errors and network failures with back-off (generation is read-only, so retrying is safe).
  4. Asks once more if the answer was not valid JSON.

  The result is then **normalised against your settings**: unconfigured categories or columns are dropped, results are trimmed to the configured count, duplicates are removed and dropdown values are validated. User text is wrapped in `<input>` tags, and the model is told to treat it as data, not instructions.
- **Google Sheets.** The extension gets a Google OAuth token from Chrome. The Apps Script checks it with Google's tokeninfo endpoint and accepts only your OAuth client and `ALLOWED_EMAIL`. It then appends rows under a lock. Each submission carries a `submissionId`, and the script remembers it for 6 hours, so retrying after a timeout cannot create duplicate rows. If any column write fails, the cells already written by that request are cleared again. Columns inside a Google Sheets **Table** with a column type are handled: no number-format change, and formula-like values get a leading apostrophe.
- **Shared data between tabs.** Generated ATS, test cases, the automation summary and a 14-day activity log are kept in `chrome.storage.local` (`qadh_workspace`). The Automation and Daily Status tabs read them.

---

## 6. Automation Script details

| Framework + language | Generated stack |
|---|---|
| Playwright: TypeScript / JavaScript | `@playwright/test`, fixtures (`log`, `testData`), HTML + JUnit reporters, trace/screenshot/video on failure, chromium/firefox/webkit projects |
| Playwright: Python | `pytest-playwright`, `conftest.py` fixtures, pytest-html + JUnit |
| Playwright: Java | Maven, Playwright for Java, TestNG, `BaseTest` (browser per class, context per test, screenshot on failure), `ConfigReader`, Log4j 2, Jackson test data |
| Selenium WebDriver: Java | Maven, selenium-java 4, TestNG, `DriverFactory` (Selenium Manager), explicit-wait `BasePage`, `BaseTest` with screenshot on failure, Log4j 2 |
| Selenium WebDriver: JavaScript | `selenium-webdriver` + Mocha + Chai + mochawesome, `DriverFactory`, `useDriver()` hooks |
| Selenium WebDriver: Python | `selenium` + pytest, driver fixture, `WebDriverWait`-based `BasePage` |
| Cypress: JavaScript / TypeScript | Cypress 13, `cypress.config`, page objects in `cypress/support/pages`, custom commands, fixtures, mochawesome HTML report, `cy.task` file logger |
| Cucumber (BDD): JavaScript | `@cucumber/cucumber` + Playwright browser driver, Gherkin features, step definitions, World + hooks (screenshot on failure), HTML/JSON reports |
| Rest Assured (API): Java | Maven, Rest Assured 5, TestNG, Jackson, Log4j 2. **One JSON definition per API** (endpoint, method, headers, query/path params, auth, expected status, validations, JSONPath assertions), JSON/XML payload files, reusable request/response specifications, `ApiClient`, `AuthProvider` (secrets from environment variables), `JsonPathAssertions`, logging filter, one TestNG class per API, and a 9-section README (configuration, request bodies, execution, reports, troubleshooting, adding APIs) |

Every generated UI project contains:
- A **common locator file**, one group per page, which is the only place selectors live. Page objects import from it (the verification step rejects page objects that create locators themselves or use keys that do not exist):

  | Framework + language | Locator file |
  |---|---|
  | Playwright TypeScript / JavaScript | `src/locators/locators.ts` / `.js` (functions `(page) => page.getBy…`) |
  | Playwright Python | `locators/locators.py` (`LoginPageLocators` classes) |
  | Playwright Java / Selenium Java | `src/main/java/com/qa/automation/locators/Locators.java` (nested class per page) |
  | Selenium TypeScript / JavaScript / Python | `src/locators/locators.ts` / `.js`, `locators/locators.py` (`By` tuples) |
  | Cypress JavaScript / TypeScript | `cypress/support/locators.js` / `.ts` |
  | Cucumber JavaScript | `locators/locators.js` |
  | Rest Assured | not applicable: endpoints live in the API definition files |
- **`GUIDE.html`** at the project root (open it in any browser): what to change before the first run (locators or API definitions, configuration values, test data) and how to install and run, plus the full README. It is a static page with no scripts and contains no keys or tokens.
- A README with an **Overview**, structure, **Locator maintenance** with examples, execution and framework details
- Page Object Model with a base page class
- Configuration and environments (`.env.example`, `environments.json`)
- Constants, helpers and a test-data JSON file
- A logger that writes to the console and to `logs/run-<date>.log`
- Reporting setup
- A dependency manifest, `.gitignore`, and a README with setup and run commands

**How it is built.** The infrastructure is a tested local scaffold. The AI writes only the page objects, the tests (each titled with its source id, for example `ATS-3: …`) and the test data. Up to 30 items per source are automated, and the rest are listed in the README notes. Locators are inferred from the requirements, so review them against the real UI.

**Existing project ZIP** (25 MB maximum).
- The ZIP is validated first: it rejects path traversal (`..` or absolute paths), encrypted entries, ZIP64 archives and zip bombs, and enforces size and entry limits.
- The project is analysed: its stack (framework, language, runner), base pages, fixtures, conventions and a sample of tests are sent to the AI.
- The AI returns files to **add** or **modify**. It may only modify files it has seen in full, and nothing is deleted.
- All other original files, including binaries, are kept byte for byte. `node_modules`, `venv`, build and report folders are left out.
- A `QA_DAILY_HELPER_CHANGES.md` file lists exactly what changed.
- If your project uses a different stack from the one selected, the existing stack is kept and you are told.
- Nothing from the upload is ever executed.

**Existing ZIP and Rest Assured.** The existing-project ZIP option is offered for the UI frameworks. Rest Assured projects are always generated fresh from the API configurations.

**Run a generated project.** Unzip it, then follow its README:

| Stack | Commands |
|---|---|
| Node (JS / TS) | `npm install` (plus `npx playwright install` for Playwright or Cucumber), then `npm test` |
| Python | `pip install -r requirements.txt`, then `pytest` |
| Java | `mvn clean test` |

---

## 7. Troubleshooting

| Message | Fix |
|---|---|
| "AI is not configured" / "has not been tested" / "settings changed after the last successful test" | Settings → Connection: enter the key and model, Save, then Test Primary Model. |
| "The API key was rejected" | Copy the key again from the provider console. Check that it belongs to the selected provider. |
| "The model was not found…" | Use the exact model id from the provider documentation. Some keys lack access to some models. |
| "rate limit or quota reached" | Wait, or check billing and usage limits. Retries already happened automatically. |
| "The selected model does not accept screenshots/images" (or Test Connection says "Screenshots: NOT supported") | Your screenshots are kept. Pick a vision model, for example `gpt-4o` or `gpt-4.1` (OpenAI), any Claude model, or `qwen/qwen3.8-27b` (Groq). Click **Load models** to see what your key offers, because providers retire models. Save, test the model again, then Generate. If the test shows the provider's reason, it explains why the image was refused. Or remove the screenshots. |
| "The screenshots are too large to send together" | Remove some of the up to 5 screenshots. |
| Rest Assured "Fix the API configuration first" | Click the edit icon of the API named in the message and correct the listed fields. |
| "The AI answer was too long and was cut off" | Lower the count in Settings, shorten the input, or use a model with a larger output limit. |
| "Primary model …" / "Fallback model …" | The prefix says which model failed. If both are listed, both failed: fix the first one shown, or test the other model. |
| "Fallback not used: … has not been tested" | Settings → Connection → **Test Fallback Model**, then Save. |
| "Jira: Authentication failed" | Check the email and create a new API token (the token, not your password). |
| "Jira: Insufficient permissions" / no projects | Ask your Jira admin for *Browse projects* on that project. |
| "Jira: permission to contact … was not granted" | Click Test Jira Connection again and allow the site in Chrome's prompt. |
| Evaluation sheet: "The deployed Apps Script cannot read sheets yet" | Deploy the new `Code.gs` (2.1.0) as a New version (2.3 step 5). |
| "The OAuth Client ID is not set in manifest.json" | Follow 2.2. |
| "OLD Apps Script is deployed" or "Unknown action" | Paste the new `Code.gs`, Save, and deploy a **New version** (2.3 step 5). |
| "You can't set the number format of cells in a typed column" | Fixed in Apps Script 2.0.0. Redeploy a new version. |
| "could not write … typed column / Table dropdown" | Add the value to the sheet column's dropdown options, or change the column type. |
| "Unauthorized account" | Sign Chrome in with the `ALLOWED_EMAIL` account, or use Clear Google sign-in. |
| Hand-pick: "This page type is not supported" | Chrome blocks extensions on `chrome://` pages, the Web Store and the PDF viewer. Use a normal web page. |
| Capture tab fails | Click on the web page first. `chrome://` and Web Store pages cannot be captured. |
| "ZIP rejected" | Use a normal `.zip` without a password. Remove `node_modules`, `venv` and reports to stay under 25 MB and 5,000 entries. |

---

## 8. Security

- **API key.** Masked in the UI and encrypted with AES-GCM before storage. The encryption key is a non-extractable WebCrypto key in the extension's IndexedDB. The key is never logged (logs redact key and token patterns), never exported, never placed in URLs, and sent only in the provider's auth header. **Limitation:** code running inside this extension, or someone with full control of your browser profile, could still use it. Client-side encryption is not protection against a compromised browser.
- **Jira API token.** Stored exactly like the AI key (encrypted, never exported or logged). It is sent only in the `Authorization` header to the Jira site you entered (https `*.atlassian.net` / `*.jira.com` only), with `credentials: 'omit'`. The extension only reads from Jira.
- **Generated projects.** No key, token or credential is ever placed in generated code, `GUIDE.html`, README or ZIP. `GUIDE.html` has a strict Content-Security-Policy (`default-src 'none'`), no scripts, and all README text in it is escaped.
- **Google Sheets.** There is no shared secret in the code. The Apps Script verifies the token audience and the allowed email. The `/exec` URL is reachable by anyone but refuses everyone else.
- **Rendering.** All AI output, page text and file content is inserted with `textContent`. Nothing untrusted is rendered as HTML. Pasted HTML is parsed with an inert `DOMParser` only to rebuild list numbers.
- **Permissions.** Install-time permissions are `sidePanel`, `storage`, `scripting` and `identity`, plus hosts for Apps Script, OpenAI, Anthropic and Groq. Page access (`<all_urls>`) is **optional** and requested only when you first use hand-pick or Capture tab, or when you test a custom AI URL or your Jira site (only that site is requested). The content script is injected only on demand and runs in an isolated world.
- **Uploads.** Images are validated (type, size, real decodable image) and re-encoded. ZIPs are validated as described in section 6 and never executed.
- **Prompt injection.** User-supplied text is clearly delimited and the model is told to treat it as data. Outputs are re-validated against your settings.

---

## 9. Project structure

```
manifest.json            MV3 manifest (name, permissions, OAuth client)
background.js            service worker: side panel, hand-pick session control
content.js               on-demand page script: text selection capture
apps-script/Code.gs      Google Sheets backend (v2.1.0: append + read-only read) + appsscript.json
assets/                  theme (base.css) and icons
scripts/
  config.js              defaults: fields, dropdowns, categories, counts, frameworks
  shared.js              errors, redacting logger, dates, URL checks, Google sign-in, Apps Script client
  richtext.js            HTML -> text with list numbers (paste + hand-pick)
  core/store.js          settings sections, migration, profiles, import/export, workspace, activity log
  core/crypto.js         encrypted API-key storage
  core/ui.js             DOM helpers, icons, toasts, dialogs, busy buttons, clipboard, download
  ai/providers.js        provider adapters (OpenAI, Anthropic, Groq, OpenAI-compatible)
  ai/aiService.js        test connection, gated generation, retries, JSON extraction
  ai/prompts.js          prompts + output normalisers for ATS / test cases / bug / status
  services/screenshot.js upload / capture / paste, multi-image gallery, saved per record
  services/zip.js        safe ZIP reader + writer
  services/jira.js       read-only Jira Cloud client (projects, all issues, ADF to text)
  services/evaluation.js evaluation sheet reader, evaluation prompt, validation and weighted score
  automation/locators.js common locator file conventions per framework/language
  automation/guide.js    GUIDE.html builder (static, escaped) and README locator section
  automation/templates.js  Playwright/Selenium scaffolds for TS/JS/Python
  automation/templates-extra.js  Playwright Java, Selenium WebDriver Java, Cypress JS/TS, Cucumber JS
  automation/restassured.js  Rest Assured (Java, Maven, TestNG) project from API configurations
  automation/validator.js  verification of generated code before packaging (rules listed in section 6)
  services/syntax.js     bridge to sandbox/syntax.html (isolated JavaScript syntax parser)
sandbox/                 sandboxed page used only to parse generated JavaScript
  automation/generator.js  new-project and existing-project generation
sidepanel/               shell (tabs, Clear All) + components.js (inline confirm, story picker, evaluation panel) + tabs/ats.js, testcase.js, bug.js, automation.js, status.js
preview/                 Bug Sheet Filler review + submit page
settings/                Settings page (4 sections incl. AI fallback, Jira, evaluation sheets; profiles, import/export)
tests/                   unit tests (node --test) and tests/e2e (Playwright + Chromium)
docs/screenshots/        screenshots captured by the e2e run
```

Run the tests (development only):
```
node --test tests/*.test.js
NODE_PATH=<folder containing playwright> node tests/e2e/extension.e2e.js
```

---

## 10. Known limitations

- **External setup required.** You need an AI key from your provider, plus OAuth, Apps Script and sheets for Google Sheets submission. AI calls are billed to your provider account.
- **Verified with mocked services only.** End-to-end tests ran in Chromium with the AI provider, **Jira** and the models list **mocked**. Real AI quality (including evaluation judgements) depends on the model you choose. Real Jira, real AI fallback and real Google Sheets (submission and evaluation reading) have **not** been run in this environment: use the checklist in `QA-TEST-REPORT.md` section "Real-account verification checklist". The submit path was verified up to the OAuth step. Full details are in `QA-TEST-REPORT.md`.
- **Generated automation code is a starting point.** Locators are inferred and must be checked against the real UI.
- **Not every generated stack was executed here.**
  - **Executed for real:** Playwright TypeScript (2.3: with the common locator file), Playwright JavaScript, Selenium WebDriver Java (2.3: with `Locators.java`, in Chrome), and Rest Assured (against a local mock API).
  - **Compiled only:** Playwright Java (its browsers were not downloaded).
  - **Structure and syntax checked only:** Cypress, Cucumber, Selenium JavaScript, and the Python stacks (no Cypress, Cucumber or Python runtime is installed here).
- **Screenshot analysis needs a vision-capable model.** OCR and UI-element recognition quality depends on that model.
- **Rest Assured.** Path-parameter values (`{id}`) are set in the generated definition files, not in the extension. Existing-project ZIP integration is offered for UI frameworks only.
- **One-off ZIP.** The generated ZIP is held in memory. Closing the panel discards it, so you need to generate again.
- **Jira is read-only and Cloud only.** Jira Server/Data Center and writing back to Jira are not supported, by decision. The All filter loads at most 10,000 issues; Assigned to me and Current sprint at most 300 each.
- **Evaluation is a review aid.** The score is computed by fixed rules, but which items are irrelevant, duplicated or missing is the AI's judgement. Review the findings before applying them.
- **Browsers.** Built for Chrome 116+ (and Chromium-based Edge). Not tested on Edge, and Firefox is not supported (no `sidePanel` / `chrome.identity` support).
