// Finds where a patch of the picture went from one small grey frame to the next, and how sure that is.
export const gray = d => { const o = new Uint8Array(d.length >> 2); for (let i = 0, j = 0; j < o.length; i += 4, j++) o[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return o; };
// Mean difference between the w×h patch of A at (ax, ay) and of B at (bx, by); `st` skips pixels for the coarse pass.
function sad(A, B, W, ax, ay, bx, by, w, h, st) {
  let s = 0, n = 0;
  for (let y = 0; y < h; y += st) { const ra = (ay + y) * W + ax, rb = (by + y) * W + bx; for (let x = 0; x < w; x += st) { const d = A[ra + x] - B[rb + x]; s += d < 0 ? -d : d; n++; } }
  return s / n;
}
// Half the size, each pixel the mean of four. Fine detail stays in it as tone, so a coarse search can't step over it.
const halves = new WeakMap();
function half(A, W, H) { let o = halves.get(A); if (o) return o; const w = W >> 1, h = H >> 1; o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * 2 * W + x * 2; o[y * w + x] = (A[i] + A[i + 1] + A[i + W] + A[i + W + 1]) >> 2; } halves.set(A, o); return o; }
// Every place in the half-size picture first, then every pixel around the best few: repeated shapes can make a wrong place look best.
export function follow(prev, cur, W, H, box, R) {
  const [x, y, w, h] = box, near = [], a = half(prev, W, H), b = half(cur, W, H), w2 = W >> 1, h2 = H >> 1, hx = x >> 1, hy = y >> 1, hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1), r = Math.ceil(R / 2), st = hw * hh > 6000 ? 2 : 1; let best = [x, y], bc = Infinity;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const nx = hx + dx, ny = hy + dy; if (nx < 0 || ny < 0 || nx + hw > w2 || ny + hh > h2) continue;
    const c = sad(a, b, w2, hx, hy, nx, ny, hw, hh, st); if (near.length < 4 || c < near.at(-1)[0]) { near.push([c, x + dx * 2, y + dy * 2]); near.sort((p, q) => p[0] - q[0]); if (near.length > 4) near.pop(); }
  }
  near.push([0, x, y]); const tried = new Set();
  for (const [, cx, cy] of near) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const nx = cx + dx, ny = cy + dy, k = ny * W + nx; if (nx < 0 || ny < 0 || nx + w > W || ny + h > H || tried.has(k)) continue; tried.add(k);
    const c = sad(prev, cur, W, x, y, nx, ny, w, h, 1); if (c < bc) { bc = c; best = [nx, ny]; }
  }
  return { pos: best, cost: bc };
}
const detail = (A, W, [x, y, w, h]) => { let s = 0, n = 0; for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const p = A[(y + j) * W + x + i]; s += Math.abs(p - A[(y + j) * W + x + i + 1]) + Math.abs(p - A[(y + j + 1) * W + x + i]); n++; } return n ? s / n : 0; };
const mean = (A, B) => { let s = 0; for (let i = 0; i < A.length; i += 7) s += Math.abs(A[i] - B[i]); return s / (A.length / 7); };
// frames: [{ s, px }] at W×H. box: the patch in the frame `from`. Goes both ways from there. A step is certain when the patch is
// found again almost unchanged, compared with the step before and with how it looked when it was drawn, away from the picture's edge.
export function followAll(frames, W, H, box, from, { reach = Math.round(W * .1), lost = 14 } = {}) {
  const out = frames.map(() => null), plain = detail(frames[from].px, W, box) < 1.2; out[from] = { at: box.slice(0, 2), sure: true };
  for (const dir of [1, -1]) {
    let cur = box.slice(), gone = false;
    for (let k = from + dir; k >= 0 && k < frames.length; k += dir) {
      const a = frames[k - dir].px, b = frames[k].px, moved = mean(a, b), r = follow(a, b, W, H, cur, reach), first = sad(frames[from].px, b, W, box[0], box[1], r.pos[0], r.pos[1], box[2], box[3], 1); let sure = !gone && r.cost < lost && first < lost * 1.6;
      if (plain && moved > .15) sure = false; // nothing in the patch to recognise while something moves
      if (Math.abs(r.pos[0] - cur[0]) >= reach - 1 || Math.abs(r.pos[1] - cur[1]) >= reach - 1) sure = false; // ran out of reach
      if (!sure) { // lost: look for the original patch again from where it was last seen, further out
        const again = follow(frames[from].px, b, W, H, [box[0], box[1], box[2], box[3]], Math.min(reach * 2, 90)); if (again.cost < lost * .55 && !plain) { cur = [...again.pos, box[2], box[3]]; gone = false; out[k] = { at: again.pos, sure: true }; continue; } gone = true;
      } else cur = [...r.pos, box[2], box[3]]; out[k] = { at: cur.slice(0, 2), sure };
    }
  } return out;
}
