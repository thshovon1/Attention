// Follows the content under a video mark (see "marks that follow what they cover" in editor.js). Loaded on demand.
// ctx carries what it needs from the editor: S, locate, framesAt, loadMB, progress, clamp and the TRACK_* settings.
const gray = d => { const o = new Uint8Array(d.length >> 2); for (let i = 0, j = 0; j < o.length; i += 4, j++) o[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return o; };
// Mean difference between the w×h patch of A at (ax, ay) and of B at (bx, by); `st` skips pixels for the coarse pass.
function sad(A, B, W, ax, ay, bx, by, w, h, st, cap) {
  let s = 0, n = 0;
  for (let y = 0; y < h; y += st) { const ra = (ay + y) * W + ax, rb = (by + y) * W + bx; for (let x = 0; x < w; x += st) { const d = A[ra + x] - B[rb + x]; s += d < 0 ? -d : d; n++; } if (s > cap * n + 1e9) break; }
  return s / n;
}
function follow(prev, cur, W, H, box, R) {
  const [x, y, w, h] = box; let best = [x, y], bc = Infinity;
  for (let dy = -R; dy <= R; dy += 3) for (let dx = -R; dx <= R; dx += 3) {
    const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx + w > W || ny + h > H) continue;
    const c = sad(prev, cur, W, x, y, nx, ny, w, h, 2, bc); if (c < bc) { bc = c; best = [nx, ny]; }
  }
  const [cx, cy] = best; bc = Infinity;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx + w > W || ny + h > H) continue;
    const c = sad(prev, cur, W, x, y, nx, ny, w, h, 1, bc); if (c < bc) { bc = c; best = [nx, ny]; }
  }
  return { pos: best, cost: bc };
}
export async function trackMark(ctx, m) {
  const { S, locate, framesAt, loadMB, progress, clamp, TRACK_FPS, TRACK_W, TRACK_MAX } = ctx;
  if (m.t1 - m.t0 > TRACK_MAX) throw new Error(`Marks longer than ${TRACK_MAX / 60} minutes can't follow content.`);
  const M = await loadMB(), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(S.rec.blob) }), vt = await input.getPrimaryVideoTrack();
  const W = TRACK_W, H = Math.round(TRACK_W * S.vh / S.vw), c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
  // recording moments to look at: 10 a second across the mark, plus the playhead's (where you placed the mark on the content)
  const ref = clamp(S.t, m.t0, m.t1), want = new Set();
  for (let t = m.t0; t <= m.t1 + 1e-6; t += 1 / TRACK_FPS) { const l = locate(t); if (!l.card) want.add(+l.src.toFixed(3)); }
  const lr = locate(ref); if (lr.card) throw new Error('Put the playhead on the video, not a title card, where the mark covers what it should.');
  const refS = +lr.src.toFixed(3); want.add(refS);
  const srcs = [...want].sort((a, b) => a - b), frames = [];
  const it = framesAt(M, vt, srcs); let i = 0;
  for (const s of srcs) {
    const r = await it.next(); if (r.done || !r.value) break;
    g.drawImage(r.value.toCanvasImageSource(), 0, 0, W, H); frames.push({ s, px: gray(g.getImageData(0, 0, W, H).data) });
    if (++i % 10 === 0) progress(`Following the mark… ${Math.round(i / srcs.length * 100)}%`);
    if (S.cancel) break;
  }
  await it.return();
  if (S.cancel) return false;
  // the patch: the mark's box, with some surroundings for something to recognise when the mark is small
  const bx = Math.round(Math.min(m.x1, m.x2) * W), by = Math.round(Math.min(m.y1, m.y2) * H), bw = Math.max(4, Math.round(Math.abs(m.x2 - m.x1) * W)), bh = Math.max(4, Math.round(Math.abs(m.y2 - m.y1) * H));
  const pad = Math.max(0, Math.min(16, Math.round((48 - Math.min(bw, bh)) / 2)));
  const box0 = [clamp(bx - pad, 0, W - 8), clamp(by - pad, 0, H - 8)], size = [Math.min(bw + 2 * pad, W - box0[0]), Math.min(bh + 2 * pad, H - box0[1])];
  const k0 = frames.findIndex(f => f.s >= refS), pos = new Array(frames.length), R = Math.round(W * .1), LOST = 38;
  pos[k0] = box0.slice();
  for (const dir of [1, -1]) {
    let cur = box0.slice();
    for (let k = k0 + dir; k >= 0 && k < frames.length; k += dir) {
      const r = follow(frames[k - dir].px, frames[k].px, W, H, [cur[0], cur[1], size[0], size[1]], R);
      if (r.cost < LOST) cur = r.pos; // lost: stay where it was last seen
      pos[k] = cur.slice();
    }
  }
  m.track = { at: [m.x1, m.y1, m.x2, m.y2], pts: frames.map((f, k) => ({ s: f.s, dx: (pos[k][0] - box0[0]) / W, dy: (pos[k][1] - box0[1]) / H })) };
  return true;
}
