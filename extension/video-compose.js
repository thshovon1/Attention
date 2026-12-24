// Draws one edited recording. createComposer(S) returns the timeline maths and drawing functions for one edit state S and keeps
// every cache to itself, so the editor, several export outputs, a comparison and Story Studio can each hold their own without
// sharing anything that changes. The same functions draw the preview and the exported file.
//   S: { rec, dur, vw, vh, segs, zooms, texts, marks, tr, look, fx, cap, camera, formats, view, ver, privacy, exact }
//   exact: the picture is always maxSide on its longer side, however small the recording, so scenes of a story match.
//   video: the element frames come from while previewing. live(): a drag is in progress. accent(): the selection colour.
import { twoTone, grip } from './marks-ui.js';
import { clamp } from './num.js';
import { WALL } from './wallpapers.js';
import { paintBrand } from './kit-model.js';
import { cameraVisible, cameraRect, paintCamera, curve, focusOf } from './editor-motion.js';
import { coversAt, coverPicture, approvedCaptions } from './privacy.js';
import { timelineTargets, sharedTargets, aspect, cropLayout, framingKey, FocusPath, cropWindow, cameraAt, captionWord, paneAspect, subjectWindow, areaWeight } from './editor-formats.js';
import { fitText } from './arrange.js';

const FONT = 'Inter,system-ui,sans-serif';
export const HOLD_MAX = 1; // HOLD_MAX: a long still stretch still gets a fresh exported frame every second, which keeps players and seeking happy
export const rr = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); };
const surface = () => globalThis.document ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
export function createComposer(S, { video = null, live = () => false, noMerge = () => false, accent = () => '#3b9bff' } = {}) {
const segLen = g => g.card ? g.dur : (g.e - g.s) / g.rate;
const total = () => S.segs.reduce((a, g) => a + segLen(g), 0);
const startOf = i => S.segs.slice(0, i).reduce((a, g) => a + segLen(g), 0);
// Where timeline moment t lands: which clip, and the moment in the original recording (null on a title card).
function locate(t) { let a = 0; for (let i = 0; i < S.segs.length; i++) { const g = S.segs[i], l = segLen(g); if (t < a + l || i === S.segs.length - 1) return g.card ? { i, src: null, card: g.card } : { i, src: g.s + clamp(t - a, 0, l) * g.rate }; a += l; } }
function tlOf(src) { let a = 0; for (const g of S.segs) { if (!g.card && src >= g.s && src <= g.e) return a + (src - g.s) / g.rate; a += segLen(g); } return null; } // null: that moment was cut
// The timeline moment where the recording resumes after `src`, if `src` itself was cut.
function tlNext(src) { let a = 0, best = null; for (const g of S.segs) { if (!g.card && g.s >= src && (best == null || a < best)) best = a; a += segLen(g); } return best; }
// Where a stretch [a, b] of the recording plays on the timeline: one piece per clip that uses it.
function pieces(a, b) { const out = []; let at = 0; for (const g of S.segs) { if (!g.card) { const s = Math.max(a, g.s), e = Math.min(b, g.e); if (e - s > .02) out.push([at + (s - g.s) / g.rate, at + (e - g.s) / g.rate]); } at += segLen(g); } return out; }

/* ---------- recorded clicks, pointer path and shortcuts ---------- */
const EV = { all: [], clicks: [], keys: [], ptsT: null, px: null, py: null, hz: 60, cssW: 0, hasCursor: false };
function lowerBound(arr, t, get = x => x.t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (get(arr[m]) < t) lo = m + 1; else hi = m; } return lo; }
function prepEvents(rec) {
  const ev = (rec.events || []).filter(e => e && isFinite(e.t)).sort((a, b) => a.t - b.t);
  EV.all = ev; EV.layouts = ev.filter(e => e.k === 'layout'); EV.clicks = ev.filter(e => e.k === 'click' && e.x != null); EV.keys = ev.filter(e => e.k === 'key');
  EV.cssW = rec.cssW || S.vw / 1.25;
  const pts = ev.filter(e => (e.k === 'move' || e.k === 'click') && e.x != null);
  EV.hasCursor = pts.length > 3; if (!EV.hasCursor) return;
  EV.ptsT = Float64Array.from(pts, p => p.t);
  // A spring follows the raw pointer path, so the drawn cursor glides instead of jumping between samples.
  const n = Math.ceil(S.dur * EV.hz) + 2, px = EV.px = new Float32Array(n), py = EV.py = new Float32Array(n), dt = 1 / EV.hz, w = 36 - (S.fx.smooth ?? 50) * .28;
  let j = 0, x = pts[0].x, y = pts[0].y, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) {
    const t = i * dt; while (j < pts.length - 1 && pts[j + 1].t <= t) j++;
    const a = pts[j], b = pts[Math.min(j + 1, pts.length - 1)], u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    const tx = t < pts[0].t ? pts[0].x : a.x + (b.x - a.x) * u, ty = t < pts[0].t ? pts[0].y : a.y + (b.y - a.y) * u;
    vx += (w * w * (tx - x) - 2 * w * vx) * dt; vy += (w * w * (ty - y) - 2 * w * vy) * dt; x += vx * dt; y += vy * dt;
    if (a.k === 'click' && Math.abs(t - a.t) < dt) { x = a.x; y = a.y; vx = vy = 0; } // land exactly on clicks
    px[i] = x; py[i] = y;
  }
}
function cursorAt(src) {
  const i = clamp(Math.round(src * EV.hz), 0, EV.px.length - 1), k = lowerBound(EV.ptsT, src + 1e-6, x => x) - 1;
  const idle = k < 0 ? 99 : src - EV.ptsT[k], a = idle < 2.5 ? 1 : Math.max(0, 1 - (idle - 2.5) / .4); // fades out when the pointer rests
  return { x: EV.px[i], y: EV.py[i], a };
}
const DOT = new Path2D('M-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0');
const CUR = new Path2D('M0 0L0 17.5 4.4 13.4 7.4 20.2 10.3 19 7.4 12.4 13.2 12.4Z');
function drawEffects(c, src, map, cssPx) {
  const fx = S.fx, calm = isCalm();
  if (fx.clicks && !fx.still && EV.clicks.length) {
    for (let i = lowerBound(EV.clicks, src - .6); i < EV.clicks.length && EV.clicks[i].t <= src; i++) {
      const e = EV.clicks[i], u = (src - e.t) / .6, [x, y] = map(e.x, e.y), grow = calm ? .5 : 1 - (1 - u) ** 3, r = (6 + 24 * grow) * cssPx * ((fx.ripple??100)/100);
      c.save(); c.globalAlpha = calm ? u < .8 ? .9 : 0 : 1 - u; c.fillStyle = 'rgba(255,255,255,.28)'; c.strokeStyle = fx.clickColour||'#fff'; c.lineWidth = 2.5 * cssPx;
      c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = 6 * cssPx; c.beginPath(); c.arc(x, y, r, 0, 7); if (!fx.ring) c.fill(); c.stroke(); c.restore();
    }
  }
  if (fx.cursor && EV.hasCursor) {
    const p = cursorAt(src); if (p.a <= 0) return;
    const glyph = fx.pointer === 'dot' ? DOT : CUR, fill = fx.pointer==='light' ? '#fff' : fx.pointer==='dot' ? '#39a2ff' : '#111';
    const ci = lowerBound(EV.clicks, src - .15), press = ci < EV.clicks.length && EV.clicks[ci].t <= src + .02 ? .82 : 1;
    const [x, y] = map(p.x, p.y), s = cssPx * fx.csize * press;
    if (fx.trail && !calm && !fx.still) {
      // A short tail that thins out. It follows the smoothed path, so it is the same in the preview, when seeking and in the file.
      c.save(); c.strokeStyle = fx.clickColour || '#fff'; c.lineCap = 'round'; const n = 9, step = .034;
      for (let i = n; i > 0; i--) { const a = cursorAt(Math.max(0, src - i * step)), b = cursorAt(Math.max(0, src - (i - 1) * step)), p1 = map(a.x, a.y), p2 = map(b.x, b.y); if (Math.hypot(p1[0] - p2[0], p1[1] - p2[1]) < .4) continue; c.globalAlpha = Math.min(p.a, a.a) * (1 - i / (n + 1)) * fx.trail / 100; c.lineWidth = s * 5 * (1 - i / (n + 2)); c.beginPath(); c.moveTo(...p1); c.lineTo(...p2); c.stroke(); }
      c.restore();
    }
    if (fx.blur && !calm && !fx.still) {
      // Short shutter samples affect only the synthetic cursor. Text in the recording stays sharp.
      c.save(); c.fillStyle = fill;
      for (let i = 1; i <= 4; i++) {
        const prev = cursorAt(Math.max(0, src - i / 60));
        const [u, v] = map(prev.x, prev.y);
        if (Math.hypot(u - x, v - y) < s * 1.25) continue;
        c.save(); c.globalAlpha = p.a * prev.a * (5 - i) * fx.blur / 1700;
        c.translate(u, v); c.scale(s, s); c.fill(glyph); c.restore();
      }
      c.restore();
    }
    c.save(); c.globalAlpha = p.a; c.translate(x, y); c.scale(s, s); c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 3; c.shadowOffsetY = 1;
    c.fillStyle = fill; c.fill(glyph); c.shadowColor = 'transparent'; c.lineWidth = 1.4; c.strokeStyle = fx.pointer==='light' ? '#12141a' : '#fff'; c.lineJoin = 'round'; c.stroke(glyph); c.restore();
  }
}
const keyAlpha = age => age > 1.05 ? 1 - (age - 1.05) / .25 : 1;
function drawKeys(c, src, L) {
  if (!S.fx.keys || !EV.keys.length) return;
  const k = lowerBound(EV.keys, src + 1e-6) - 1; if (k < 0) return; const e = EV.keys[k], age = src - e.t; if (age > 1.3) return;
  const fz = Math.max(12, L.u * .034);
  c.save(); c.globalAlpha = keyAlpha(age); c.font = `600 ${fz}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const w = c.measureText(e.s).width + fz * 1.4, x = L.W / 2, y = L.cy + L.ch - fz * 1.6;
  c.fillStyle = 'rgba(12,13,16,.82)'; rr(c, x - w / 2, y - fz * .85, w, fz * 1.7, fz * .45); c.fill(); c.fillStyle = '#fff'; c.fillText(e.s, x, y); c.restore();
}

/* ---------- marks over the video (arrow, box, highlight, spotlight, blur, step) ---------- */
let mtmp, clean;
const fade = (x, t) => Math.max(0, Math.min(1, (t - x.t0) / .2, (x.t1 - t) / .2));
function drawMarks(c, t, map, cssPx, img, iw, ih, L) {
  const live = S.marks.filter(m => t >= m.t0 && t <= m.t1); if (!live.length) return;
  // marks that follow content are drawn moved; their hit boxes are copied back to the mark afterwards
  const on = live.map(m => { const [dx, dy] = trackAt(m, t); return dx || dy ? { ...m, x1: m.x1 + dx, x2: m.x2 + dx, y1: m.y1 + dy, y2: m.y2 + dy, _of: m } : m; });
  try {
    const box = m => { const p = map(Math.min(m.x1, m.x2), Math.min(m.y1, m.y2)), q = map(Math.max(m.x1, m.x2), Math.max(m.y1, m.y2)); return [p[0], p[1], q[0], q[1]]; };
    for (const m of on) if (m.type === 'blur') drawMark(c, m, t, map, cssPx, img, iw, ih, box);
    const spots = on.filter(m => m.type === 'spot');
    if (spots.length) {
      c.save(); c.globalAlpha = Math.max(...spots.map(m => fade(m, t))); c.beginPath(); c.rect(L.cx, L.cy, L.cw, L.ch);
      for (const m of spots) { const b = box(m); c.roundRect(b[0], b[1], b[2] - b[0], b[3] - b[1], 10 * cssPx); m._cb = b; }
      c.fillStyle = 'rgba(0,0,0,.58)'; c.fill('evenodd'); c.restore();
    }
    for (const m of on) if (m.type === 'lens') drawLens(c, m, t, map, cssPx, img, iw, ih, on, L);
    for (const m of on) if (m.type !== 'blur' && m.type !== 'spot' && m.type !== 'lens') drawMark(c, m, t, map, cssPx, img, iw, ih, box);
  } finally { for (const m of on) if (m._of) m._of._cb = m._cb; }
}
// A round magnifier beside the area it enlarges. Blurred areas inside it are blurred again at its own scale, and covered ones were
// already painted over on the picture, so a lens can only ever show what the video shows.
function lensAt(m, map, L) {
  const a = map(Math.min(m.x1, m.x2), Math.min(m.y1, m.y2)), b = map(Math.max(m.x1, m.x2), Math.max(m.y1, m.y2)), w = b[0] - a[0], h = b[1] - a[1], cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, mag = Math.max(1.2, Math.min(4, m.mag || 2)), r = Math.min(Math.max(w, h) / 2 * mag, Math.min(L.cw, L.ch) * .36);
  // Beside the area, on whichever side has room; the last resort is the nearest edge.
  const gap = r + Math.max(w, h) / 2 + r * .12, spots = [[cx + gap, cy], [cx - gap, cy], [cx, cy - gap], [cx, cy + gap]], fits = ([x, y]) => x - r >= L.cx && x + r <= L.cx + L.cw && y - r >= L.cy && y + r <= L.cy + L.ch && !(L.keep || []).some(q => x - r < q.x + q.w && x + r > q.x && y - r < q.y + q.h && y + r > q.y);
  const [x, y] = m.place != null && fits(spots[m.place]) ? spots[m.place] : spots.find(fits) || [clamp(cx + gap, L.cx + r, L.cx + L.cw - r), clamp(cy, L.cy + r, L.cy + L.ch - r)]; return { a, b, cx, cy, x, y, r, mag };
}
function drawLens(c, m, t, map, cssPx, img, iw, ih, all, L) {
  const p = lensAt(m, map, L), k = m.k ?? fade(m, t), u = curve(k, 'swift'), x = p.cx + (p.x - p.cx) * u, y = p.cy + (p.y - p.cy) * u, r = p.r * (.4 + .6 * u), lw = Math.max(1.5, 2.5 * cssPx), dx = Math.min(m.x1, m.x2) + Math.abs(m.x2 - m.x1) / 2, dy = Math.min(m.y1, m.y2) + Math.abs(m.y2 - m.y1) / 2;
  m._cb = [p.a[0], p.a[1], p.b[0], p.b[1]]; if (!k) return; const [ox, oy] = map(0, 0), [ux, uy] = map(1, 1), sx = (ux - ox) * p.mag, sy = (uy - oy) * p.mag, inner = (nx, ny) => [x + (nx - dx) * sx, y + (ny - dy) * sy];
  c.save(); c.globalAlpha = k; c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = lw * 2; rr(c, p.a[0], p.a[1], p.b[0] - p.a[0], p.b[1] - p.a[1], 6 * cssPx); c.stroke(); c.strokeStyle = m.color; c.lineWidth = lw; rr(c, p.a[0], p.a[1], p.b[0] - p.a[0], p.b[1] - p.a[1], 6 * cssPx); c.stroke();
  c.save(); c.shadowColor = 'rgba(0,0,0,.42)'; c.shadowBlur = r * .22; c.shadowOffsetY = r * .06; c.fillStyle = '#16181d'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.restore();
  c.save(); c.beginPath(); c.arc(x, y, r, 0, 7); c.clip();
  if (img && iw) { const [px, py] = inner(0, 0); c.imageSmoothingQuality = 'high'; const vx = clamp((x - r - px) / sx, 0, 1), vy = clamp((y - r - py) / sy, 0, 1), wx = clamp((x + r - px) / sx, 0, 1), wy = clamp((y + r - py) / sy, 0, 1); if (wx > vx && wy > vy) { const q = inner(vx, vy), z = inner(wx, wy); c.drawImage(img, vx * iw, vy * ih, (wx - vx) * iw, (wy - vy) * ih, q[0], q[1], z[0] - q[0], z[1] - q[1]); } }
  const box = q => { const a = inner(Math.min(q.x1, q.x2), Math.min(q.y1, q.y2)), b = inner(Math.max(q.x1, q.x2), Math.max(q.y1, q.y2)); return [a[0], a[1], b[0], b[1]]; };
  for (const q of all) if (q.type === 'blur') { const { _cb } = q; drawMark(c, q, t, inner, cssPx * p.mag, img, iw, ih, box); q._cb = _cb; }
  c.restore(); c.lineWidth = lw * 1.4; c.strokeStyle = '#fff'; c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke(); c.lineWidth = lw * .6; c.strokeStyle = m.color; c.beginPath(); c.arc(x, y, r + lw * .9, 0, 7); c.stroke(); c.restore();
}
// Darkens around what a zoom is looking at. It comes and goes with the zoom, so there is nothing extra to time.
function dimAt(t) { const z = zoomAt(t); return z.a > 0 && !S.fx.still ? { a: z.a * S.fx.dim / 100, f: z.f } : null; }
// A magnifier in place of a camera move: the page stands still and the active area is shown larger beside itself.
function focusLens(t) { const z = zoomAt(t); if (!z.a) return null; const [x, y] = z.f, w = .075, h = w * S.vw / S.vh, id = place => ({ type: 'lens', x1: x - w, x2: x + w, y1: y - h, y2: y + h, mag: S.fx.lens, color: S.fx.clickColour || '#ffffff', k: z.a, place }); return id; }
function drawDim(c, t, src, map, cssPx, L) {
  const d = dimAt(t); if (!d) return; const [x, y] = map(d.f[0], d.f[1]), w = S.fx.lens ? .118 * EV.cssW * cssPx : Math.max(150 * cssPx, L.u * .2), h = S.fx.lens ? w : w * .62;
  c.save(); c.beginPath(); c.rect(L.cx, L.cy, L.cw, L.ch); c.ellipse(x, y, w, h, 0, 0, 7); c.shadowColor = `rgba(0,0,0,${d.a})`; c.fillStyle = `rgba(0,0,0,${d.a})`; c.fill('evenodd'); c.restore();
}
function drawMark(c, m, t, map, cssPx, img, iw, ih, box) {
  const a = fade(m, t), lw = m.w * cssPx; c.save(); c.globalAlpha = a; c.strokeStyle = c.fillStyle = m.color; c.lineWidth = lw; c.lineCap = c.lineJoin = 'round';
  if (m.type === 'arrow') {
    const p1 = map(m.x1, m.y1), p2 = map(m.x2, m.y2), ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]), hl = Math.max(12 * cssPx, lw * 3.6);
    c.beginPath(); c.moveTo(...p1); c.lineTo(p2[0] - Math.cos(ang) * hl * .6, p2[1] - Math.sin(ang) * hl * .6); c.stroke();
    c.beginPath(); c.moveTo(...p2); c.lineTo(p2[0] - hl * Math.cos(ang - .42), p2[1] - hl * Math.sin(ang - .42)); c.lineTo(p2[0] - hl * Math.cos(ang + .42), p2[1] - hl * Math.sin(ang + .42)); c.closePath(); c.fill();
    m._cb = [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])];
  } else if (m.type === 'box') { const b = box(m); rr(c, b[0], b[1], b[2] - b[0], b[3] - b[1], 6 * cssPx); c.stroke(); m._cb = b; }
  else if (m.type === 'hl') { const b = box(m); c.globalAlpha = a * .35; c.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); m._cb = b; }
  else if (m.type === 'blur') {
    const b = box(m);
    if (img && iw) {
      const sx = Math.min(m.x1, m.x2) * iw, sy = Math.min(m.y1, m.y2) * ih, sw = Math.abs(m.x2 - m.x1) * iw, sh = Math.abs(m.y2 - m.y1) * ih, blk = Math.max(4, m.w * 2.5);
      const tw = Math.max(1, Math.ceil(sw / blk)), th = Math.max(1, Math.ceil(sh / blk));
      mtmp ||= surface(); mtmp.width = tw; mtmp.height = th; mtmp.getContext('2d').drawImage(img, sx, sy, Math.max(1, sw), Math.max(1, sh), 0, 0, tw, th);
      c.imageSmoothingEnabled = false; c.drawImage(mtmp, 0, 0, tw, th, b[0], b[1], b[2] - b[0], b[3] - b[1]);
    }
    m._cb = b;
  } else if (m.type === 'step') {
    const [x, y] = map(m.x1, m.y1), r = (m.size || 16) * cssPx; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.font = `700 ${r * 1.1}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(m.n, x, y + r * .06); m._cb = [x - r, y - r, x + r, y + r];
  }
  c.restore();
}

