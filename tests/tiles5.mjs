// 5.0 picture tiles without a browser: the streaming PNG reader against known pixels, every filter, damage, and level edges.
import assert from 'node:assert/strict';
import { deflateSync, crc32 } from 'node:zlib';
import { readPng, pngSize, Unsupported } from '../extension/png-read.js';
import { pyramid, levelsOf, TILE } from '../extension/tile-pyramid.js';
const chunk = (type, data = Buffer.alloc(0)) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
function png(w, h, n, px, { filters = [0, 1, 2, 3, 4], extra = [], interlace = 0, cut = 0, split = 777 } = {}) {
  const stride = w * n, raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) { const f = filters[y % filters.length], o = y * (stride + 1); raw[o] = f;
    for (let i = 0; i < stride; i++) { const v = px[y * stride + i], a = i < n ? 0 : px[y * stride + i - n], b = y ? px[(y - 1) * stride + i] : 0, c = y && i >= n ? px[(y - 1) * stride + i - n] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); raw[o + 1 + i] = v - [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]; } }
  const z = deflateSync(raw), ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr.set([8, n === 4 ? 6 : 2, 0, 0, interlace], 8); const idat = []; for (let i = 0; i < z.length; i += split) idat.push(chunk('IDAT', z.subarray(i, i + split)));
  const all = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra, ...idat, chunk('IEND')]); return new Blob([cut ? all.subarray(0, all.length - cut) : all]);
}
let seed = 7; const rnd = () => (seed = seed * 1103515245 + 12345 >>> 0) >>> 16 & 255;
for (const n of [3, 4]) for (const [w, h] of [[1, 1], [37, 41], [130, 300]]) {
  const px = Uint8Array.from({ length: w * h * n }, (_, i) => i % 11 < 6 ? 90 : rnd()), got = new Uint8Array(w * h * 4); let rows = 0;
  assert.deepEqual(await pngSize(png(w, h, n, px)), { w, h, depth: 8, type: n === 4 ? 6 : 2, interlaced: false });
  await readPng(png(w, h, n, px), async (d, y, c) => { assert.equal(y, rows); got.set(d, y * w * 4); rows += c; }, { batch: 16 }); assert.equal(rows, h);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 4; k++) assert.equal(got[i * 4 + k], k < n ? px[i * n + k] : 255);
}
const px = new Uint8Array(64 * 64 * 4).fill(120), none = async () => {};
for (const o of [{ interlace: 1 }, { extra: [chunk('iCCP', Buffer.from('x'))] }, { extra: [chunk('gAMA', Buffer.from([0, 0, 1, 1]))] }]) await assert.rejects(readPng(png(64, 64, 4, px, o), none), Unsupported);
await readPng(png(64, 64, 4, px, { extra: [chunk('sRGB', Buffer.from([0]))] }), none);
await assert.rejects(readPng(png(64, 64, 4, Uint8Array.from({ length: 16384 }, rnd), { cut: 900 }), none)); await assert.rejects(readPng(new Blob(['nope']), none), Unsupported);
{ let n = 0; await assert.rejects(readPng(png(64, 640, 4, new Uint8Array(64 * 640 * 4)), async () => { n++; }, { batch: 8, stopped: () => n > 2 }), { name: 'AbortError' }); }

/* levels: exact coverage, shared edges, odd sizes and transparency */
const w = 1447, h = 3101, levels = levelsOf(w, h); assert.deepEqual(levels[1], { w: 724, h: 1551 }); assert(levels.at(-1).w * levels.at(-1).h <= 1.5e6);
const full = levels.map(l => new Uint8ClampedArray(l.w * l.h * 4)), seen = levels.map(l => new Uint8Array(l.w * l.h)), src = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const v = (i % w >> 3 ^ (i / w | 0) >> 4) & 1; src.set([v * 255, i % 251, 40, i % 97 ? 255 : 0], i * 4); }
const p = pyramid(w, h, async (l, x, y, d, tw, th) => { assert(tw <= TILE && th <= TILE && d.length === tw * th * 4); for (let r = 0; r < th; r++) for (let c = 0; c < tw; c++) { const at = (y * TILE + r) * levels[l].w + x * TILE + c; assert.equal(seen[l][at]++, 0); full[l].set(d.subarray((r * tw + c) * 4, (r * tw + c) * 4 + 4), at * 4); } });
for (let y = 0; y < h;) { const n = Math.min(1 + (y * 7) % 190, h - y); await p.add(src.subarray(y * w * 4, (y + n) * w * 4), n); y += n; } await p.end();
assert(seen.every(s => s.every(v => v === 1)), 'a level has a gap'); assert(Buffer.from(full[0].buffer).equals(Buffer.from(src.buffer)));
for (const [x, y] of [[0, 0], [700, 90], [723, 1550], [255, 256], [256, 255], [512, 1024]]) { let a = 0, r = 0; for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const i = (Math.min(h - 1, y * 2 + dy) * w + Math.min(w - 1, x * 2 + dx)) * 4; a += src[i + 3]; r += src[i] * src[i + 3]; } const o = (y * 724 + x) * 4; assert(Math.abs(full[1][o + 3] - a / 4) <= 1 && Math.abs(full[1][o] - (a ? r / a : 0)) <= 1, [x, y] + ''); }
console.log('PASS 5.0 tiles: PNG filters, chunk boundaries, damaged and unusual files, cancellation, level coverage, odd edges and transparency.');
