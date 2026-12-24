// Follows the content under a video mark (see "marks that follow what they cover" in editor.js). Loaded on demand.
// E is the editor (window.ATTN): the recording, the timeline and the progress HUD.
import { framesAt } from './vexport.js';
import { clamp } from './ui.js';
import { gray, follow, followAll } from './follow.js';
const FPS = 10, W = 480, MAX = 120; // looks 10 times a second at 480 px wide, for marks up to 2 minutes long
export async function trackMark(E, m) {
  const { S, locate } = E;
  if (m.t1 - m.t0 > MAX) throw new Error(`marks longer than ${MAX / 60} minutes can’t follow content`);
  const M = await E.loadMB(), vt = await E.openInput(M).getPrimaryVideoTrack();
  const H = Math.round(W * S.vh / S.vw), c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
  // recording moments to look at: 10 a second across the mark, plus the playhead's (where you placed the mark on the content)
  const ref = clamp(S.t, m.t0, m.t1), want = new Set();
  for (let t = m.t0; t <= m.t1 + 1e-6; t += 1 / FPS) { const l = locate(t); if (!l.card) want.add(+l.src.toFixed(3)); }
  const lr = locate(ref); if (lr.card) throw new Error('put the playhead on the video, not a title card, where the mark covers what it should');
  const refS = +lr.src.toFixed(3); want.add(refS);
  const srcs = [...want].sort((a, b) => a - b), frames = [];
  const it = framesAt(M, vt, srcs); let i = 0;
  for (const s of srcs) {
    const r = await it.next(); if (r.done || !r.value) break;
    g.drawImage(r.value.toCanvasImageSource(), 0, 0, W, H); frames.push({ s, px: gray(g.getImageData(0, 0, W, H).data) });
    if (++i % 10 === 0) E.progress(i / srcs.length);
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
// The same for a permanent cover, in the recording's own time. Where the content can't be followed with certainty the stretch is
// reported in `gaps`, and the whole picture stays covered there until someone has looked (privacy.js).
export async function trackRegion({ M, input, dur, w, h }, r, ref, { progress = () => {}, stopped = () => false } = {}) {
  const t0 = clamp(r.t0 ?? 0, 0, dur), t1 = clamp(r.t1 ?? dur, 0, dur); if (t1 - t0 > MAX) throw new Error(`Covers can follow content for up to ${MAX / 60} minutes at a time. Shorten this one, or split it.`); if (ref < t0 - .01 || ref > t1 + .01) throw new Error('Put the playhead inside the time this cover applies, where it is in the right place.');
  const vt = await input.getPrimaryVideoTrack(), H = Math.round(W * h / w), c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true }), want = new Set([+ref.toFixed(3)]); for (let t = t0; t < t1; t += 1 / FPS) want.add(+t.toFixed(3));
  const srcs = [...want].sort((a, b) => a - b), frames = [], it = framesAt(M, vt, srcs); for (const s of srcs) { const f = await it.next(); if (f.done) break; if (f.value) { g.drawImage(f.value.toCanvasImageSource(), 0, 0, W, H); frames.push({ s, px: gray(g.getImageData(0, 0, W, H).data) }); } if (stopped()) break; if (frames.length % 10 === 0) progress(frames.length / srcs.length * .6); } await it.return(); if (stopped()) return null; if (!frames.length) throw new Error('This part of the recording could not be read.');
  const from = Math.max(0, frames.findIndex(f => f.s >= ref - .001)), bx = Math.round(r.x * W), by = Math.round(r.y * H), bw = Math.max(4, Math.round(r.w * W)), bh = Math.max(4, Math.round(r.h * H)), pad = Math.max(0, Math.min(16, Math.round((48 - Math.min(bw, bh)) / 2))), x0 = clamp(bx - pad, 0, W - 8), y0 = clamp(by - pad, 0, H - 8), box = [x0, y0, Math.min(bw + 2 * pad, W - x0), Math.min(bh + 2 * pad, H - y0)];
  const pos = followAll(frames, W, H, box, from), pts = [], gaps = []; pos.forEach((p, k) => { const s = frames[k].s; if (p.sure) { const q = { s, dx: (p.at[0] - box[0]) / W, dy: (p.at[1] - box[1]) / H }, l = pts.at(-1), m = pts.at(-2); if (l && m && l.dx === q.dx && l.dy === q.dy && m.dx === q.dx && m.dy === q.dy) l.s = s; else pts.push(q); } else { const a = k ? frames[k - 1].s : t0, b = frames[k + 1]?.s ?? t1, last = gaps.at(-1); if (last && a <= last[1] + .001) last[1] = b; else gaps.push([a, b]); } });
  progress(1); return { ...r, pts, gaps };
}
