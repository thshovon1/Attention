// Studio, the screenshot editor: a sidebar of screenshots, the picture on a stage with a tool dock, and an inspector on the right.
// The picture is drawn through a viewport V (README, "Studio viewport"), once per frame. Panels that are not needed at first paint
// (Style, Colours, Text, Layers) and the Combine dialog load on demand and import what they need from here.
import { $, $$, h, icon, keys, menu, dialog, toast, transition, ago, MOD } from './ui.js';
import { cssColor } from './theme.js';
import { initPalette, openPalette } from './palette.js';
import { DB, makeThumb } from './db.js';
import { LOOK } from './look.js';
import { saveBlob } from './save.js';

/* ---------- state ---------- */
// Tools by dock group: id, name, icon, key.
const TOOLS = [
  [['select', 'Select', 'mouse-pointer-2', 'V']],
  [['arrow', 'Arrow', 'move-up-right', 'A'], ['line', 'Line', 'slash', 'L'], ['rect', 'Box', 'square', 'R'], ['ellipse', 'Ellipse', 'circle', 'C'], ['pen', 'Pen', 'pen-line', 'P']],
  [['text', 'Text', 'type', 'T'], ['callout', 'Callout', 'message-square-text', 'O'], ['step', 'Step', 'list-ordered', 'N'], ['emoji', 'Emoji', 'smile', 'E']],
  [['hl', 'Highlight', 'highlighter', 'H'], ['spot', 'Spotlight', 'focus', 'Z'], ['mag', 'Magnify', 'zoom-in', 'M'], ['blur', 'Blur', 'droplet', 'B'], ['pixelate', 'Pixelate', 'grid-3x3', 'X']],
];
export const TOOL = Object.fromEntries(TOOLS.flat().map(([id, name, ic, key]) => [id, { id, name, icon: ic, key }]));
const BOXES = ['rect', 'ellipse', 'hl', 'blur', 'pixelate', 'spot'], SIZED = ['text', 'callout', 'step', 'emoji'], STROKED = ['arrow', 'line', 'rect', 'ellipse', 'pen', 'mag'];
const coloured = t => !['blur', 'pixelate', 'spot', 'emoji'].includes(t);
export const SWATCH = ['#ff3b5c', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#111111', '#ffffff'];
const EMOJI = ['👉', '👆', '👇', '👈', '✅', '❌', '⚠️', '❗', '❓', '💡', '🔥', '⭐', '❤️', '👍', '👎', '👀', '🎉', '🚀', '🐛', '🔒', '⏱️', '💬', '📌', '✨'];
// Panels: id, label, icon. Crop, Colours and Text take over the stage while they are open (MODES).
const TABS = [['style', 'Style', 'sparkles'], ['annotate', 'Annotate', 'pencil'], ['crop', 'Crop', 'crop'], ['colors', 'Colours', 'pipette'], ['text', 'Text', 'scan-text'], ['layers', 'Layers', 'layers']];
const MODE_TABS = ['crop', 'colors', 'text'];

export const S = { frames: [], cur: null, bmp: {}, bgi: {}, tab: 'style', tool: TOOL[localStorage.getItem('studio-tool')] ? localStorage.getItem('studio-tool') : 'arrow',
  sel: null, hist: [], hi: -1, drag: null, guides: [], picked: new Set(), kit: null, urls: {},
  ann: { color: '#ff3b5c', w: 4, fill: false, size: 28, font: 'sans', shadow: false, mag: 2, tbg: '', emoji: '👉' } };
// V.z: CSS pixels per layout unit. (V.x, V.y): the layout point under the stage's top-left corner. mode 'fit' shows the whole picture,
// 'width' fills the width (tall pages scroll), 'free' is wherever you zoomed or panned.
export const V = { mode: 'fit', z: 1, x: 0, y: 0, W: 1, H: 1, id: null };
const cv = $('#cv'), stageEl = $('#stage'), dock = $('#dock'), selbar = $('#selbar'), zoomHud = $('#zoom'), ins = $('#inspector');
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const strip = o => JSON.parse(JSON.stringify(o, (k, v) => k[0] === '_' ? undefined : v)); // a deep copy without the renderer's scratch values
const inMode = () => MODE_TABS.includes(S.tab);
const MODES = {};
const mode = () => inMode() ? MODES[S.tab] : null;
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !/range|checkbox|color|radio/.test(document.activeElement.type);

/* ---------- drawing ---------- */
export function draw() {
  const f = S.cur; if (!f || !S.bmp[f.id]) return;
  const m = mode();
  layoutView(f);
  const b = box(), d = devicePixelRatio || 1;
  const L = LOOK.render(f, cv, S.bmp[f.id], S.bgi[f.id], { full: !!m?.full, view: { w: b.w * d, h: b.h * d, s: V.z * d, ox: -V.x * V.z * d, oy: -V.y * V.z * d } });
  const ctx = cv.getContext('2d'), px = 1 / V.z, acc = cssColor('--acc');
  ctx.save(); ctx.setTransform(L.fs, 0, 0, L.fs, L.ox, L.oy);
  ctx.strokeStyle = cssColor('--canvas-ring'); ctx.lineWidth = px; ctx.strokeRect(-px / 2, -px / 2, L.W + px, L.H + px); // the edge reads on any backdrop
  if (m) m.overlay?.(ctx, L, px, acc); else paintSel(ctx, px, acc);
  if (S.guides.length) {
    ctx.strokeStyle = acc; ctx.lineWidth = px; ctx.beginPath();
    for (const g of S.guides) if (g.x != null) { ctx.moveTo(g.x, -1e5); ctx.lineTo(g.x, 1e5); } else { ctx.moveTo(-1e5, g.y); ctx.lineTo(1e5, g.y); }
    ctx.stroke();
  }
  ctx.restore();
  cv.style.cursor = m ? m.cursor || '' : S.tool === 'select' ? '' : 'crosshair';
  paintZoom(); paintMini(); paintSelbar(); paintEditor();
}
// Pointer moves can arrive several times per frame; draw once per frame instead.
let drawQ = 0;
export const drawSoon = () => { drawQ ||= requestAnimationFrame(() => { drawQ = 0; draw(); }); };
new ResizeObserver(() => { placeHuds(); if (S.cur) drawSoon(); }).observe(stageEl);

function paintSel(ctx, px, acc) {
  const a = S.sel; if (!a?._cb || a.hidden) return;
  const c = a._cb, m = 6 * px, lw = 1.5 * px, hs = 10 * px;
  ctx.strokeStyle = acc; ctx.lineWidth = lw; ctx.setLineDash([3 * lw, 2 * lw]); ctx.strokeRect(c[0] - m, c[1] - m, c[2] - c[0] + 2 * m, c[3] - c[1] + 2 * m); ctx.setLineDash([]);
  if (a.locked || ed) return;
  ctx.fillStyle = '#fff';
  for (const [k, p] of handles(a)) {
    ctx.beginPath();
    if (k === 'tail' || k === 'mid') ctx.arc(p[0], p[1], hs / 2, 0, 7); else ctx.roundRect(p[0] - hs / 2, p[1] - hs / 2, hs, hs, hs * .25);
    ctx.fill(); ctx.stroke();
  }
}

/* ---------- viewport: zoom and pan ---------- */
const GAP = 28, ZMIN = .01, ZMAX = 16;
const box = () => ({ w: Math.max(1, stageEl.clientWidth), h: Math.max(1, stageEl.clientHeight) });
const actual = () => 1 / (devicePixelRatio || 1); // 100%: one picture pixel per screen pixel
function fitZ(mode, W = V.W, H = V.H) {
  const b = box(), zw = (b.w - 2 * GAP) / W;
  return Math.max(ZMIN, Math.min(actual(), mode === 'width' ? zw : Math.min(zw, (b.h - 2 * GAP) / H)));
}
// Keeps the picture reachable: centred along an axis where it fits, otherwise scrollable until its edge meets the stage edge.
function clampView() {
  const b = box(), vw = b.w / V.z, vh = b.h / V.z, g = GAP / V.z;
  V.x = V.W + 2 * g <= vw ? (V.W - vw) / 2 : clamp(V.x, -g, V.W + g - vw);
  V.y = V.H + 2 * g <= vh ? (V.H - vh) / 2 : clamp(V.y, -g, V.H + g - vh);
}
function layoutView(f) {
  const p = LOOK.size(f, S.bmp[f.id], { full: !!mode()?.full });
  if (V.id !== f.id) { // a new picture: tall pages open filling the width, at the top; everything else fits
    V.id = f.id; V.W = p.W; V.H = p.H; V.mode = fitZ('fit') * p.W < (box().w - 2 * GAP) * .45 ? 'width' : 'fit'; V.y = -Infinity;
  }
  V.W = p.W; V.H = p.H;
  if (V.mode !== 'free') V.z = fitZ(V.mode);
  clampView();
}
// Zoom by factor k keeping the picture point under (cx, cy) (client coordinates) still.
function zoomBy(k, cx, cy) {
  if (!S.cur) return; const r = stageEl.getBoundingClientRect(); cx ??= r.left + r.width / 2; cy ??= r.top + r.height / 2;
  const px = V.x + (cx - r.left) / V.z, py = V.y + (cy - r.top) / V.z;
  V.z = clamp(V.z * k, ZMIN, ZMAX); V.x = px - (cx - r.left) / V.z; V.y = py - (cy - r.top) / V.z; V.mode = 'free'; clampView(); drawSoon();
}
// Animated change of view (buttons and keys); the wheel and pinches move directly.
let anim = 0;
function viewTo(to) {
  if (!S.cur) return; cancelAnimationFrame(anim);
  const from = { z: V.z, x: V.x, y: V.y }, was = V.mode, r = stageEl.getBoundingClientRect(), cx = V.x + r.width / 2 / V.z, cy = V.y + r.height / 2 / V.z;
  if (typeof to === 'number') { V.mode = 'free'; V.z = to * actual(); V.x = cx - r.width / 2 / V.z; V.y = cy - r.height / 2 / V.z; }
  else { V.mode = to; V.z = fitZ(to); if (to === 'width' && was !== 'width') V.y = -Infinity; }
  clampView(); const end = { z: V.z, x: V.x, y: V.y }, endMode = V.mode;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { drawSoon(); return; }
  V.mode = 'free'; const t0 = performance.now();
  const step = now => {
    const u = Math.min(1, (now - t0) / 240), e = 1 - (1 - u) ** 3;
    V.z = from.z * (end.z / from.z) ** e; V.x = from.x + (end.x - from.x) * e; V.y = from.y + (end.y - from.y) * e;
    if (u < 1) { draw(); anim = requestAnimationFrame(step); } else { V.mode = endMode; Object.assign(V, end); draw(); }
  };
  anim = requestAnimationFrame(step);
}
// wheel: scroll; with Ctrl/⌘ (and trackpad pinches, which arrive that way): zoom around the pointer
stageEl.addEventListener('wheel', e => {
  if (!S.cur || e.target.closest('.hud')) return; e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box().h : 1;
  if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * unit * .0022), e.clientX, e.clientY);
  else {
    const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY * unit;
    V.x += dx / V.z; V.y += dy / V.z; if (V.mode === 'fit') V.mode = 'free'; clampView(); drawSoon();
  }
}, { passive: false });
// pan: hold Space, or the middle button, or drag an empty part of the picture with the Select tool
let pan = null, space = false;
const panning = e => e.button === 1 || space || (e.button === 0 && !inMode() && S.tool === 'select' && !ed && cv._L && !hitAt(pt(e)) && !handleAt(pt(e)));
stageEl.addEventListener('mousedown', e => {
  if (!S.cur || e.target.closest('.hud, #mini, .ted') || !panning(e)) return;
  e.preventDefault(); e.stopPropagation(); pan = { cx: e.clientX, cy: e.clientY, x: V.x, y: V.y, moved: false }; stageEl.classList.add('panning');
}, true);
addEventListener('mousemove', e => {
  if (!pan) return; pan.moved ||= Math.hypot(e.clientX - pan.cx, e.clientY - pan.cy) > 3;
  V.x = pan.x - (e.clientX - pan.cx) / V.z; V.y = pan.y - (e.clientY - pan.cy) / V.z; if (V.mode === 'fit') V.mode = 'free'; clampView(); drawSoon();
});
addEventListener('mouseup', () => {
  if (!pan) return; const click = !pan.moved; pan = null; stageEl.classList.remove('panning');
  if (click && S.sel && !space) selectMark(null); // a click on an empty part of the picture lets go of the selection
});
addEventListener('keydown', e => {
  if (e.code === 'Space' && !typing() && !e.repeat && S.cur) { e.preventDefault(); space = true; stageEl.classList.add('can-pan'); }
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !S.cur || typing()) return;
  const k = { '0': 'fit', '1': 1, '2': 'width' }[e.key];
  if (k) { e.preventDefault(); viewTo(k); }
  else if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomBy(1.25); }
  else if (e.key === '-') { e.preventDefault(); zoomBy(1 / 1.25); }
});
addEventListener('keyup', e => { if (e.code === 'Space') { space = false; stageEl.classList.remove('can-pan'); } });
addEventListener('blur', () => { space = false; stageEl.classList.remove('can-pan'); });

