// Shared by the format pages of Studio and the video editor: a small picture on which the part that matters is marked, and badges that say
// whether a format follows the shared settings.
import { h, icon, clamp } from './ui.js';
const least = .04;
// paint(canvas) draws the picture; get() → { x, y, w, h } as shares of it, or null; set(rect, done) is called while dragging and once at the end.
export function subjectMap({ paint, ratio, get, set, label = 'Area that matters' }) {
  const cv = h('canvas', { 'aria-hidden': 'true' }), box = h('i', { class: 'area' }), el = h('div', { class: 'subject-map', tabIndex: 0, role: 'group', 'aria-label': label + '. Arrow keys move it, Shift and arrow keys change its size, Delete clears it.', style: `aspect-ratio:${ratio}` }, cv, box);
  const show = () => { const r = get(); box.hidden = !r; if (r) Object.assign(box.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' }); }, at = e => { const r = el.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; };
  let from = null, moved = false, was = null; el.onpointerdown = e => { if (e.button) return; el.setPointerCapture(e.pointerId); const p = at(e), r = get(), inside = r && p[0] > r.x && p[0] < r.x + r.w && p[1] > r.y && p[1] < r.y + r.h; from = { p, r: inside ? { ...r } : null }; moved = false; was = r; };
  el.onpointermove = e => { if (!from) return; const [x, y] = at(e), [a, b] = from.p; if (!moved && Math.hypot(x - a, y - b) < .015) return; moved = true; const r = from.r; set(r ? { ...r, x: clamp(r.x + x - a, 0, 1 - r.w), y: clamp(r.y + y - b, 0, 1 - r.h) } : { x: Math.min(a, x), y: Math.min(b, y), w: Math.max(least, Math.abs(x - a)), h: Math.max(least, Math.abs(y - b)) }, false); show(); };
  el.onpointerup = () => { if (!from) return; from = null; if (moved) { const r = get(); set({ ...r, x: Math.min(r.x, 1 - r.w), y: Math.min(r.y, 1 - r.h) }, true); show(); } }; el.onpointercancel = () => { if (from && moved) set(was, true); from = null; show(); };
  el.onkeydown = e => { const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (e.key === 'Delete' || e.key === 'Backspace') { if (get()) { e.preventDefault(); e.stopPropagation(); set(null, true); show(); } return; } if (!step) return; e.preventDefault(); e.stopPropagation(); const r = get() || { x: .3, y: .3, w: .4, h: .4 }, k = .01; set(e.shiftKey ? { ...r, w: clamp(r.w + step[0] * k, least, 1 - r.x), h: clamp(r.h + step[1] * k, least, 1 - r.y) } : { ...r, x: clamp(r.x + step[0] * k, 0, 1 - r.w), y: clamp(r.y + step[1] * k, 0, 1 - r.h) }, true); show(); };
  el.repaint = () => { paint(cv); show(); }; el.repaint(); return el;
}
// Which settings a format has of its own. Each can be put back by itself.
export function ownSettings(own, reset) {
  if (!own.length) return h('div', { class: 'linked' }, icon('link-2', 'i sm'), h('span', {}, 'Linked to the shared settings'));
  return h('div', { class: 'own-set' }, h('div', { class: 'linked own' }, icon('unlink', 'i sm'), h('span', {}, 'Changed for this format')), h('div', { class: 'chips' }, own.map(([key, label]) => h('button', { class: 'btn sm', 'aria-label': `Reset ${label.toLowerCase()}`, dataset: { tip: 'Put back to the shared setting', own: key }, onclick: () => reset(key) }, label, icon('rotate-ccw', 'i sm')))));
}
