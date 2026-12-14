/**
 * QA's Daily Helper - screenshot picker (upload from PC, capture the active tab, or paste)
 *
 *   const pick = B.createScreenshotPicker(container, { capture: true, storageKey: 'testcase', onChange })
 *   await pick.ready              // previously saved images restored
 *   pick.getImages() -> [{ dataUrl, name, width, height }]   (0..B.MAX_IMAGES)
 *   pick.clear()                  // explicit removal (also removes the saved copy)
 *
 * PERSISTENCE (fix for "screenshot disappears after visiting Settings"):
 * Opening Settings or Preview reloads the side-panel page, which used to drop the in-memory
 * images. Images are now saved per record in chrome.storage.local ("qadh_attach_<storageKey>",
 * with the unlimitedStorage permission) and restored when the tab loads. They are removed only
 * when the user removes them, clears the record, or the record is submitted successfully.
 *
 * Images are validated (type, size, decodable) and re-encoded as JPEG (max 2000 px, quality 0.9),
 * which keeps text readable for the AI's OCR while keeping requests small.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const { el, icon } = B.ui;

  const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
  const MAX_BYTES = 10 * 1024 * 1024;
  const MAX_DIM = 2000;
  const keyFor = (k) => 'qadh_attach_' + k;

  async function normalizeImage(blob) {
    let bmp;
    try {
      bmp = await createImageBitmap(blob);
    } catch (e) {
      throw new B.AppError('IMAGE_INVALID', 'The file could not be read as an image (it may be corrupted or not really an image).');
    }
    const scale = Math.min(1, MAX_DIM / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.9), width: w, height: h };
  }

  async function captureActiveTab() {
    // Must run directly from the click (user gesture) so Chrome can show the permission prompt.
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
    } catch (e) {
      throw new B.AppError('PERMISSION', 'Could not request permission to capture the tab: ' + e.message);
    }
    if (!granted) throw new B.AppError('PERMISSION', 'Screen capture permission was not granted.', null, 'Click Capture again and choose Allow, or upload an image instead.');
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    if (!tab || !/^(https?|file):/i.test(tab.url || '')) {
      throw new B.AppError('CAPTURE', 'This tab cannot be captured (Chrome blocks capturing chrome://, extension and Web Store pages).', null, 'Switch to the web page you want to capture, or upload an image.');
    }
    try {
      return await chrome.tabs.captureVisibleTab(win.id, { format: 'png' });
    } catch (e) {
      throw new B.AppError('CAPTURE', 'Screenshot capture failed: ' + e.message, null, 'Click on the web page first, then try again, or upload an image.');
    }
  }

  /** Removes the saved images of a record without needing its picker (e.g. after a successful submit). */
  B.clearSavedImages = (storageKey) => chrome.storage.local.remove(keyFor(storageKey));

  B.createScreenshotPicker = (container, opts) => {
    const o = Object.assign({ capture: true, storageKey: null, onChange: () => {} }, opts || {});
    let images = [];
    const toast = B.ui.tabToast(container);

    const file = el('input', { type: 'file', accept: TYPES.join(','), multiple: true, class: 'hidden', 'aria-label': 'Upload screenshots' });
    const btnUpload = el('button', { type: 'button', class: 'btn sm', title: `Upload images from your computer (PNG, JPG, WEBP, GIF, BMP; max 10 MB each, up to ${B.MAX_IMAGES})` }, icon('upload', 14), 'Upload');
    const btnCapture = o.capture ? el('button', { type: 'button', class: 'btn sm', title: 'Capture the visible part of the active browser tab' }, icon('camera', 14), 'Capture tab') : null;
    const count = el('span', { class: 'shot-count muted' });
    const gallery = el('div', { class: 'shot-gallery', role: 'list', 'aria-label': 'Attached screenshots' });
    container.append(el('div', { class: 'shot-actions' }, btnUpload, btnCapture, count), file, gallery);

    async function save() {
      if (!o.storageKey) return;
      try {
        if (images.length) await chrome.storage.local.set({ [keyFor(o.storageKey)]: images });
        else await chrome.storage.local.remove(keyFor(o.storageKey));
      } catch (e) {
        B.log.error('screenshot', 'Saving images failed', { message: e.message });
        toast('warn', 'The screenshot is attached but could not be saved for later (' + e.message + '). It will be lost if you leave this page.');
      }
    }

    function render() {
      gallery.textContent = '';
      images.forEach((img, i) => {
        const remove = el('button', { type: 'button', class: 'icon-btn danger', title: 'Remove this screenshot', 'aria-label': `Remove screenshot ${i + 1}` }, icon('trash', 13));
        remove.addEventListener('click', () => { images.splice(i, 1); changed(); });
        const replace = el('button', { type: 'button', class: 'icon-btn', title: 'Replace this screenshot', 'aria-label': `Replace screenshot ${i + 1}` }, icon('upload', 13));
        replace.addEventListener('click', () => { replaceIndex = i; file.multiple = false; file.click(); });
        gallery.appendChild(el('div', { class: 'shot-preview', role: 'listitem' },
          el('img', { src: img.dataUrl, alt: `Screenshot ${i + 1}: ${img.name}` }),
          el('div', { class: 'shot-bar' }, el('span', { class: 'shot-meta', text: `${i + 1}. ${img.name} · ${img.width}×${img.height}`, title: img.name }), el('span', { class: 'spacer' }), replace, remove)));
      });
      count.textContent = images.length ? `${images.length}/${B.MAX_IMAGES}` : '';
      btnUpload.disabled = images.length >= B.MAX_IMAGES;
      if (btnCapture) btnCapture.disabled = images.length >= B.MAX_IMAGES;
    }
    function changed() { render(); save(); o.onChange(images.slice()); }

    let replaceIndex = -1;
    async function add(blob, name) {
      if (!TYPES.includes(blob.type)) throw new B.AppError('IMAGE_INVALID', `"${name}" is not a supported image type. Use PNG, JPG, WEBP, GIF or BMP.`);
      if (blob.size > MAX_BYTES) throw new B.AppError('IMAGE_INVALID', `"${name}" is too large (${(blob.size / 1048576).toFixed(1)} MB; max 10 MB).`);
      const n = await normalizeImage(blob);
      const item = Object.assign(n, { name: String(name || 'screenshot').slice(0, 60) });
      if (replaceIndex >= 0 && replaceIndex < images.length) { images[replaceIndex] = item; replaceIndex = -1; }
      else {
        if (images.length >= B.MAX_IMAGES) throw new B.AppError('IMAGE_LIMIT', `At most ${B.MAX_IMAGES} screenshots can be attached. Remove one first.`);
        images.push(item);
      }
      changed();
    }

    btnUpload.addEventListener('click', () => { replaceIndex = -1; file.multiple = true; file.click(); });
    file.addEventListener('change', async () => {
      const list = [...(file.files || [])];
      file.value = '';
      let ok = 0;
      for (const f of list) {
        try { await add(f, f.name); ok++; } catch (e) { toast('error', B.errorText(e)); if (e.code === 'IMAGE_LIMIT') break; }
      }
      if (ok) toast('success', ok === 1 ? 'Screenshot added.' : `${ok} screenshots added.`);
    });
    if (btnCapture) {
      btnCapture.addEventListener('click', async () => {
        try {
          const dataUrl = await captureActiveTab();
          const blob = await (await fetch(dataUrl)).blob();
          await add(blob, 'Captured tab');
          toast('success', 'Active tab captured.');
        } catch (e) {
          toast('error', B.errorText(e));
        }
      });
    }
    // Paste an image with Ctrl+V while the section has focus.
    container.addEventListener('paste', async (e) => {
      const item = [...(e.clipboardData ? e.clipboardData.items : [])].find((i) => i.type.startsWith('image/'));
      if (!item) return;
      e.preventDefault();
      try { await add(item.getAsFile(), 'Pasted image'); } catch (err) { toast('error', B.errorText(err)); }
    });

    // Restore images saved before the page was reloaded (Settings / Preview navigation).
    const ready = (async () => {
      if (!o.storageKey) return;
      try {
        const saved = (await chrome.storage.local.get(keyFor(o.storageKey)))[keyFor(o.storageKey)];
        if (Array.isArray(saved)) {
          images = saved.filter((x) => x && typeof x.dataUrl === 'string' && x.dataUrl.startsWith('data:image/')).slice(0, B.MAX_IMAGES);
          render();
          o.onChange(images.slice());
        }
      } catch (e) {
        B.log.warn('screenshot', 'Could not restore saved images', { message: e.message });
      }
    })();
    render();

    return {
      ready,
      getImages: () => images.map((x) => ({ dataUrl: x.dataUrl, name: x.name, width: x.width, height: x.height })),
      clear: () => { images = []; changed(); }
    };
  };
})();
