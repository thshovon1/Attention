// Drawing on a held frame or a screenshot in Story Studio, with Studio's own marks. Marks are kept in the picture's pixels; the outline
// and handles live on a layer above the picture, so they stay one size at any zoom and are never part of a file.
import { clamp } from './ui.js';
import { twoTone, grip } from './marks-ui.js';
export const TOOLS = [['select', 'Select', 'mouse-pointer-2', 'V'], ['ellipse', 'Circle', 'circle', 'C'], ['rect', 'Box', 'square', 'R'], ['arrow', 'Arrow', 'move-up-right', 'A'], ['text', 'Text', 'type', 'T'], ['callout', 'Callout', 'message-square-text', 'O'], ['step', 'Number', 'list-ordered', 'N'],
  ['spot', 'Spotlight', 'focus', 'Z'], ['mag', 'Magnify', 'zoom-in', 'M'], ['blur', 'Blur', 'droplet', 'B'], ['cover', 'Cover permanently', 'shield-check', 'X']];
export const NAME = { ...Object.fromEntries(TOOLS.map(t => [t[0], t[1]])), line: 'Line', pen: 'Pen', hl: 'Highlight', pixelate: 'Pixelate', emoji: 'Emoji' };
const BOX = ['ellipse', 'rect', 'spot', 'blur', 'pixelate', 'hl', 'cover', 'subject'], POINT = ['text', 'callout', 'step', 'emoji'];
export const newMark = (t, x, y, style, n = 1) => ({ id: crypto.randomUUID(), t, x1: x, y1: y, x2: x, y2: y, color: style.color || '#ff453a', w: style.w || 4, shadow: false, ...POINT.includes(t) && { size: style.size || 28, font: 'sans' }, ...t === 'text' && { text: 'Text' }, ...t === 'callout' && { text: 'Callout', tx: x, ty: y }, ...t === 'step' && { n }, ...t === 'mag' && { mag: 2 }, ...t === 'spot' && { dim: 55 } });

