/**
 * QA's Daily Helper - secret storage
 *
 * The AI API key is encrypted with AES-GCM before it is written to
 * chrome.storage.local. The AES key is a NON-EXTRACTABLE CryptoKey kept in this
 * extension's IndexedDB: page scripts on websites cannot reach it, and the raw key
 * bytes cannot be exported even by the extension itself.
 *
 * Honest limitation: anyone who can run code inside this extension (or fully control
 * the browser profile) can still ask it to decrypt. This protects against casual
 * disclosure (storage dumps, profile copies, screenshots of storage), not against a
 * compromised browser.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const DB = 'qadh_keys';
  const STORE = 'keys';
  const KEY_ID = 'secret-aes-gcm';

  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGet(key) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function idbPut(key, value) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  let keyPromise = null;
  function getKey() {
    if (!keyPromise) {
      keyPromise = (async () => {
        let k = await idbGet(KEY_ID);
        if (!k) {
          k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
          await idbPut(KEY_ID, k);
        }
        return k;
      })().catch((e) => { keyPromise = null; throw e; });
    }
    return keyPromise;
  }

  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  B.encryptSecret = async (plain) => {
    if (!plain) return null;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), new TextEncoder().encode(plain));
    return { v: 1, iv: b64(iv), ct: b64(ct) };
  };

  B.decryptSecret = async (box) => {
    if (!box || !box.ct) return '';
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await getKey(), unb64(box.ct));
      return new TextDecoder().decode(pt);
    } catch (e) {
      throw new B.AppError('SECRET_UNREADABLE', 'The saved API key could not be decrypted (the browser key store was reset).', null,
        'Enter the API key again in Settings > Connection and click Save.');
    }
  };

  /** Short non-reversible fingerprint used to know whether the tested key is still the saved key. */
  B.fingerprint = async (text) => {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return b64(h).slice(0, 16);
  };
})();
