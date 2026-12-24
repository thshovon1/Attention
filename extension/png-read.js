// Reads a PNG a few rows at a time, so a very tall capture never has to be decoded whole. Handles the 8-bit colour PNGs that
// Attention and Chrome write. Anything else (interlaced, 16-bit, palette, embedded colour profile) throws Unsupported and the
// caller decodes it with the browser instead.
export class Unsupported extends Error {}
const ascii = (a, i) => String.fromCharCode(a[i], a[i + 1], a[i + 2], a[i + 3]);
export async function pngSize(blob) {
  const a = new Uint8Array(await blob.slice(0, 33).arrayBuffer()), v = new DataView(a.buffer);
  if (a.length < 33 || a[0] !== 137 || ascii(a, 1).slice(0, 3) !== 'PNG' || ascii(a, 12) !== 'IHDR') return null;
  return { w: v.getUint32(16), h: v.getUint32(20), depth: a[24], type: a[25], interlaced: a[28] !== 0 };
}
// rows(Uint8ClampedArray RGBA, first row, count) is awaited, which is what limits how far the decoder runs ahead.
export async function readPng(blob, rows, { batch = 128, stopped = () => false } = {}) {
  const head = await pngSize(blob); if (!head) throw new Unsupported('Not a PNG');
  if (head.depth !== 8 || head.interlaced || (head.type !== 2 && head.type !== 6)) throw new Unsupported('Unusual PNG layout');
  const { w, h } = head, n = head.type === 6 ? 4 : 3, stride = w * n, inflate = new DecompressionStream('deflate'), sink = inflate.writable.getWriter(); let failed = null, halt; const halted = new Promise((_, no) => { halt = no; }); halted.catch(() => {});
  const feed = (async () => {
    const reader = blob.slice(33).stream().getReader(); let hold = new Uint8Array(0), need = 0, type = '', crc = 0, ended = false, colour = false;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break; if (stopped()) throw new DOMException('Stopped', 'AbortError');
        let a = value; if (hold.length) { a = new Uint8Array(hold.length + value.length); a.set(hold); a.set(value, hold.length); hold = new Uint8Array(0); } let i = 0;
        while (i < a.length && !ended) {
          if (need) { const take = Math.min(need, a.length - i); if (type === 'IDAT') { await Promise.race([sink.ready, halted]); sink.write(a.slice(i, i + take)).catch(() => {}); } i += take; need -= take; if (!need) crc = 4; continue; }
          if (crc) { const take = Math.min(crc, a.length - i); i += take; crc -= take; continue; }
          if (a.length - i < 8) { hold = a.slice(i); break; }
          need = ((a[i] << 24) | (a[i + 1] << 16) | (a[i + 2] << 8) | a[i + 3]) >>> 0; type = ascii(a, i + 4); i += 8;
          if (type === 'sRGB') colour = true; if (type === 'iCCP' || type === 'cICP' || (type === 'gAMA' && !colour) || type === 'tRNS') throw new Unsupported('Colour profile'); // the browser converts these
          if (type === 'IEND') ended = true; if (!need) crc = 4;
        }
        if (ended) break;
      }
      if (!ended) throw Error('This picture’s file is incomplete'); await Promise.race([sink.close(), halted]);
    } catch (e) { failed = e; sink.abort(e).catch(() => {}); } finally { reader.cancel().catch(() => {}); }
  })();
  const reader = inflate.readable.getReader(), line = new Uint8Array(stride + 1), wide = Math.ceil(stride / 4) * 4;
  let prev = new Uint8Array(wide), cur = new Uint8Array(wide), prev32 = new Uint32Array(prev.buffer), cur32 = new Uint32Array(cur.buffer), have = 0, y = 0, at = 0, out = new Uint8ClampedArray(batch * w * 4), out32 = new Uint32Array(out.buffer), count = 0;
  const unfilter = () => {
    const f = line[0]; cur.set(line.subarray(1));
    if (f === 2) for (let i = 0; i < cur32.length; i++) { const a = cur32[i], b = prev32[i]; cur32[i] = ((a & 0x7f7f7f7f) + (b & 0x7f7f7f7f)) ^ ((a ^ b) & 0x80808080); } // four bytes at once
    else if (f === 1) for (let i = n; i < stride; i++) cur[i] += cur[i - n];
    else if (f === 3) for (let i = 0; i < stride; i++) cur[i] += ((i < n ? 0 : cur[i - n]) + prev[i]) >> 1;
    else if (f === 4) for (let i = 0; i < stride; i++) { const a = i < n ? 0 : cur[i - n], b = prev[i], c = i < n ? 0 : prev[i - n], p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); cur[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    else if (f !== 0) throw Error('This picture’s file is damaged');
    if (n === 4) out.set(cur.subarray(0, stride), count * stride); else for (let x = 0, i = 0, o = count * w; x < w; x++, i += 3) out32[o + x] = 0xff000000 | (cur[i + 2] << 16) | (cur[i + 1] << 8) | cur[i];
    [prev, cur, prev32, cur32] = [cur, prev, cur32, prev32]; count++; y++;
  };
  try {
    while (y < h) {
      const { done, value } = await reader.read(); if (done) break; let i = 0;
      while (i < value.length && y < h) {
        const take = Math.min(line.length - have, value.length - i); line.set(value.subarray(i, i + take), have); have += take; i += take;
        if (have === line.length) { unfilter(); have = 0; if (count === batch || y === h) { if (stopped()) throw new DOMException('Stopped', 'AbortError'); await rows(out.subarray(0, count * w * 4), at, count); at = y; count = 0; } }
      }
    }
    while (y === h && !(await reader.read()).done); // let the stream end by itself
  } catch (e) { halt(e); await feed; reader.releaseLock(); throw e.name === 'AbortError' ? e : failed || e; }
  await feed; if (failed) throw failed; if (y !== h) throw Error('This picture’s file is incomplete');
  return { w, h };
}