// A mark moved by so many picture pixels, with every point it has.
export const shift = (a, dx, dy) => ({ ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy, ...a.tx != null && a.t !== 'callout' && { tx: a.tx + dx, ty: a.ty + dy }, ...a.pts && { pts: a.pts.map(q => [q[0] + dx, q[1] + dy]) }, ...a.cx != null && { cx: a.cx + dx, cy: a.cy + dy } });
export function createCanvas({ cv, over, map, layers, commit, live, selected, select, tool, setTool, style, special, locked, moved = () => {} }) {
  let drag = null; const g = over.getContext('2d'), dpr = () => cv.width / Math.max(1, cv.clientWidth);
  const at = e => { const b = cv.getBoundingClientRect(), k = cv.width / b.width; return [(e.clientX - b.left) * k, (e.clientY - b.top) * k]; };
  const toSrc = p => { const m = map(); return [(p[0] - m.x) / m.k, (p[1] - m.y) / m.k]; }, toCv = (x, y) => { const m = map(); return [m.x + x * m.k, m.y + y * m.k]; };
  const inside = s => { const m = map(); return [clamp(s[0], 0, m.w), clamp(s[1], 0, m.h)]; };
  const drawn = id => cv._marks?.find(a => a.id === id), find = id => layers().find(a => a.id === id);
  const box = a => { const d = drawn(a.id); if (d?._cb && !BOX.includes(a.t)) return d._cb; const p = toCv(Math.min(a.x1, a.x2), Math.min(a.y1, a.y2)), q = toCv(Math.max(a.x1, a.x2), Math.max(a.y1, a.y2)); return [p[0], p[1], q[0], q[1]]; };
  function handles(a) {
    if (a.t === 'arrow' || a.t === 'line') return { p1: toCv(a.x1, a.y1), p2: toCv(a.x2, a.y2) };
    if (a.t === 'callout') return { tail: toCv(a.tx, a.ty) }; if (a.t === 'mag') { const d = drawn(a.id); return d?._h ? { edge: d._h.edge } : {}; } if (!BOX.includes(a.t)) return {};
    const [x0, y0, x1, y1] = box(a), mx = (x0 + x1) / 2, my = (y0 + y1) / 2; return { nw: [x0, y0], n: [mx, y0], ne: [x1, y0], e: [x1, my], se: [x1, y1], s: [mx, y1], sw: [x0, y1], w: [x0, my] };
  }
  const near = (p, q, r) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= r;
  const away = (p, [x0, y0, x1, y1], m) => p[0] < x0 - m || p[0] > x1 + m || p[1] < y0 - m || p[1] > y1 + m;
  // The mark under the pointer, the topmost first. Outlines are picked by their line, filled marks anywhere.
  function hit(p) {
    const r = 9 * dpr(); for (const a of [...layers()].reverse()) {
      if (a.hidden) continue; if (a.t === 'arrow' || a.t === 'line') { const [q1, q2] = Object.values(handles(a)), l = Math.hypot(q2[0] - q1[0], q2[1] - q1[1]) || 1, k = clamp(((p[0] - q1[0]) * (q2[0] - q1[0]) + (p[1] - q1[1]) * (q2[1] - q1[1])) / l / l, 0, 1); if (near(p, [q1[0] + (q2[0] - q1[0]) * k, q1[1] + (q2[1] - q1[1]) * k], r)) return a; continue; }
      const b = box(a); if (away(p, b, r)) continue; if ((a.t === 'rect' || a.t === 'ellipse' || a.t === 'spot') && !a.fill && a.id !== selected()) { const inner = [b[0] + r, b[1] + r, b[2] - r, b[3] - r]; if (inner[2] > inner[0] && inner[3] > inner[1] && !away(p, inner, 0)) continue; } return a;
    } return null;
  }
  function resize(a, h, x, y, keep) {
    const b = { ...a }; if (h === 'p1') { b.x1 = x; b.y1 = y; } else if (h === 'p2') { b.x2 = x; b.y2 = y; if (keep) { const dx = x - a.x1, dy = y - a.y1, l = Math.hypot(dx, dy), t = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI / 12; b.x2 = a.x1 + Math.cos(t) * l; b.y2 = a.y1 + Math.sin(t) * l; } }
    else if (h === 'tail') { b.tx = x; b.ty = y; } else if (h === 'edge') { const r = Math.max(12, Math.hypot(x - a.x1, y - a.y1)); b.x2 = a.x1 + r; b.y2 = a.y1; }
    else { let x0 = Math.min(a.x1, a.x2), y0 = Math.min(a.y1, a.y2), x1 = Math.max(a.x1, a.x2), y1 = Math.max(a.y1, a.y2); if (h.includes('w')) x0 = x; if (h.includes('e')) x1 = x; if (h.includes('n')) y0 = y; if (h.includes('s')) y1 = y; Object.assign(b, { x1: Math.min(x0, x1), y1: Math.min(y0, y1), x2: Math.max(x0, x1), y2: Math.max(y0, y1) }); }
    return b;
  }
  const swap = a => layers().map(x => x.id === a.id ? a : x);
  over.addEventListener('pointerdown', e => {
    if (e.button || !map() || locked()) return; const p = at(e), s = inside(toSrc(p)), t = tool(), cur = selected() && find(selected()); over.focus({ preventScroll: true });
    if (cur && t !== 'subject' && t !== 'cover') for (const [h, q] of Object.entries(handles(cur))) if (near(p, q, 12 * dpr())) { drag = { kind: 'size', h, a: cur, from: s, base: layers() }; break; }
    if (!drag && (t === 'select' || cur && hit(p)?.id === cur.id)) { const a = hit(p); select(a?.id || null); if (a) drag = { kind: 'move', a, from: s, base: layers() }; paint(); if (!a) return; }
    if (!drag) { const n = 1 + Math.max(0, ...layers().filter(a => a.t === 'step').map(a => +a.n || 0)), a = newMark(t, ...s, style(), n); drag = { kind: 'new', a, from: s, base: layers() }; }
    over.setPointerCapture(e.pointerId); e.preventDefault();
  });
  over.addEventListener('pointermove', e => {
    if (!map()) return; const p = at(e); if (!drag) { if (e.pointerType !== 'touch') cursor(p); return; } const s = inside(toSrc(p)), { a, from, kind } = drag, k = Math.hypot(s[0] - from[0], s[1] - from[1]) * map().k / dpr(); if (!drag.moved && k < 3) return; drag.moved = true;
    if (kind === 'move') { const m = map(), dx = s[0] - from[0], dy = s[1] - from[1]; drag.now = shift(a, dx, dy); void m; } else if (kind === 'size') drag.now = resize(a, drag.h, ...s, e.shiftKey);
    else if (a.t === 'callout') drag.now = { ...a, tx: from[0], ty: from[1], x1: s[0], y1: s[1], x2: s[0], y2: s[1] }; else if (POINT.includes(a.t)) drag.now = { ...a, x1: s[0], y1: s[1], x2: s[0], y2: s[1] }; else { let [x, y] = s; if (e.shiftKey && BOX.includes(a.t)) { const d = Math.max(Math.abs(x - from[0]), Math.abs(y - from[1])); x = from[0] + Math.sign(x - from[0] || 1) * d; y = from[1] + Math.sign(y - from[1] || 1) * d; } drag.now = { ...a, x2: x, y2: y }; }
    if (a.t === 'subject' || a.t === 'cover') paint(drag.now); else live(kind === 'new' ? [...drag.base, drag.now] : drag.base.map(x => x.id === a.id ? drag.now : x));
  });
  const end = cancelled => () => {
    const d = drag; drag = null; if (!d) return; let a = d.now; if (cancelled) { live(null); return paint(); }
    if (d.kind !== 'new') { if (a) commit(swap(a), d.kind === 'move' ? 'Move mark' : 'Resize mark'); else live(null); return; }
    const m = map(), min = 6 * dpr() / m.k; if (!a || !POINT.includes(a.t) && Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < min) { // a click places the mark at a sensible size
      a = { ...(a || d.a) }; const [x, y] = d.from, r = Math.min(m.w, m.h) * .07; if (BOX.includes(a.t)) Object.assign(a, { x1: Math.max(0, x - r * 1.7), y1: Math.max(0, y - r), x2: Math.min(m.w, x + r * 1.7), y2: Math.min(m.h, y + r) }); else if (a.t === 'arrow') Object.assign(a, { x1: clamp(x - r * 2, 0, m.w), y1: clamp(y + r * 1.6, 0, m.h), x2: x, y2: y }); else if (a.t === 'mag') Object.assign(a, { x2: x + r * 1.4, y2: y }); else if (a.t === 'callout') Object.assign(a, { x1: clamp(x + r, 0, m.w * .8), y1: clamp(y - r * 2, 0, m.h), tx: x, ty: y }); }
    if (special(a)) { setTool('select'); return paint(); } if (BOX.includes(a.t)) Object.assign(a, { x1: Math.min(a.x1, a.x2), y1: Math.min(a.y1, a.y2), x2: Math.max(a.x1, a.x2), y2: Math.max(a.y1, a.y2) });
    commit([...d.base, a], 'Add ' + NAME[a.t].toLowerCase()); select(a.id); setTool('select');
  };
  over.addEventListener('pointerup', end(false)); over.addEventListener('pointercancel', end(true));
  const cursor = p => { const cur = selected() && find(selected()), h = cur && Object.entries(handles(cur)).find(([, q]) => near(p, q, 12 * dpr()))?.[0]; over.style.cursor = locked() ? 'default' : h ? ({ n: 'ns', s: 'ns', e: 'ew', w: 'ew', ne: 'nesw', sw: 'nesw', nw: 'nwse', se: 'nwse' }[h] || 'crosshair').replace(/^(ns|ew|nesw|nwse)$/, '$1-resize') : tool() === 'select' ? hit(p) ? 'move' : 'default' : 'crosshair'; };
  // The same things without a pointer: arrows move, Alt+arrows resize, Delete removes, Tab goes to the next mark.
  over.addEventListener('keydown', e => {
    const cur = selected() && find(selected()), step = e.shiftKey ? 10 : 1, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (e.key === 'Escape') { if (drag) { end(true)(); } else if (tool() !== 'select') setTool('select'); else if (cur) select(null); else return; e.preventDefault(); e.stopPropagation(); return paint(); } if (locked()) return;
    if (e.key === 'Tab' && layers().length) { const i = layers().findIndex(a => a.id === selected()), n = i + (e.shiftKey ? -1 : 1); if (i < 0 && e.shiftKey || n < 0 || n >= layers().length) return; e.preventDefault(); select(layers()[n].id); return paint(); }
    if (!cur) { if (e.key === 'Enter' && tool() !== 'select') { const m = map(); drag = { kind: 'new', a: newMark(tool(), m.w / 2, m.h / 2, style(), 1 + layers().filter(a => a.t === 'step').length), from: [m.w / 2, m.h / 2], base: layers() }; end(false)(); e.preventDefault(); } return; }
    if (d) { const next = e.altKey && !POINT.includes(cur.t) ? { ...cur, x2: cur.x2 + d[0], y2: cur.y2 + d[1] } : shift(cur, ...d); commit(swap(next), 'Move mark', { join: 'nudge' + cur.id }); e.preventDefault(); e.stopPropagation(); } else if (e.key === 'Delete' || e.key === 'Backspace') { commit(layers().filter(a => a.id !== cur.id), 'Delete mark'); select(null); e.preventDefault(); e.stopPropagation(); }
  });
  function paint(extra = null) { outline(extra); moved(extra ? null : where()); }
  function outline(extra) {
    const w = cv.width, h = cv.height; if (over.width !== w) over.width = w; if (over.height !== h) over.height = h; g.clearRect(0, 0, w, h); const m = map(); if (!m) return; const r = dpr(), two = f => { g.lineWidth = 3 * r; g.strokeStyle = 'rgba(0,0,0,.55)'; f(); g.stroke(); g.lineWidth = 1.5 * r; g.strokeStyle = '#fff'; f(); g.stroke(); };
    if (extra) { const p = toCv(Math.min(extra.x1, extra.x2), Math.min(extra.y1, extra.y2)), q = toCv(Math.max(extra.x1, extra.x2), Math.max(extra.y1, extra.y2)); if (extra.t === 'cover') { g.fillStyle = '#17191e'; g.fillRect(p[0], p[1], q[0] - p[0], q[1] - p[1]); } two(() => { g.beginPath(); g.rect(p[0], p[1], q[0] - p[0], q[1] - p[1]); }); return; }
    const a = !locked() && selected() && find(selected()); if (!a) return; const b = box(a); if (a.t !== 'arrow' && a.t !== 'line') { g.setLineDash([]); { const o = 6 * r; twoTone(g, r, () => g.rect(b[0] - o, b[1] - o, b[2] - b[0] + 2 * o, b[3] - b[1] + 2 * o)); } }
    for (const q of Object.values(handles(a))) grip(g, r, q[0], q[1], POINT.includes(a.t) || a.t === 'arrow' || a.t === 'line');
  }
  // Where the selected mark is, in the canvas's own CSS pixels.
  const where = () => { const a = !locked() && !drag && selected() && find(selected()); if (!a || a.hidden || !map()) return null; const r = dpr(), q = box(a); return q.map((v, i) => v / r + (i < 2 ? -10 : 10)); };
  return { paint, where, get busy() { return !!drag; } };
}
