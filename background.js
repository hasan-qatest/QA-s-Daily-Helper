/**
 * QA's Daily Helper - background service worker (Manifest V3)
 *
 * Responsibilities:
 *  - open the side panel when the toolbar icon is clicked
 *  - start/stop "hand-pick" capture sessions on the active tab
 *  - relay results between content script and side panel
 *
 * Capture state lives in chrome.storage.session because a service worker
 * can be stopped at any time and loses its memory.
 */
'use strict';

const MSG = {
  START: 'BSFH_CAPTURE_START',
  CANCEL: 'BSFH_CAPTURE_CANCEL',
  RESULT: 'BSFH_CAPTURE_RESULT',
  CONTENT_RESULT: 'BSFH_CONTENT_RESULT',
  ACTIVATE: 'BSFH_ACTIVATE',
  DEACTIVATE: 'BSFH_DEACTIVATE'
};
const CAPTURE_KEY = 'bsfh_capture';
const HOST_ORIGINS = ['http://*/*', 'https://*/*'];

function setupPanel() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((e) => console.error('[BSFH] setPanelBehavior failed', e));
}
chrome.runtime.onInstalled.addListener(setupPanel);
chrome.runtime.onStartup.addListener(setupPanel);

/* ---------- capture state ---------- */
async function getCapture() {
  const o = await chrome.storage.session.get(CAPTURE_KEY);
  return o[CAPTURE_KEY] || null;
}
const setCapture = (v) => chrome.storage.session.set({ [CAPTURE_KEY]: v });
const clearCapture = () => chrome.storage.session.remove(CAPTURE_KEY);

function broadcast(msg) {
  // Rejects when no side panel is open; that is fine.
  chrome.runtime.sendMessage(msg).catch(() => {});
}
async function tellTab(tabId, msg) {
  try { await chrome.tabs.sendMessage(tabId, msg); } catch (e) { /* tab gone or no content script */ }
}

/** Ends the current capture and notifies the side panel. */
async function endCapture(status, reason, extra) {
  const cap = await getCapture();
  if (!cap) return false;
  await clearCapture();
  await tellTab(cap.tabId, { type: MSG.DEACTIVATE });
  broadcast(Object.assign({ type: MSG.RESULT, fieldId: cap.fieldId, status, reason: reason || null }, extra || {}));
  return true;
}

/** Ends the current capture without notifying the side panel. */
async function cancelSilently() {
  const cap = await getCapture();
  if (!cap) return;
  await clearCapture();
  await tellTab(cap.tabId, { type: MSG.DEACTIVATE });
}

/* ---------- start capture ---------- */
async function startCapture(msg) {
  const fieldId = msg && msg.fieldId;
  if (typeof fieldId !== 'string' || !fieldId) return { ok: false, error: 'Invalid field.' };

  const hasAccess = await chrome.permissions.contains({ origins: HOST_ORIGINS });
  if (!hasAccess) {
    return { ok: false, error: 'Permission to read web pages has not been granted. Click the hand-pick icon again and choose "Allow".' };
  }

  await cancelSilently(); // multiple attempts: the newest one wins

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id == null) return { ok: false, error: 'No active browser tab was found. Click on the web page you want to capture from, then try again.' };
  if (!tab.url || !/^https?:\/\//i.test(tab.url)) {
    return { ok: false, error: 'This page type is not supported (chrome:// pages, new tab, PDF viewer, local files, extension pages). Switch to a normal http(s) web page and try again.' };
  }

  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['scripts/richtext.js', 'content.js'] });
  } catch (e) {
    return { ok: false, error: `Could not attach to this page (${e && e.message ? e.message : e}). Some pages, such as the Chrome Web Store, block extensions. Reload the page and try again.` };
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { type: MSG.ACTIVATE, fieldId, label: String((msg && msg.label) || '') });
  } catch (e) {
    return { ok: false, error: 'The page did not respond. Reload the page and try again.' };
  }

  await setCapture({ tabId: tab.id, fieldId });
  return { ok: true, tabId: tab.id };
}

/* ---------- content script result ---------- */
async function handleContentResult(msg, sender) {
  const cap = await getCapture();
  if (!cap || !sender.tab || sender.tab.id !== cap.tabId || msg.fieldId !== cap.fieldId) return; // stale or foreign
  if (msg.status === 'captured') {
    await endCapture('captured', null, { text: String(msg.text || '') });
  } else {
    await endCapture('cancelled', msg.reason || 'user');
  }
}

/* ---------- message router ---------- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || sender.id !== chrome.runtime.id) return false;
  switch (msg.type) {
    case MSG.START:
      startCapture(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
      return true; // async response
    case MSG.CANCEL:
      cancelSilently().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: true }));
      return true;
    case MSG.CONTENT_RESULT:
      handleContentResult(msg, sender).catch((e) => console.error('[BSFH]', e));
      return false;
    default:
      return false;
  }
});

/* ---------- tab lifecycle: cancel capture when the page changes ---------- */
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const cap = await getCapture();
  if (cap && cap.tabId !== tabId) await endCapture('cancelled', 'tab-switched');
});
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'loading') return;
  const cap = await getCapture();
  if (cap && cap.tabId === tabId) await endCapture('cancelled', 'navigation');
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const cap = await getCapture();
  if (cap && cap.tabId === tabId) await endCapture('cancelled', 'tab-closed');
});
