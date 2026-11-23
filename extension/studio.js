import { cssColor } from './theme.js';
import { initPalette, openPalette, MOD } from './palette.js';
import { transition } from './motion.js';
import { DB, makeThumb } from './db.js';
import { LOOK } from './look.js';
import { WALL } from './wallpapers.js';
import { makeZip } from './zip.js';
import { saveBlob } from './save.js';
const $ = s => document.querySelector(s);
const cv = $('#cv');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const el = (t, a = {}, ...c) => {
  const e = document.createElement(t);
  for (const k in a) { if (k === 'class') e.className = a[k]; else e[k] = a[k]; }
  c.flat().forEach(x => x != null && x !== '' && e.append(x));
  return e;
};
const get = (o, p) => p.split('.').reduce((x, k) => x[k], o);
const set = (o, p, v) => { const ks = p.split('.'), l = ks.pop(); ks.reduce((x, k) => x[k], o)[l] = v; };
const GRADS = [['#ff7e5f', '#feb47b'], ['#2193b0', '#6dd5ed'], ['#7c5cff', '#1fb6ff'], ['#11998e', '#38ef7d'], ['#ee9ca7', '#ffdde1'], ['#0f2027', '#2c5364'],
  ['#42275a', '#734b6d'], ['#a8e063', '#56ab2f'], ['#232526', '#414345'], ['#fc5c7d', '#6a82fb'], ['#f7971e', '#ffd200'], ['#e0eafc', '#cfdef3']];
// Tools and their keyboard letters
const TOOLS = [['select', 'Select', 'V'], ['arrow', 'Arrow', 'A'], ['line', 'Line', 'L'], ['rect', 'Box', 'R'], ['ellipse', 'Ellipse', 'C'], ['hl', 'Highlight', 'H'], ['pen', 'Pen', 'P'],
  ['text', 'Text', 'T'], ['step', 'Step', 'N'], ['blur', 'Blur', 'B'], ['spot', 'Spotlight', 'Z'], ['mag', 'Magnify', 'M']];
const S = { frames: [], cur: null, bmp: {}, bgi: {}, tab: 'backdrop', tool: 'arrow', sel: null, hist: [], hi: -1, drag: null,
  ann: { color: '#ff3b5c', w: 4, fill: false, size: 28, font: 'sans', shadow: false, mag: 2, tbg: '' }, urls: {} };

/* ---------- rendering ---------- */
function draw() {
  const f = S.cur; if (!f || !S.bmp[f.id]) return;
  layoutView(f);
  const b = box(), d = devicePixelRatio || 1;
  const view = { w: b.w * d, h: b.h * d, s: V.z * d, ox: -V.x * V.z * d, oy: -V.y * V.z * d };
  const L = LOOK.render(f, cv, S.bmp[f.id], S.bgi[f.id], { full: S.tab === 'crop', view });
  const ctx = cv.getContext('2d'), px = 1 / V.z, lw = 1.5 * px, hs = handleSize();
  ctx.save(); ctx.setTransform(L.fs, 0, 0, L.fs, L.ox, L.oy);
  // a hairline around the picture, so its edge reads on any backdrop
  ctx.strokeStyle = cssColor('--canvas-ring'); ctx.lineWidth = px; ctx.strokeRect(-px / 2, -px / 2, L.W + px, L.H + px);
  if (S.sel && S.sel._cb) {
    const c = S.sel._cb, m = 6 * px; ctx.strokeStyle = cssColor('--acc'); ctx.lineWidth = lw; ctx.setLineDash([lw * 3, lw * 2]);
    ctx.strokeRect(c[0] - m, c[1] - m, c[2] - c[0] + 2 * m, c[3] - c[1] + 2 * m); ctx.setLineDash([]);
    for (const [, p] of handles(S.sel)) { ctx.fillStyle = '#fff'; ctx.strokeStyle = cssColor('--acc'); ctx.lineWidth = lw; ctx.beginPath(); ctx.roundRect(p[0] - hs / 2, p[1] - hs / 2, hs, hs, hs * .25); ctx.fill(); ctx.stroke(); }
  }
  if (S.drag && S.drag.crop) {
    const a = S.drag.a, e = S.drag.b; ctx.fillStyle = 'rgba(3,24,31,.55)';
    const rx = Math.min(a.x, e.x), ry = Math.min(a.y, e.y), rw = Math.abs(a.x - e.x), rh = Math.abs(a.y - e.y);
    ctx.fillRect(0, 0, L.W, ry); ctx.fillRect(0, ry + rh, L.W, L.H - ry - rh); ctx.fillRect(0, ry, rx, rh); ctx.fillRect(rx + rw, ry, L.W - rx - rw, rh);
    ctx.strokeStyle = cssColor('--warn'); ctx.lineWidth = lw; ctx.strokeRect(rx, ry, rw, rh);
  }
  ctx.restore();
  cv.classList.toggle('draw', S.tab === 'crop' || (S.tab === 'annotate' && S.tool !== 'select'));
  paintZoom(); paintMini(); paintSelbar();
}
// Pointer moves can arrive several times per frame; draw once per frame instead.
let drawQ = 0; const drawSoon = () => { drawQ = drawQ || requestAnimationFrame(() => { drawQ = 0; draw(); }); };
const stageEl = $('#stage');
new ResizeObserver(() => S.cur && drawSoon()).observe(stageEl);
const handleSize = () => 10 / V.z; // handles stay 10 CSS px at any zoom