/* ---------- marks that follow what they cover ---------- */
const trackFresh = m => m.track && m.track.at.join() === [m.x1, m.y1, m.x2, m.y2].join();
// The mark's offset (fractions of the picture) at timeline moment t.
function trackAt(m, t) {
  if (!trackFresh(m)) return [0, 0];
  const p = m.track.pts, l = locate(t), s = l.card ? null : l.src; if (s == null || !p.length) return [0, 0];
  if (s <= p[0].s) return [p[0].dx, p[0].dy]; if (s >= p[p.length - 1].s) return [p[p.length - 1].dx, p[p.length - 1].dy];
  let i = 1; while (p[i].s < s) i++; const a = p[i - 1], b = p[i], u = (s - a.s) / ((b.s - a.s) || 1);
  return [a.dx + (b.dx - a.dx) * u, a.dy + (b.dy - a.dy) * u];
}

/* ---------- title cards and captions ---------- */
function wrap(c, text, maxW) { const out = []; for (const para of String(text).split('\n')) { let line = ''; for (const w of para.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (line && c.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; } out.push(line); } return out; }
const cardFade = (elapsed,duration) => curve(Math.min(elapsed, duration-elapsed)/Math.min(duration/3,.48),'swift');
function drawCard(c, L, k, elapsed, duration) {
  if (k.bg === 'wall') c.drawImage(WALL.render(k.wall || 'aurora', Math.min(L.cw, 1600), Math.min(L.ch, 1600 * L.ch / L.cw)), L.cx, L.cy, L.cw, L.ch);
  else if (k.bg === 'solid') { c.fillStyle = k.color || '#15171c'; c.fillRect(L.cx, L.cy, L.cw, L.ch); }
  else { const g = c.createLinearGradient(L.cx, L.cy, L.cx + L.cw, L.cy + L.ch); g.addColorStop(0, S.look.c1); g.addColorStop(1, S.look.c2); c.fillStyle = g; c.fillRect(L.cx, L.cy, L.cw, L.ch); }
  const u = Math.min(L.cw, L.ch), fz = u * .085, sz = u * .042; c.save(); c.fillStyle = k.tc || '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.shadowColor = 'rgba(0,0,0,.25)'; c.shadowBlur = fz * .3;
  const fadeIn = k.motion ? cardFade(elapsed,duration) : 1;
  c.globalAlpha = fadeIn;
  if (k.motion === 'rise' && !isCalm()) c.translate(0,(1-fadeIn)*.05*L.ch);
  c.font = `750 ${fz}px ${FONT}`; const tl = wrap(c, k.text || '', L.cw * .84);
  c.font = `500 ${sz}px ${FONT}`; const sl = k.sub ? wrap(c, k.sub, L.cw * .8) : [];
  const ht = tl.length * fz * 1.15 + (sl.length ? sz * .9 + sl.length * sz * 1.3 : 0); let y = L.cy + (L.ch - ht) / 2 + fz * .58;
  c.font = `750 ${fz}px ${FONT}`; for (const l of tl) { c.fillText(l, L.cx + L.cw / 2, y); y += fz * 1.15; }
  c.globalAlpha = .86*fadeIn; c.font = `500 ${sz}px ${FONT}`; y += sz * .45; for (const l of sl) { c.fillText(l, L.cx + L.cw / 2, y); y += sz * 1.3; }
  c.restore();
}
// The phrase spoken at recording moment src (S.tr is sorted by start), or -1.
function capIndex(src, tr = S.tr) { const i = lowerBound(tr, src + 1e-6, p => p.t0) - 1; return i >= 0 && src < tr[i].t1 ? i : -1; }
// What a caption may show then: nothing that was said in a silenced stretch.
function phraseAt(src) { const tr = approvedCaptions(S.tr, S.privacy), i = capIndex(src, tr); return i >= 0 ? tr[i] : null; }
const capsShown = ui => S.cap.burn || (ui && S.tab === 'captions');
// Captions and the camera make room: a phrase goes to the other edge when what is being shown would sit under it. It is decided once per
// phrase, from its middle, so a caption never moves while it is read.
function captionEdge(src, view) {
  const p = phraseAt(src); if (!p?.text.trim()) return null; const own = S.cap.pos === 'top' ? 'top' : 'bottom'; if (!S.fx.clear || S.fx.still) return own;
  const mid = tlOf((p.t0 + p.t1) / 2) ?? tlOf(src); if (mid == null) return own; const z = zoomAt(mid), at = locate(mid).src, cur = EV.hasCursor && at != null && cursorAt(at), f = z.a > .5 ? z.f : cur && cur.a > 0 ? [cur.x, cur.y] : null; if (!f) return own;
  const V = viewAt(mid, view), y = (f[1] - V.y) / V.h; return own === 'top' ? y < .28 ? 'bottom' : 'top' : y > .72 ? 'top' : 'bottom';
}
// The camera moves to the other side for as long as a zoom would put its subject underneath. That is known from the zoom itself.
const dodge = new WeakMap();
function cameraPose(t, src, L, view) {
  const pose = cameraAt(S.camera, src); if (!S.fx.clear || S.fx.still || S.camera.points?.length) return pose; const z = zoomAt(t); if (!z.a) return pose;
  const key = [S.ver, view, L.W, L.H, pose.x, pose.y, pose.size, S.fx.lens].join(), old = dodge.get(z.of); let hit = old?.key === key ? old.hit : null;
  if (hit == null) {
    const b = cameraRect(pose, L.W, L.H), m = L.u * .05, o = z.of, at = o.pts?.length ? o.pts.map(p => Math.min(p.t + (o.glide ?? .7), Math.max(o.t0, o.t1 - (o.ramp ?? .6)))) : [(o.t0 + o.t1) / 2];
    hit = at.some(u => { const V = viewAt(u, view), f = focusOf(o, u, S.fx.ease), x = L.cx + (f[0] - V.x) / V.w * L.cw, y = L.cy + (f[1] - V.y) / V.h * L.ch; return x > b.x - m && x < b.x + b.w + m && y > b.y - m && y < b.y + b.h + m; }); dodge.set(o, { key, hit });
  }
  return hit ? { ...pose, x: pose.x + (1 - 2 * pose.x) * z.a } : pose;
}
function drawCaption(c, src, L, edge) {
  const p = phraseAt(src); if (!p?.text.trim()) return;
  const k = S.cap, fz = L.u * { s: .036, m: .046, l: .06 }[k.size], lh = fz * 1.32, pad = fz * .45;
  c.save(); c.font = `600 ${fz}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const lines = wrap(c, p.text.trim(), L.cw * .82), x = L.cx + L.cw / 2, gap = L.u * .06;
  let y = (edge || k.pos) === 'top' ? L.cy + gap + lh / 2 : L.cy + L.ch - gap - lh * (lines.length - .5);
  const sw = Math.max(...lines.map(l=>c.measureText(l).width)) + 2*pad;
  L.boxes.push({name:'Caption',x:x-sw/2,y:y-lh/2,w:sw,h:lines.length*lh});
  const active=k.style==='words' ? captionWord(p,src) : -1;
  let start=0;
  for (const l of lines) {
    if (k.bg !== 'none') { const w = c.measureText(l).width + pad * 2; c.fillStyle = k.bg === 'light' ? 'rgba(255,255,255,.92)' : 'rgba(10,11,14,.78)'; rr(c, x - w / 2, y - lh / 2, w, lh, fz * .28); c.fill(); }
    else { c.shadowColor = 'rgba(0,0,0,.85)'; c.shadowBlur = fz * .25; c.shadowOffsetY = fz * .06; }
    c.fillStyle = k.bg === 'light' ? '#111318' : '#fff'; c.fillText(l, x, y);
    if (active >= 0) {
      const pieces=l.split(/\s+/), index=active-start;
      if(index>=0 && index<pieces.length) {
        const pre=index ? pieces.slice(0,index).join(' ')+' ' : '';
        const word=pieces[index], width=c.measureText(word).width;
        const left=x-c.measureText(l).width/2+c.measureText(pre).width;
        c.shadowColor='transparent'; c.fillStyle=k.tint || '#ffe58c';
        rr(c,left-pad*.16,y-lh*.46,width+pad*.32,lh*.92,.15*fz); c.fill();
        c.fillStyle='#12141a'; c.fillText(word,left+width/2,y);
      }
      start+=pieces.length;
    }
    y += lh;
  }
  c.restore();
}

/* ---------- composition ---------- */
// The output picture: the look's backdrop with the recording inside (cx, cy, cw, ch), or for the vertical view a full-bleed 9:16
// frame. u is the size text scales with.
function layout(maxSide, al = 2, view = 'o') {
  const crop = cropLayout(view, S.formats, maxSide, S.vw / S.vh);
  if (crop) return crop;
  const lk = S.look, pad = lk.pad / 100 * S.vw; let W = S.vw + 2 * pad, H = S.vh + 2 * pad;
  const R = { auto: 0, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4/5, '3:2': 3/2, '4:3': 4 / 3, '3:4': 3 / 4 }[lk.ratio];
  if (R) { if (W / H < R) W = H * R; else H = W / R; }
  const f = S.exact ? maxSide / Math.max(W, H) : Math.min(1, maxSide / Math.max(W, H)); W = Math.max(al, Math.round(W * f / al) * al); H = Math.max(al, Math.round(H * f / al) * al);
  const s = Math.min((W - 2 * pad * f) / S.vw, (H - 2 * pad * f) / S.vh), cw = S.vw * s, ch = S.vh * s;
  return { W, H, cx: (W - cw) / 2, cy: (H - ch) / 2, cw, ch, s, u: Math.min(W, H) };
}
// Less movement: the picture changes in steps and nothing glides or trails. A preview can be calm on its own (S.calm), because the
// system asks for it; a finished file only is when the saved edit says so.
const isCalm = () => S.calm ?? !!S.fx?.calm; // a title card on its own has no effects
// The strongest zoom at t: a (0…1 eased in and out), scale z, and its focus, both raw (f) and blended toward the centre by a.
function zoomAt(t, zooms=S.zooms) {
  let b = { a: 0, z: 1, fx: .5, fy: .5, f: [.5, .5] };
  const calm = isCalm(), lens = !!S.fx.lens;
  for (const z of zooms) {
    if (S.fx.still && z.auto) continue;
    const r = Math.min(z.ramp ?? .6, (z.t1 - z.t0) / 3); let a = 0;
    if (t >= z.t0 && (z.cutOut ? t < z.t1 : t <= z.t1)) a = curve(Math.min(1, z.cutIn ? 1 : (t - z.t0) / r, z.cutOut ? 1 : (z.t1 - t) / r), z.ease || S.fx.ease);
    if (calm) a = a >= .5 ? 1 : 0;
    if (a > b.a) { const f = focusOf(calm ? { ...z, glide: .001 } : z, t, S.fx.ease), k = lens ? 0 : a; b = { a, z: 1 + (z.scale - 1) * k, fx: .5 + (f[0] - .5) * k, fy: .5 + (f[1] - .5) * k, f, of: z }; }
  }
  return b;
}
// The frame key includes edits to the source clock, cursor smoothing and zoom path.
// Styles, titles and audio changes leave computed samples intact. Each aspect has
// its own spring, driven by the same original screen and cursor coordinates.
let RF = null;
function follow(t, A, view) {
  if (!RF || RF.ver !== S.ver || live()) {
    const key = framingKey(S) + (isCalm() ? 'c' : '') + (S.fx.lens ? 'l' : '') + (S.fx.still ? 's' : '');
    if (key !== RF?.key) {
      const targets=timelineTargets(S.segs,S.zooms);
      const source=sharedTargets(time=>{
        const {src,zooms}=targets(time);
        if (src==null) return {x:null,y:null,z:1};
        const z=zoomAt(time,zooms);
        const k=EV.hasCursor && clamp(Math.round(src*EV.hz),0,EV.px.length-1);
        const x=EV.hasCursor?EV.px[k]:.5, y=EV.hasCursor?EV.py[k]:.5;
        return {x:x+(z.f[0]-x)*z.a,y:y+(z.f[1]-y)*z.a,z:z.z};
      });
      RF = {key, paths:new Map(), source};
    }
    RF.ver = S.ver;
  }
  let path = RF.paths.get(view);
  if (!path || path.ratio !== A) {
    path = new FocusPath(total(), A, RF.source);
    RF.paths.set(view,path);
  }
  return isCalm() ? path.steps(t) : path.point(t);
}
function viewAt(t, view, flat = false) {
  const ratio=paneAspect(view,S.formats,S.vw/S.vh);
  if (ratio) {
    const A = ratio * S.vh / S.vw, config = S.formats[view] || {}, z = zoomAt(t), area = config.subject || S.formats.subject, k = area ? areaWeight(area, locate(t).src, isCalm()) * (z.of && !z.of.auto ? 1 - z.a : 1) : 0;
    if (k >= 1) return subjectWindow(A, area, config); const own = cropWindow(A,z.z * (config.layout === 'context' ? 1.4 : 1),config,config.fixed ? [.5,.5] : follow(t,A,view)); if (!k) return own;
    const to = subjectWindow(A, area, config), mix = n => own[n] + (to[n] - own[n]) * k; return { x: mix('x'), y: mix('y'), w: mix('w'), h: mix('h') };
  }
  if (flat) return { x: 0, y: 0, w: 1, h: 1 };
  const z = zoomAt(t), w = 1 / z.z;
  return { x: clamp(z.fx - w / 2, 0, 1 - w), y: clamp(z.fy - w / 2, 0, 1 - w), w, h: w };
}
// One backdrop per output size, so several outputs drawn from the same frame don't keep repainting each other's.
const bases = new Map();
function baseLayer(L) {
  const lk = S.look, key = L.W + 'x' + L.H + '|' + S.vw + 'x' + S.vh + '|' + (L.v ? 'v' : JSON.stringify(lk));
  let baseCv = bases.get(key); if (baseCv) return baseCv;
  const [oldest] = bases.size >= 4 ? bases : []; if (oldest) { oldest[1].width = 0; bases.delete(oldest[0]); }
  baseCv = surface(); bases.set(key, baseCv); baseCv.width = L.W; baseCv.height = L.H;
  const c = baseCv.getContext('2d');
  if (L.v) { c.fillStyle = '#000'; c.fillRect(0, 0, L.W, L.H); return baseCv; }
  if (lk.bg === 'wall') c.drawImage(WALL.render(lk.wall || 'aurora', Math.min(L.W, 2400), Math.min(L.H, 2400 * L.H / L.W)), 0, 0, L.W, L.H);
  else {
    if (lk.bg === 'gradient') {
      const a = lk.angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), r = (Math.abs(L.W * dx) + Math.abs(L.H * dy)) / 2;
      const g = c.createLinearGradient(L.W / 2 - dx * r, L.H / 2 - dy * r, L.W / 2 + dx * r, L.H / 2 + dy * r); g.addColorStop(0, lk.c1); g.addColorStop(1, lk.c2); c.fillStyle = g;
    } else c.fillStyle = lk.bg === 'solid' ? lk.color : '#000';
    c.fillRect(0, 0, L.W, L.H);
  }
  c.save(); c.shadowColor = 'rgba(0,0,0,.5)'; c.shadowBlur = lk.shadow * L.s; c.shadowOffsetY = lk.shadow * L.s * .25; c.fillStyle = '#000'; rr(c, L.cx, L.cy, L.cw, L.ch, lk.radius * L.s); c.fill(); c.restore();
  return baseCv;
}
const editingZoom = ui => ui && !S.playing && S.tab === 'zoom' && S.sel?.k === 'zoom' && S.zooms[S.sel.i];
// img: the video element while previewing, or a decoded frame while exporting. src: the moment in the original recording.
// The page in small above its detail, with the part shown below outlined. It has the same covers and marks as the detail.
function drawStrip(c, L, V, t, img, iw, ih) {
  const b = L.strip; c.save(); c.fillStyle = '#101216'; c.fillRect(0, 0, L.W, b.full); rr(c, b.x, b.y, b.w, b.h, 0); c.clip();
  if (img) { c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, iw, ih, b.x, b.y, b.w, b.h); }
  drawMarks(c, t, (x, y) => [b.x + x * b.w, b.y + y * b.h], b.w / EV.cssW, img, iw, ih, { ...L, cx: b.x, cy: b.y, cw: b.w, ch: b.h, boxes: [], keep: [] }); c.restore();
  const w = Math.max(2, L.u * .005), x = b.x + V.x * b.w, y = b.y + V.y * b.h; c.save(); rr(c, b.x, b.y, b.w, b.h, 0); c.clip(); c.lineWidth = w * 2.2; c.strokeStyle = 'rgba(0,0,0,.45)'; rr(c, x, y, V.w * b.w, V.h * b.h, L.u * .01); c.stroke(); c.lineWidth = w; c.strokeStyle = '#ffffff'; c.stroke(); c.restore();
}
function drawHead(c, L, view) {
  const b = L.head, text = String(S.formats[view]?.title ?? S.formats.title ?? '').trim(), pad = L.u * .06, dark = S.look.bg !== 'solid' && S.look.bg !== 'gradient', paper = dark ? '#101216' : S.look.bg === 'solid' ? S.look.color : S.look.c1, n = parseInt(String(paper).slice(1, 7), 16), lum = ((n >> 16 & 255) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) / 255; c.save(); c.fillStyle = paper; c.fillRect(b.x, b.y, b.w, b.h);
  if (text) { const f = fitText(text, { w: b.w - 2 * pad, h: b.h - pad * 1.1 }, { hi: L.u * .072, lo: L.u * .04, weight: 700, lead: 1.14, measure: (s, size, weight) => { c.font = `${weight} ${size}px ${FONT}`; return c.measureText(s).width; } }); c.font = `700 ${f.size}px ${FONT}`; c.fillStyle = lum > .55 ? '#17191e' : '#ffffff'; c.textAlign = 'center'; c.textBaseline = 'middle'; f.lines.forEach((l, i) => c.fillText(l, b.x + b.w / 2, b.y + b.h / 2 + (i - (f.lines.length - 1) / 2) * f.size * 1.14)); if (!f.ok) L.issues.push('title is too long'); }
  c.restore();
}
function drawFrame(cv, t, maxSide, ui, al = 2, img = video, src = null, view = S.view, camImg = null) {
  cv._camera = null;
  const L = layout(maxSide, al, view); if (cv.width !== L.W) cv.width = L.W; if (cv.height !== L.H) cv.height = L.H; cv._L = L;
  const c = cv.getContext('2d'), loc = locate(t), ez = view === 'o' && editingZoom(ui);
  L.boxes = []; L.keep = []; L.issues = []; if (loc.card && (L.strip || L.head)) Object.assign(L, { cx: 0, cy: 0, cw: L.W, ch: L.H, strip: null, head: null }); // a card fills the output
  if (L.v) { c.fillStyle='#000'; c.fillRect(0,0,L.W,L.H); }
  else c.drawImage(baseLayer(L), 0, 0); // static backdrop + shadow are cached; only the picture and what sits on it are drawn per frame
  c.save(); rr(c, L.cx, L.cy, L.cw, L.ch, L.v ? 0 : S.look.radius * L.s); c.clip();
  if (loc.card) { drawCard(c, L, loc.card, t-startOf(loc.i), S.segs[loc.i].dur); c.restore(); cv._V = null; }
  else {
    if (src == null) src = loc.src;
    if (S.privacy?.regions?.length && !(img?.play && img.readyState < 2)) img = coverPicture(img, coversAt(S.privacy, src), clean ||= surface());
    const V = viewAt(t, view, !!ez), iw = img ? img.displayWidth || img.videoWidth || img.width : 0, ih = img ? img.displayHeight || img.videoHeight || img.height : 0;
    const ok = iw && (!img.play || img.readyState >= 2);
    if (ok) c.drawImage(img, V.x * iw, V.y * ih, V.w * iw, V.h * ih, L.cx, L.cy, L.cw, L.ch);
    const map = (nx, ny) => [L.cx + (nx - V.x) / V.w * L.cw, L.cy + (ny - V.y) / V.h * L.ch], cssPx = L.cw / V.w / EV.cssW;
    cv._V = V; if (L.strip || L.head) { c.restore(); if (L.head) drawHead(c, L, view); else drawStrip(c, L, V, t, ok ? img : null, iw, ih); c.save(); rr(c, L.cx, L.cy, L.cw, L.ch, 0); c.clip(); }
    const seen = cameraVisible(S.camera, EV.layouts, src) && camImg, pose = seen && cameraPose(t, src, L, view); if (seen) L.keep.push(cameraRect(pose, L.W, L.H));
    const line = capsShown(ui) ? captionEdge(src, view) : null; if (line) L.keep.push({ x: L.cx, y: line === 'top' ? L.cy : L.cy + L.ch * .78, w: L.cw, h: L.ch * .22 });
    if (S.fx.dim) drawDim(c, t, src, map, cssPx, L);
    if (S.fx.lens && !S.fx.still) { const m = focusLens(t); if (m) drawLens(c, m(), t, map, cssPx, ok ? img : null, iw, ih, S.marks, L); }
    drawMarks(c, t, map, cssPx, ok ? img : null, iw, ih, L);
    drawEffects(c, src, map, cssPx);
    if (seen) {
      c.restore(); cv._camera = paintCamera(c, pose, L.W, L.H, camImg);
      if (cv._camera) L.boxes.push({...cv._camera,name:'Camera'});
      c.save(); rr(c, L.cx, L.cy, L.cw, L.ch, L.v ? 0 : S.look.radius * L.s); c.clip();
    }
    if (capsShown(ui)) drawCaption(c, src, L, line);
    c.restore();
    drawKeys(c, src, L);
  }
  for (const x of S.texts) {
    if (t < x.t0 || t > x.t1) continue;
    const fz = x.size / 100 * L.u, px = x.x * L.W, py = x.y * L.H;
    c.save(); c.globalAlpha = fade(x, t); c.font = `700 ${fz}px ${FONT}`; c.textBaseline = 'middle'; c.textAlign = 'center';
    const w = c.measureText(x.text).width;
    L.boxes.push({name:'Title',x:px-w/2-fz*.5,y:py-fz*.75,w:w+fz,h:fz*1.5});
    if (x.bg) { c.fillStyle = 'rgba(0,0,0,.62)'; rr(c, px - w / 2 - fz * .5, py - fz * .75, w + fz, fz * 1.5, fz * .4); c.fill(); }
    c.fillStyle = x.color; c.fillText(x.text, px, py); c.restore();
    if(ui) x._cb = [px - w / 2 - fz * .5, py - fz * .75, px + w / 2 + fz * .5, py + fz * .75];
  }
  if (S.look.brand?.text) paintBrand(c, S.look.brand, L.W, L.H);
  if (ui) {
    const lw = Math.max(2, L.W / 500), acc = accent(); c.save(); c.strokeStyle = acc; c.lineWidth = lw; c.setLineDash([lw * 3, lw * 2]);
    const sx = S.sel?.k === 'text' && S.texts[S.sel.i], sm = S.sel?.k === 'mark' && S.marks[S.sel.i];
    // One screen pixel in the canvas's own, so outlines and handles keep their size when the picture is drawn larger or smaller.
    const px = cv.clientWidth ? cv.width / cv.clientWidth : 1, around = (b, m) => twoTone(c, px, () => c.rect(b[0] - m, b[1] - m, b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m)); cv._grips = null;
    if (sx?._cb && t >= sx.t0 && t <= sx.t1) around(sx._cb, 4 * px);
    if (sm?._cb && t >= sm.t0 && t <= sm.t1 && !loc.card) {
      const b = sm._cb, line = sm.type === 'arrow'; if (!line) around(b, 6 * px);
      if (!S.playing && !sm.track && sm.type !== 'step') { const flipX = sm.x1 > sm.x2, flipY = sm.y1 > sm.y2, X = [b[0], b[2]], Y = [b[1], b[3]]; cv._grips = line ? [['1', '1', X[+flipX], Y[+flipY]], ['2', '2', X[+!flipX], Y[+!flipY]]] : [['1', '1', X[+flipX], Y[+flipY]], ['2', '1', X[+!flipX], Y[+flipY]], ['2', '2', X[+!flipX], Y[+!flipY]], ['1', '2', X[+flipX], Y[+!flipY]]]; for (const [, , x, y] of cv._grips) grip(c, px, x, y, line); }
    }
    if (S.tab === 'camera' && cv._camera && !S.playing) {
      const {x, y, w, h} = cv._camera;
      c.strokeRect(x - 4, y - 4, w + 8, h + 8);
    }
    if (S.guides && !S.playing) {
      c.save(); c.setLineDash([]); c.lineWidth = Math.max(1, lw / 2); c.strokeStyle = 'rgba(255,255,255,.7)';
      c.shadowBlur = 1; c.shadowColor = 'rgba(0,0,0,.9)';
      const V = L.v ? {x:.06, y:.12, w:.88, h:.72} : viewAt(t, 'v');
      const x = L.cx + V.x * L.cw, y = L.cy + V.y * L.ch, w = V.w * L.cw, h = V.h * L.ch;
      c.strokeRect(x, y, w, h); c.beginPath();
      for (const n of [1/3, 2/3]) { c.moveTo(x + n*w, y); c.lineTo(x + n*w, y+h); c.moveTo(x, y+n*h); c.lineTo(x+w, y+n*h); }
      c.globalAlpha = .5; c.stroke(); c.restore();
    }
    if (ez && !loc.card) {
      if (ez.pts?.length > 1) {
        c.save(); c.lineWidth = lw; c.setLineDash([lw, lw*2]); c.beginPath();
        for (const p of ez.pts) c.lineTo(L.cx+p.x*L.cw, L.cy+p.y*L.ch);
        c.stroke(); c.fillStyle=acc;
        for (const p of ez.pts) { c.beginPath(); c.arc(L.cx+p.x*L.cw, L.cy+p.y*L.ch, lw*1.8, 0, 7); c.fill(); }
        c.restore();
      }
      const z = ez, f = focusOf(z, clamp(t, z.t0, z.t1)), x = L.cx + f[0] * L.cw, y = L.cy + f[1] * L.ch, w = L.cw / z.scale, h = L.ch / z.scale;
      c.strokeRect(clamp(x - w / 2, L.cx, L.cx + L.cw - w), clamp(y - h / 2, L.cy, L.cy + L.ch - h), w, h);
      c.setLineDash([]); c.fillStyle = acc; c.beginPath(); c.arc(x, y, lw * 3, 0, 7); c.fill();
    }
    c.restore();
  }
}
// An export frame's picture as a string. Equal keys mean identical pictures, so a run of them can be encoded as one longer frame:
// screen recordings are mostly still, and this skips drawing and encoding all the repeats. It covers everything drawFrame reads that
// changes over time (source frame, the part of the picture on screen, click ripples, cursor, key badge, marks, captions, texts);
// the look and the edit are fixed during an export.
function frameKey(t, srcTs, view = S.view) {
  if (noMerge()) return Math.random(); // tests compare against an export without merging
  // Exact values, never rounded: a cursor still settling by a hundredth of a pixel changes antialiasing, so it must change the key.
  const loc = locate(t), k = [loc.card ? 'card' + loc.i : 'v' + srcTs];
  if (loc.card?.motion) k.push(cardFade(t-startOf(loc.i),S.segs[loc.i].dur));
  if (!loc.card) {
    const V = viewAt(t, view), src = loc.src, fx = S.fx; k.push(V.x, V.y, V.w, V.h);
    if (S.camera?.points?.length) { const pose = cameraAt(S.camera,src); k.push(pose.x,pose.y,pose.size); }
    if (S.camera?.show) k.push(cameraVisible(S.camera, EV.layouts, src) ? 'camera' : 'hidden');
    if (fx.clicks && !fx.still) for (let i = lowerBound(EV.clicks, src - .6); i < EV.clicks.length && EV.clicks[i].t <= src; i++) k.push('c' + i + ':' + (src - EV.clicks[i].t));
    if (fx.cursor && EV.hasCursor) {
      const p = cursorAt(src);
      if (p.a > 0 && fx.trail) for (let i = 1; i <= 9; i++) { const prev = cursorAt(Math.max(0, src - i * .034)); k.push(prev.x, prev.y); }
      if (p.a > 0 && fx.blur) for (let i = 1; i <= 4; i++) { const prev = cursorAt(Math.max(0, src - i / 60)); k.push(prev.x, prev.y, prev.a); }
      if (p.a > 0) { const ci = lowerBound(EV.clicks, src - .15), down = ci < EV.clicks.length && EV.clicks[ci].t <= src + .02; k.push('p' + p.x + ',' + p.y + ',' + p.a + (down ? 'd' : '')); }
    }
    if (fx.keys && EV.keys.length) { const i = lowerBound(EV.keys, src + 1e-6) - 1, age = i >= 0 ? src - EV.keys[i].t : 9; if (age <= 1.3) k.push('k' + i + ':' + keyAlpha(age)); }
    S.marks.forEach((m, i) => { if (t >= m.t0 && t <= m.t1) { const o = trackAt(m, t); k.push('m' + i + ':' + fade(m, t) + (o[0] || o[1] ? '@' + o[0] + ',' + o[1] : '')); } });
    if (fx.dim || fx.lens || (fx.clear && S.camera?.show)) { const d = zoomAt(t); if (d.a) k.push('z' + d.a, d.f[0], d.f[1]); }
    if (fx.dim) { const d = dimAt(t); if (d) k.push('d' + d.a, d.f[0], d.f[1]); }
    if (S.privacy?.regions?.length) for (const r of coversAt(S.privacy, src)) k.push('x' + r.x + ',' + r.y + ',' + r.w + ',' + r.h);
    if (S.cap.burn) {
      const p=phraseAt(src); k.push(p?'s'+p.t0+':'+p.text.length:'s');
      if(p && S.cap.style==='words') k.push(captionWord(p,src));
    }
  }
  S.texts.forEach((x, i) => { if (t >= x.t0 && t <= x.t1) k.push('t' + i + ':' + fade(x, t)); });
  return k.join('|');
}
return { S, HOLD_MAX, segLen, total, startOf, locate, tlOf, tlNext, pieces, EV, lowerBound, prepEvents, cursorAt, DOT, CUR, drawEffects, keyAlpha, drawKeys, fade, drawMarks, drawMark, lensAt, dimAt, trackFresh, trackAt, wrap, cardFade, drawCard, capIndex, capsShown, drawCaption, layout, zoomAt, follow, viewAt, baseLayer, editingZoom, drawFrame, frameKey, refollow() { RF = null; },
  release() { RF = null; for (const b of bases.values()) b.width = 1; bases.clear(); if (mtmp) mtmp.width = 1; if (clean) clean.width = 1; mtmp = clean = null; } };
}
