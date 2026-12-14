/**
 * QA's Daily Helper - dependency-free ZIP reader/writer
 *
 * Uses the browser's built-in CompressionStream / DecompressionStream ("deflate-raw"),
 * so no third-party library is shipped.
 *
 * Reader safety rules (uploaded ZIPs are untrusted):
 *  - entries with absolute paths, drive letters or ".." segments are skipped (path traversal)
 *  - encrypted entries and ZIP64 archives are rejected with a clear message
 *  - limits on entry count, per-file size and total uncompressed size (zip-bomb guard);
 *    inflation stops as soon as an entry produces more bytes than it declared
 *  - nothing from the archive is ever executed; contents are only read as text
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});
  const AppError = B.AppError || Error;

  /* ---------- CRC32 ---------- */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  B.crc32 = crc32;

  const enc = new TextEncoder();
  const toBytes = (d) => (d instanceof Uint8Array ? d : typeof d === 'string' ? enc.encode(d) : new Uint8Array(d));

  async function streamBytes(bytes, transform, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (limit !== undefined && total > limit) {
        try { await reader.cancel(); } catch (e) { /* ignore */ }
        throw new AppError('ZIP_BOMB', 'An entry in the ZIP expands to more data than it declares; the file looks unsafe and was rejected.');
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let o = 0;
    chunks.forEach((c) => { out.set(c, o); o += c.length; });
    return out;
  }

  function dosDateTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, date };
  }

  /**
   * files: [{ path: 'dir/file.ts', data: string|Uint8Array }]
   * returns Uint8Array (a valid .zip)
   */
  B.createZip = async (files) => {
    const { time, date } = dosDateTime(new Date());
    const locals = [];
    const centrals = [];
    let offset = 0;
    const seen = new Set();
    for (const f of files) {
      const path = B.safeZipPath(f.path);
      if (!path) throw new AppError('ZIP_CREATE', `Unsafe file path in generated project: "${f.path}".`);
      if (seen.has(path)) continue;
      seen.add(path);
      const raw = toBytes(f.data);
      const crc = crc32(raw);
      let method = 0;
      let body = raw;
      if (raw.length > 64 && typeof CompressionStream !== 'undefined') {
        const deflated = await streamBytes(raw, new CompressionStream('deflate-raw'));
        if (deflated.length < raw.length) { method = 8; body = deflated; }
      }
      const name = enc.encode(path);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true); // UTF-8 names
      lh.setUint16(8, method, true);
      lh.setUint16(10, time, true);
      lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, body.length, true);
      lh.setUint32(22, raw.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      locals.push(new Uint8Array(lh.buffer), name, body);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, method, true);
      ch.setUint16(12, time, true);
      ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, body.length, true);
      ch.setUint32(24, raw.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      centrals.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + body.length;
    }
    const cdSize = centrals.reduce((n, a) => n + a.length, 0);
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, seen.size, true);
    eocd.setUint16(10, seen.size, true);
    eocd.setUint32(12, cdSize, true);
    eocd.setUint32(16, offset, true);
    const parts = locals.concat(centrals, [new Uint8Array(eocd.buffer)]);
    const total = parts.reduce((n, a) => n + a.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    parts.forEach((p) => { out.set(p, o); o += p.length; });
    return out;
  };

  /** Returns a safe relative path, or '' if the path is unsafe. */
  B.safeZipPath = (p) => {
    const s = String(p || '').replace(/\\/g, '/');
    if (!s || s.startsWith('/') || /^[a-zA-Z]:/.test(s) || s.includes('\0')) return '';
    const parts = s.split('/').filter((x) => x !== '' && x !== '.');
    if (!parts.length || parts.some((x) => x === '..')) return '';
    return parts.join('/');
  };

  /**
   * Reads an uploaded ZIP.
   * opts: { maxEntries, maxTotal, maxFile, want(path,size) -> bool }
   * returns { entries:[{path,size,data}], skipped:[{path,reason}], fileCount }
   */
  B.readZip = async (input, opts) => {
    const o = Object.assign({ maxEntries: 5000, maxTotal: 80 * 1024 * 1024, maxFile: 4 * 1024 * 1024, want: () => true }, opts || {});
    const buf = toBytes(input);
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (buf.length < 22) throw new AppError('ZIP_INVALID', 'The file is too small to be a ZIP archive.');

    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new AppError('ZIP_INVALID', 'This is not a valid ZIP file (end of central directory not found).');
    const count = dv.getUint16(eocd + 10, true);
    const cdSize = dv.getUint32(eocd + 12, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new AppError('ZIP_UNSUPPORTED', 'ZIP64 archives (very large ZIPs) are not supported. Remove node_modules/build folders and zip again.');
    }
    if (count > o.maxEntries) throw new AppError('ZIP_LIMIT', `The ZIP has ${count} entries; the limit is ${o.maxEntries}. Remove node_modules, venv and build folders and zip again.`);
    if (cdOffset + cdSize > buf.length) throw new AppError('ZIP_INVALID', 'The ZIP file is truncated or corrupted.');

    const entries = [];
    const skipped = [];
    let total = 0;
    let fileCount = 0;
    let p = cdOffset;
    const dec = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new AppError('ZIP_INVALID', 'The ZIP central directory is corrupted.');
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const crc = dv.getUint32(p + 16, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true);
      const xlen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const rawName = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;

      if (rawName.endsWith('/') || rawName.endsWith('\\')) continue; // directory
      fileCount++;
      const path = B.safeZipPath(rawName);
      if (!path) { skipped.push({ path: rawName, reason: 'unsafe path (absolute or contains "..")' }); continue; }
      if (flags & 1) throw new AppError('ZIP_ENCRYPTED', 'Password-protected ZIP files are not supported. Create the ZIP without a password.');
      if (!o.want(path, usize)) { skipped.push({ path, reason: 'not needed' }); continue; }
      if (usize > o.maxFile) { skipped.push({ path, reason: 'file too large' }); continue; }
      if (method !== 0 && method !== 8) { skipped.push({ path, reason: 'unsupported compression method ' + method }); continue; }
      total += usize;
      if (total > o.maxTotal) throw new AppError('ZIP_LIMIT', 'The ZIP content is too large to analyse. Remove dependencies, build output and media files and zip again.');

      if (lho + 30 > buf.length || dv.getUint32(lho, true) !== 0x04034b50) throw new AppError('ZIP_INVALID', `The ZIP entry "${path}" is corrupted.`);
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      if (start + csize > buf.length) throw new AppError('ZIP_INVALID', `The ZIP entry "${path}" is truncated.`);
      const body = buf.subarray(start, start + csize);
      let data;
      if (method === 0) data = body.slice();
      else {
        try {
          data = await streamBytes(body, new DecompressionStream('deflate-raw'), usize);
        } catch (e) {
          if (e && e.code === 'ZIP_BOMB') throw e;
          throw new AppError('ZIP_EXTRACT', `Could not extract "${path}" from the ZIP (${e && e.message ? e.message : e}).`);
        }
      }
      if (data.length !== usize || crc32(data) !== crc) {
        throw new AppError('ZIP_EXTRACT', `The ZIP entry "${path}" failed its integrity check (the ZIP may be corrupted).`);
      }
      entries.push({ path, size: usize, data });
    }
    return { entries, skipped, fileCount };
  };
})();
