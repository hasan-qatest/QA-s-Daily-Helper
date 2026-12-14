/**
 * QA's Daily Helper - Bug Sheet Filler preview + submission page
 */
(async () => {
  'use strict';
  const B = self.BSFH;
  const $ = (id) => document.getElementById(id);
  const bannerEl = $('banner');
  const bannerText = $('bannerText');
  const btnConfirm = $('btnConfirm');
  const btnEdit = $('btnEdit');
  let submitting = false;
  // One id per review: if Confirm is retried after a timeout, Apps Script recognises the
  // same submission and does not append the row twice.
  const submissionId = B.newId();

  function showBanner(kind, text, link) {
    bannerEl.className = `banner ${kind}`;
    bannerText.textContent = text;
    if (link) {
      bannerText.append(' ');
      bannerText.appendChild(B.ui.el('a', { href: link.href, text: link.text }));
    }
  }
  function setBusy(busy) {
    submitting = busy;
    btnConfirm.disabled = busy;
    btnEdit.disabled = busy;
    btnConfirm.textContent = '';
    if (busy) btnConfirm.append(B.ui.el('span', { class: 'spinner' }), ' Submitting…');
    else btnConfirm.textContent = 'Confirm';
  }
  const backToForm = () => chrome.storage.local.set({ [B.STORAGE.UI]: { returnTab: 'bug', at: Date.now() } });

  let settings;
  let fields = [];
  let values = {};
  try {
    settings = await B.getSettings();
    fields = B.getBugFields(settings.bug);
    const store = await chrome.storage.local.get(B.STORAGE.DRAFT);
    values = (store[B.STORAGE.DRAFT] && store[B.STORAGE.DRAFT].values) || {};
  } catch (e) {
    showBanner('error', 'Could not read your draft: ' + e.message);
  }

  $('hintCount').textContent = String(fields.length);
  const list = $('previewList');
  fields.forEach((f, i) => {
    const v = typeof values[f.id] === 'string' ? values[f.id] : '';
    const dd = B.ui.el('dd', { text: v.trim() ? v : '(empty)', class: v.trim() ? '' : 'empty' });
    list.appendChild(B.ui.el('div', { class: 'row' }, B.ui.el('dt', { text: `${i + 1}. ${f.label}` }), dd));
  });

  if (settings && (!B.validateSheetUrl(settings.sheets.bugSheetUrl).ok || !B.validateScriptUrl(settings.sheets.scriptUrl).ok)) {
    showBanner('warn', 'The Bug sheet link or Apps Script URL is not configured yet. Submission will fail until you set them.', { href: '../settings/settings.html#connection', text: 'Open Settings' });
  }

  btnEdit.addEventListener('click', async () => {
    if (submitting) return;
    await backToForm();
    location.href = '../sidepanel/sidepanel.html';
  });

  btnConfirm.addEventListener('click', async () => {
    if (submitting) return; // prevent repeated clicks
    setBusy(true);
    bannerEl.classList.add('hidden');
    try {
      const data = {};
      fields.forEach((f) => {
        data[f.label] = typeof values[f.id] === 'string' ? values[f.id].replace(/\s+$/, '') : '';
      });
      if (data['Reported Date'] && !B.isValidISODate(data['Reported Date'])) {
        throw new B.AppError('INVALID_DATE', 'Submission failed: Reported Date must be a valid date in YYYY-MM-DD format. Click Edit to fix it.');
      }
      if (!Object.values(data).some((v) => v.trim())) {
        throw new B.AppError('EMPTY', 'Submission failed: all fields are empty. Click Edit to fill in the bug details.');
      }

      const res = await B.callScript('submit', { data, headers: fields.map((f) => f.label), createMissingColumns: true, submissionId },
        { scriptUrl: settings.sheets.scriptUrl, sheetUrl: settings.sheets.bugSheetUrl, sheetName: 'Bug sheet' });

      // The bug record is complete: its draft and its attached screenshots are cleared together.
      await chrome.storage.local.remove([B.STORAGE.DRAFT, 'qadh_attach_bug']);
      try {
        await B.logActivity('bug', [data['Bug ID'] && `ID ${data['Bug ID']}`, data['Bug Title'] && `"${data['Bug Title']}"`,
          data['Severity'] && `severity ${data['Severity']}`, data['Priority'] && `priority ${data['Priority']}`,
          data['Module'] && `module ${data['Module']}`].filter(Boolean).join(', ') || 'Bug logged');
      } catch (e) { /* activity log is best effort */ }

      const cols = res.columns ? Object.entries(res.columns).map(([k, v]) => `${k} → ${v}`).join(', ') : '';
      await chrome.storage.local.set({
        [B.STORAGE.FLASH]: {
          type: 'success',
          message:
            (res.duplicate ? 'This bug was already submitted (duplicate click detected); no second row was added.\n' : 'Bug report submitted successfully.\n') +
            `Worksheet: "${res.sheetName}"\nRow: ${res.row}\nFields with values: ${res.filledCount} of ${fields.length}` +
            (res.createdColumns && res.createdColumns.length ? `\nNew columns created: ${res.createdColumns.join(', ')}` : '') +
            (cols ? `\nColumns written: ${cols}` : '')
        }
      });
      await backToForm();
      location.href = '../sidepanel/sidepanel.html';
    } catch (e) {
      const msg = B.errorText(e);
      showBanner('error', (/^Submission failed/i.test(msg) ? msg : 'Submission failed: ' + msg) + '\nYour entries are kept. Click Confirm to retry or Edit to change them.');
      setBusy(false);
    }
  });
})();