zoomHud.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'zpct') menu(b, [
    { label: 'Fit the picture', icon: 'maximize', keys: `${MOD} 0`, checked: V.mode === 'fit', run: () => viewTo('fit') },
    { label: 'Fill the width', icon: 'arrow-left-right', keys: `${MOD} 2`, checked: V.mode === 'width', run: () => viewTo('width') },
    'sep', ...[[1, `${MOD} 1`], [2], [4]].map(([z, k]) => ({ label: `${z * 100}%`, keys: k, checked: Math.abs(V.z - z * actual()) < 1e-6, run: () => viewTo(z) })),
  ], { up: true, end: true });
  else ({ out: () => zoomBy(1 / 1.25), in: () => zoomBy(1.25), fit: () => viewTo('fit') })[b.dataset.z]?.();
});
for (const [sel, tip, k] of [['[data-z=out]', 'Zoom out', `${MOD} -`], ['[data-z=in]', 'Zoom in', `${MOD} +`], ['[data-z=fit]', 'Fit the picture', `${MOD} 0`], ['#zpct', 'Zoom']]) Object.assign($(sel, zoomHud).dataset, { tip, keys: k || '' });
function paintZoom() {
  $('#zpct').textContent = Math.round(V.z / actual() * 100) + '%';
  $('[data-z=fit]', zoomHud).setAttribute('aria-pressed', String(V.mode === 'fit'));
}
// The dock sits in the middle of the stage, moved left when the zoom controls need the room; on narrow stages they sit above it.
function placeHuds() {
  if (dock.hidden) return;
  const W = stageEl.clientWidth, dw = dock.offsetWidth, room = W - zoomHud.offsetWidth - 44, x = Math.max(16, Math.min((W - dw) / 2, room - dw));
  dock.style.left = x + 'px'; zoomHud.classList.toggle('up', x + dw > room);
}

// Minimap: the whole picture with the visible part framed, for pictures bigger than the stage. Drag it to move around.
const mini = $('#mini'), miniCv = $('canvas', mini), miniVp = $('i', mini);
let miniKey = '', miniT = 0, M = null;
function paintMini() {
  const b = box(), show = V.W * V.z > b.w + 1 || V.H * V.z > b.h + 1;
  mini.hidden = !show; if (!show) return;
  const s = Math.min(120 / V.W, (b.h - 120) / V.H), w = Math.max(8, Math.round(V.W * s)), h = Math.max(8, Math.round(V.H * s));
  M = { s }; mini.style.width = w + 'px'; mini.style.height = h + 'px';
  const x0 = clamp(V.x, 0, V.W), y0 = clamp(V.y, 0, V.H), x1 = clamp(V.x + b.w / V.z, 0, V.W), y1 = clamp(V.y + b.h / V.z, 0, V.H);
  Object.assign(miniVp.style, { left: x0 * s + 'px', top: y0 * s + 'px', width: Math.max(4, (x1 - x0) * s) + 'px', height: Math.max(4, (y1 - y0) * s) + 'px' });
  // the picture itself is redrawn only when it changes, and not while you drag
  const f = S.cur, key = f.id + '|' + w + 'x' + h + '|' + S.hi + '|' + !!mode()?.full + '|' + JSON.stringify(f.settings).length + '|' + f.annotations.length;
  if (key === miniKey) return; clearTimeout(miniT);
  miniT = setTimeout(() => {
    if (S.drag) { miniKey = ''; return; } miniKey = key; const d = devicePixelRatio || 1;
    LOOK.render(f, miniCv, S.bmp[f.id], S.bgi[f.id], { full: !!mode()?.full, fit: { w: w * d, h: h * d } });
  }, miniKey ? 150 : 0);
}
const miniGo = e => { const r = mini.getBoundingClientRect(), b = box(); V.x = (e.clientX - r.left) / M.s - b.w / V.z / 2; V.y = (e.clientY - r.top) / M.s - b.h / V.z / 2; if (V.mode === 'fit') V.mode = 'free'; clampView(); drawSoon(); };
mini.addEventListener('pointerdown', e => { if (!M) return; e.preventDefault(); mini.setPointerCapture(e.pointerId); miniGo(e); mini.onpointermove = miniGo; });
mini.addEventListener('pointerup', () => { mini.onpointermove = null; });

/* ---------- marks: coordinates, handles, hit testing, snapping ---------- */
export const pt = e => { const r = cv.getBoundingClientRect(); return { x: V.x + (e.clientX - r.left) / V.z, y: V.y + (e.clientY - r.top) / V.z }; }; // client → layout
export const toImg = p => { const L = cv._L; return { x: (p.x - L.ix) / L.k + L.cr.x, y: (p.y - L.iy) / L.k + L.cr.y }; }; // layout → picture pixels
export const toLay = (x, y) => { const L = cv._L; return [L.ix + (x - L.cr.x) * L.k, L.iy + (y - L.cr.y) * L.k]; };
// Grab points: corners for boxes, ends and a bend point for lines, the rim of the magnifier, the tail of a callout, a corner to size text.
function handles(a) {
  if (!a?._cb) return [];
  if (a._h?.p1) return [['p1', a._h.p1], ['p2', a._h.p2], ['mid', a._h.mid]];
  if (a.t === 'mag') return [['edge', a._h.edge]];
  const [x1, y1, x2, y2] = a._cb;
  if (BOXES.includes(a.t)) return [['nw', [x1, y1]], ['ne', [x2, y1]], ['sw', [x1, y2]], ['se', [x2, y2]]];
  if (a.t === 'callout') return [['tail', a._h.tail], ['se', [x2, y2]]];
  if (a.t === 'text' || a.t === 'emoji') return [['se', [x2, y2]]];
  return [];
}
const hitAt = p => { const m = 8 / V.z; return [...S.cur.annotations].reverse().find(a => a._cb && !a.hidden && !a.locked && p.x >= a._cb[0] - m && p.x <= a._cb[2] + m && p.y >= a._cb[1] - m && p.y <= a._cb[3] + m); };
const handleAt = p => { if (!S.sel || S.sel.locked) return null; const r = 12 / V.z; return handles(S.sel).find(([, q]) => Math.abs(p.x - q[0]) <= r && Math.abs(p.y - q[1]) <= r); };
const geo = a => strip({ x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2, cx: a.cx, cy: a.cy, tx: a.tx, ty: a.ty, pts: a.pts });
function shift(a, g, dx, dy) { // moves mark a to its geometry g plus (dx, dy) picture pixels
  a.x1 = g.x1 + dx; a.x2 = g.x2 + dx; a.y1 = g.y1 + dy; a.y2 = g.y2 + dy;
  if (g.cx != null) { a.cx = g.cx + dx; a.cy = g.cy + dy; }
  if (g.tx != null) { a.tx = g.tx + dx; a.ty = g.ty + dy; }
  if (g.pts) a.pts = g.pts.map(q => [q[0] + dx, q[1] + dy]);
}
// Shift: lines turn in 45° steps, boxes become squares.
function constrain(t, q, from) {
  const dx = q.x - from.x, dy = q.y - from.y;
  if (t === 'line' || t === 'arrow') { const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4, r = Math.hypot(dx, dy); return { x: from.x + Math.cos(ang) * r, y: from.y + Math.sin(ang) * r }; }
  const s = Math.max(Math.abs(dx), Math.abs(dy)); return { x: from.x + Math.sign(dx || 1) * s, y: from.y + Math.sign(dy || 1) * s };
}
// Snapping: edges and centres of the picture and of the other marks, within 6 CSS pixels. Snapped lines are drawn as guides.
function targets(except) {
  const L = cv._L, xs = [L.ix, L.ix + L.iw / 2, L.ix + L.iw], ys = [L.iy, L.iy + L.ih / 2, L.iy + L.ih];
  for (const a of S.cur.annotations) if (a !== except && a._cb && !a.hidden) { const [x1, y1, x2, y2] = a._cb; xs.push(x1, (x1 + x2) / 2, x2); ys.push(y1, (y1 + y2) / 2, y2); }
  return { xs, ys };
}
function near(vals, tgts) {
  let best = null; const lim = 6 / V.z;
  for (const v of vals) for (const t of tgts) { const d = t - v; if (Math.abs(d) <= lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t }; }
  return best;
}
function snap(a, xs, ys) { // → [dx, dy] that lines one of xs / ys up with a target
  const T = targets(a), gx = xs.length ? near(xs, T.xs) : null, gy = ys.length ? near(ys, T.ys) : null;
  S.guides = [gx && { x: gx.at }, gy && { y: gy.at }].filter(Boolean);
  return [gx?.d || 0, gy?.d || 0];
}

