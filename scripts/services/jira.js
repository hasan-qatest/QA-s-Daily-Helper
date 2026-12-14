/**
 * QA's Daily Helper - Jira Cloud (read-only) service, shared by the ATS and Test Case tabs.
 *
 *   B.jira.validateSite(url)              -> { ok, origin, message }
 *   await B.jira.test(cfg)                -> { user, projects }
 *   await B.jira.listProjects(cfg)        -> [{ key, name }]
 *   await B.jira.listIssues(cfg, key, onProgress) -> [{ key, summary, type, status }]  (ALL pages)
 *   await B.jira.listFilter(cfg, key, 'mine'|'sprint') -> issues, or null when the project has no sprints
 *   B.jira.parseKey(text)                 -> "QA-7" from a key or a Jira link, else ''
 *   B.jira.getRecent(projectKey) / addRecent(projectKey, issue, tab)   (local history, no Jira call)
 *   await B.jira.getIssue(cfg, key)       -> { key, summary, type, status, description }
 *   B.jira.adfToText(adf)                 -> plain text (Atlassian Document Format)
 *
 * cfg = { siteUrl, email, token }. Authentication: HTTP Basic with email + API token, which is the
 * documented method for Jira Cloud REST API v3. The token is never logged or written anywhere
 * except encrypted extension storage. Only GET / search requests are made: Jira is never modified.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const AppError = B.AppError;
  const CACHE_KEY = 'qadh_jira_cache';
  const MAX_ISSUES = 10000;

  B.jira = {};

  B.jira.validateSite = (url) => {
    const u = String(url || '').trim().replace(/\/+$/, '');
    if (!u) return { ok: false, message: 'Enter your Jira site URL (for example https://yourcompany.atlassian.net).' };
    let parsed;
    try { parsed = new URL(u); } catch (e) { return { ok: false, message: 'The Jira site URL is not a valid URL.' }; }
    if (parsed.protocol !== 'https:') return { ok: false, message: 'The Jira site URL must start with https://.' };
    if (!/\.(atlassian\.net|jira\.com)$/i.test(parsed.hostname)) return { ok: false, message: 'Jira Cloud sites look like https://yourcompany.atlassian.net.' };
    return { ok: true, origin: parsed.origin };
  };

  B.jira.originPattern = (siteUrl) => B.jira.validateSite(siteUrl).origin + '/*';

  function basic(email, token) {
    const bytes = new TextEncoder().encode(`${email}:${token}`);
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return 'Basic ' + btoa(bin);
  }

  /** One Jira REST call with classified, source-labelled errors ("Jira: ..."). */
  async function request(cfg, path, opts) {
    const o = Object.assign({ method: 'GET', body: null, timeoutMs: 20000, what: 'request' }, opts || {});
    const site = B.jira.validateSite(cfg.siteUrl);
    if (!site.ok) throw new AppError('JIRA_CONFIG', 'Jira: ' + site.message, null, 'Open Settings > Connection > Jira Cloud.');
    if (!cfg.email || !cfg.token) throw new AppError('JIRA_CONFIG', 'Jira: The account email and API token are required.', null, 'Open Settings > Connection > Jira Cloud.');
    if (chrome.permissions && !(await chrome.permissions.contains({ origins: [site.origin + '/*'] }))) {
      throw new AppError('JIRA_PERMISSION', `Jira: The extension is not allowed to contact ${site.origin} yet.`, null, 'Open Settings > Connection and click Test Jira Connection to allow it.');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs);
    let resp;
    try {
      resp = await fetch(site.origin + path, {
        method: o.method,
        headers: Object.assign({ Accept: 'application/json', Authorization: basic(cfg.email, cfg.token) }, o.body ? { 'Content-Type': 'application/json' } : {}),
        body: o.body ? JSON.stringify(o.body) : undefined,
        signal: ctrl.signal,
        credentials: 'omit'
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw new AppError('JIRA_TIMEOUT', 'Jira: Connection timeout.', null, 'Check your network/VPN and try again.');
      throw new AppError('JIRA_NETWORK', `Jira: Unable to reach ${site.origin}.`, null, 'Check the site URL and your network connection.');
    } finally {
      clearTimeout(timer);
    }
    const text = await resp.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
    if (!resp.ok) {
      const detail = json && (json.errorMessages || []).concat(Object.values(json.errors || {})).filter(Boolean).join(' ').slice(0, 200);
      const map = {
        401: ['JIRA_AUTH', 'Jira: Authentication failed.', 'Check the account email and API token (create a new token at id.atlassian.com > Security > API tokens).'],
        403: ['JIRA_FORBIDDEN', 'Jira: Insufficient permissions.', 'Your account needs "Browse projects" permission for this project.'],
        404: ['JIRA_NOT_FOUND', `Jira: Not found (${o.what}).`, 'Check the site URL and that the project / issue exists and is visible to you.'],
        429: ['JIRA_RATE_LIMIT', 'Jira: Too many requests (rate limit).', 'Wait a minute and click Refresh.']
      };
      const m = map[resp.status] || (resp.status >= 500
        ? ['JIRA_UNAVAILABLE', `Jira: Service unavailable (HTTP ${resp.status}).`, 'Try again in a few minutes.']
        : ['JIRA_ERROR', `Jira: Unable to complete the ${o.what} (HTTP ${resp.status}).`, '']);
      const err = new AppError(m[0], m[1] + (detail ? ' ' + detail : ''), { status: resp.status }, m[2]);
      err.status = resp.status;
      throw err;
    }
    if (json === null) throw new AppError('JIRA_BAD_RESPONSE', 'Jira: Unexpected response (not JSON).', null, 'Check that the site URL points to your Jira Cloud site.');
    return json;
  }
  B.jira._request = request;

  B.jira.myself = (cfg) => request(cfg, '/rest/api/3/myself', { what: 'account check' });

  B.jira.listProjects = async (cfg) => {
    const out = [];
    let startAt = 0;
    for (let guard = 0; guard < 50; guard++) {
      const page = await request(cfg, `/rest/api/3/project/search?startAt=${startAt}&maxResults=50&orderBy=name`, { what: 'project list' });
      const values = Array.isArray(page.values) ? page.values : [];
      values.forEach((p) => out.push({ key: String(p.key || ''), name: String(p.name || '') }));
      if (page.isLast !== false || !values.length) break;
      startAt += values.length;
    }
    return out.filter((p) => p.key);
  };

  B.jira.test = async (cfg) => {
    const user = await B.jira.myself(cfg);
    let projects;
    try {
      projects = await B.jira.listProjects(cfg);
    } catch (e) {
      e.message = e.message.replace(/^Jira:/, 'Jira: Signed in, but unable to retrieve projects:');
      throw e;
    }
    return { user: { name: user.displayName || '', email: user.emailAddress || cfg.email }, projects };
  };

  const issueOf = (i) => ({
    key: String(i.key || ''),
    summary: String((i.fields && i.fields.summary) || ''),
    type: String((i.fields && i.fields.issuetype && i.fields.issuetype.name) || ''),
    status: String((i.fields && i.fields.status && i.fields.status.name) || ''),
    statusCategory: String((i.fields && i.fields.status && i.fields.status.statusCategory && i.fields.status.statusCategory.key) || ''),
    assignee: String((i.fields && i.fields.assignee && i.fields.assignee.displayName) || ''),
    updated: (i.fields && i.fields.updated && Date.parse(i.fields.updated)) || 0
  });
  const FIELDS = ['summary', 'issuetype', 'status', 'assignee', 'updated'];

  /** ALL issues (every issue type) of one project, following every page. */
  const checkProject = (projectKey) => {
    if (!/^[A-Z][A-Z0-9_]+$/i.test(projectKey || '')) throw new AppError('JIRA_CONFIG', 'Jira: No project selected.', null, 'Choose a project in Settings > Connection > Jira Cloud.');
  };

  B.jira.listIssues = async (cfg, projectKey, onProgress) => {
    checkProject(projectKey);
    return search(cfg, `project = "${projectKey}" ORDER BY updated DESC`, MAX_ISSUES, onProgress);
  };

  /** Quick filters. Read-only JQL searches; "sprint" returns null when the site/project has no sprints (no Jira Software). */
  B.jira.FILTER_JQL = {
    mine: (p) => `project = "${p}" AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`,
    sprint: (p) => `project = "${p}" AND sprint in openSprints() ORDER BY updated DESC`
  };
  B.jira.listFilter = async (cfg, projectKey, filter) => {
    checkProject(projectKey);
    const make = B.jira.FILTER_JQL[filter];
    if (!make) throw new AppError('JIRA_CONFIG', 'Jira: Unknown filter.');
    try {
      return await search(cfg, make(projectKey), 300);
    } catch (e) {
      if (filter === 'sprint' && e.status === 400) return null;   // "Field 'sprint' does not exist" etc.
      throw e;
    }
  };

  B.jira.parseKey = (text) => {
    const t = String(text || '').trim();
    const m = /^([A-Z][A-Z0-9_]+-\d+)$/i.exec(t) ||
      /^https:\/\/[^\s]+?(?:\/browse\/|[?&]selectedIssue=)([A-Z][A-Z0-9_]+-\d+)\b/i.exec(t);
    return m ? m[1].toUpperCase() : '';
  };

  /* Recently picked stories: kept on this computer only (no credentials, no descriptions). */
  const RECENT_MAX = 10;
  const recentKey = () => (B.STORAGE && B.STORAGE.RECENT_STORIES) || 'qadh_recent_stories';
  B.jira.getRecent = async (projectKey) => {
    const all = (await chrome.storage.local.get(recentKey()))[recentKey()];
    return (Array.isArray(all) ? all : []).filter((r) => r && r.projectKey === projectKey).slice(0, RECENT_MAX);
  };
  B.jira.addRecent = async (projectKey, issue, tab) => {
    const all = (await chrome.storage.local.get(recentKey()))[recentKey()];
    const list = (Array.isArray(all) ? all : []).filter((r) => r && !(r.projectKey === projectKey && r.key === issue.key));
    list.unshift({ projectKey, key: issue.key, summary: String(issue.summary || '').slice(0, 300), type: issue.type || '', status: issue.status || '', statusCategory: issue.statusCategory || '', usedAt: Date.now(), tab: tab || '' });
    const keep = [];
    const per = {};
    list.forEach((r) => { per[r.projectKey] = (per[r.projectKey] || 0) + 1; if (per[r.projectKey] <= RECENT_MAX) keep.push(r); });
    await chrome.storage.local.set({ [recentKey()]: keep.slice(0, 60) });
  };

  async function search(cfg, jql, max, onProgress) {
    const fields = FIELDS;
    const out = [];
    let token;
    let useLegacy = false;
    for (let guard = 0; guard < 200 && out.length < max; guard++) {
      let page;
      if (!useLegacy) {
        try {
          page = await request(cfg, '/rest/api/3/search/jql', { method: 'POST', body: Object.assign({ jql, fields, maxResults: 100 }, token ? { nextPageToken: token } : {}), what: 'issue search' });
        } catch (e) {
          if (e.status === 404 || e.status === 405 || e.status === 410) { useLegacy = true; } else throw e;
        }
      }
      if (useLegacy) {
        page = await request(cfg, `/rest/api/3/search?jql=${encodeURIComponent(jql)}&fields=${fields.join(',')}&startAt=${out.length}&maxResults=100`, { what: 'issue search' });
      }
      const issues = Array.isArray(page.issues) ? page.issues : [];
      issues.forEach((i) => out.push(issueOf(i)));
      if (onProgress) onProgress(out.length);
      if (!issues.length) break;
      if (useLegacy) { if (out.length >= (page.total || 0)) break; } else if (page.isLast || !page.nextPageToken) break; else token = page.nextPageToken;
    }
    return out.filter((i) => i.key).slice(0, max);
  }

  B.jira.getIssue = async (cfg, key) => {
    if (!/^[A-Z][A-Z0-9_]+-\d+$/i.test(key || '')) throw new AppError('JIRA_CONFIG', 'Jira: Invalid issue key.');
    const i = await request(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description,issuetype,status,assignee,updated`, { what: 'issue ' + key });
    const base = issueOf(i);
    const d = i.fields && i.fields.description;
    base.description = typeof d === 'string' ? d : B.jira.adfToText(d);
    return base;
  };

  /** Atlassian Document Format -> readable plain text (lists numbered, tables as rows). */
  B.jira.adfToText = (adf) => {
    if (!adf || typeof adf !== 'object') return '';
    const out = [];
    const inline = (n) => {
      if (!n) return '';
      if (n.type === 'text') return n.text || '';
      if (n.type === 'hardBreak') return '\n';
      if (n.type === 'mention') return (n.attrs && n.attrs.text) || '@user';
      if (n.type === 'emoji') return (n.attrs && (n.attrs.text || n.attrs.shortName)) || '';
      if (n.type === 'inlineCard') return (n.attrs && n.attrs.url) || '';
      if (n.type === 'status') return (n.attrs && n.attrs.text) || '';
      return (n.content || []).map(inline).join('');
    };
    const block = (n, depth, prefix) => {
      if (!n) return;
      const ind = '   '.repeat(depth);
      switch (n.type) {
        case 'doc': (n.content || []).forEach((c) => block(c, depth)); break;
        case 'paragraph': case 'heading': { const t = inline(n).trim(); if (t || prefix) out.push(ind + (prefix || '') + t); break; }
        case 'bulletList': (n.content || []).forEach((li) => listItem(li, depth, '• ')); break;
        case 'orderedList': { let k = (n.attrs && n.attrs.order) || 1; (n.content || []).forEach((li) => listItem(li, depth, `${k++}. `)); break; }
        case 'codeBlock': out.push(inline(n)); break;
        case 'blockquote': (n.content || []).forEach((c) => block(c, depth, '> ')); break;
        case 'rule': out.push('---'); break;
        case 'table': (n.content || []).forEach((row) => out.push((row.content || []).map((cell) => (cell.content || []).map(inline).join(' ').trim()).join(' | '))); break;
        case 'mediaSingle': case 'mediaGroup': out.push('[attachment]'); break;
        case 'panel': case 'expand': case 'nestedExpand': (n.content || []).forEach((c) => block(c, depth)); break;
        default: { const t = inline(n).trim(); if (t) out.push(ind + t); }
      }
    };
    const listItem = (li, depth, marker) => {
      const parts = li.content || [];
      parts.forEach((c, i) => {
        if (c.type === 'bulletList' || c.type === 'orderedList') block(c, depth + 1);
        else block(c, depth, i === 0 ? marker : '   ');
      });
    };
    block(adf, 0);
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };

  /* ---------------- configuration + cache ---------------- */
  /** Saved Jira settings + token. ready=false with a message when something is missing. */
  B.jira.getConfig = async () => {
    const s = (await B.getSettings()).jira;
    const token = await B.getSecret('jiraToken').catch(() => '');
    const cfg = { siteUrl: s.siteUrl, email: s.email, token, projectKey: s.projectKey, projectName: s.projectName };
    if (!s.siteUrl || !s.email || !token) return { ready: false, cfg, message: 'Connect Jira in Settings > Connection to load stories.' };
    if (!s.projectKey) return { ready: false, cfg, message: 'Choose a Jira project in Settings > Connection.' };
    return { ready: true, cfg };
  };

  B.jira.getCache = async (projectKey) => {
    const c = (await chrome.storage.local.get(CACHE_KEY))[CACHE_KEY];
    return c && c.projectKey === projectKey && Array.isArray(c.issues) ? c : null;
  };
  B.jira.saveCache = (projectKey, issues) => chrome.storage.local.set({ [CACHE_KEY]: { projectKey, fetchedAt: Date.now(), issues } });
  B.jira.clearCache = () => chrome.storage.local.remove(CACHE_KEY);
})();
