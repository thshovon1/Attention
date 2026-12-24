const CT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = -1; for (let i = 0; i < b.length; i++) c = CT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], cen = [];
  let off = 0;
  for (const f of files) {
    const n = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, sz, true);
    lh.setUint32(22, sz, true); lh.setUint16(26, n.length, true);
    parts.push(lh, n, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, sz, true); ch.setUint32(24, sz, true); ch.setUint16(28, n.length, true);
    ch.setUint32(42, off, true);
    cen.push(ch, n);
    off += 30 + n.length + sz;
  }
  const cs = cen.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cs, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...cen, end], { type: 'application/zip' });
}

export { makeZip, crc32 };

// Bulk downloads keep references to the compressed media rather than reading
// every file into a Uint8Array. Only the CRC pass visits the bytes, in chunks.
// The resulting Blob references original files plus the small ZIP headers.
export async function zipBlobs(entries, { progress, signal } = {}) {
  const enc = new TextEncoder(), parts = [], directory = [], used = new Set();
  let off = 0, count = 0;
  for await (const { name, blob } of entries) {
    signal?.throwIfAborted();
    const cleaned = String(name).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/^[.\s]+|[.\s]+$/g, '') || 'file';
    let unique = cleaned;
    for (let i = 2; used.has(unique.toLowerCase()); i++) unique = cleaned.replace(/(\.[^.]+)?$/, ' (' + i + ')$1');
    used.add(unique.toLowerCase());
    const n = enc.encode(unique), sz = blob.size;
    if (n.length > 0xffff || count >= 65535 || off + 30 + n.length + sz >= 0xffffffff)
      throw new Error('This archive is too large. Download fewer captures at once.');
    let crc = -1;
    const reader = blob.stream().getReader();
    try {
      for (;;) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        for (let i = 0; i < value.length; i++) crc = CT[(crc ^ value[i]) & 255] ^ (crc >>> 8);
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    crc = (crc ^ -1) >>> 0;
    const lh = new DataView(new ArrayBuffer(30)), ch = new DataView(new ArrayBuffer(46));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, sz, true);
    lh.setUint32(22, sz, true); lh.setUint16(26, n.length, true);
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true);
    new Uint8Array(ch.buffer, 6, 26).set(new Uint8Array(lh.buffer, 4));
    ch.setUint32(42, off, true);
    parts.push(lh, n, blob); directory.push(ch, n); off += 30 + n.length + sz;
    count++; progress?.(count);
  }
  signal?.throwIfAborted();
  const end = new DataView(new ArrayBuffer(22)), size = directory.reduce((s, p) => s + p.byteLength, 0);
  if (size + off + 22 >= 0xffffffff) throw new Error('This archive is too large. Download fewer captures at once.');
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true);
  end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
export async function saveZip(entries, name, options = {}) {
  const blob = await zipBlobs(entries, options);
  const { saveBlob } = await import('./save.js');
  options.signal?.throwIfAborted();
  return saveBlob(blob, name);
}

// Lists what is inside one of our own archives (stored, not compressed), for checking the finished file.
export async function zipEntries(blob) {
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 65557)).arrayBuffer()); let e = tail.length - 22; while (e >= 0 && !(tail[e] === 80 && tail[e + 1] === 75 && tail[e + 2] === 5 && tail[e + 3] === 6)) e--; if (e < 0) throw new Error('This archive could not be read.');
  const v = new DataView(tail.buffer), n = v.getUint16(e + 10, true), size = v.getUint32(e + 12, true), at = v.getUint32(e + 16, true), dir = new DataView(await blob.slice(at, at + size).arrayBuffer()), dec = new TextDecoder(), out = []; let p = 0;
  for (let i = 0; i < n && p + 46 <= size; i++) { if (dir.getUint32(p, true) !== 0x02014b50) throw new Error('This archive is damaged.'); const method = dir.getUint16(p + 10, true), packed = dir.getUint32(p + 20, true), nl = dir.getUint16(p + 28, true), xl = dir.getUint16(p + 30, true), cl = dir.getUint16(p + 32, true), off = dir.getUint32(p + 42, true), name = dec.decode(new Uint8Array(dir.buffer, p + 46, nl)); const lh = new DataView(await blob.slice(off, off + 30).arrayBuffer()), start = off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true); if (method) throw new Error('This archive uses compression that can’t be previewed.'); out.push({ name, blob: blob.slice(start, start + packed) }); p += 46 + nl + xl + cl; }
  return out;
}