/* ---------- pointer: drawing, moving, resizing ---------- */
cv.addEventListener('mousedown', e => {
  const f = S.cur; if (!f || !cv._L || e.button !== 0) return;
  if (ed) { finishEdit(true); return; }
  const p = pt(e);
  if (inMode()) { mode()?.down?.(e, p); return; }
  const hd = handleAt(p);
  if (hd) { S.drag = { handle: hd[0], a: S.sel, cb0: [...S.sel._cb], g0: geo(S.sel), size0: S.sel.size }; return; }
  const T = S.tool, i = toImg(p), A = S.ann, hit = hitAt(p);
  if (T === 'select' || ((T === 'text' || T === 'callout') && hit?.t === T)) {
    let a = hit; if (!a) return selectMark(null);
    if (T !== 'select') return editText(a);
    if (e.altKey) { a = { ...strip(a), id: uid() }; f.annotations.push(a); draw(); } // Alt-drag leaves the original where it was
    selectMark(a); S.drag = { move: true, a, p0: p, cb0: [...hit._cb], g0: geo(a), moved: e.altKey };
    return;
  }
  const base = { id: uid(), t: T, x1: i.x, y1: i.y, x2: i.x, y2: i.y, color: A.color, w: A.w, fill: A.fill, shadow: A.shadow };
  if (T === 'text') return editText(add({ ...base, text: '', size: A.size, font: A.font, bg: A.tbg }), true);
  if (T === 'step') { selectMark(add({ ...base, n: f.annotations.filter(a => a.t === 'step').length + 1, size: A.size })); commit(); return; }
  if (T === 'emoji') { selectMark(add({ ...base, e: A.emoji, size: Math.round(A.size * 1.7) })); commit(); return; }
  if (T === 'callout') { S.drag = { draw: add({ ...base, tx: i.x, ty: i.y, text: '', size: A.size, font: A.font }), callout: true, p0: p }; return; }
  if (T === 'mag') base.mag = A.mag;
  if (T === 'pen') base.pts = [[i.x, i.y]];
  S.drag = { draw: add(base), p0: p, raw: { ...i } };
});
const add = a => { S.cur.annotations.push(a); return a; };
cv.addEventListener('dblclick', e => {
  if (inMode() || !cv._L) return;
  const a = hitAt(pt(e)); if (a?.t === 'text' || a?.t === 'callout') editText(a);
});
addEventListener('mousemove', e => {
  if (!S.cur || !cv._L || pan) return;
  const p = pt(e);
  if (inMode()) { mode()?.move?.(e, p); return; }
  const d = S.drag; if (!d) return;
  const L = cv._L, a = d.draw || d.a;
  let i = toImg(p);
  if (d.draw) {
    if (a.pts) a.pts.push([i.x, i.y]);
    else if (d.callout) { a.x1 = a.x2 = i.x; a.y1 = a.y2 = i.y; } // the tail stays on what you pressed; the bubble follows the pointer
    else {
      if (e.shiftKey) i = constrain(a.t, i, { x: a.x1, y: a.y1 });
      a.x2 = i.x; a.y2 = i.y;
      if (a.t === 'hl' && !e.altKey) snapToText(a, { x1: a.x1, y1: a.y1, x2: i.x, y2: i.y });
    }
  } else if (d.move) {
    let rx = p.x - d.p0.x, ry = p.y - d.p0.y; const c = d.cb0;
    if (e.shiftKey) { if (Math.abs(rx) > Math.abs(ry)) ry = 0; else rx = 0; }
    const [sx, sy] = snap(a, e.shiftKey && !rx ? [] : [c[0] + rx, (c[0] + c[2]) / 2 + rx, c[2] + rx], e.shiftKey && !ry ? [] : [c[1] + ry, (c[1] + c[3]) / 2 + ry, c[3] + ry]);
    shift(a, d.g0, (rx + sx) / L.k, (ry + sy) / L.k); d.moved = true;
  } else if (d.handle) {
    const hk = d.handle; d.moved = true;
    const [sx, sy] = hk === 'mid' ? [0, 0] : snap(a, [p.x], [p.y]); i = toImg({ x: p.x + sx, y: p.y + sy });
    if (hk === 'p1' || hk === 'p2') {
      const o = hk === 'p1' ? { x: a.x2, y: a.y2 } : { x: a.x1, y: a.y1 }; if (e.shiftKey) i = constrain(a.t, i, o);
      a[hk === 'p1' ? 'x1' : 'x2'] = i.x; a[hk === 'p1' ? 'y1' : 'y2'] = i.y;
    } else if (hk === 'edge') { a.x2 = i.x; a.y2 = i.y; }
    else if (hk === 'mid') { a.cx = 2 * i.x - (a.x1 + a.x2) / 2; a.cy = 2 * i.y - (a.y1 + a.y2) / 2; } // the curve passes through the point you drag
    else if (hk === 'tail') { a.tx = i.x; a.ty = i.y; }
    else if (SIZED.includes(a.t)) { // the corner scales the text or emoji
      const c = d.cb0, top = a.t === 'emoji' ? (c[1] + c[3]) / 2 : c[1];
      a.size = clamp(Math.round(d.size0 * Math.max(4 / V.z, p.y - top) / ((c[3] - top) || 1)), 8, 600);
    } else { // a corner moves only its own two edges
      const kx = (hk[1] === 'w') === (a.x1 <= a.x2) ? 'x1' : 'x2', ky = (hk[0] === 'n') === (a.y1 <= a.y2) ? 'y1' : 'y2';
      if (e.shiftKey) i = constrain(a.t, i, { x: a[kx === 'x1' ? 'x2' : 'x1'], y: a[ky === 'y1' ? 'y2' : 'y1'] });
      a[kx] = i.x; a[ky] = i.y;
    }
  }
  drawSoon();
});
addEventListener('mouseup', e => {
  if (!S.cur || !cv._L) return;
  if (inMode()) { mode()?.up?.(e, pt(e)); return; }
  const d = S.drag; if (!d) return; S.drag = null; S.guides = [];
  if (d.draw) {
    const a = d.draw, L = cv._L;
    if (d.callout) { // no drag: the bubble goes up and to the right of what you clicked
      if (Math.hypot(pt(e).x - d.p0.x, pt(e).y - d.p0.y) * V.z < 4) { a.x1 = a.x2 = a.tx + 28 / V.z / L.k; a.y1 = a.y2 = a.ty - 84 / V.z / L.k; }
      editText(a, true); return;
    }
    if (!a.pts && Math.hypot(a.x2 - a.x1, a.y2 - a.y1) * L.k * V.z < 4) S.cur.annotations = S.cur.annotations.filter(x => x !== a);
    else { commit(); if (a.t !== 'pen') selectMark(a); }
  } else if (d.moved) commit();
  draw();
});
// A highlight drawn over text covers the lines exactly: their full height, the part of them you dragged across.
function snapToText(a, r) {
  const x1 = Math.min(r.x1, r.x2), x2 = Math.max(r.x1, r.x2), y1 = Math.min(r.y1, r.y2), y2 = Math.max(r.y1, r.y2);
  const on = (S.cur.text || []).filter(t => t.w && t.y <= y2 && t.y + t.h >= y1 && t.x <= x2 && t.x + t.w >= x1);
  if (!on.length) return;
  const pad = 2 * (S.cur.dpr || 1), lx = Math.min(...on.map(t => t.x)), rx = Math.max(...on.map(t => t.x + t.w));
  Object.assign(a, { x1: clamp(x1, lx, rx) - pad, x2: clamp(x2, lx, rx) + pad, y1: Math.min(...on.map(t => t.y)) - pad, y2: Math.max(...on.map(t => t.y + t.h)) + pad });
}
export function selectMark(a) {
  S.sel = a;
  if (a && S.tab !== 'annotate' && S.tab !== 'layers') showTab('annotate'); else buildPanel();
  draw();
}