/* ---------- live screenshots ---------- */
// Update captures the same element or page again (see refreshShot in background.js); the previous picture becomes a version.
async function updateFromPage() {
  const f = S.cur; if (!f?.live) return;
  toast(`Updating from ${(() => { try { return new URL(f.live.url).host; } catch { return 'the page'; } })()}…`, 60000);
  await DB.put(f); // marks and looks are kept with the new picture
  const r = await chrome.runtime.sendMessage({ type: 'refresh', id: f.id }).catch(e => ({ ok: false, error: e.message }));
  if (!r?.ok) { toast(r?.error || 'Couldn’t update this screenshot'); return; }
  const g = await DB.get(f.id); S.bmp[f.id]?.close?.(); delete S.bmp[f.id]; URL.revokeObjectURL(S.urls[f.id]); delete S.urls[f.id];
  Object.assign(f, { src: g.src, thumb: g.thumb, w: g.w, h: g.h, dpr: g.dpr, versions: g.versions, updated: g.updated });
  V.id = null; await select(f); buildStrip(); toast('Updated from the page');
}
// Compare with an earlier version: the version stands in as the "before" picture.
function compareVersion(i = 0) {
  const f = S.cur, v = f?.versions?.[i]; if (!v) return;
  compareWith({ id: f.id + '~v' + i, name: `${f.name} (earlier)`, src: v.src, w: v.w, h: v.h, settings: null, annotations: [] });
}
const ago2 = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/* ---------- colours ---------- */
// Click the picture to pick a colour (the exact pixel of the original, not the scaled preview); a loupe shows the pixels under the
// pointer. Picked colours are kept (12) across sessions; the two newest are checked for WCAG contrast.
const hex2 = n => n.toString(16).padStart(2, '0'), toHex = ([r, g, b]) => '#' + hex2(r) + hex2(g) + hex2(b);
const fromHex = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lin = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
const lum = rgb => { const [r, g, b] = rgb.map(lin); return .2126 * r + .7152 * g + .0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
function formats(rgb) {
  const [r, g, b] = rgb.map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, sat = 0; if (d) { sat = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = Math.round(h * 60 + 360) % 360; }
  const [R, G, B] = rgb.map(lin), L_ = Math.cbrt(.4122214708 * R + .5363325363 * G + .0514459929 * B), M_ = Math.cbrt(.2119034982 * R + .6806995451 * G + .1073969566 * B), S_ = Math.cbrt(.0883024619 * R + .2817188376 * G + .6299787005 * B);
  const OL = .2104542553 * L_ + .793617785 * M_ - .0040720468 * S_, OA = 1.9779984951 * L_ - 2.428592205 * M_ + .4505937099 * S_, OB = .0259040371 * L_ + .7827717662 * M_ - .808675766 * S_;
  const C = Math.hypot(OA, OB), H = C < 1e-4 ? 0 : (Math.atan2(OB, OA) * 180 / Math.PI + 360) % 360;
  return { HEX: toHex(rgb), RGB: `rgb(${rgb.join(', ')})`, HSL: `hsl(${h} ${Math.round(sat * 100)}% ${Math.round(l * 100)}%)`, OKLCH: `oklch(${(OL * 100).toFixed(1)}% ${C.toFixed(3)} ${H.toFixed(0)})` };
}
let swatches = []; chrome.storage.local.get('swatches').then(o => { swatches = o.swatches || []; if (S.tab === 'colors') buildPanel(); });
const keepSwatches = () => chrome.storage.local.set({ swatches });
function addSwatch(rgb) { const h = toHex(rgb); swatches = [h, ...swatches.filter(x => x !== h)].slice(0, 12); keepSwatches(); buildPanel(); toast(`Picked ${h}`); }
// The colour under a client point: the original picture's pixel where there is one, otherwise what the stage shows there.
const probe = new OffscreenCanvas(11, 11), pg = probe.getContext('2d', { willReadFrequently: true });
function pixelsAt(e, n = 1) {
  const f = S.cur; if (!f || !cv._L) return null;
  const p = toImg(pt(e)), img = S.bmp[f.id], x = Math.floor(p.x), y = Math.floor(p.y), h = n >> 1;
  pg.clearRect(0, 0, 11, 11); pg.imageSmoothingEnabled = false;
  if (x >= 0 && y >= 0 && x < img.width && y < img.height) pg.drawImage(img, x - h, y - h, n, n, 0, 0, n, n);
  else { const r = cv.getBoundingClientRect(), k = cv.width / r.width; pg.drawImage(cv, Math.round((e.clientX - r.left) * k) - h, Math.round((e.clientY - r.top) * k) - h, n, n, 0, 0, n, n); }
  return pg.getImageData(0, 0, n, n).data;
}
cv.addEventListener('click', e => { if (S.tab !== 'colors' || space) return; const d = pixelsAt(e); if (d) addSwatch([d[0], d[1], d[2]]); });
const loupe = $('#loupe'), lc = loupe.querySelector('canvas'), lg = lc.getContext('2d');
stageEl.addEventListener('mousemove', e => {
  if (S.tab !== 'colors' || !S.cur || pan || e.target !== cv) { loupe.hidden = true; return; }
  const d = pixelsAt(e, 11); if (!d) return; loupe.hidden = false;
  const id = new ImageData(new Uint8ClampedArray(d), 11, 11); pg.putImageData(id, 0, 0); lg.imageSmoothingEnabled = false; lg.clearRect(0, 0, 110, 110); lg.drawImage(probe, 0, 0, 11, 11, 0, 0, 110, 110);
  lg.strokeStyle = '#fff'; lg.lineWidth = 2; lg.strokeRect(50, 50, 10, 10); lg.strokeStyle = '#000'; lg.lineWidth = 1; lg.strokeRect(48.5, 48.5, 13, 13);
  const c = d.subarray(60 * 4, 60 * 4 + 3); loupe.querySelector('b').textContent = toHex([...c]);
  const r = stageEl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  loupe.style.transform = `translate(${Math.round(x + 140 > r.width ? x - 136 : x + 18)}px, ${Math.round(y + 150 > r.height ? y - 146 : y + 18)}px)`;
});
stageEl.addEventListener('mouseleave', () => { loupe.hidden = true; });
async function pickFromScreen() {
  if (!window.EyeDropper) return toast('This browser can’t pick from the screen');
  try { const r = await new EyeDropper().open(); addSwatch(fromHex(r.sRGBHex)); } catch { }
}
const copyText = async (t, what = t) => { try { await navigator.clipboard.writeText(t); toast(`Copied ${what}`); } catch { toast('Couldn’t copy'); } };

/* ---------- before / after ---------- */
// Marks what changed in the current screenshot since `before`: a new frame with the current pixels untouched, everything that stayed
// the same dimmed (spotlights) and each change outlined (boxes). They are ordinary marks, so they can be moved, recoloured or deleted.
async function compareWith(before) {
  const after = S.cur; if (!after || !before || before === after) return;
  toast('Comparing…', 60000);
  await ensure(before); await ensure(after);
  const { findChanges } = await import('./diff.js');
  const { regions, grown } = await findChanges(S.bmp[before.id], S.bmp[after.id]);
  if (!regions.length) { toast('No differences found'); return; }
  const u = after.dpr || 1, pad = 6 * u, R = r => ({ x1: Math.max(0, r.x - pad), y1: Math.max(0, r.y - pad), x2: Math.min(after.w, r.x + r.w + pad), y2: Math.min(after.h, r.y + r.h + pad) });
  const f = { id: uid(), name: `${after.name} · changes`, src: after.src, thumb: after.thumb, w: after.w, h: after.h, dpr: after.dpr, title: after.title, url: after.url,
    created: Date.now(), settings: null, annotations: [], diff: { before: before.id, after: after.id, regions: regions.length, grown } };
  for (const r of regions) f.annotations.push({ id: uid(), t: 'spot', ...R(r), dim: 45 });
  for (const r of regions) f.annotations.push({ id: uid(), t: 'rect', ...R(r), color: '#ff3b5c', w: 3, fill: false, shadow: false });
  await DB.put(f); S.frames.push(f); await select(f);
  toast(`${regions.length} change${regions.length > 1 ? 's' : ''} marked${grown ? ', including new content at the bottom' : ''}`);
}

/* ---------- floating toolbar for the selected mark ---------- */
const selbar = $('#selbar'), SWATCH = ['#ff3b5c', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#111111', '#ffffff'];
const SVG = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const IC = { dup: 'M9 9h11v11H9zM5 15H4V4h11v1', front: 'M4 14h6v6H4zM9 4h11v11H9z', back: 'M14 4h6v6h-6zM4 9h11v11H4z', del: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14', fill: 'M4 4h16v16H4z' };
let barFor = null;
function editSel(fn) { const a = S.sel; if (!a) return; fn(a); commit(); buildPanel(); draw(); }
function dupSel() {
  const a = S.sel; if (!a) return; const L = cv._L, d = 16 / (L ? L.k * V.z : 1); // 16 screen px down and right
  const b = JSON.parse(JSON.stringify(a, (k, v) => k[0] === '_' ? undefined : v)); b.id = uid();
  for (const k of ['x1', 'x2', 'cx']) if (b[k] != null) b[k] += d; for (const k of ['y1', 'y2', 'cy']) if (b[k] != null) b[k] += d;
  if (b.pts) b.pts = b.pts.map(q => [q[0] + d, q[1] + d]);
  S.cur.annotations.push(b); S.sel = b; commit(); buildPanel(); draw();
}
function orderSel(front) { editSel(a => { const list = S.cur.annotations.filter(x => x !== a); front ? list.push(a) : list.unshift(a); S.cur.annotations = list; }); }
function buildSelbar(a) {
  const sized = a.t === 'text' || a.t === 'step', fillable = a.t === 'rect' || a.t === 'ellipse';
  selbar.innerHTML = `<div class="sw">${SWATCH.map(c => `<button data-c="${c}" style="--c:${c}" title="${c}" aria-label="Colour ${c}"></button>`).join('')}<label class="cpick" title="Any colour"><input type="color" aria-label="Any colour"></label></div><span class="sep"></span>`
    + (sized ? `<button data-s="-1" title="Smaller">A−</button><button data-s="1" title="Bigger">A+</button>` : `<button data-w="2" title="Thin">S</button><button data-w="4" title="Medium">M</button><button data-w="8" title="Thick">L</button>`)
    + (fillable ? `<button data-a="fill" title="Fill" aria-label="Fill">${SVG(IC.fill)}</button>` : '')
    + `<span class="sep"></span><button data-a="dup" title="Duplicate (Ctrl+D)" aria-label="Duplicate">${SVG(IC.dup)}</button><button data-a="front" title="Bring to front (Ctrl+])" aria-label="Bring to front">${SVG(IC.front)}</button><button data-a="back" title="Send to back (Ctrl+[)" aria-label="Send to back">${SVG(IC.back)}</button><button data-a="del" class="danger" title="Delete (Del)" aria-label="Delete">${SVG(IC.del)}</button>`;
  selbar.querySelector('input[type=color]').oninput = e => editSel(x => { x.color = e.target.value; });
}
selbar.addEventListener('mousedown', e => e.stopPropagation()); // clicks here never reach the canvas
selbar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.c) editSel(a => { a.color = d.c; });
  else if (d.w) editSel(a => { a.w = +d.w; });
  else if (d.s) editSel(a => { a.size = Math.max(8, Math.min(400, Math.round((a.size || 28) * (+d.s > 0 ? 1.2 : 1 / 1.2)))); });
  else ({ fill: () => editSel(a => { a.fill = !a.fill; }), dup: dupSel, front: () => orderSel(true), back: () => orderSel(false), del: delSel })[d.a]?.();
});
function paintSelbar() {
  const a = S.sel, show = !!(a && a._cb && S.tab === 'annotate' && !S.drag && !pan);
  if (!show) { selbar.hidden = true; barFor = null; return; }
  if (barFor !== a) { barFor = a; buildSelbar(a); }
  selbar.hidden = false;
  for (const b of selbar.querySelectorAll('[data-c]')) b.setAttribute('aria-pressed', b.dataset.c.toLowerCase() === String(a.color).toLowerCase());
  for (const b of selbar.querySelectorAll('[data-w]')) b.setAttribute('aria-pressed', +b.dataset.w === +a.w);
  selbar.querySelector('[data-a=fill]')?.setAttribute('aria-pressed', !!a.fill);
  selbar.querySelector('input[type=color]').value = /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : '#ff3b5c';
  // above the mark, or below it when there's no room; always inside the stage
  const st = box(), w = selbar.offsetWidth, h = selbar.offsetHeight, c = a._cb, gap = 14;
  const sx = v => (v - V.x) * V.z, sy = v => (v - V.y) * V.z;
  let top = sy(c[1]) - h - gap; if (top < 8) top = sy(c[3]) + gap; if (top + h > st.h - 60) top = Math.max(8, Math.min(st.h - h - 60, sy(c[1]) + 8));
  const left = clamp((sx(c[0]) + sx(c[2])) / 2 - w / 2, 8, st.w - w - 8);
  selbar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

/* ---------- viewport: zoom and pan ---------- */
// V.z: CSS pixels per picture pixel. (V.x, V.y): the picture point under the stage's top-left corner.
// mode 'fit' shows the whole picture, 'width' fills the width (tall pages scroll), 'free' is wherever you zoomed or panned.
const V = { mode: 'fit', z: 1, x: 0, y: 0, W: 1, H: 1, id: null };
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
  const p = LOOK.size(f, S.bmp[f.id], { full: S.tab === 'crop' });
  if (V.id !== f.id) { // a new picture: tall pages open filling the width, at the top; everything else fits
    V.id = f.id; V.W = p.W; V.H = p.H; V.mode = fitZ('fit') * p.W < (box().w - 2 * GAP) * .45 ? 'width' : 'fit'; V.y = -Infinity;
  }
  V.W = p.W; V.H = p.H;
  if (V.mode !== 'free') V.z = fitZ(V.mode);
  clampView();
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Zoom by factor k keeping the picture point under (cx, cy) (client coordinates) still.
function zoomBy(k, cx, cy) {
  if (!S.cur) return; const r = stageEl.getBoundingClientRect(); cx ??= r.left + r.width / 2; cy ??= r.top + r.height / 2;
  const px = V.x + (cx - r.left) / V.z, py = V.y + (cy - r.top) / V.z;
  V.z = clamp(V.z * k, ZMIN, ZMAX); V.x = px - (cx - r.left) / V.z; V.y = py - (cy - r.top) / V.z; V.mode = 'free'; clampView(); drawSoon();
}
// Animated change of view (buttons and keys); the wheel and pinches move directly.
let anim = 0;
function viewTo(mode) {
  const f = S.cur; if (!f) return; cancelAnimationFrame(anim);
  const from = { z: V.z, x: V.x, y: V.y }, save = { ...V };
  if (mode === 'actual') { const r = stageEl.getBoundingClientRect(), cx = V.x + r.width / 2 / V.z, cy = V.y + r.height / 2 / V.z; V.mode = 'free'; V.z = actual(); V.x = cx - r.width / 2 / V.z; V.y = cy - r.height / 2 / V.z; }
  else { V.mode = mode; V.z = fitZ(mode); if (mode === 'width') V.y = save.mode === 'width' ? V.y : -Infinity; }
  clampView(); const to = { z: V.z, x: V.x, y: V.y }, endMode = V.mode;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { drawSoon(); return; }
  V.mode = 'free'; const t0 = performance.now(), D = 240;
  const step = now => {
    const u = Math.min(1, (now - t0) / D), e = 1 - (1 - u) ** 3;
    V.z = from.z * (to.z / from.z) ** e; V.x = from.x + (to.x - from.x) * e; V.y = from.y + (to.y - from.y) * e;
    if (u < 1) { draw(); anim = requestAnimationFrame(step); } else { V.mode = endMode; Object.assign(V, to); draw(); }
  };
  anim = requestAnimationFrame(step);
}
// wheel: scroll; with Ctrl/⌘ (and trackpad pinches, which arrive that way): zoom around the pointer
stageEl.addEventListener('wheel', e => {
  if (!S.cur) return; e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box().h : 1;
  if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * unit * .0022), e.clientX, e.clientY);
  else { const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY * unit;
    V.x += dx / V.z; V.y += dy / V.z; if (V.mode === 'fit') V.mode = 'free'; clampView(); drawSoon(); }
}, { passive: false });
// pan: hold Space, or the middle button, or drag in a panel where dragging draws nothing
let pan = null, space = false;
const panning = e => e.button === 1 || space || (e.button === 0 && S.tab !== 'annotate' && S.tab !== 'crop' && S.tab !== 'colors');
stageEl.addEventListener('mousedown', e => {
  if (!S.cur || !panning(e) || e.target.closest('.hud, #mini')) return;
  e.preventDefault(); e.stopPropagation(); pan = { cx: e.clientX, cy: e.clientY, x: V.x, y: V.y }; stageEl.classList.add('panning');
}, true);
window.addEventListener('mousemove', e => { if (!pan) return; V.x = pan.x - (e.clientX - pan.cx) / V.z; V.y = pan.y - (e.clientY - pan.cy) / V.z; if (V.mode === 'fit') V.mode = 'free'; clampView(); drawSoon(); });
window.addEventListener('mouseup', () => { if (pan) { pan = null; stageEl.classList.remove('panning'); } });
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !/range|checkbox|color/.test(document.activeElement.type);
addEventListener('keydown', e => {
  if (e.code === 'Space' && !typing() && !e.repeat && S.cur) { e.preventDefault(); space = true; stageEl.classList.add('can-pan'); }
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !S.cur || typing()) return;
  const k = { '0': 'fit', '1': 'actual', '2': 'width' }[e.key];
  if (k) { e.preventDefault(); viewTo(k); }
  else if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomBy(1.25); }
  else if (e.key === '-') { e.preventDefault(); zoomBy(1 / 1.25); }
});
addEventListener('keyup', e => { if (e.code === 'Space') { space = false; stageEl.classList.remove('can-pan'); } });
addEventListener('blur', () => { space = false; stageEl.classList.remove('can-pan'); });

