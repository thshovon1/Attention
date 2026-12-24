// Quick Edit marks in Studio. Quick Edit works on the finished picture, with its padding, frame and tilt. Here every mark is taken back to the
// screenshot underneath, so it stays an editable mark of its own: arrows, strokes, highlights, blurs and the crop. The screenshot is never changed.
import { LOOK } from './look.js';
const r1 = v => Math.round(v * 10) / 10;
// edit: { w, h, look, items }, from the card. Returns the marks, the crop and how many marks lay outside the screenshot.
export function toMarks(edit, f, img, uid) {
  const probe = globalThis.document ? Object.assign(document.createElement('canvas'), { width: 1, height: 1 }) : new OffscreenCanvas(1, 1), L = LOOK.render({ ...f, annotations: [], privacy: null, settings: LOOK.norm(edit.look || f.settings) }, probe, img, null, { view: { w: 1, h: 1, s: 1, ox: 0, oy: 0 }, skipMarks: true });
  // The card shows this picture at one size. If it isn't the size this look gives, positions can't be trusted.
  const q = L.W / edit.w; if (!(q > 0) || Math.abs(L.H / edit.h - q) > .01 * q + 2 / edit.h) throw Error('This edit no longer fits its screenshot.');
  const at = (x, y) => { x *= q; y *= q; if (L.p) [x, y] = L.p.from(x, y); return [(x - L.ix) / L.k + L.cr.x, (y - L.iy) / L.k + L.cr.y]; };
  const box = a => { const c = [at(a.x, a.y), at(a.u, a.y), at(a.u, a.v), at(a.x, a.v)], xs = c.map(p => p[0]), ys = c.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const inside = ([x1, y1, x2, y2]) => { const b = [Math.max(L.cr.x, x1), Math.max(L.cr.y, y1), Math.min(L.cr.x + L.cr.w, x2), Math.min(L.cr.y + L.cr.h, y2)]; return b[2] - b[0] >= 1 && b[3] - b[1] >= 1 ? b : null; };
  const marks = []; let crop = null, left = 0;
  for (const a of edit.items) {
    const base = { id: uid(), color: a.colour, w: Math.max(1, r1(a.size * q / L.u)), fill: false, shadow: false };
    if (a.k === 'arrow') { const [x1, y1] = at(a.x, a.y), [x2, y2] = at(a.u, a.v); marks.push({ ...base, t: 'arrow', x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2) }); }
    else if (a.k === 'draw') marks.push({ ...base, t: 'pen', pts: [[a.x, a.y], ...a.pts].map(p => at(...p).map(r1)) });
    else if (a.k === 'highlight') { const b = box(a); marks.push({ ...base, t: 'hl', x1: r1(b[0]), y1: r1(b[1]), x2: r1(b[2]), y2: r1(b[3]) }); }
    else if (a.k === 'blur') { const b = inside(box(a)); if (!b) { left++; continue; } marks.push({ ...base, t: 'blur', w: Math.max(3, Math.ceil(2 * a.size * q / L.u - 2)), x1: Math.floor(b[0]), y1: Math.floor(b[1]), x2: Math.ceil(b[2]), y2: Math.ceil(b[3]) }); } // outwards: what was hidden stays hidden
    else if (a.k === 'crop') { const b = inside(box(a)); if (!b) { left++; continue; } const x = Math.round(b[0]), y = Math.round(b[1]); crop = { x, y, w: Math.max(1, Math.round(b[2]) - x), h: Math.max(1, Math.round(b[3]) - y) }; }
  }
  if (crop && crop.w >= L.cr.w - 1 && crop.h >= L.cr.h - 1) crop = null; return { marks, crop, left };
}
// The edit waits here until Studio has really taken it, so a failed or interrupted opening loses nothing.
const KEY = 'quick_'; export const pending = id => chrome.storage.session.get(KEY + id).then(o => o[KEY + id] || null); export const settle = id => chrome.storage.session.remove(KEY + id);
