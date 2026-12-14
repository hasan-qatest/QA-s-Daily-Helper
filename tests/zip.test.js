const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { load } = require('./helpers');
const B = load('scripts/shared.js', 'scripts/services/zip.js');

test('createZip -> readZip round trip keeps content and paths', async () => {
  const big = 'console.log("x");\n'.repeat(500);
  const zip = await B.createZip([{ path: 'a/b.ts', data: big }, { path: 'README.md', data: '# hi ✓' }, { path: 'empty.txt', data: '' }]);
  const r = await B.readZip(zip);
  const map = Object.fromEntries(r.entries.map((e) => [e.path, new TextDecoder().decode(e.data)]));
  assert.strictEqual(map['a/b.ts'], big);
  assert.strictEqual(map['README.md'], '# hi ✓');
  assert.strictEqual(map['empty.txt'], '');
});

test('created zip is readable by the system unzip tool', async (t) => {
  let has = true; try { execFileSync('unzip', ['-v']); } catch (e) { has = false; }
  if (!has) return t.skip('unzip not installed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qadh-'));
  const file = path.join(dir, 't.zip');
  fs.writeFileSync(file, await B.createZip([{ path: 'src/x.js', data: 'let a = 1;\n'.repeat(100) }]));
  const out = execFileSync('unzip', ['-t', file]).toString();
  assert.match(out, /No errors detected/);
});

test('safeZipPath blocks traversal and absolute paths', () => {
  assert.strictEqual(B.safeZipPath('../evil.js'), '');
  assert.strictEqual(B.safeZipPath('a/../../evil.js'), '');
  assert.strictEqual(B.safeZipPath('/etc/passwd'), '');
  assert.strictEqual(B.safeZipPath('C:' + String.fromCharCode(92) + 'Windows'), '');
  assert.strictEqual(B.safeZipPath(['ok', 'dir', 'file.ts'].join(String.fromCharCode(92))), 'ok/dir/file.ts');
});

test('readZip skips traversal entries instead of extracting them', async () => {
  // Build a zip containing an unsafe name by patching a safe one of equal length.
  const zip = await B.createZip([{ path: 'xx/evil.js', data: 'bad' }, { path: 'good.js', data: 'ok' }]);
  const s = Buffer.from(zip);
  let idx; while ((idx = s.indexOf('xx/evil.js')) >= 0) s.write('../evil.js', idx);
  const r = await B.readZip(new Uint8Array(s));
  assert.deepStrictEqual(r.entries.map((e) => e.path), ['good.js']);
  assert.strictEqual(r.skipped[0].path, '../evil.js');
});

test('readZip rejects non-zip input', async () => {
  await assert.rejects(B.readZip(new TextEncoder().encode('hello this is not a zip file at all')), /not a valid ZIP/);
});

test('readZip detects zip bomb (entry larger than declared)', async () => {
  const zip = await B.createZip([{ path: 'a.txt', data: 'A'.repeat(100000) }]);
  const dv = new DataView(zip.buffer);
  // shrink declared uncompressed size in central directory
  for (let i = zip.length - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x02014b50) { dv.setUint32(i + 24, 1000, true); break; } }
  await assert.rejects(B.readZip(zip), /unsafe|integrity/);
});