/* ---------- typing text and callouts on the picture ---------- */
// The mark itself shows the text as you type (exactly as it will be exported); the field over it only takes the keys and the caret.
let ed = null;
function editText(a, isNew = false) {
  const ta = h('textarea', { class: 'ted', value: a.text || '', spellcheck: false, 'aria-label': a.t === 'callout' ? 'Callout text' : 'Text' });
  ed = { a, ta, old: a.text || '', isNew };
  ta.oninput = () => { a.text = ta.value; draw(); };
  ta.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finishEdit(false); }
  };
  ta.onblur = () => finishEdit(true);
  stageEl.append(ta); S.sel = a; buildPanel(); draw(); ta.focus(); ta.select();
}
function finishEdit(keep) {
  if (!ed) return; const { a, ta, old, isNew } = ed; ed = null; ta.remove();
  if (!keep) a.text = old;
  if (!a.text.trim()) { S.cur.annotations = S.cur.annotations.filter(x => x !== a); S.sel = null; if (!isNew) commit(); }
  else if (isNew || a.text !== old) commit();
  buildPanel(); draw();
}
function paintEditor() {
  const t = ed?.a._t; if (!t) return;
  const a = ed.a, fz = t.fz * V.z, w = (a._cb[2] - a._cb[0]) * V.z, lines = a.text.split('\n').length;
  Object.assign(ed.ta.style, { transform: `translate(${(t.x - V.x) * V.z}px, ${(t.y - V.y) * V.z}px)`, width: Math.max(fz * 2, w) + fz + 'px', height: lines * t.lh * V.z + 'px',
    font: `${a.t === 'text' ? 700 : 600} ${fz}px/${t.lh * V.z}px ${LOOK.FONTS[a.font] || LOOK.FONTS.sans}`, caretColor: a.t === 'text' ? a.color : '#888' });
}

/* ---------- floating toolbar for the selected mark ---------- */
const ib = (name, label, props = {}) => h('button', { class: 'btn ghost icon sm', 'aria-label': label, ...props, dataset: { tip: label, ...props.dataset } }, icon(name));
const vr = () => h('span', { class: 'vr' });
let barFor = null;
function editSel(fn) { const a = S.sel; if (!a) return; fn(a); commit(); buildPanel(); draw(); }
export function dupSel() {
  const a = S.sel; if (!a) return; const d = 16 / (cv._L.k * V.z); // 16 screen px down and right
  const b = { ...strip(a), id: uid() }; shift(b, geo(a), d, d); add(b); S.sel = b; commit(); buildPanel(); draw();
}
export function orderSel(front) { editSel(a => { const list = S.cur.annotations.filter(x => x !== a); front ? list.push(a) : list.unshift(a); S.cur.annotations = list; }); }
export function delSel() { if (!S.sel) return; S.cur.annotations = S.cur.annotations.filter(a => a !== S.sel); S.sel = null; commit(); buildPanel(); draw(); }
const dots = (pick, cur) => h('div', { class: 'dots' }, SWATCH.map(c => h('button', { class: 'dot', style: `--c:${c}`, 'aria-label': `Colour ${c}`, 'aria-pressed': String(c === cur), dataset: { c }, onclick: () => pick(c) })),
  h('label', { class: 'dot any', dataset: { tip: 'Any colour' } }, h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : SWATCH[0], 'aria-label': 'Any colour', oninput: e => pick(e.target.value, true), onchange: commit })));
function buildSelbar(a) {
  const t = a.t, recolour = (c, live) => { a.color = S.ann.color = c; if (live) draw(); else editSel(() => { }); };
  selbar.replaceChildren(
    coloured(t) && [dots(recolour, a.color), vr()],
    SIZED.includes(t) ? [ib('a-arrow-down', 'Smaller', { dataset: { s: -1 } }), ib('a-arrow-up', 'Bigger', { dataset: { s: 1 } })]
      : (STROKED.includes(t) || t === 'blur' || t === 'pixelate') && [['2', 'Thin'], ['4', 'Medium'], ['8', 'Thick']].map(([w, label]) => h('button', { class: 'btn ghost icon sm wbtn', 'aria-label': label, dataset: { w, tip: label } }, h('i', { style: `--w:${w / 2 + .5}px` }))),
    (t === 'rect' || t === 'ellipse') && ib('paint-bucket', 'Fill', { dataset: { a: 'fill' } }),
    vr(), ib('copy-plus', 'Duplicate', { dataset: { a: 'dup', keys: `${MOD} D` } }), ib('bring-to-front', 'Bring to front', { dataset: { a: 'front', keys: `${MOD} ]` } }),
    ib('send-to-back', 'Send to back', { dataset: { a: 'back', keys: `${MOD} [` } }), ib('trash-2', 'Delete', { class: 'btn ghost icon sm danger', dataset: { a: 'del', keys: 'Del' } }));
}
selbar.addEventListener('mousedown', e => e.stopPropagation()); // clicks here never reach the canvas
selbar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.dataset.c) return; const d = b.dataset;
  if (d.w) editSel(a => { a.w = S.ann.w = +d.w; });
  else if (d.s) editSel(a => { a.size = clamp(Math.round((a.size || 28) * (+d.s > 0 ? 1.2 : 1 / 1.2)), 8, 600); });
  else ({ fill: () => editSel(a => { a.fill = !a.fill; }), dup: dupSel, front: () => orderSel(true), back: () => orderSel(false), del: delSel })[d.a]?.();
});
function paintSelbar() {
  const a = S.sel, show = !!(a?._cb && !a.hidden && !inMode() && !S.drag && !pan && !ed);
  if (!show) { selbar.hidden = true; barFor = null; return; }
  if (barFor !== a) { barFor = a; buildSelbar(a); }
  selbar.hidden = false;
  for (const b of $$('[data-c]', selbar)) b.setAttribute('aria-pressed', String(b.dataset.c.toLowerCase() === String(a.color).toLowerCase()));
  for (const b of $$('[data-w]', selbar)) b.setAttribute('aria-pressed', String(+b.dataset.w === +a.w));
  $('[data-a=fill]', selbar)?.setAttribute('aria-pressed', String(!!a.fill));
  // above the mark, or below it when there's no room; always inside the stage
  const st = box(), w = selbar.offsetWidth, h = selbar.offsetHeight, c = a._cb, gap = 14, sx = v => (v - V.x) * V.z, sy = v => (v - V.y) * V.z;
  let top = sy(c[1]) - h - gap; if (top < 8) top = sy(c[3]) + gap; if (top + h > st.h - 64) top = clamp(sy(c[1]) + 8, 8, st.h - h - 64);
  selbar.style.transform = `translate(${Math.round(clamp((sx(c[0]) + sx(c[2])) / 2 - w / 2, 8, st.w - w - 8))}px, ${Math.round(top)}px)`;
}

/* ---------- the tool dock ---------- */
export function setTool(id) {
  S.tool = id; localStorage.setItem('studio-tool', id); finishEdit(true);
  if (id !== 'select') S.sel = null;
  if (inMode() || (id !== 'select' && S.tab !== 'annotate' && S.tab !== 'layers')) return showTab('annotate');
  paintDock(); buildPanel(); draw();
}
function buildDock() {
  const pop = (b, ...kids) => { // a small floating panel above a dock button
    b.style.anchorName ||= '--' + uid();
    const p = h('div', { class: 'pop glass', popover: 'auto', style: `position-anchor:${b.style.anchorName}` }, ...kids);
    p.addEventListener('toggle', e => { b.setAttribute('aria-expanded', String(e.newState === 'open')); if (e.newState === 'closed') setTimeout(() => p.remove(), 250); });
    document.body.append(p); p.showPopover(); return p;
  };
  const colourBtn = h('button', { class: 'btn ghost icon quick', id: 'qcolour', 'aria-label': 'Colour', dataset: { tip: 'Colour' }, 'aria-haspopup': 'true',
    onclick: e => { const p = pop(e.currentTarget, dots((c, live) => { quick('color', c, live); if (!live) p.hidePopover(); }, S.ann.color)); } }, h('i', { class: 'cdot' }));
  const strokeBtn = h('button', { class: 'btn ghost icon quick', id: 'qstroke', 'aria-label': 'Stroke', dataset: { tip: 'Stroke' }, 'aria-haspopup': 'true',
    onclick: e => { const p = pop(e.currentTarget, h('div', { class: 'seg' }, [[2, 'Thin'], [4, 'Medium'], [8, 'Thick'], [14, 'Heavy']].map(([w, label]) => h('button', { 'aria-pressed': String(S.ann.w === w), 'aria-label': label, dataset: { tip: label }, onclick: () => { quick('w', w); p.hidePopover(); } }, h('i', { class: 'wline', style: `--w:${w / 2 + .5}px` }))))); } }, h('i', { class: 'wline' }));
  dock.replaceChildren(...TOOLS.flatMap((g, n) => [n ? vr() : null, ...g.map(([id, name, ic, key]) => h('button', { class: 'btn ghost icon', 'aria-label': name, dataset: { tool: id, tip: name, keys: key },
    onclick: () => { if (id === 'emoji' && S.tool === 'emoji') { const p = pop($('[data-tool=emoji]', dock), emojiGrid(e => { p.hidePopover(); })); } setTool(id); } },
    id === 'emoji' ? h('span', { class: 'emo' }) : icon(ic)))]), vr(), colourBtn, strokeBtn);
  paintDock();
}
// The dock's colour and stroke change new marks, and the selected mark too.
function quick(k, v, live) { S.ann[k] = v; if (S.sel && k in S.sel) { S.sel[k] = v; if (!live) commit(); } paintDock(); if (!live) buildPanel(); drawSoon(); }
function paintDock() {
  for (const b of $$('[data-tool]', dock)) b.setAttribute('aria-pressed', String(b.dataset.tool === S.tool && !inMode()));
  $('.emo', dock).textContent = S.ann.emoji;
  dock.style.setProperty('--c', S.ann.color); dock.style.setProperty('--w', S.ann.w / 2 + .5 + 'px');
}
const emojiGrid = done => h('div', { class: 'emojis' }, EMOJI.map(e => h('button', { 'aria-label': e, 'aria-pressed': String(S.ann.emoji === e), onclick: () => {
  S.ann.emoji = e; if (S.sel?.t === 'emoji') { S.sel.e = e; commit(); } paintDock(); buildPanel(); drawSoon(); done?.();
} }, e)));

