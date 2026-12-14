/**
 * QA's Daily Helper - static configuration and defaults
 * ---------------------------------------------------------------
 * Values here are DEFAULTS. Users change them in Settings; the saved settings win.
 * After editing this file, reload the extension on chrome://extensions.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});

  B.APP_NAME = "QA's Daily Helper";

  B.CONFIG = {
    // Bug Sheet Filler dropdown defaults (editable in Settings > Bug Sheet Filler)
    ASSIGNED_TO: ['Frontend', 'Backend', 'AI', 'Devops', 'FE/BE'],
    APPLICATION_TYPES: ['Web', 'Mobile', 'Desktop'],
    PRIORITIES: ['P1', 'P2', 'P3', 'P4'],
    SEVERITIES: ['Critical', 'High', 'Medium', 'Low'],
    BUG_STATUSES: ['New', 'Open', 'In Progress', 'Fixed', 'Closed', 'Reopened']
  };

  /** ATS categories offered in Settings > ATS. */
  B.ATS_CATEGORIES = ['Functional', 'Negative', 'Boundary', 'Edge Cases', 'UI', 'Security', 'Usability'];

  /** Count dropdowns for ATS and Test Case: 5..50 in steps of 5. */
  B.COUNT_OPTIONS = Array.from({ length: 10 }, (_, i) => (i + 1) * 5);
  B.DEFAULT_COUNT = 10;

  /** Default Test Case sheet columns (editable in Settings > Test Case). */
  // Columns written by ATS > Submit (the first three match the Evaluation Input Sheet layout A/B/C).
  B.ATS_SHEET_HEADERS = ['ATS ID', 'Category', 'Acceptance Test Scenario', 'Story Title', 'Jira Key', 'Source'];
  B.DEFAULT_TC_HEADERS = ['Test Case ID', 'Test Scenario', 'Preconditions', 'Test Steps', 'Test Data', 'Expected Result', 'Priority'];

  /**
   * The 15 built-in Bug Sheet Filler fields, in display order.
   * "label" is also the Google Sheet column header the value is written to.
   * Settings > Bug Sheet Filler > Headers decides which of these are shown;
   * extra headers added there appear as additional text fields.
   */
  B.FIELDS = [
    { id: 'bugId',            label: 'Bug ID',             type: 'text' },
    { id: 'reportedDate',     label: 'Reported Date',      type: 'date' },
    { id: 'module',           label: 'Module',             type: 'text' },
    { id: 'screen',           label: 'Screen',             type: 'text' },
    { id: 'applicationType',  label: 'Application Type',   type: 'select', optionsKey: 'APPLICATION_TYPES' },
    { id: 'bugTitle',         label: 'Bug Title',          type: 'text' },
    { id: 'bugDescription',   label: 'Bug Description',    type: 'textarea' },
    { id: 'assignedTo',       label: 'Assigned To',        type: 'select', optionsKey: 'ASSIGNED_TO' },
    { id: 'stepsToReproduce', label: 'Steps to Reproduce', type: 'textarea' },
    { id: 'expectedResult',   label: 'Expected Result',    type: 'textarea' },
    { id: 'actualResult',     label: 'Actual Result',      type: 'textarea' },
    { id: 'priority',         label: 'Priority',           type: 'select', optionsKey: 'PRIORITIES' },
    { id: 'severity',         label: 'Severity',           type: 'select', optionsKey: 'SEVERITIES' },
    { id: 'bugStatus',        label: 'Bug Status',         type: 'select', optionsKey: 'BUG_STATUSES' },
    { id: 'comments',         label: 'Comments',           type: 'textarea' }
  ];
  B.DEFAULT_BUG_HEADERS = B.FIELDS.map((f) => f.label);

  /** Automation Script options. */
  /**
   * Framework -> supported languages (exact compatibility matrix).
   * `locked`: the language dropdown is disabled for this framework.
   * `api`: the framework is generated from API configurations, not from ATS / Test Cases.
   */
  B.FRAMEWORKS = [
    { id: 'playwright', label: 'Playwright', languages: ['javascript', 'typescript', 'python', 'java'], defaultLanguage: 'typescript' },
    { id: 'selenium', label: 'Selenium WebDriver', languages: ['java', 'python', 'javascript'], defaultLanguage: 'java' },
    { id: 'cypress', label: 'Cypress', languages: ['javascript', 'typescript'], defaultLanguage: 'javascript' },
    { id: 'cucumber', label: 'Cucumber (BDD)', languages: ['javascript'], defaultLanguage: 'javascript', locked: true },
    { id: 'restassured', label: 'Rest Assured (API)', languages: ['java'], defaultLanguage: 'java', locked: true, api: true }
  ];
  B.LANGUAGES = [
    { id: 'javascript', label: 'JavaScript' },
    { id: 'typescript', label: 'TypeScript' },
    { id: 'python', label: 'Python' },
    { id: 'java', label: 'Java' }
  ];
  B.framework = (id) => B.FRAMEWORKS.find((f) => f.id === id) || null;
  B.isCompatible = (fw, lang) => { const f = B.framework(fw); return !!f && f.languages.includes(lang); };

  /** Rest Assured API configuration options. */
  B.HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  B.AUTH_TYPES = [
    { id: 'none', label: 'No authentication' },
    { id: 'bearer', label: 'Bearer token' },
    { id: 'basic', label: 'Basic (username / password)' },
    { id: 'apikey', label: 'API key header' }
  ];
  B.JSONPATH_OPERATORS = [
    { id: 'equals', label: 'equals' },
    { id: 'notEquals', label: 'not equals' },
    { id: 'contains', label: 'contains' },
    { id: 'notNull', label: 'is not null' },
    { id: 'isNull', label: 'is null' },
    { id: 'size', label: 'has size' },
    { id: 'greaterThan', label: 'greater than' },
    { id: 'lessThan', label: 'less than' }
  ];

  /** Screenshots per record (ATS, Test Case, Bug). */
  B.MAX_IMAGES = 5;

  /** Daily Status activities (order = output order). */
  B.ACTIVITIES = [
    { id: 'ats', label: 'Acceptance Test Scenario' },
    { id: 'testCase', label: 'Manual Test Case' },
    { id: 'bug', label: 'Bug Sheet Filler' },
    { id: 'automation', label: 'Automation Script' }
  ];
})();