// zoom controls
const zoomHud = $('#zoom');
zoomHud.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  ({ out: () => zoomBy(1 / 1.25), in: () => zoomBy(1.25), fit: () => viewTo('fit'), width: () => viewTo('width'), actual: () => viewTo('actual') })[b.dataset.z]?.();
});
function paintZoom() {
  zoomHud.hidden = !S.cur;
  $('#zpct').textContent = Math.round(V.z / actual() * 100) + '%';
  for (const b of zoomHud.querySelectorAll('[data-z=fit],[data-z=width]')) b.setAttribute('aria-pressed', V.mode === b.dataset.z);
}

// minimap: the whole picture with the visible part framed, for pictures bigger than the stage. Drag it to move around.
const mini = $('#mini'), miniCv = mini.querySelector('canvas'), miniVp = mini.querySelector('i');
let miniKey = '', miniT = 0, M = null;
function paintMini() {
  const b = box(), show = V.W * V.z > b.w + 1 || V.H * V.z > b.h + 1;
  mini.hidden = !show; if (!show) return;
  const maxW = 120, maxH = b.h - 32, s = Math.min(maxW / V.W, maxH / V.H), w = Math.max(8, Math.round(V.W * s)), h = Math.max(8, Math.round(V.H * s));
  M = { s, w, h }; mini.style.width = w + 'px'; mini.style.height = h + 'px';
  // the frame for what is visible
  const x0 = clamp(V.x, 0, V.W), y0 = clamp(V.y, 0, V.H), x1 = clamp(V.x + b.w / V.z, 0, V.W), y1 = clamp(V.y + b.h / V.z, 0, V.H);
  Object.assign(miniVp.style, { left: x0 * s + 'px', top: y0 * s + 'px', width: Math.max(4, (x1 - x0) * s) + 'px', height: Math.max(4, (y1 - y0) * s) + 'px' });
  // the picture itself is redrawn only when it changes, and not while you drag
  const f = S.cur, key = f.id + '|' + w + 'x' + h + '|' + S.hi + '|' + S.tab + '|' + JSON.stringify(f.settings).length + '|' + (f.annotations || []).length;
  if (key === miniKey) return; clearTimeout(miniT);
  miniT = setTimeout(() => { if (S.drag) { miniKey = ''; return; } miniKey = key; const d = devicePixelRatio || 1;
    LOOK.render(f, miniCv, S.bmp[f.id], S.bgi[f.id], { full: S.tab === 'crop', fit: { w: w * d, h: h * d } }); }, miniKey ? 150 : 0);
}
const miniGo = e => { const r = mini.getBoundingClientRect(), b = box(); V.x = (e.clientX - r.left) / M.s - b.w / V.z / 2; V.y = (e.clientY - r.top) / M.s - b.h / V.z / 2; if (V.mode === 'fit') V.mode = 'free'; clampView(); drawSoon(); };
mini.addEventListener('pointerdown', e => { if (!M) return; e.preventDefault(); mini.setPointerCapture(e.pointerId); miniGo(e); mini.onpointermove = miniGo; });
mini.addEventListener('pointerup', () => { mini.onpointermove = null; });