/* ---------- history and saving ---------- */
const snapshot = () => JSON.stringify(strip({ s: S.cur.settings, a: S.cur.annotations }));
function pushHist() {
  const s = snapshot(); if (S.hist[S.hi] === s) return;
  S.hist = S.hist.slice(0, S.hi + 1); S.hist.push(s); if (S.hist.length > 80) S.hist.shift(); S.hi = S.hist.length - 1; syncUndo();
}
function restore(i) {
  if (i < 0 || i >= S.hist.length) return;
  S.hi = i; const o = JSON.parse(S.hist[i]); S.cur.settings = o.s; S.cur.annotations = o.a; S.sel = null; save(); syncUndo(); buildPanel(); draw();
}
const syncUndo = () => { $('#undo').disabled = !S.cur || S.hi <= 0; $('#redo').disabled = !S.cur || S.hi >= S.hist.length - 1; };
let saveT;
export function save() { clearTimeout(saveT); const f = S.cur; if (f) saveT = setTimeout(() => DB.put(f), 400); }
export const commit = () => { pushHist(); save(); };
// Every screenshot starts exactly as captured: no padding, frame, shadow or backdrop until you add them.
export async function ensure(f) {
  f.settings = LOOK.norm(f.settings); f.annotations ||= [];
  if (!S.bmp[f.id]) S.bmp[f.id] = await createImageBitmap(f.src);
  if (f.bgImg && !S.bgi[f.id]) S.bgi[f.id] = await createImageBitmap(await (await fetch(f.bgImg)).blob()).catch(() => null);
}
export async function select(f) {
  finishEdit(true);
  if (S.cur) { clearTimeout(saveT); await DB.put(S.cur); }
  S.cur = f || null; S.sel = null; S.drag = null;
  if (f) { await ensure(f); S.hist = [snapshot()]; S.hi = 0; }
  renderAll();
  if (f) (window.requestIdleCallback || setTimeout)(() => smartName(f));
}
function renderAll() {
  const none = !S.cur;
  document.body.classList.toggle('none', none); cv.hidden = none; dock.hidden = zoomHud.hidden = none; $('#empty').hidden = !none;
  if (none) { mini.hidden = selbar.hidden = true; paintEmpty(); }
  paintTop(); buildSide(); buildPanel(); paintRail(); paintDock(); syncUndo(); placeHuds(); draw();
}

/* ---------- inspector ---------- */
const rail = $('#rail');
rail.append(...TABS.map(([k, label, ic]) => h('button', { role: 'tab', 'aria-label': label, dataset: { tab: k, tip: label }, onclick: () => showTab(k), onpointerenter: () => need(k) }, icon(ic))));
const paintRail = () => { for (const b of rail.children) b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)); };
export function showTab(k) {
  if (k === S.tab) return;
  finishEdit(true);
  transition(() => { S.tab = k; if (MODE_TABS.includes(k)) S.sel = null; paintRail(); paintDock(); buildPanel(); draw(); });
}
const PANELS = { annotate: annotatePanel, crop: cropPanel };
const LAZY = { style: () => import('./studio-style.js'), colors: () => import('./studio-colours.js'), text: () => import('./studio-text.js'), layers: () => import('./studio-layers.js') };
async function need(k) { if (!PANELS[k] && LAZY[k]) { const m = await LAZY[k](); PANELS[k] = m.panel; if (m.mode) MODES[k] = m.mode; } }
export function buildPanel() {
  const k = S.tab;
  if (!S.cur) return ins.replaceChildren();
  if (!PANELS[k]) { ins.replaceChildren(head(TABS.find(t => t[0] === k)[1])); need(k).then(() => { if (S.tab === k) { buildPanel(); draw(); } }); return; }
  const top = ins.scrollTop; ins.replaceChildren(...PANELS[k]().flat().filter(Boolean)); ins.scrollTop = top;
}
// Controls. `set` changes the picture as you drag or type; the finished change goes into the undo history.
export const head = (title, text) => h('header', {}, h('h2', {}, title), text && h('p', {}, text));
export const sec = (label, ...kids) => h('section', { class: 'sec' }, label && h('span', { class: 'eyebrow' }, label), ...kids);
export function change(fn) { fn(); commit(); buildPanel(); draw(); }
export function slider(label, get, set, min, max, unit = 'px', step = 1) {
  const v = get(), r = h('input', { type: 'range', min, max, step, value: v, 'aria-label': label }), n = h('input', { class: 'field num tnum', type: 'number', min, max: max * 4, step, value: v, 'aria-label': label });
  const apply = (x, cap) => { x = clamp(+x || 0, min, cap); set(x); r.value = n.value = x; r.style.setProperty('--p', (r.value - min) / (max - min) * 100 + '%'); drawSoon(); };
  r.oninput = () => apply(r.value, max); n.oninput = () => apply(n.value, max * 4); r.onchange = n.onchange = commit; // typed numbers may go past the slider
  return h('div', { class: 'ctl' }, h('label', {}, h('span', {}, label), h('span', { class: 'val' }, n, unit)), r);
}
export const tog = (label, get, set, hint) => h('label', { class: 'row' }, h('span', { class: 'grow' }, label, hint && h('small', {}, hint)),
  h('span', { class: 'toggle' }, h('input', { type: 'checkbox', checked: !!get(), onchange: e => change(() => set(e.target.checked)) }), h('i')));
export const seg = (opts, get, set, cls = '') => h('div', { class: 'seg block ' + cls, role: 'group' },
  opts.map(([v, label, ic]) => h('button', { 'aria-pressed': String(get() === v), 'aria-label': ic && !label ? v : null, onclick: () => change(() => set(v)) }, ic && icon(ic, 'i sm'), label)));
export function colour(label, get, set) {
  const i = h('input', { type: 'color', value: get(), 'aria-label': label, oninput: () => { set(i.value); drawSoon(); }, onchange: commit });
  return h('label', { class: 'row' }, h('span', { class: 'grow' }, label), i);
}

const TIPS = { select: 'Click a mark to change it, drag it to move it. Hold Alt to drag a copy; arrow keys nudge.', arrow: 'Drag to draw. Drag the middle handle to curve it; Shift keeps 45° steps.',
  line: 'Drag to draw. Drag the middle handle to curve it; Shift keeps 45° steps.', rect: 'Drag to draw. Shift makes a square.', ellipse: 'Drag to draw. Shift makes a circle.', pen: 'Draw freehand.',
  text: 'Click to type. Enter finishes; Shift Enter starts a new line.', callout: 'Press on what to point at, then drag to where the bubble goes.', step: 'Click to number the steps in order.',
  emoji: 'Click to stamp it. Pick another below.', hl: 'Drag across text. Over the page’s text it covers whole lines; Alt draws freely.', spot: 'Drag over what matters; the rest is dimmed.',
  mag: 'Drag from the centre outwards.', blur: 'Drag over anything private.', pixelate: 'Drag over anything private. Exports keep the same blocks.' };
function annotatePanel() {
  const a = S.sel, T = a ? a.t : S.tool, A = S.ann, cur = k => a?.[k] ?? A[k], both = (k, v) => { A[k] = v; if (a) a[k] = v; };
  const n = a ? [head(markLabel(a), 'Selected mark')] : [head(T === 'select' ? 'Annotate' : TOOL[T].name, TIPS[T])];
  if (!a && T === 'select') {
    n.push(sec('Tools', h('p', { class: 'muted' }, 'Pick a tool in the dock below the picture, or press its key.')));
    if (S.cur.annotations.length) n.push(sec('Marks', h('button', { class: 'btn block', onclick: () => change(() => { S.cur.annotations = []; S.sel = null; }) }, icon('trash-2'), 'Clear all marks')));
    return n;
  }
  if (coloured(T)) n.push(sec('Colour', dots((c, live) => { both('color', c); paintDock(); if (live) drawSoon(); else change(() => { }); }, cur('color'))));
  const props = [];
  if (STROKED.includes(T)) props.push(slider('Stroke', () => cur('w'), v => both('w', v), 1, 24));
  if (T === 'blur' || T === 'pixelate') props.push(slider('Strength', () => cur('w'), v => both('w', v), 1, 24, ''));
  if (SIZED.includes(T)) props.push(slider('Size', () => a ? a.size : A.size, v => { if (a) a.size = v; else A.size = v; }, 8, 200));
  if (T === 'mag') props.push(slider('Magnify', () => cur('mag'), v => both('mag', v), 1, 10, '×', .5));
  if (T === 'spot') props.push(slider('Dim', () => a?.dim ?? 55, v => S.cur.annotations.forEach(x => { if (x.t === 'spot') x.dim = v; }), 10, 90, '%'));
  if (T === 'text' || T === 'callout') props.push(seg([['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono'], ['round', 'Round'], ['hand', 'Hand']], () => cur('font') || 'sans', v => both('font', v)));
  if (T === 'text') props.push(tog('Dark background', () => a ? a.bg : A.tbg, v => { const x = v ? 'rgba(15,16,20,.78)' : ''; A.tbg = x; if (a) a.bg = x; }));
  if (T === 'rect' || T === 'ellipse') props.push(tog('Fill', () => cur('fill'), v => both('fill', v)));
  if (!['hl', 'blur', 'pixelate', 'spot'].includes(T)) props.push(tog('Shadow', () => cur('shadow'), v => both('shadow', v)));
  if (props.length) n.push(sec('Style', ...props));
  if (T === 'emoji') n.push(sec('Emoji', emojiGrid()));
  if (a) n.push(sec('', h('div', { class: 'acts' }, a.cx != null && h('button', { class: 'btn', onclick: () => editSel(x => { delete x.cx; delete x.cy; }) }, 'Straighten'),
    h('button', { class: 'btn', onclick: dupSel }, icon('copy-plus'), 'Duplicate'), h('button', { class: 'btn danger', onclick: delSel }, icon('trash-2'), 'Delete'))));
  return n;
}
export const markLabel = a => a.t === 'text' || a.t === 'callout' ? `“${String(a.text).split('\n')[0].slice(0, 28)}”` : a.t === 'step' ? `Step ${a.n}` : a.t === 'emoji' ? `${a.e} Emoji` : TOOL[a.t]?.name || 'Mark';

