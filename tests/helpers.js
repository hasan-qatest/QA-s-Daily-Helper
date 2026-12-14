// Loads extension scripts (IIFEs that attach to self.BSFH) into Node for unit tests,
// with a minimal in-memory chrome.storage mock.
const path = require('path');
global.self = global;
const ROOT = path.join(__dirname, '..');

function installChromeMock() {
  const data = {};
  const area = {
    async get(keys) {
      const list = keys === undefined || keys === null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys];
      const out = {};
      list.forEach((k) => { if (k in data) out[k] = JSON.parse(JSON.stringify(data[k])); });
      return out;
    },
    async set(obj) { Object.entries(obj).forEach(([k, v]) => { data[k] = JSON.parse(JSON.stringify(v)); }); },
    async remove(keys) { (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete data[k]); }
  };
  global.chrome = {
    storage: { local: area, session: area },
    runtime: { getManifest: () => ({ oauth2: { client_id: 'test.apps.googleusercontent.com' } }), lastError: null },
    permissions: { contains: async () => true, request: async () => true }
  };
  return data;
}

function load(...files) {
  files.forEach((f) => require(path.join(ROOT, f)));
  return global.BSFH;
}

module.exports = { load, ROOT, installChromeMock };