// Grab points for resizing: corners for boxes, ends and a bend point for lines and arrows, the rim for the magnifier, a corner for text.
function handles(a) {
  if (!a || !a._cb) return [];
  if (a._h && a._h.p1) return [['p1', a._h.p1], ['p2', a._h.p2], ['mid', a._h.mid]];
  if (a.t === 'mag' && a._h) return [['edge', a._h.edge]];
  const [x1, y1, x2, y2] = a._cb;
  if (['rect', 'ellipse', 'hl', 'blur', 'spot'].includes(a.t)) return [['nw', [x1, y1]], ['ne', [x2, y1]], ['sw', [x1, y2]], ['se', [x2, y2]]];
  if (a.t === 'text') return [['se', [x2, y2]]];
  return [];
}

/* ---------- state ---------- */
const snap = () => JSON.stringify({ s: S.cur.settings, a: S.cur.annotations }, (k, v) => k[0] === '_' ? undefined : v);
function pushHist() {
  const s = snap(); if (S.hist[S.hi] === s) return;
  S.hist = S.hist.slice(0, S.hi + 1); S.hist.push(s); if (S.hist.length > 80) S.hist.shift(); S.hi = S.hist.length - 1; syncUndo();
}
function restore(i) {
  if (i < 0 || i >= S.hist.length) return;
  S.hi = i; const o = JSON.parse(S.hist[i]); S.cur.settings = o.s; S.cur.annotations = o.a; S.sel = null; save(); renderAll();
}
const syncUndo = () => { $('#undo').disabled = S.hi <= 0; $('#redo').disabled = S.hi >= S.hist.length - 1; };
let saveT;
function save() { clearTimeout(saveT); const f = S.cur; if (f) saveT = setTimeout(() => DB.put(f), 400); }
const commit = () => { pushHist(); save(); };
// Every screenshot starts exactly as captured: no padding, frame, shadow or backdrop until you add them here.
async function ensure(f) {
  f.settings = LOOK.norm(f.settings);
  if (!S.bmp[f.id]) S.bmp[f.id] = await createImageBitmap(f.src);
  if (f.bgImg && !S.bgi[f.id]) S.bgi[f.id] = await createImageBitmap(await (await fetch(f.bgImg)).blob()).catch(() => null);
}
async function select(f) {
  if (S.cur) { clearTimeout(saveT); await DB.put(S.cur); }
  S.cur = f || null; S.sel = null; S.drag = null;
  if (f) { await ensure(f); S.hist = [snap()]; S.hi = 0; }
  renderAll();
}
function renderAll() {
  const f = S.cur;
  $('#pin').textContent = f && f.pinned ? '★ Pinned' : '☆ Pin'; $('#empty').hidden = !!f; cv.hidden = !f; $('#name').value = f ? f.name : '';
  buildPanel(); buildRail(); buildStrip(); syncUndo(); draw(); paintInfo();
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- controls ---------- */
function sliderRaw(label, getv, setv, min, max, unit = 'px', step = 1) {
  const v = getv(), r = el('input', { type: 'range', min, max, step, value: v }), n = el('input', { type: 'number', min, max: max * 4, step, value: v });
  const apply = (x, cap) => { x = Math.max(min, Math.min(cap, +x || 0)); setv(x); r.value = n.value = x; draw(); };
  r.oninput = () => apply(r.value, max); n.oninput = () => apply(n.value, max * 4); r.onchange = n.onchange = commit; // typed numbers may go past the slider
  return el('div', { class: 'row' }, el('div', { class: 'lbl' }, label, el('span', { class: 'val' }, n, unit)), r);
}
const slider = (label, path, min, max, unit) => sliderRaw(label, () => get(S.cur.settings, path), v => set(S.cur.settings, path, v), min, max, unit);
function seg(label, getv, opts, onpick, cls = '') {
  return el('div', { class: 'row' }, label ? el('div', { class: 'lbl' }, label) : '',
    el('div', { class: 'seg ' + cls }, opts.map(([v, t, tip]) => el('button', { class: getv() === v ? 'on' : '', textContent: t, title: tip || '', onclick: () => { onpick(v); commit(); buildPanel(); draw(); } }))));
}
const segP = (label, path, opts, cls) => seg(label, () => get(S.cur.settings, path), opts, v => set(S.cur.settings, path, v), cls);
function color(label, getv, setv, after) {
  const i = el('input', { type: 'color', value: getv() });
  i.oninput = () => { setv(i.value); draw(); }; i.onchange = () => { commit(); after && after(); };
  return el('div', { class: 'row lbl' }, label, i);
}
const colorP = (label, path) => color(label, () => get(S.cur.settings, path), v => set(S.cur.settings, path, v));
function text(label, path, ph) {
  const i = el('input', { class: 'txt', type: 'text', placeholder: ph || '', value: get(S.cur.settings, path) });
  i.oninput = () => { set(S.cur.settings, path, i.value); draw(); }; i.onchange = commit;
  return el('div', { class: 'row' }, el('div', { class: 'lbl' }, label), i);
}
const head = (t, d) => [el('h2', {}, t), el('div', { class: 'desc' }, d)];
const h3 = t => el('h3', {}, t);
function swatch(paint, on, title, onclick) { const c = el('canvas', { width: 96, height: 60 }); paint(c.getContext('2d'), 96, 60); return el('button', { class: 'sw' + (on ? ' on' : ''), title, onclick }, c); }

const PANELS = {
  backdrop() {
    const st = S.cur.settings, b = st.bg, n = head('Looks', 'Screenshots start plain, exactly as captured. One press adds a style to this picture only.');
    n.push(el('div', { class: 'looks' }, Object.entries(LOOK.PRESETS).map(([id, p]) => el('button', { textContent: p.name, onclick: () => applyPreset(id) }))));
    n.push(h3('Backdrop'), seg('', () => b.type, [['none', 'None'], ['wall', 'Wallpaper'], ['gradient', 'Gradient'], ['solid', 'Solid'], ['blur', 'Blurred'], ['image', 'Image']], v => { b.type = v; if (v !== 'none' && !st.pad.some(Boolean)) { st.pad = [64, 64, 64, 64]; } }));
    if (b.type === 'wall') n.push(el('div', { class: 'sws walls' }, WALL.list().map(w => swatch((c, W, H) => c.drawImage(WALL.render(w.id, 192, 120), 0, 0, W, H), b.wall === w.id, w.name, () => { b.wall = w.id; commit(); buildPanel(); draw(); }))));
    else if (b.type === 'gradient') {
      n.push(el('div', { class: 'sws' }, GRADS.map(([c1, c2]) => el('button', {
        class: 'sw' + (b.c1 === c1 && b.c2 === c2 ? ' on' : ''), style: `background:linear-gradient(135deg,${c1},${c2})`,
        onclick: () => { b.c1 = c1; b.c2 = c2; commit(); buildPanel(); draw(); } }))));
      n.push(color('Start', () => b.c1, v => b.c1 = v), color('End', () => b.c2, v => b.c2 = v), slider('Angle', 'bg.angle', 0, 360, '°'));
    } else if (b.type === 'solid') n.push(colorP('Color', 'bg.color'));
    else if (b.type === 'blur') n.push(slider('Blur', 'bg.blur', 5, 120));
    else if (b.type === 'image') {
      const fi = el('input', { type: 'file', accept: 'image/*', hidden: true });
      fi.onchange = async () => {
        const r = new FileReader(); r.onload = async () => { S.cur.bgImg = r.result; delete S.bgi[S.cur.id]; await ensure(S.cur); commit(); draw(); }; r.readAsDataURL(fi.files[0]);
      };
      n.push(fi, el('button', { class: 'wide', textContent: S.cur.bgImg ? 'Replace image' : 'Choose image', onclick: () => fi.click() }));
    }
    return n;
  },
  layout() {
    const st = S.cur.settings, n = head('Layout', 'Padding, canvas shape, corners, shadow and border.');
    n.push(seg('', () => st.link ? 'a' : 'e', [['a', 'All sides'], ['e', 'Each side']], v => { st.link = v === 'a'; }));
    if (st.link) n.push(sliderRaw('Padding', () => st.pad[0], v => st.pad = [v, v, v, v], 0, 300));
    else ['Top', 'Right', 'Bottom', 'Left'].forEach((l, i) => n.push(sliderRaw(l, () => st.pad[i], v => st.pad[i] = v, 0, 300)));
    n.push(h3('Canvas shape'), segP('', 'ratio', [['auto', 'Auto'], ['16:9', 'YouTube 16:9'], ['9:16', 'TikTok 9:16'], ['1:1', 'Instagram 1:1'], ['4:3', 'Standard 4:3'], ['3:4', 'Portrait 3:4']], 'two'));
    n.push(h3('Corners and size'), slider('Screenshot corners', 'radius', 0, 60), slider('Backdrop corners', 'bdRadius', 0, 120), slider('Screenshot size', 'size', 30, 130, '%'));
    n.push(h3('Shadow'), segP('', 'shadowKind', [['none', 'None'], ['soft', 'Soft'], ['medium', 'Medium'], ['hard', 'Hard'], ['glow', 'Glow']]), slider('Shadow size', 'shadow', 0, 160), colorP('Shadow color', 'shadowColor'));
    n.push(h3('Border'), slider('Border width', 'border', 0, 20), colorP('Border color', 'borderColor'));
    n.push(el('button', { class: 'wide', textContent: 'Apply this look to all frames', onclick: applyAll }));
    return n;
  },
  mockup() {
    const n = head('Frame', 'Wrap the screenshot in a window or a device.');
    n.push(segP('', 'mockup', [['none', 'None'], ['browser-light', 'Browser light'], ['browser-dark', 'Browser dark'], ['window-light', 'Window light'], ['window-dark', 'Window dark'], ['phone', 'Phone'], ['tablet', 'Tablet']]));
    if (/^(browser|window)/.test(S.cur.settings.mockup)) n.push(text('Title', 'mockTitle', 'Defaults to the page address'));
    return n;
  },
  annotate() {
    const n = head('Annotate', 'Draw on the screenshot. Press a tool’s letter to pick it, Esc for Select. Drag a selected mark’s handles to resize or bend it.');
    n.push(el('div', { class: 'seg tools' }, TOOLS.map(([v, t, k]) => el('button', { class: S.tool === v ? 'on' : '', title: `${t} (${k})`, onclick: () => setTool(v) }, t, el('kbd', {}, k)))));
    const A = S.ann, sel = () => S.sel, both = (key, v) => { A[key] = v; if (sel() && key in sel()) sel()[key] = v; };
    const cur = key => sel() && sel()[key] != null ? sel()[key] : A[key];
    n.push(color('Color', () => cur('color'), v => both('color', v)));
    n.push(sliderRaw('Stroke', () => cur('w'), v => both('w', v), 1, 24));
    n.push(sliderRaw('Text and step size', () => cur('size'), v => both('size', v), 10, 120));
    const T = sel() ? sel().t : S.tool;
    if (T === 'text') {
      n.push(seg('Font', () => cur('font') || 'sans', [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono'], ['round', 'Rounded'], ['hand', 'Hand']], v => both('font', v)));
      n.push(seg('Background', () => (sel() ? sel().bg : A.tbg) ? 'pill' : 'none', [['none', 'None'], ['pill', 'Dark pill']], v => { const x = v === 'pill' ? 'rgba(15,16,20,.78)' : ''; A.tbg = x; if (sel()) sel().bg = x; }));
    }
    if (T === 'mag') n.push(sliderRaw('Magnify', () => cur('mag') || 2, v => both('mag', v), 1, 10, '×', .5));
    if (T === 'spot') n.push(sliderRaw('Dim', () => sel() && sel().dim != null ? sel().dim : 55, v => { S.cur.annotations.filter(a => a.t === 'spot').forEach(a => a.dim = v); }, 10, 90, '%'));
    n.push(el('label', { class: 'row lbl' }, 'Fill boxes and ellipses', Object.assign(el('input', { type: 'checkbox', checked: !!cur('fill') }), { onchange: e => { both('fill', e.target.checked); commit(); draw(); } })));
    n.push(el('label', { class: 'row lbl' }, 'Shadow under marks', Object.assign(el('input', { type: 'checkbox', checked: !!cur('shadow') }), { onchange: e => { both('shadow', e.target.checked); commit(); draw(); } })));
    if (sel() && sel().cx != null) n.push(el('button', { class: 'wide', textContent: 'Straighten', onclick: () => { delete sel().cx; delete sel().cy; commit(); buildPanel(); draw(); } }));
    n.push(el('button', { class: 'wide', textContent: 'Delete selected (Del)', onclick: delSel }), el('button', { class: 'wide', textContent: 'Clear all', onclick: () => { S.cur.annotations = []; S.sel = null; commit(); draw(); } }));
    return n;
  },
  crop() {
    const c = S.cur.settings.crop, n = head('Crop', 'Drag over the screenshot to choose the area to keep.');
    n.push(el('div', { class: 'desc' }, c ? `Current crop: ${Math.round(c.w)} × ${Math.round(c.h)} px` : 'Not cropped.'),
      el('button', { class: 'wide', textContent: 'Reset crop', onclick: () => { S.cur.settings.crop = null; commit(); buildPanel(); draw(); } }));
    return n;
  },
  brand() {
    const n = head('Brand', 'Add a text watermark.');
    n.push(text('Text', 'brand.text', 'yoursite.com'), segP('Position', 'brand.pos', [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right'], ['c', 'Center']]),
      slider('Opacity', 'brand.opacity', 10, 100, '%'), slider('Size', 'brand.size', 40, 300, '%'));
    return n;
  }
};
const TABS = [['backdrop', 'Looks', 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.5-4-8.5-9-8.5zM7.5 11.5h0M10 7.5h0M14.5 7.5h0'],
  ['layout', 'Layout', 'M4 4h16v16H4zM8 8h8v8H8z'], ['mockup', 'Frame', 'M3 5h18v14H3zM3 9h18M6 7h0M8.5 7h0'], ['annotate', 'Annotate', 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3'],
  ['crop', 'Crop', 'M6 2v16h16M2 6h16v16'], ['colors', 'Colours', 'M15 4l5 5-9.5 9.5H5.5v-5zM13 6l5 5M3 21h4'], ['brand', 'Brand', 'M4 4h8l8 8-8 8-8-8zM8.5 8.5h0']];
PANELS.colors = () => {
  const n = [el('h2', {}, 'Colours'), el('div', { class: 'desc' }, 'Click the picture to pick a colour. The two newest are checked for contrast.')];
  if (window.EyeDropper) n.push(el('button', { class: 'wide', textContent: 'Pick from anywhere on screen', onclick: pickFromScreen }));
  if (swatches.length >= 2) {
    const fg = fromHex(swatches[0]), bg = fromHex(swatches[1]), r = contrast(fg, bg), pass = (v, t) => el('span', { class: 'wc ' + (v >= t ? 'ok' : 'no') }, (v >= t ? '✓ ' : '✕ '));
    const row = (label, t) => el('div', { class: 'wcr' }, pass(r, t), label, el('small', {}, `${t}:1`));
    n.push(el('div', { class: 'contrast' },
      el('div', { class: 'cprev', style: `color:${swatches[0]};background:${swatches[1]}` }, el('b', {}, 'Aa'), el('span', {}, 'The quick brown fox')),
      el('div', { class: 'cratio' }, el('b', { id: 'cratio' }, r.toFixed(2) + ' : 1'), el('button', { class: 'cswap', title: 'Swap text and background', textContent: '⇅', onclick: () => { [swatches[0], swatches[1]] = [swatches[1], swatches[0]]; keepSwatches(); buildPanel(); } })),
      row('Text (AA)', 4.5), row('Large text (AA)', 3), row('Text (AAA)', 7), row('Large text (AAA)', 4.5), row('Buttons, icons, borders', 3)));
  }
  n.push(el('h3', {}, swatches.length ? 'Picked' : 'Nothing picked yet'));
  for (const h of swatches) {
    const f = formats(fromHex(h));
    n.push(el('div', { class: 'swrow' }, el('i', { style: `background:${h}` }),
      el('div', { class: 'fmts' }, ...Object.entries(f).map(([k, v]) => el('button', { title: `Copy ${v}`, onclick: () => copyText(v) }, el('small', {}, k), ' ', v))),
      el('button', { class: 'x', title: 'Remove', textContent: '×', onclick: () => { swatches = swatches.filter(x => x !== h); keepSwatches(); buildPanel(); } })));
  }
  if (swatches.length) n.push(el('button', { class: 'wide', textContent: 'Clear all', onclick: () => { swatches = []; keepSwatches(); buildPanel(); } }));
  return n;
};
function buildPanel() { $('#panel').replaceChildren(...(S.cur ? PANELS[S.tab]() : [])); }
const railIcon = d => { const i = el('i'); i.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`; return i; };
function buildRail() {
  $('#rail').replaceChildren(...TABS.map(([k, t, d]) => el('button', { class: S.tab === k ? 'on' : '', onclick: () => transition(() => { S.tab = k; S.sel = null; buildRail(); buildPanel(); draw(); }) }, el('span', { class: 'pill' }), railIcon(d), t)));
}
function setTool(v) { S.tool = v; if (v !== 'select') S.sel = null; if (S.tab !== 'annotate') { S.tab = 'annotate'; buildRail(); } buildPanel(); draw(); }
function applyPreset(id) {
  const st = S.cur.settings, keep = { crop: st.crop, mockTitle: st.mockTitle, brand: st.brand };
  S.cur.settings = { ...LOOK.preset(id), ...keep }; commit(); buildPanel(); draw();
}
function buildStrip() {
  const th = S.frames.map((f, i) => {
    const u = S.urls[f.id] || (S.urls[f.id] = URL.createObjectURL(f.thumb || f.src));
    return el('div', { class: 'th' + (S.cur === f ? ' on' : ''), onclick: () => select(f) }, el('img', { src: u }), el('b', {}, String(i + 1)),
      el('u', { textContent: '✕', onclick: e => { e.stopPropagation(); removeFrame(f); } }));
  });
  $('#strip').replaceChildren(...th, el('button', { class: 'add', textContent: '+ Add', onclick: () => $('#file').click() }),
    ...(S.frames.length > 1 && S.cur ? [el('button', { class: 'add cmp', textContent: 'Compare…', title: 'Mark what changed since another screenshot', onclick: () => openPalette('Compare with ') })] : []));
}
async function removeFrame(f) {
  if (!confirm('Delete this frame?')) return;
  const i = S.frames.indexOf(f); await DB.del(f.id); S.frames.splice(i, 1);
  if (S.cur === f) { S.cur = null; await select(S.frames[Math.min(i, S.frames.length - 1)]); } else renderAll();
}
function applyAll() {
  const keep = JSON.parse(JSON.stringify(S.cur.settings)); keep.crop = null; keep.mockTitle = '';
  S.frames.forEach(f => { if (f !== S.cur) { f.settings = JSON.parse(JSON.stringify(keep)); f.bgImg = S.cur.bgImg; delete S.bgi[f.id]; DB.put(f); } });
  toast('Look applied to all frames');
}
function delSel() { if (!S.sel) return; S.cur.annotations = S.cur.annotations.filter(a => a !== S.sel); S.sel = null; commit(); buildPanel(); draw(); }

/* ---------- canvas interaction ---------- */
const pt = e => { const r = cv.getBoundingClientRect(); return { x: V.x + (e.clientX - r.left) / V.z, y: V.y + (e.clientY - r.top) / V.z }; }; // client → picture pixels
const toImg = p => { const L = cv._L; return { x: (p.x - L.ix) / L.k + L.cr.x, y: (p.y - L.iy) / L.k + L.cr.y }; };
const hitAt = p => [...S.cur.annotations].reverse().find(a => a._cb && p.x >= a._cb[0] - 8 && p.x <= a._cb[2] + 8 && p.y >= a._cb[1] - 8 && p.y <= a._cb[3] + 8);
const handleAt = p => { const hs = handleSize() * 1.2; return handles(S.sel).find(([, q]) => Math.abs(p.x - q[0]) <= hs && Math.abs(p.y - q[1]) <= hs); };
cv.addEventListener('mousedown', e => {
  const f = S.cur; if (!f || !cv._L || (S.tab !== 'annotate' && S.tab !== 'crop')) return;
  const p = pt(e), i = toImg(p), A = S.ann;
  if (S.tab === 'crop') { S.drag = { crop: true, a: p, b: p }; return; }
  if (S.sel) { const h = handleAt(p); if (h) { S.drag = { handle: h[0], a: S.sel, moved: false }; return; } }
  const T = S.tool;
  if (T === 'select') { S.sel = hitAt(p) || null; if (S.sel) S.drag = { move: true, last: p, moved: false }; buildPanel(); draw(); return; }
  const base = { id: uid(), t: T, x1: i.x, y1: i.y, x2: i.x, y2: i.y, color: A.color, w: A.w, fill: A.fill, shadow: A.shadow };
  if (T === 'text') { const t = prompt('Text'); if (t) { f.annotations.push({ ...base, text: t, size: A.size, font: A.font, bg: A.tbg }); commit(); draw(); } return; }
  if (T === 'step') { const n = f.annotations.filter(a => a.t === 'step').length + 1; f.annotations.push({ ...base, n, size: A.size }); commit(); draw(); return; }
  if (T === 'mag') base.mag = A.mag;
  if (T === 'pen') base.pts = [[i.x, i.y]];
  f.annotations.push(base); S.drag = { draw: base };
});
cv.addEventListener('dblclick', e => {
  if (S.tab !== 'annotate' || !cv._L) return;
  const a = hitAt(pt(e)); if (a && a.t === 'text') { const t = prompt('Text', a.text); if (t) { a.text = t; commit(); draw(); } }
});
window.addEventListener('mousemove', e => {
  const d = S.drag; if (!d || !S.cur || !cv._L) return; const p = pt(e), i = toImg(p), L = cv._L;
  if (d.draw) { if (d.draw.pts) d.draw.pts.push([i.x, i.y]); d.draw.x2 = i.x; d.draw.y2 = i.y; }
  else if (d.handle) {
    const a = d.a, h = d.handle; d.moved = true;
    if (h === 'p1') { a.x1 = i.x; a.y1 = i.y; } else if (h === 'p2' || h === 'edge') { a.x2 = i.x; a.y2 = i.y; }
    else if (h === 'mid') { a.cx = 2 * i.x - (a.x1 + a.x2) / 2; a.cy = 2 * i.y - (a.y1 + a.y2) / 2; } // the curve passes through the point you drag
    else if (a.t === 'text') { const h0 = (a._cb[3] - a._cb[1]) || 1, want = Math.max(4, p.y - a._cb[1]); a.size = Math.max(8, Math.min(400, Math.round(a.size * want / h0))); }
    else { // a corner moves only its own two edges
      const left = h[1] === 'w', top = h[0] === 'n';
      a[left === (a.x1 <= a.x2) ? 'x1' : 'x2'] = i.x; a[top === (a.y1 <= a.y2) ? 'y1' : 'y2'] = i.y;
    }
  } else if (d.move) {
    const dx = (p.x - d.last.x) / L.k, dy = (p.y - d.last.y) / L.k, a = S.sel; d.last = p; d.moved = true;
    a.x1 += dx; a.x2 += dx; a.y1 += dy; a.y2 += dy; if (a.cx != null) { a.cx += dx; a.cy += dy; } if (a.pts) a.pts = a.pts.map(q => [q[0] + dx, q[1] + dy]);
  } else if (d.crop) d.b = p;
  drawSoon();
});
window.addEventListener('mouseup', () => {
  const d = S.drag; if (!d) return; S.drag = null; const f = S.cur;
  if (d.draw) {
    const a = d.draw;
    if (Math.abs(a.x2 - a.x1) + Math.abs(a.y2 - a.y1) < 4 && !a.pts) f.annotations = f.annotations.filter(x => x !== a);
    else { commit(); if (S.tool !== 'pen') { S.sel = a; buildPanel(); } }
  } else if (d.move || d.handle) { if (d.moved) commit(); }
  else if (d.crop) {
    const a = toImg(d.a), b = toImg(d.b), c = cv._L.cr;
    const x1 = Math.max(c.x, Math.min(a.x, b.x)), y1 = Math.max(c.y, Math.min(a.y, b.y)), x2 = Math.min(c.x + c.w, Math.max(a.x, b.x)), y2 = Math.min(c.y + c.h, Math.max(a.y, b.y));
    if (x2 - x1 > 10 && y2 - y1 > 10) { f.settings.crop = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }; pushHist(); save(); buildPanel(); }
  }
  draw();
});

/* ---------- export ---------- */
const FMT = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] };
async function renderBlob(f, type = 'image/png') {
  await ensure(f); const c = document.createElement('canvas');
  LOOK.render(f, c, S.bmp[f.id], S.bgi[f.id], { flat: type === 'image/jpeg' }); // JPEG has no transparency: lay it on white so corners don't turn black
  return new Promise(r => c.toBlob(r, type, .92));
}
const fname = f => (f.name || 'screenshot').replace(/[\\/:*?"<>|]/g, '-');
const ftype = () => FMT[$('#fmt').value] || FMT.png;
let tt; function toast(m, ms = 2400) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), ms); }
async function copy() {
  if (!S.cur) return;
  try { const b = await renderBlob(S.cur); await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); toast('Copied to clipboard'); }
  catch (e) { toast('Copy was blocked by the browser. Click on this page and try again, or use Download.', 4000); }
}
$('#fmt').onchange = () => chrome.storage.local.set({ shotFmt: $('#fmt').value });
$('#dl').onclick = async () => { if (!S.cur) return; const [t, x] = ftype(); await saveBlob(await renderBlob(S.cur, t), `${fname(S.cur)}.${x}`); };
$('#copy').onclick = copy;
$('#share').onclick = async () => {
  if (!S.cur) return; const b = await renderBlob(S.cur), file = new File([b], fname(S.cur) + '.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(() => { }); else { await copy(); toast('Sharing isn’t available here. Copied instead.'); }
};
$('#zip').onclick = async () => {
  if (!S.frames.length) return; const [t, x] = ftype(), files = [];
  toast('Building ZIP…');
  for (let i = 0; i < S.frames.length; i++) { const f = S.frames[i]; files.push({ name: `${i + 1}-${fname(f)}.${x}`, data: new Uint8Array(await (await renderBlob(f, t)).arrayBuffer()) }); }
  await saveBlob(makeZip(files), 'attention-export.zip');
};
$('#pin').onclick = () => { if (!S.cur) return; S.cur.pinned = !S.cur.pinned; DB.put(S.cur); renderAll(); };
$('#undo').onclick = () => restore(S.hi - 1);
$('#redo').onclick = () => restore(S.hi + 1);
$('#name').onchange = e => { if (S.cur) { S.cur.name = e.target.value; save(); buildStrip(); paintInfo(); } };

/* ---------- adding images ---------- */
async function addFiles(files) {
  let last;
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const bmp = await createImageBitmap(file), thumb = await makeThumb(bmp).catch(() => null), f = { id: uid(), name: (file.name || 'pasted image').replace(/\.[^.]+$/, ''), src: file, thumb, w: bmp.width, h: bmp.height, dpr: 1, title: '', url: '', created: Date.now(), settings: null, annotations: [] };
    await DB.put(f); S.frames.push(f); last = f;
  }
  if (last) await select(last);
}
$('#file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
document.addEventListener('paste', e => { if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return; const fs = [...(e.clipboardData?.files || [])]; if (fs.length) addFiles(fs); });
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); });
document.addEventListener('keydown', e => {
  const inField = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !/range|checkbox|color/.test(document.activeElement.type);
  if (inField) return; // typing in a field never triggers editor shortcuts
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); restore(e.shiftKey ? S.hi + 1 : S.hi - 1); }
  else if (mod && k === 'y') { e.preventDefault(); restore(S.hi + 1); }
  else if (mod && k === 'c' && !String(getSelection())) { e.preventDefault(); copy(); }
  else if (mod && k === 's') { e.preventDefault(); $('#dl').click(); }
  else if (mod && k === 'd' && S.sel) { e.preventDefault(); dupSel(); }
  else if (mod && (e.key === ']' || e.key === '[') && S.sel) { e.preventDefault(); orderSel(e.key === ']'); }
  else if (e.key === 'Delete' || e.key === 'Backspace') delSel();
  else if (e.key === 'Escape') { if (S.cur) setTool('select'); }
  else if (!mod && !e.altKey && S.cur) { const t = TOOLS.find(x => x[2].toLowerCase() === k); if (t) { e.preventDefault(); setTool(t[0]); } }
});

$('#info').addEventListener('click', e => { if (e.target.id === 'upd') { e.preventDefault(); updateFromPage(); } });
function paintInfo() {
  const f = S.cur; if (!f) { $('#info').innerHTML = ''; return; }
  const line = (f.pinned ? 'Pinned: kept in this browser' : 'Temporary copy. Pin to keep it here.') + (f.live ? ` · <a href="#" id="upd">Update from the page</a>${f.versions?.length ? ` · ${f.versions.length} earlier version${f.versions.length > 1 ? 's' : ''}` : ''}` : '');
  $('#info').innerHTML = `<b>${esc(f.name)}</b>${f.w} × ${f.h} px · ${S.frames.length} frame${S.frames.length > 1 ? 's' : ''}${f.cut ? ' · endless page cut at 80,000 px' : f.scaled ? ' · long page scaled to fit' : ''}<br>${line}`;
}
function showImport() {
  const o = el('div', { class: 'modal' }, el('div', {},
    el('div', { style: 'margin-bottom:14px' }, 'Choose images to import'), el('button', { class: 'primary', textContent: 'Choose files', onclick: () => { $('#file').click(); o.remove(); } }),
    el('button', { textContent: 'Cancel', style: 'margin-left:8px', onclick: () => o.remove() })));
  document.body.append(o); history.replaceState(null, '', location.pathname);
}

/* ---------- boot ---------- */
async function load() {
  S.frames = (await DB.all()).sort((a, b) => a.created - b.created);
  const id = location.hash.slice(1);
  if (id === 'import') showImport();
  await select((id === 'pinned' ? [...S.frames].reverse().find(f => f.pinned) : S.frames.find(f => f.id === id)) || S.cur && S.frames.find(f => f.id === S.cur.id) || S.frames[S.frames.length - 1]);
}
window.addEventListener('hashchange', load);
$('#imp').onclick = () => $('#file').click();
new ResizeObserver(() => draw()).observe($('#stage'));
chrome.runtime.sendMessage({ type: 'studio-open' }).catch(() => { });
chrome.storage.local.get('shotFmt').then(({ shotFmt }) => { if (shotFmt && FMT[shotFmt]) $('#fmt').value = shotFmt; load(); });

// Hooks for the end-to-end tests (module scope is not global).
Object.assign(globalThis, { S, LOOK, draw, V, compareWith, contrast, updateFromPage, compareVersion, select });

/* ---------- command palette ---------- */
const clickable = sel => { const b = $(sel); return b && !b.disabled && !b.hidden; };
initPalette({
  trigger: '#name',
  actions: () => [
    ...(S.cur ? TOOLS.map(([id, name, key]) => ({ id: 'tool-' + id, title: `${name} tool`, group: 'Annotate', icon: 'tool', keys: key, kw: 'draw annotate', run: () => setTool(id) })) : []),
    ...(S.cur ? Object.entries(LOOK.PRESETS).map(([id, p]) => ({ id: 'look-' + id, title: `Look: ${p.name}`, group: 'Looks', icon: 'look', kw: 'style preset frame backdrop', run: () => applyPreset(id) })) : []),
    ...[['#copy', 'Copy picture', 'copy', [MOD, 'C']], ['#dl', 'Download', 'download', [MOD, 'S']], ['#pin', S.cur?.pinned ? 'Unpin screenshot' : 'Pin screenshot', 'pin'],
      ['#share', 'Share', 'share'], ['#zip', 'Export all as ZIP', 'zip'], ['#undo', 'Undo', 'undo', [MOD, 'Z']], ['#redo', 'Redo', 'redo', [MOD, 'Y']], ['#imp', 'Import a picture', 'import']]
      .map(([sel, title, ic, keys]) => ({ id: 'studio' + sel, title, group: 'Studio', icon: ic, keys, hidden: !clickable(sel) || (!S.cur && sel !== '#imp'), run: () => $(sel).click() })),
    ...(S.cur ? S.frames.filter(f => f !== S.cur).map(f => ({ id: 'cmp-' + f.id, title: `Compare with “${f.name}”`, sub: `${f.w} × ${f.h} · marks what changed in this screenshot since that one`,
      group: 'Compare', icon: 'image', thumb: f.thumb || f.src, kw: 'diff difference before after changes compare', transient: true, run: () => compareWith(f) })) : []),
    { id: 'live-update', title: 'Update from the page', sub: S.cur?.live ? `Capture ${S.cur.live.mode === 'element' ? S.cur.live.label : S.cur.live.mode === 'full' ? 'the full page' : 'the same view'} again from ${S.cur.live.url}` : '',
      group: 'Live', icon: 'redo', kw: 'refresh recapture live again update latest', hidden: !S.cur?.live, run: updateFromPage },
    ...(S.cur?.versions || []).map((v, i) => ({ id: 'live-cmp-' + i, title: i ? `Compare with the version from ${ago2(v.at)}` : 'Compare with the previous version', sub: `${v.w} × ${v.h} · ${ago2(v.at)}`,
      group: 'Live', icon: 'image', kw: 'diff changes since before after version', transient: true, run: () => compareVersion(i) })),
    ...[['fit', 'Zoom to fit', [MOD, '0']], ['width', 'Zoom to fill the width', [MOD, '2']], ['actual', 'Zoom to actual pixels', [MOD, '1']]].map(([m, title, keys]) =>
      ({ id: 'zoom-' + m, title, group: 'View', icon: 'search', keys, kw: 'zoom view 100% fit scale', hidden: !S.cur, run: () => viewTo(m) })),
    { id: 'col-pick', title: 'Pick a colour from the picture', group: 'Colours', icon: 'look', kw: 'eyedropper color colour contrast wcag hex', hidden: !S.cur, run: () => { S.tab = 'colors'; buildRail(); buildPanel(); draw(); } },
    { id: 'col-screen', title: 'Pick a colour from anywhere on screen', group: 'Colours', icon: 'look', kw: 'eyedropper color colour', hidden: !window.EyeDropper, run: pickFromScreen },
    { id: 'zoom-in', title: 'Zoom in', group: 'View', icon: 'search', keys: [MOD, '+'], hidden: !S.cur, run: () => zoomBy(1.25) },
    { id: 'zoom-out', title: 'Zoom out', group: 'View', icon: 'search', keys: [MOD, '−'], hidden: !S.cur, run: () => zoomBy(1 / 1.25) },
    ...TABS.map(([k, t]) => ({ id: 'panel-' + k, title: `Show ${t} panel`, group: 'Panels', icon: 'panel', hidden: !S.cur, run: () => { S.tab = k; S.sel = null; buildRail(); buildPanel(); draw(); } })),
  ],
});