// Crop: drag over the picture to keep that part; the stage shows the whole picture while the panel is open.
const RATIOS = [['free', 'Free'], ['16:9', '16:9'], ['4:3', '4:3'], ['1:1', '1:1'], ['9:16', '9:16']];
let cropRatio = 'free';
function cropPanel() {
  const c = S.cur.settings.crop;
  return [head('Crop', 'Drag over the picture to choose the part to keep.'),
    sec('Shape', h('div', { class: 'seg block' }, RATIOS.map(([v, label]) => h('button', { 'aria-pressed': String(cropRatio === v), onclick: () => { cropRatio = v; buildPanel(); } }, label)))),
    sec('Size', h('p', { class: 'tnum' }, c ? `${Math.round(c.w)} × ${Math.round(c.h)} px of ${S.cur.w} × ${S.cur.h}` : `Not cropped · ${S.cur.w} × ${S.cur.h} px`),
      h('button', { class: 'btn block', disabled: !c, onclick: () => change(() => { S.cur.settings.crop = null; }) }, icon('rotate-ccw'), 'Reset crop'))];
}
MODES.crop = {
  full: true, cursor: 'crosshair',
  down(e, p) { this.d = { a: p, b: p }; },
  move(e, p) {
    if (!this.d) return; const a = this.d.a, r = cropRatio === 'free' ? 0 : eval2(cropRatio);
    this.d.b = r ? { x: p.x, y: a.y + Math.sign(p.y - a.y || 1) * Math.abs(p.x - a.x) / r } : p; drawSoon();
  },
  up() {
    const d = this.d; if (!d) return; this.d = null;
    const a = toImg(d.a), b = toImg(d.b), c = cv._L.cr;
    const x1 = Math.max(c.x, Math.min(a.x, b.x)), y1 = Math.max(c.y, Math.min(a.y, b.y)), x2 = Math.min(c.x + c.w, Math.max(a.x, b.x)), y2 = Math.min(c.y + c.h, Math.max(a.y, b.y));
    if (x2 - x1 > 10 && y2 - y1 > 10) change(() => { S.cur.settings.crop = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }; }); else draw();
  },
  overlay(ctx, L, px) { // everything outside the kept part is shaded
    const c = S.cur.settings.crop, r = this.d ? [this.d.a.x, this.d.a.y, this.d.b.x, this.d.b.y] : c && [...toLay(c.x, c.y), ...toLay(c.x + c.w, c.y + c.h)];
    if (!r) return;
    const x = Math.min(r[0], r[2]), y = Math.min(r[1], r[3]), w = Math.abs(r[2] - r[0]), hh = Math.abs(r[3] - r[1]);
    ctx.fillStyle = 'rgba(8,10,14,.55)'; ctx.beginPath(); ctx.rect(0, 0, L.W, L.H); ctx.rect(x, y, w, hh); ctx.fill('evenodd');
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * px; ctx.strokeRect(x, y, w, hh);
  },
};
const eval2 = r => { const [a, b] = r.split(':'); return a / b; };

/* ---------- looks: presets, my style, every screenshot ---------- */
export function applyPreset(id) {
  const st = S.cur.settings; S.cur.settings = { ...LOOK.preset(id), crop: st.crop, mockTitle: st.mockTitle, brand: st.brand }; commit(); buildPanel(); draw();
}
// My style: a look you saved (backdrop, layout, frame, watermark). Only applied when you ask: captures stay plain.
const KIT = ['pad', 'link', 'ratio', 'size', 'radius', 'bdRadius', 'shadow', 'shadowKind', 'shadowColor', 'border', 'borderColor', 'mockup', 'bg', 'brand'];
chrome.storage.local.get('brandKit').then(o => { S.kit = o.brandKit || null; });
export async function saveMine() {
  const st = S.cur.settings, kit = { settings: strip(Object.fromEntries(KIT.map(k => [k, st[k]]))), bgImg: st.bg.type === 'image' ? S.cur.bgImg || null : null };
  try { await chrome.storage.local.set({ brandKit: kit }); S.kit = kit; toast('Saved as my style', { tone: 'ok' }); buildPanel(); }
  catch { toast('Couldn’t save this style. Try a smaller backdrop image.', { tone: 'err' }); }
}
export async function applyMine() {
  const f = S.cur, kit = S.kit; if (!f || !kit) return;
  f.settings = { ...LOOK.norm(strip(kit.settings)), crop: f.settings.crop, mockTitle: f.settings.mockTitle };
  if (kit.bgImg) { f.bgImg = kit.bgImg; delete S.bgi[f.id]; await ensure(f); }
  commit(); buildPanel(); draw();
}

/* ---------- the sidebar of screenshots ---------- */
const shotsEl = $('#shots'), items = new Map();
const thumbUrl = f => S.urls[f.id] ||= URL.createObjectURL(f.thumb || f.src);
function shotItem(f) {
  const el = h('div', { class: 'shot', role: 'option', dataset: { id: f.id }, onclick: e => pickShot(f, e), oncontextmenu: e => { e.preventDefault(); shotMenu(f, $('.more', el)); } },
    h('div', { class: 'th' }, h('img', { alt: '', decoding: 'async', src: thumbUrl(f) }), h('span', { class: 'tick' }, icon('check', 'i sm'))),
    h('div', { class: 'meta' }, h('b'), h('small', { class: 'tnum' })),
    h('button', { class: 'btn icon sm more', 'aria-label': 'More', dataset: { tip: 'More' }, onclick: e => { e.stopPropagation(); shotMenu(f, e.currentTarget); } }, icon('ellipsis')));
  return el;
}
function buildSide() {
  for (const [id, el] of items) if (!S.frames.some(f => f.id === id)) { el.remove(); items.delete(id); }
  shotsEl.replaceChildren(...[...S.frames].reverse().map(f => {
    let el = items.get(f.id); if (!el) items.set(f.id, el = shotItem(f));
    el.setAttribute('aria-selected', String(f === S.cur)); el.classList.toggle('picked', S.picked.has(f.id));
    $('b', el).textContent = f.name || 'Untitled';
    $('small', el).replaceChildren(f.pinned ? icon('pin', 'i sm') : '', `${f.w} × ${f.h} · ${ago(f.updated || f.created)}`);
    return el;
  }));
  $('#count').textContent = S.frames.length || '';
  const n = S.picked.size, cb = $('#combine'); cb.hidden = n < 2;
  if (n >= 2) cb.replaceChildren(h('span', { class: 'grow' }, `${n} selected`), h('button', { class: 'btn ghost sm', onclick: () => { S.picked.clear(); buildSide(); } }, 'Clear'),
    h('button', { class: 'btn primary sm', onclick: combine }, icon('layout-grid', 'i sm'), 'Combine'));
}
// Click opens a screenshot; Ctrl/⌘-click picks several, Shift-click a run of them, to combine them.
let anchorId = null;
function pickShot(f, e) {
  if (e.shiftKey || e.ctrlKey || e.metaKey) {
    if (!S.picked.size && S.cur) S.picked.add(S.cur.id);
    const order = [...S.frames].reverse(), i = order.findIndex(x => x.id === anchorId), j = order.indexOf(f);
    if (e.shiftKey && i >= 0) order.slice(Math.min(i, j), Math.max(i, j) + 1).forEach(x => S.picked.add(x.id));
    else if (S.picked.has(f.id)) S.picked.delete(f.id); else S.picked.add(f.id);
    anchorId = f.id; buildSide(); return;
  }
  S.picked.clear(); anchorId = f.id;
  if (f !== S.cur) select(f); else buildSide();
}
function shotMenu(f, at) {
  const open = async () => { if (f !== S.cur) await select(f); };
  menu(at, [
    { label: 'Compare with…', icon: 'git-compare', disabled: S.frames.length < 2, run: async () => { await open(); openPalette('Compare with '); } },
    f.live && { label: 'Update from page', icon: 'refresh-cw', run: async () => { await open(); updateFromPage(); } },
    { label: 'Duplicate', icon: 'copy-plus', run: () => duplicate(f) },
    { label: f.pinned ? 'Unpin' : 'Pin', icon: f.pinned ? 'pin-off' : 'pin', run: () => togglePin(f) },
    'sep', { label: 'Delete', icon: 'trash-2', danger: true, run: () => removeShot(f) },
  ].filter(Boolean));
}
async function removeShot(f) {
  const i = S.frames.indexOf(f); await DB.del(f.id); S.frames.splice(i, 1); S.picked.delete(f.id);
  if (S.cur === f) { S.cur = null; await select(S.frames[Math.min(i, S.frames.length - 1)]); } else buildSide();
  toast(`Deleted “${f.name}”`, { icon: 'trash-2', action: { label: 'Undo', run: async () => { await DB.put(f); S.frames.splice(i, 0, f); await select(f); } } });
}
async function duplicate(f) {
  await ensure(f);
  const g = { ...f, id: uid(), name: `${f.name} copy`, created: Date.now(), pinned: false, settings: strip(f.settings), annotations: strip(f.annotations) };
  S.bmp[g.id] = S.bmp[f.id]; await addShot(g);
}
export async function addShot(f) { await DB.put(f); S.frames.push(f); S.picked.clear(); await select(f); }
async function togglePin(f) {
  f.pinned = !f.pinned; await DB.put(f); paintTop(); buildSide();
  toast(f.pinned ? 'Pinned. It stays until you delete it.' : 'Unpinned', { icon: f.pinned ? 'pin' : 'pin-off' });
}
async function combine() {
  const frames = S.frames.filter(f => S.picked.has(f.id));
  if (frames.length > 1) (await import('./studio-combine.js')).combine(frames);
}
function toggleSide() {
  const hide = !document.body.classList.contains('noside');
  document.body.classList.toggle('noside', hide); $('#showside').hidden = !hide; localStorage.setItem('studio-side', hide ? '0' : '1');
}
$('#hideside').onclick = $('#showside').onclick = toggleSide;
if (localStorage.getItem('studio-side') === '0') toggleSide();
for (const [sel, tip, k] of [['#hideside', 'Hide screenshots', `${MOD} \\`], ['#showside', 'Show screenshots', `${MOD} \\`], ['#undo', 'Undo', `${MOD} Z`], ['#redo', 'Redo', `${MOD} Shift Z`]]) Object.assign($(sel).dataset, { tip, keys: k });

