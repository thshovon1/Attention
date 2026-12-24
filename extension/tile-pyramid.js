// Resolution levels for one picture. Level 0 is the original, and each level halves the one before. Tiles are cut on absolute
// coordinates, so neighbours always share an edge exactly.
export const TILE = 512, RESIDENT = 1.5e6;
export function levelsOf(w, h) {
  const out = [{ w, h }]; while (out.at(-1).w * out.at(-1).h > RESIDENT) { const l = out.at(-1); out.push({ w: Math.max(1, Math.ceil(l.w / 2)), h: Math.max(1, Math.ceil(l.h / 2)) }); } return out;
}
export const tileName = (l, x, y) => l + '/' + x + '/' + y;
// Averages 2 × 2 pixels. Odd edges repeat their last pixel. Transparent pixels don't lend their colour.
function halve(src, w, rows) {
  const dw = Math.ceil(w / 2), dh = Math.ceil(rows / 2), out = new Uint8ClampedArray(dw * dh * 4), a32 = new Uint32Array(src.buffer, src.byteOffset, w * rows), o32 = new Uint32Array(out.buffer);
  for (let y = 0; y < dh; y++) {
    const r0 = y * 2 * w, r1 = Math.min(y * 2 + 1, rows - 1) * w, o = y * dw;
    for (let x = 0; x < dw; x++) {
      const c = x * 2, d = c + 1 < w ? c + 1 : c, p = a32[r0 + c], q = a32[r0 + d], r = a32[r1 + c], s = a32[r1 + d];
      if (p === q && p === r && p === s) { o32[o + x] = p; continue; } // flat areas are most of a page
      const ap = p >>> 24, aq = q >>> 24, ar = r >>> 24, as = s >>> 24;
      if ((ap & aq & ar & as) === 255) { const rb = (p & 0xff00ff) + (q & 0xff00ff) + (r & 0xff00ff) + (s & 0xff00ff) + 0x20002, g = ((p >>> 8 & 255) + (q >>> 8 & 255) + (r >>> 8 & 255) + (s >>> 8 & 255) + 2) >> 2; o32[o + x] = (0xff000000 | (rb >>> 2 & 0xff00ff) | (g << 8)) >>> 0; continue; }
      const A = ap + aq + ar + as; if (!A) continue; let v = ((A + 2) >> 2) << 24;
      for (let k = 0; k < 24; k += 8) v |= Math.round(((p >>> k & 255) * ap + (q >>> k & 255) * aq + (r >>> k & 255) * ar + (s >>> k & 255) * as) / A) << k;
      o32[o + x] = v >>> 0;
    }
  }
  return { data: out, w: dw, rows: dh };
}
// Takes rows from the top and emits finished tiles for every level: emit(level, x, y, Uint8ClampedArray, w, h). At most one row
// of tiles per level is held at a time.
export function pyramid(w, h, emit) {
  const levels = levelsOf(w, h), state = levels.map(l => ({ ...l, buf: new Uint8ClampedArray(l.w * Math.min(TILE, l.h) * 4), rows: 0, y: 0 }));
  async function flush(i) {
    const s = state[i]; if (!s.rows) return;
    for (let x = 0; x * TILE < s.w; x++) { const tw = Math.min(TILE, s.w - x * TILE), t = new Uint8ClampedArray(tw * s.rows * 4); for (let r = 0; r < s.rows; r++) { const from = (r * s.w + x * TILE) * 4; t.set(s.buf.subarray(from, from + tw * 4), r * tw * 4); } await emit(i, x, s.y, t, tw, s.rows); }
    if (state[i + 1]) { const half = halve(s.buf, s.w, s.rows); s.rows = 0; s.y++; await add(i + 1, half.data, half.rows); } else { s.rows = 0; s.y++; }
  }
  async function add(i, data, rows) {
    const s = state[i], stride = s.w * 4; let from = 0;
    while (from < rows) { const take = Math.min(TILE - s.rows, rows - from); s.buf.set(data.subarray(from * stride, (from + take) * stride), s.rows * stride); s.rows += take; from += take; if (s.rows === TILE) await flush(i); }
  }
  return { levels, add: (data, rows) => add(0, data, rows), async end() { for (let i = 0; i < state.length; i++) await flush(i); } };
}
