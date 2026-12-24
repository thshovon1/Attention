// Permanent removal in recordings. A covered area is painted over on the decoded picture itself, before zooms, lenses, holds,
// reflections or any other layout read from it, so no later step can bring the hidden pixels back. Silenced stretches are zeroed in
// the source sound. Times are seconds of the recording, places are fractions of its picture.
//   { regions: [{ id, x, y, w, h, t0, t1, pts: [{ s, dx, dy }], gaps: [[a, b]], fill }], mutes: [{ id, t0, t1 }], reviewed }
// `gaps` are stretches where following the content was not certain. Until someone checks one, the whole picture is covered there.
const EDGE = .004; // a little more than asked: video codecs smear colour across the edge of a block
export const FILL = '#16181d';
// The picture on screen at a moment began a little earlier, so a cover starts a frame or so before the moment that was picked.
const LEAD = .1;
export const regionLive = (r, src) => (r.t0 == null || src >= r.t0 - LEAD) && (r.t1 == null || src < r.t1);
const unsure = (r, src) => (r.gaps || []).some(([a, b]) => src >= a && src < b);
export function regionAt(r, src) {
  if (!regionLive(r, src)) return null; if (unsure(r, src)) return { x: 0, y: 0, w: 1, h: 1, fill: r.fill || FILL, unsure: true };
  let dx = 0, dy = 0; const p = r.pts || [];
  if (p.length) { if (src <= p[0].s) ({ dx, dy } = p[0]); else if (src >= p.at(-1).s) ({ dx, dy } = p.at(-1)); else { let i = 1; while (p[i].s < src) i++; const a = p[i - 1], b = p[i], u = (src - a.s) / (b.s - a.s || 1); dx = a.dx + (b.dx - a.dx) * u; dy = a.dy + (b.dy - a.dy) * u; } }
  // Between two tracked positions the cover spans both, so fast movement can't outrun it.
  let x0 = r.x + dx, y0 = r.y + dy, x1 = x0 + r.w, y1 = y0 + r.h; const i = p.findIndex(q => q.s > src);
  if (i > 0) for (const q of [p[i - 1], p[i]]) { x0 = Math.min(x0, r.x + q.dx); y0 = Math.min(y0, r.y + q.dy); x1 = Math.max(x1, r.x + q.dx + r.w); y1 = Math.max(y1, r.y + q.dy + r.h); }
  x0 = Math.max(0, x0 - EDGE); y0 = Math.max(0, y0 - EDGE); x1 = Math.min(1, x1 + EDGE); y1 = Math.min(1, y1 + EDGE); return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0, fill: r.fill || FILL } : null;
}
export const coversAt = (privacy, src) => privacy?.regions?.length ? privacy.regions.map(r => regionAt(r, src)).filter(Boolean) : [];
// Returns a cleaned copy of the picture, or the picture itself when nothing needs covering. `pad` is one reusable canvas.
export function coverPicture(img, covers, pad) {
  if (!covers.length || !img) return img; const w = img.displayWidth || img.videoWidth || img.width, h = img.displayHeight || img.videoHeight || img.height; if (!w || !h) return img;
  if (pad.width !== w) pad.width = w; if (pad.height !== h) pad.height = h; const c = pad.getContext('2d'); c.globalAlpha = 1; c.drawImage(img, 0, 0, w, h);
  for (const r of covers) { c.fillStyle = r.fill; const x = Math.floor(r.x * w), y = Math.floor(r.y * h); c.fillRect(x, y, Math.ceil((r.x + r.w) * w) - x, Math.ceil((r.y + r.h) * h) - y); } return pad;
}
export const isSilenced = (privacy, src) => (privacy?.mutes || []).some(m => src >= m.t0 && src < m.t1);
// Captions without what was silenced: a phrase that overlaps loses the words spoken inside it, or goes entirely.
export function approvedCaptions(tr, privacy) {
  if (!privacy?.mutes?.length) return tr; const out = [];
  for (const p of tr) {
    if (!privacy.mutes.some(m => p.t0 < m.t1 && p.t1 > m.t0)) { out.push(p); continue; } const words = p.text.trim().split(/\s+/); if (p.words?.length !== words.length) continue; // without word times, nothing in it is certain
    const keep = p.words.filter(w => !privacy.mutes.some(m => w.t0 < m.t1 && w.t1 > m.t0)); if (keep.length) out.push({ ...p, words: keep, text: keep.map(w => w.text).join(' ') });
  } return out;
}
// Things that must be settled before a finished file is made.
export const openQuestions = privacy => (privacy?.regions || []).flatMap(r => (r.gaps || []).map(([a, b]) => ({ region: r.id, t0: a, t1: b })));
export async function* silenced(blocks, privacy, start, sr) {
  const cuts = (privacy?.mutes || []).map(m => [Math.floor((m.t0 - start) * sr), Math.ceil((m.t1 - start) * sr)]), edge = Math.round(.004 * sr); if (!cuts.length) { yield* blocks; return; } let at = 0;
  for await (const b of blocks) { const n = b[0].length; for (const [a, z] of cuts) { const from = Math.max(0, a - edge - at), to = Math.min(n, z + edge - at); for (let i = from; i < to; i++) { const p = at + i, g = p < a ? (a - p) / edge : p >= z ? (p - z) / edge : 0; for (const d of b) d[i] *= g; } } at += n; yield b; }
}