/* ---------- top bar ---------- */
const host = u => { try { return new URL(u).host; } catch { return 'the page'; } };
function paintTop() {
  const f = S.cur, name = $('#name'), pin = $('#pin');
  if (document.activeElement !== name) name.value = f ? f.name : '';
  name.disabled = !f; $('#upd').hidden = !f?.live; if (f?.live) $('#upd').dataset.tip = `Capture it again from ${host(f.live.url)}`;
  pin.setAttribute('aria-pressed', String(!!f?.pinned)); pin.dataset.tip = f?.pinned ? 'Pinned: kept until you delete it' : 'Pin to keep it';
  for (const s of ['#copy', '#dl', '#dlmenu', '#pin']) $(s).disabled = !f;
  $('#dl').dataset.tip = `Download ${FMT[out.fmt][2]}${out.scale > 1 ? ` at ${out.scale}×` : ''}`; $('#dl').dataset.keys = `${MOD} S`; $('#copy').dataset.keys = `${MOD} C`; $('#copy').dataset.tip = 'Copy the picture';
}
$('#name').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); else if (e.key === 'Escape') { e.target.value = S.cur?.name || ''; e.target.blur(); } };
$('#name').onchange = e => { const f = S.cur, v = e.target.value.trim(); if (!f || !v) { e.target.value = f?.name || ''; return; } f.name = v; f.named = true; save(); buildSide(); };
$('#pin').onclick = () => S.cur && togglePin(S.cur);
$('#undo').onclick = () => restore(S.hi - 1);
$('#redo').onclick = () => restore(S.hi + 1);
$('#upd').onclick = () => updateFromPage();
$('#imp').onclick = () => $('#file').click();

/* ---------- export ---------- */
const FMT = { png: ['image/png', 'png', 'PNG'], jpeg: ['image/jpeg', 'jpg', 'JPEG'], webp: ['image/webp', 'webp', 'WebP'] };
const out = { fmt: 'png', scale: 1 };
export async function renderBlob(f, type = 'image/png', scale = 1) {
  await ensure(f); const c = document.createElement('canvas');
  LOOK.render(f, c, S.bmp[f.id], S.bgi[f.id], { flat: type === 'image/jpeg', scale }); // JPEG has no transparency: lay it on white so corners don't turn black
  return new Promise(r => c.toBlob(r, type, .92));
}
const fname = f => (f.name || 'screenshot').replace(/[\\/:*?"<>|]/g, '-');
async function copy() {
  if (!S.cur) return;
  try { const b = await renderBlob(S.cur); await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); toast('Copied to clipboard', { tone: 'ok' }); }
  catch { toast('Couldn’t copy. Click the page and try again, or download it.', { tone: 'err', ms: 5000 }); }
}
async function download() {
  if (!S.cur) return; const [t, x] = FMT[out.fmt];
  await saveBlob(await renderBlob(S.cur, t, out.scale), `${fname(S.cur)}.${x}`); toast('Downloaded', { icon: 'download' });
}
async function share() {
  if (!S.cur) return; const file = new File([await renderBlob(S.cur)], fname(S.cur) + '.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => { }); else { await copy(); toast('Sharing isn’t available here, so it was copied instead'); }
}
async function zipAll() {
  const [t, x] = FMT[out.fmt], files = [], done = toast('Building the ZIP…', { icon: 'archive', ms: 0 });
  try {
    const { makeZip } = await import('./zip.js');
    for (const [i, f] of S.frames.entries()) files.push({ name: `${i + 1}-${fname(f)}.${x}`, data: new Uint8Array(await (await renderBlob(f, t, out.scale)).arrayBuffer()) });
    await saveBlob(makeZip(files), 'attention-export.zip'); done(); toast(`Exported ${files.length} screenshot${files.length > 1 ? 's' : ''}`, { tone: 'ok' });
  } catch { done(); toast('Couldn’t build the ZIP', { tone: 'err' }); }
}
const setOut = o => { Object.assign(out, o); chrome.storage.local.set({ shotFmt: out.fmt, shotScale: out.scale }); paintTop(); };
$('#copy').onclick = copy;
$('#dl').onclick = download;
$('#dlmenu').onclick = e => {
  const f = S.cur, p = f && LOOK.size(f, S.bmp[f.id]);
  menu(e.currentTarget, [{ heading: 'Format' }, ...Object.entries(FMT).map(([k, v]) => ({ label: v[2], checked: out.fmt === k, run: () => setOut({ fmt: k }) })),
    { heading: 'Size' }, ...[1, 2].map(s => ({ label: `${s}×`, sub: p && `${p.W * s} × ${p.H * s}`, checked: out.scale === s, run: () => setOut({ scale: s }) })),
    'sep', { label: 'Copy', icon: 'copy', keys: `${MOD} C`, run: copy }, { label: 'Share…', icon: 'share-2', run: share },
    { label: 'Export all as ZIP', icon: 'archive', sub: `${S.frames.length}`, run: zipAll }], { end: true });
};

/* ---------- live screenshots and comparing ---------- */
// Update captures the same element or page again (refreshShot in background.js); the previous picture becomes a version.
export async function updateFromPage() {
  const f = S.cur; if (!f?.live) return;
  const busy = toast(`Updating from ${host(f.live.url)}…`, { icon: 'refresh-cw', ms: 0 });
  await DB.put(f); // marks and looks are kept with the new picture
  const r = await chrome.runtime.sendMessage({ type: 'refresh', id: f.id }).catch(e => ({ ok: false, error: e.message }));
  busy();
  if (!r?.ok) { toast(r?.error || 'Couldn’t update this screenshot', { tone: 'err' }); return; }
  const g = await DB.get(f.id); S.bmp[f.id]?.close?.(); delete S.bmp[f.id]; URL.revokeObjectURL(S.urls[f.id]); delete S.urls[f.id]; items.get(f.id)?.remove(); items.delete(f.id);
  Object.assign(f, { src: g.src, thumb: g.thumb, w: g.w, h: g.h, dpr: g.dpr, versions: g.versions, updated: g.updated });
  V.id = null; await select(f); toast('Updated from the page', { tone: 'ok' });
}
// Compare with an earlier version: the version stands in as the "before" picture.
export function compareVersion(i = 0) {
  const f = S.cur, v = f?.versions?.[i]; if (!v) return;
  compareWith({ id: f.id + '~v' + i, name: `${f.name} (earlier)`, src: v.src, w: v.w, h: v.h, settings: null, annotations: [] });
}
// Marks what changed in the current screenshot since `before`: a new screenshot with the current pixels, everything that stayed the
// same dimmed (spotlights) and each change outlined (boxes). They are ordinary marks, so they can be moved, recoloured or deleted.
export async function compareWith(before) {
  const after = S.cur; if (!after || !before || before === after) return;
  const busy = toast('Comparing…', { icon: 'git-compare', ms: 0 });
  await ensure(before); await ensure(after);
  const { findChanges } = await import('./diff.js');
  const { regions, grown } = await findChanges(S.bmp[before.id], S.bmp[after.id]);
  busy();
  if (!regions.length) { toast('No differences found'); return; }
  const u = after.dpr || 1, pad = 6 * u, R = r => ({ x1: Math.max(0, r.x - pad), y1: Math.max(0, r.y - pad), x2: Math.min(after.w, r.x + r.w + pad), y2: Math.min(after.h, r.y + r.h + pad) });
  const f = { id: uid(), name: `${after.name} · changes`, src: after.src, thumb: after.thumb, w: after.w, h: after.h, dpr: after.dpr, title: after.title, url: after.url,
    created: Date.now(), settings: null, annotations: [], text: after.text, named: true, diff: { before: before.id, after: after.id, regions: regions.length, grown } };
  for (const r of regions) f.annotations.push({ id: uid(), t: 'spot', ...R(r), dim: 45 });
  for (const r of regions) f.annotations.push({ id: uid(), t: 'rect', ...R(r), color: '#ff3b5c', w: 3, fill: false, shadow: false });
  await addShot(f);
  toast(`${regions.length} change${regions.length > 1 ? 's' : ''} marked${grown ? ', including new content at the bottom' : ''}`, { tone: 'ok' });
}

/* ---------- smart names ---------- */
// A name nobody typed may be improved once by on-device AI, quietly; a name you edited (named: true) is never touched.
async function smartName(f) {
  if (f.named || f.aiNamed || !(f.title || f.url || f.text?.length)) return;
  const ai = await import('./ai.js'); if (!await ai.aiOn()) return;
  f.aiNamed = true;
  const name = await ai.smartName({ title: f.title, url: f.url, text: (f.text || []).map(t => t.s).join('\n') });
  if (name && !f.named) { f.name = name; buildSide(); if (f === S.cur) paintTop(); }
  await DB.put(f);
}

/* ---------- adding images ---------- */
async function addFiles(files) {
  let last;
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const bmp = await createImageBitmap(file), f = { id: uid(), name: (file.name || 'Pasted image').replace(/\.[^.]+$/, ''), src: file, thumb: await makeThumb(bmp).catch(() => null),
      w: bmp.width, h: bmp.height, dpr: 1, title: '', url: '', created: Date.now(), settings: null, annotations: [] };
    S.bmp[f.id] = bmp; await DB.put(f); S.frames.push(f); last = f;
  }
  if (last) { S.picked.clear(); await select(last); }
}
$('#file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
document.addEventListener('paste', e => { if (typing()) return; const fs = [...(e.clipboardData?.files || [])]; if (fs.length) addFiles(fs); });
let dragDepth = 0; // a dashed outline while files are dragged over the window
document.addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) document.body.classList.toggle('dropping', ++dragDepth > 0); });
document.addEventListener('dragleave', () => document.body.classList.toggle('dropping', --dragDepth > 0));
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dropping'); addFiles([...e.dataTransfer.files]); });
function paintEmpty() {
  const way = (ic, text, k) => h('li', {}, icon(ic), h('span', { class: 'grow' }, text), k);
  const cap = h('span', { class: 'keys' });
  chrome.commands.getAll().then(cs => { const c = cs.find(x => x.name === 'capture-visible'); if (c?.shortcut) cap.replaceChildren(...keys(c.shortcut.split('+'))); });
  $('#empty').replaceChildren(h('div', { class: 'art' }, icon('camera')), h('h3', {}, 'Nothing captured yet'),
    h('p', {}, 'Capture any web page from the toolbar button, or bring in a picture of your own.'),
    h('ul', { class: 'ways' }, way('camera', 'Capture the visible part of a page', cap), way('clipboard-paste', 'Paste an image', h('span', { class: 'keys' }, keys(MOD, 'V'))), way('upload', 'Drop images here')),
    h('button', { class: 'btn primary lg', onclick: () => $('#file').click() }, icon('image-plus'), 'Import images'));
}

/* ---------- keyboard ---------- */
let nudgeT;
document.addEventListener('keydown', e => {
  if (typing() || e.defaultPrevented) return; // typing in a field never triggers editor shortcuts
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && e.key === '\\') { e.preventDefault(); toggleSide(); return; }
  if (!S.cur) return;
  if (mod && k === 'z') { e.preventDefault(); restore(e.shiftKey ? S.hi + 1 : S.hi - 1); }
  else if (mod && k === 'y') { e.preventDefault(); restore(S.hi + 1); }
  else if (mod && k === 'c' && !String(getSelection())) { e.preventDefault(); if (!mode()?.copy?.()) copy(); }
  else if (mod && k === 's') { e.preventDefault(); download(); }
  else if (mod && k === 'd' && S.sel) { e.preventDefault(); dupSel(); }
  else if (mod && (e.key === ']' || e.key === '[') && S.sel) { e.preventDefault(); orderSel(e.key === ']'); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) delSel();
  else if (e.key === 'Escape') { if (S.sel) selectMark(null); else if (S.tool !== 'select' || inMode()) setTool('select'); }
  else if (e.key.startsWith('Arrow') && S.sel && !S.sel.locked && !inMode()) { // nudge: 1 picture pixel, 10 with Shift; one undo step per burst
    e.preventDefault(); const n = e.shiftKey ? 10 : 1, dx = { ArrowLeft: -n, ArrowRight: n }[e.key] || 0, dy = { ArrowUp: -n, ArrowDown: n }[e.key] || 0;
    shift(S.sel, geo(S.sel), dx, dy); draw(); clearTimeout(nudgeT); nudgeT = setTimeout(commit, 400);
  } else if (!mod && !e.altKey) { const t = TOOLS.flat().find(x => x[3].toLowerCase() === k); if (t) { e.preventDefault(); setTool(t[0]); } }
});

/* ---------- boot ---------- */
async function load() {
  S.frames = (await DB.all()).sort((a, b) => a.created - b.created);
  const id = location.hash.slice(1);
  if (id === 'import') {
    history.replaceState(null, '', location.pathname);
    dialog({ title: 'Import images', text: 'Choose pictures from your computer to edit them here.', actions: [{ label: 'Cancel', value: false }, { label: 'Choose files', value: true, primary: true }] })
      .then(go => go && $('#file').click());
  }
  await select((id === 'pinned' ? [...S.frames].reverse().find(f => f.pinned) : S.frames.find(f => f.id === id)) || S.cur && S.frames.find(f => f.id === S.cur.id) || S.frames.at(-1));
}
addEventListener('hashchange', load);
buildDock();
chrome.runtime.sendMessage({ type: 'studio-open' }).catch(() => { });
chrome.storage.local.get(['shotFmt', 'shotScale']).then(o => { if (FMT[o.shotFmt]) out.fmt = o.shotFmt; if (o.shotScale === 2) out.scale = 2; load().then(() => need('style')); });

// Hooks for the end-to-end tests (module scope is not global).
Object.assign(globalThis, { S, V, LOOK, draw, select, setTool, compareWith, compareVersion, updateFromPage });

/* ---------- command palette ---------- */
initPalette({
  trigger: '#pin', triggerClass: 'btn ghost',
  actions: () => {
    const f = S.cur, live = f?.live;
    return f ? [
      ...TOOLS.flat().map(([id, name, , key]) => ({ id: 'tool-' + id, title: `${name} tool`, group: 'Annotate', icon: 'tool', keys: key, kw: 'draw annotate mark', run: () => setTool(id) })),
      ...Object.entries(LOOK.PRESETS).map(([id, p]) => ({ id: 'look-' + id, title: `Look: ${p.name}`, group: 'Looks', icon: 'look', kw: 'style preset frame backdrop', run: () => applyPreset(id) })),
      { id: 'look-mine', title: 'Look: My style', group: 'Looks', icon: 'look', kw: 'brand kit saved style', hidden: !S.kit, run: applyMine },
      { id: 'look-save', title: 'Save this look as my style', group: 'Looks', icon: 'look', kw: 'brand kit remember', run: saveMine },
      { id: 'studio-copy', title: 'Copy picture', group: 'Studio', icon: 'copy', keys: [MOD, 'C'], run: copy },
      { id: 'studio-dl', title: 'Download', group: 'Studio', icon: 'download', keys: [MOD, 'S'], run: download },
      { id: 'studio-pin', title: f.pinned ? 'Unpin screenshot' : 'Pin screenshot', group: 'Studio', icon: 'pin', run: () => togglePin(f) },
      { id: 'studio-share', title: 'Share', group: 'Studio', icon: 'share', run: share },
      { id: 'studio-zip', title: 'Export all as ZIP', group: 'Studio', icon: 'zip', run: zipAll },
      { id: 'studio-undo', title: 'Undo', group: 'Studio', icon: 'undo', keys: [MOD, 'Z'], hidden: $('#undo').disabled, run: () => restore(S.hi - 1) },
      { id: 'studio-redo', title: 'Redo', group: 'Studio', icon: 'redo', keys: [MOD, 'Y'], hidden: $('#redo').disabled, run: () => restore(S.hi + 1) },
      { id: 'studio-dup', title: 'Duplicate screenshot', group: 'Studio', icon: 'copy', run: () => duplicate(f) },
      { id: 'studio-side', title: document.body.classList.contains('noside') ? 'Show screenshots' : 'Hide screenshots', group: 'Studio', icon: 'panel', keys: [MOD, '\\'], run: toggleSide },
      { id: 'studio-combine', title: `Combine ${S.picked.size} screenshots`, group: 'Studio', icon: 'image', hidden: S.picked.size < 2, run: combine },
      { id: 'studio-imp', title: 'Import a picture', group: 'Studio', icon: 'import', run: () => $('#file').click() },
      ...S.frames.filter(x => x !== f).map(x => ({ id: 'cmp-' + x.id, title: `Compare with “${x.name}”`, sub: `${x.w} × ${x.h} · marks what changed in this screenshot since that one`,
        group: 'Compare', icon: 'image', thumb: x.thumb || x.src, kw: 'diff difference before after changes compare', transient: true, run: () => compareWith(x) })),
      { id: 'live-update', title: 'Update from the page', sub: live ? `Capture ${live.mode === 'element' ? live.label : live.mode === 'full' ? 'the full page' : 'the same view'} again from ${live.url}` : '',
        group: 'Live', icon: 'redo', kw: 'refresh recapture live again update latest', hidden: !live, run: updateFromPage },
      ...(f.versions || []).map((v, i) => ({ id: 'live-cmp-' + i, title: i ? `Compare with the version from ${ago(v.at).toLowerCase()}` : 'Compare with the previous version', sub: `${v.w} × ${v.h} · ${ago(v.at)}`,
        group: 'Live', icon: 'image', kw: 'diff changes since before after version', transient: true, run: () => compareVersion(i) })),
      ...[['fit', 'Zoom to fit', [MOD, '0']], ['width', 'Zoom to fill the width', [MOD, '2']], [1, 'Zoom to actual pixels', [MOD, '1']]].map(([m, title, k]) =>
        ({ id: 'zoom-' + m, title, group: 'View', icon: 'search', keys: k, kw: 'zoom view 100% fit scale', run: () => viewTo(m) })),
      { id: 'zoom-in', title: 'Zoom in', group: 'View', icon: 'search', keys: [MOD, '+'], run: () => zoomBy(1.25) },
      { id: 'zoom-out', title: 'Zoom out', group: 'View', icon: 'search', keys: [MOD, '−'], run: () => zoomBy(1 / 1.25) },
      { id: 'col-pick', title: 'Pick a colour from the picture', group: 'Colours', icon: 'look', kw: 'eyedropper color colour contrast wcag hex', run: () => showTab('colors') },
      { id: 'text-copy', title: 'Copy all text', group: 'Text', icon: 'copy', kw: 'ocr words read extract', hidden: !f.text?.length, run: () => copyText(f.text.map(t => t.s).join('\n'), 'all text') },
      { id: 'text-sel', title: 'Select text in the picture', group: 'Text', icon: 'search', kw: 'ocr words read lines', run: () => showTab('text') },
      ...TABS.map(([k, t]) => ({ id: 'panel-' + k, title: `Show ${t} panel`, group: 'Panels', icon: 'panel', run: () => showTab(k) })),
    ] : [{ id: 'studio-imp', title: 'Import a picture', group: 'Studio', icon: 'import', run: () => $('#file').click() }];
  },
});
export async function copyText(t, what = 'text') {
  try { await navigator.clipboard.writeText(t); toast(`Copied ${what}`, { tone: 'ok' }); } catch { toast('Couldn’t copy', { tone: 'err' }); }
}
