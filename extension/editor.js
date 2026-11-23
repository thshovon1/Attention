import { cssColor } from './theme.js';
import { initPalette, MOD } from './palette.js';
import { transition } from './motion.js';
import { REC } from './db.js';
import { WALL } from './wallpapers.js';
import { makeZip } from './zip.js';
import { saveBlob } from './save.js';
import { GIFEncoder, quantize, applyPalette } from './gifenc.esm.js';
const $ = s => document.querySelector(s), cv = $('#cv');
const el = (t, p = {}, ...c) => { if (p.class) { p = { ...p, className: p.class }; delete p.class; } const e = Object.assign(document.createElement(t), p); c.flat().forEach(x => x != null && e.append(x)); return e; };
const PRESETS = [['#ff7e5f', '#feb47b'], ['#2193b0', '#6dd5ed'], ['#7c5cff', '#1fb6ff'], ['#11998e', '#38ef7d'], ['#ee9ca7', '#ffdde1'], ['#0f2027', '#2c5364'],
  ['#42275a', '#734b6d'], ['#a8e063', '#56ab2f'], ['#232526', '#414345'], ['#fc5c7d', '#6a82fb'], ['#f7971e', '#ffd200'], ['#e0eafc', '#cfdef3']];
const vid = document.createElement('video'); vid.preload = 'auto'; vid.playsInline = true;
// Keep the source video in the DOM (invisible) so Chrome keeps presenting fresh frames for drawImage, even while exporting.
vid.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none'; document.body.append(vid);
const gvid = document.createElement('video'); gvid.preload = 'auto'; gvid.muted = true; // second decoder for guide pictures, so the playhead never jumps
const mus = new Audio(); mus.loop = true; // background music preview
const S = { rec: null, dur: 0, vw: 0, vh: 0, segs: [], zooms: [], texts: [], marks: [], ci: 0, t: 0, playing: false, sel: { k: 'seg', i: 0 }, tab: 'clip', zm: 1, pps: 40, mtool: 'arrow',
  look: { bg: 'gradient', c1: '#7c5cff', c2: '#1fb6ff', angle: 135, color: '#101114', wall: 'aurora', pad: 6, radius: 12, shadow: 40, ratio: 'auto', maxSide: 1920 },
  fx: { cursor: true, csize: 1.4, clicks: true, keys: true, zscale: 1.8 }, guide: { texts: {}, off: {}, title: '' }, music: null,
  hist: [], hi: -1, drag: null, dirty: true, busy: false, cancel: false };
const PREVIEW = 1280;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ease = u => u * u * (3 - 2 * u);
const fmtT = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };
const rr = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); };
const segLen = g => g.card ? g.dur : (g.e - g.s) / g.rate;
const total = () => S.segs.reduce((a, g) => a + segLen(g), 0);
const startOf = i => S.segs.slice(0, i).reduce((a, g) => a + segLen(g), 0);
// Where timeline moment t lands: which clip, and the moment in the original recording (null on a title card).
function locate(t) { let a = 0; for (let i = 0; i < S.segs.length; i++) { const g = S.segs[i], l = segLen(g); if (t < a + l || i === S.segs.length - 1) return g.card ? { i, src: null, card: g.card } : { i, src: g.s + clamp(t - a, 0, l) * g.rate }; a += l; } }
function tlOf(src) { let a = 0; for (const g of S.segs) { if (!g.card && src >= g.s && src <= g.e) return a + (src - g.s) / g.rate; a += segLen(g); } return null; } // null: that moment was cut
const redraw = () => { S.dirty = true; };
const seeked = (v, t) => new Promise(r => { const f = () => { v.removeEventListener('seeked', f); r(); }; v.addEventListener('seeked', f); v.currentTime = t; setTimeout(f, 2000); });
const host = u => { try { return new URL(u).host; } catch { return u || ''; } };
const ICONS = { clip: 'M6 6l12 12M6 18L18 6M4 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0', zoom: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.500 15.500L20 20M8 10.500h5M10.500 8v5',
  text: 'M5 6h14M12 6v13M9 19h6', marks: 'M5 19L17 7M17 7h-6M17 7v6', fx: 'M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800z', audio: 'M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z',
  guide: 'M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1', look: 'M12 3a9 9 0 1 0 0 18c1 0 1.500-.700 1.500-1.500 0-1.200-1-1.500-1-2.500s.800-1.500 2-1.500H17a4 4 0 0 0 4-4c0-4.500-4-8.500-9-8.500zM7.500 11.500h0M10 7.500h0M14.500 7.500h0' };
const icon = k => { const i = el('i'); i.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[k]}"/></svg>`; return i; };

/* ---------- recorded clicks, pointer path and shortcuts ---------- */
const EV = { all: [], clicks: [], keys: [], ptsT: null, px: null, py: null, hz: 60, cssW: 0, hasCursor: false };
function lowerBound(arr, t, get = x => x.t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (get(arr[m]) < t) lo = m + 1; else hi = m; } return lo; }
function prepEvents(rec) {
  const ev = (rec.events || []).filter(e => e && isFinite(e.t)).sort((a, b) => a.t - b.t);
  EV.all = ev; EV.clicks = ev.filter(e => e.k === 'click' && e.x != null); EV.keys = ev.filter(e => e.k === 'key');
  EV.cssW = rec.cssW || S.vw / 1.25;
  const pts = ev.filter(e => (e.k === 'move' || e.k === 'click') && e.x != null);
  EV.hasCursor = pts.length > 3; if (!EV.hasCursor) return;
  EV.ptsT = Float64Array.from(pts, p => p.t);
  // A spring follows the raw pointer path, so the drawn cursor glides instead of jumping between samples.
  const n = Math.ceil(S.dur * EV.hz) + 2, px = EV.px = new Float32Array(n), py = EV.py = new Float32Array(n), dt = 1 / EV.hz, w = 22;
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
const CUR = new Path2D('M0 0L0 17.5 4.4 13.4 7.4 20.2 10.3 19 7.4 12.4 13.2 12.4Z');
function drawEffects(c, src, map, cssPx) {
  const fx = S.fx;
  if (fx.clicks && EV.clicks.length) {
    for (let i = lowerBound(EV.clicks, src - .6); i < EV.clicks.length && EV.clicks[i].t <= src; i++) {
      const e = EV.clicks[i], u = (src - e.t) / .6, [x, y] = map(e.x, e.y), r = (6 + 24 * (1 - (1 - u) ** 3)) * cssPx;
      c.save(); c.globalAlpha = 1 - u; c.fillStyle = 'rgba(255,255,255,.28)'; c.strokeStyle = '#fff'; c.lineWidth = 2.5 * cssPx;
      c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = 6 * cssPx; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke(); c.restore();
    }
  }
  if (fx.cursor && EV.hasCursor) {
    const p = cursorAt(src); if (p.a <= 0) return;
    const ci = lowerBound(EV.clicks, src - .15), press = ci < EV.clicks.length && EV.clicks[ci].t <= src + .02 ? .82 : 1;
    const [x, y] = map(p.x, p.y), s = cssPx * fx.csize * press;
    c.save(); c.globalAlpha = p.a; c.translate(x, y); c.scale(s, s); c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 3; c.shadowOffsetY = 1;
    c.fillStyle = '#111'; c.fill(CUR); c.shadowColor = 'transparent'; c.lineWidth = 1.4; c.strokeStyle = '#fff'; c.lineJoin = 'round'; c.stroke(CUR); c.restore();
  }
}
function drawKeys(c, src, L) {
  if (!S.fx.keys || !EV.keys.length) return;
  const k = lowerBound(EV.keys, src + 1e-6) - 1; if (k < 0) return; const e = EV.keys[k], age = src - e.t; if (age > 1.3) return;
  const a = age > 1.05 ? 1 - (age - 1.05) / .25 : 1, fz = Math.max(12, L.H * .034);
  c.save(); c.globalAlpha = a; c.font = `600 ${fz}px system-ui,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const w = c.measureText(e.s).width + fz * 1.4, x = L.W / 2, y = L.cy + L.ch - fz * 1.6;
  c.fillStyle = 'rgba(12,13,16,.82)'; rr(c, x - w / 2, y - fz * .85, w, fz * 1.7, fz * .45); c.fill(); c.fillStyle = '#fff'; c.fillText(e.s, x, y); c.restore();
}

/* ---------- marks over the video (arrow, box, highlight, spotlight, blur, step) ---------- */
let mtmp;
const markAlpha = (m, t) => Math.max(0, Math.min(1, (t - m.t0) / .2, (m.t1 - t) / .2));
function drawMarks(c, t, map, cssPx, img, iw, ih, L) {
  const on = S.marks.filter(m => t >= m.t0 && t <= m.t1); if (!on.length) return;
  const box = m => { const p = map(Math.min(m.x1, m.x2), Math.min(m.y1, m.y2)), q = map(Math.max(m.x1, m.x2), Math.max(m.y1, m.y2)); return [p[0], p[1], q[0], q[1]]; };
  const order = [...on.filter(m => m.type === 'blur'), ...on.filter(m => m.type !== 'blur' && m.type !== 'spot')];
  const spots = on.filter(m => m.type === 'spot');
  for (const m of order.filter(m => m.type === 'blur')) drawMark(c, m, t, map, cssPx, img, iw, ih, box);
  if (spots.length) {
    c.save(); c.globalAlpha = Math.max(...spots.map(m => markAlpha(m, t))); c.beginPath(); c.rect(L.cx, L.cy, L.cw, L.ch);
    for (const m of spots) { const b = box(m); c.roundRect(b[0], b[1], b[2] - b[0], b[3] - b[1], 10 * cssPx); m._cb = b; }
    c.fillStyle = 'rgba(0,0,0,.58)'; c.fill('evenodd'); c.restore();
  }
  for (const m of order) if (m.type !== 'blur') drawMark(c, m, t, map, cssPx, img, iw, ih, box);
}
function drawMark(c, m, t, map, cssPx, img, iw, ih, box) {
  {
    const a = markAlpha(m, t), lw = m.w * cssPx; c.save(); c.globalAlpha = a; c.strokeStyle = c.fillStyle = m.color; c.lineWidth = lw; c.lineCap = c.lineJoin = 'round';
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
        mtmp = mtmp || document.createElement('canvas'); mtmp.width = tw; mtmp.height = th; mtmp.getContext('2d').drawImage(img, sx, sy, Math.max(1, sw), Math.max(1, sh), 0, 0, tw, th);
        c.imageSmoothingEnabled = false; c.drawImage(mtmp, 0, 0, tw, th, b[0], b[1], b[2] - b[0], b[3] - b[1]);
      }
      m._cb = b;
    } else if (m.type === 'step') {
      const [x, y] = map(m.x1, m.y1), r = (m.size || 16) * cssPx; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
      c.fillStyle = '#fff'; c.font = `700 ${r * 1.1}px system-ui,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(m.n, x, y + r * .06); m._cb = [x - r, y - r, x + r, y + r];
    }
    c.restore();
  }
}

/* ---------- title and colour cards ---------- */
function wrap(c, text, maxW) { const out = []; for (const para of String(text).split('\n')) { let line = ''; for (const w of para.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (line && c.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; } out.push(line); } return out; }
function drawCard(c, L, k) {
  const lk = S.look;
  if (k.bg === 'wall') c.drawImage(WALL.render(k.wall || 'aurora', Math.min(L.cw, 1600), Math.min(L.ch, 1600 * L.ch / L.cw)), L.cx, L.cy, L.cw, L.ch);
  else if (k.bg === 'solid') { c.fillStyle = k.color || '#15171c'; c.fillRect(L.cx, L.cy, L.cw, L.ch); }
  else { const g = c.createLinearGradient(L.cx, L.cy, L.cx + L.cw, L.cy + L.ch); g.addColorStop(0, lk.c1); g.addColorStop(1, lk.c2); c.fillStyle = g; c.fillRect(L.cx, L.cy, L.cw, L.ch); }
  const fz = L.ch * .085, sz = L.ch * .042; c.save(); c.fillStyle = k.tc || '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.shadowColor = 'rgba(0,0,0,.25)'; c.shadowBlur = fz * .3;
  c.font = `800 ${fz}px system-ui,sans-serif`; const tl = wrap(c, k.text || '', L.cw * .84);
  c.font = `500 ${sz}px system-ui,sans-serif`; const sl = k.sub ? wrap(c, k.sub, L.cw * .8) : [];
  const h = tl.length * fz * 1.15 + (sl.length ? sz * .9 + sl.length * sz * 1.3 : 0); let y = L.cy + (L.ch - h) / 2 + fz * .58;
  c.font = `800 ${fz}px system-ui,sans-serif`; for (const l of tl) { c.fillText(l, L.cx + L.cw / 2, y); y += fz * 1.15; }
  c.globalAlpha = .86; c.font = `500 ${sz}px system-ui,sans-serif`; y += sz * .45; for (const l of sl) { c.fillText(l, L.cx + L.cw / 2, y); y += sz * 1.3; }
  c.restore();
}

/* ---------- composition ---------- */
function layout(maxSide, al = 2) {
  const lk = S.look, pad = lk.pad / 100 * S.vw; let W = S.vw + 2 * pad, H = S.vh + 2 * pad;
  const R = { auto: 0, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4 }[lk.ratio];
  if (R) { if (W / H < R) W = H * R; else H = W / R; }
  const f = Math.min(1, maxSide / Math.max(W, H)); W = Math.max(al, Math.round(W * f / al) * al); H = Math.max(al, Math.round(H * f / al) * al);
  const s = Math.min((W - 2 * pad * f) / S.vw, (H - 2 * pad * f) / S.vh), cw = S.vw * s, ch = S.vh * s;
  return { W, H, cx: (W - cw) / 2, cy: (H - ch) / 2, cw, ch, s };
}
function focusOf(z, t) {
  const p = z.pts; if (!p || !p.length) return [z.fx, z.fy];
  if (t <= p[0].t) return [p[0].x, p[0].y];
  for (let i = 1; i < p.length; i++) if (t < p[i].t) {
    const d = Math.min(.7, p[i].t - p[i - 1].t), s = p[i].t - d; if (t <= s) return [p[i - 1].x, p[i - 1].y];
    const u = ease((t - s) / d); return [p[i - 1].x + (p[i].x - p[i - 1].x) * u, p[i - 1].y + (p[i].y - p[i - 1].y) * u];
  }
  const l = p[p.length - 1]; return [l.x, l.y];
}
function zoomAt(t) {
  let b = { a: 0, z: 1, fx: .5, fy: .5 };
  for (const z of S.zooms) {
    const r = Math.min(.6, (z.t1 - z.t0) / 3); let a = 0;
    if (t >= z.t0 && t <= z.t1) a = ease(Math.min(1, (t - z.t0) / r, (z.t1 - t) / r));
    if (a > b.a) { const f = focusOf(z, t); b = { a, z: 1 + (z.scale - 1) * a, fx: .5 + (f[0] - .5) * a, fy: .5 + (f[1] - .5) * a }; }
  }
  return b;
}
let baseCv, baseKey = '';
function baseLayer(L) {
  const lk = S.look, key = L.W + 'x' + L.H + '|' + S.vw + 'x' + S.vh + '|' + JSON.stringify(lk);
  if (key === baseKey) return baseCv; baseKey = key; baseCv = baseCv || document.createElement('canvas'); baseCv.width = L.W; baseCv.height = L.H;
  const c = baseCv.getContext('2d');
  if (lk.bg === 'wall') { c.drawImage(WALL.render(lk.wall || 'aurora', Math.min(L.W, 2400), Math.min(L.H, 2400 * L.H / L.W)), 0, 0, L.W, L.H); }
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
// img: the video element while previewing, or a decoded frame while exporting. src: the moment in the original recording.
function drawFrame(cv, t, maxSide, ui, al = 2, img = vid, src = null) {
  const L = layout(maxSide, al), lk = S.look; if (cv.width !== L.W) cv.width = L.W; if (cv.height !== L.H) cv.height = L.H; cv._L = L;
  const c = cv.getContext('2d'), rad = lk.radius * L.s, loc = locate(t);
  c.drawImage(baseLayer(L), 0, 0); // static backdrop + shadow are cached; only the picture and what sits on it are drawn per frame
  c.save(); rr(c, L.cx, L.cy, L.cw, L.ch, rad); c.clip();
  if (loc.card) { drawCard(c, L, loc.card); c.restore(); cv._V = null; }
  else {
    if (src == null) src = loc.src;
    const z = zoomAt(t), vw = 1 / z.z, vx = clamp(z.fx - vw / 2, 0, 1 - vw), vy = clamp(z.fy - vw / 2, 0, 1 - vw);
    const iw = img ? img.displayWidth || img.videoWidth || img.width : 0, ih = img ? img.displayHeight || img.videoHeight || img.height : 0;
    const ok = iw && (img !== vid || vid.readyState >= 2);
    if (ok) c.drawImage(img, vx * iw, vy * ih, vw * iw, vw * ih, L.cx, L.cy, L.cw, L.ch);
    const map = (nx, ny) => [L.cx + (nx - vx) / vw * L.cw, L.cy + (ny - vy) / vw * L.ch], cssPx = L.cw / vw / EV.cssW;
    cv._V = { vx, vy, vw };
    drawMarks(c, t, map, cssPx, ok ? img : null, iw, ih, L);
    drawEffects(c, src, map, cssPx);
    c.restore();
    drawKeys(c, src, L);
  }
  for (const x of S.texts) {
    if (t < x.t0 || t > x.t1) continue;
    const a = Math.max(0, Math.min(1, (t - x.t0) / .2, (x.t1 - t) / .2)), fz = x.size / 100 * L.H, px = x.x * L.W, py = x.y * L.H;
    c.save(); c.globalAlpha = a; c.font = `700 ${fz}px system-ui,sans-serif`; c.textBaseline = 'middle'; c.textAlign = 'center';
    const w = c.measureText(x.text).width;
    if (x.bg) { c.fillStyle = 'rgba(0,0,0,.62)'; rr(c, px - w / 2 - fz * .5, py - fz * .75, w + fz, fz * 1.5, fz * .4); c.fill(); }
    c.fillStyle = x.color; c.fillText(x.text, px, py); c.restore();
    x._cb = [px - w / 2 - fz * .5, py - fz * .75, px + w / 2 + fz * .5, py + fz * .75];
  }
  if (ui) {
    const lw = Math.max(2, L.W / 500); c.save(); c.strokeStyle = cssColor('--acc'); c.lineWidth = lw; c.setLineDash([lw * 3, lw * 2]);
    const sx = S.sel && S.sel.k === 'text' && S.texts[S.sel.i], sm = S.sel && S.sel.k === 'mark' && S.marks[S.sel.i];
    if (sx && sx._cb && t >= sx.t0 && t <= sx.t1) { const b = sx._cb; c.strokeRect(b[0] - 4, b[1] - 4, b[2] - b[0] + 8, b[3] - b[1] + 8); }
    if (sm && sm._cb && t >= sm.t0 && t <= sm.t1 && !loc.card) { const b = sm._cb; c.strokeRect(b[0] - 6, b[1] - 6, b[2] - b[0] + 12, b[3] - b[1] + 12); }
    if (S.tab === 'zoom' && S.sel && S.sel.k === 'zoom' && S.zooms[S.sel.i] && !loc.card) {
      const z = S.zooms[S.sel.i], f = focusOf(z, clamp(t, z.t0, z.t1)), x = L.cx + f[0] * L.cw, y = L.cy + f[1] * L.ch, w = L.cw / z.scale, h = L.ch / z.scale;
      c.strokeRect(clamp(x - w / 2, L.cx, L.cx + L.cw - w), clamp(y - h / 2, L.cy, L.cy + L.ch - h), w, h);
      c.setLineDash([]); c.fillStyle = cssColor('--acc'); c.beginPath(); c.arc(x, y, lw * 3, 0, 7); c.fill();
    }
    c.restore();
  }
}

/* ---------- playback ---------- */
const A = {};
function audio() {
  if (A.ac) return A.ac.resume();
  A.ac = new AudioContext(); const src = A.ac.createMediaElementSource(vid); A.dest = A.ac.createMediaStreamDestination();
  A.mon = A.ac.createGain(); src.connect(A.mon); A.mon.connect(A.ac.destination); src.connect(A.dest);
}
const clipVol = () => { const g = S.segs[S.ci]; return g && !g.card ? (g.vol ?? 1) : 0; };
let lastNow = 0;
function enter(i) { // start playing clip i (a recording clip or a title card)
  S.ci = i; const g = S.segs[i];
  if (g.card) vid.pause();
  else { vid.currentTime = g.s; vid.playbackRate = g.rate; if (S.playing) vid.play().catch(() => { }); }
  if (A.mon) A.mon.gain.value = clipVol();
}
function advance(now) {
  const dt = Math.min(.1, Math.max(0, (now - lastNow) / 1000)); lastNow = now;
  const g = S.segs[S.ci];
  if (g.card) {
    S.t += dt; const end = startOf(S.ci) + g.dur;
    if (S.t >= end - 1e-3) { if (S.ci < S.segs.length - 1) { S.t = end; enter(S.ci + 1); } else { S.t = total(); return false; } }
    return true;
  }
  if (vid.ended || vid.currentTime >= g.e - 0.03) {
    if (S.ci < S.segs.length - 1) { enter(S.ci + 1); S.t = startOf(S.ci); return true; }
    S.t = total(); return false;
  }
  S.t = startOf(S.ci) + Math.max(0, vid.currentTime - g.s) / g.rate; return true;
}
async function seekTl(t) {
  t = clamp(t, 0, total()); const l = locate(t); S.ci = l.i; S.t = t;
  if (!l.card) { vid.playbackRate = S.segs[l.i].rate; await seeked(vid, l.src); } else vid.pause();
  if (A.mon) A.mon.gain.value = clipVol(); syncMusic(true); redraw();
}
async function play() {
  await audio(); if (S.t >= total() - 0.05) await seekTl(0);
  const g = S.segs[S.ci]; S.playing = true; lastNow = performance.now(); A.mon.gain.value = clipVol();
  if (!g.card) { vid.playbackRate = g.rate; await vid.play().catch(() => { }); }
  syncMusic(true); $('#play').textContent = 'Pause';
}
function pause() { vid.pause(); mus.pause(); S.playing = false; $('#play').textContent = 'Play'; redraw(); }
$('#play').onclick = () => S.playing ? pause() : play();
// Background music follows the timeline, loops, and fades out over the last 1.5 seconds.
function syncMusic(force) {
  if (!S.music || !mus.src || !isFinite(mus.duration) || !mus.duration) { mus.pause(); return; }
  const T = total(), want = S.t % mus.duration;
  mus.volume = clamp(S.music.vol * Math.min(1, (T - S.t) / 1.5), 0, 1);
  if (!S.playing) { mus.pause(); return; }
  if (force || Math.abs(mus.currentTime - want) > .35) mus.currentTime = want;
  if (mus.paused) mus.play().catch(() => { });
}
// An export frame's picture as a string. Equal keys mean identical pictures, so a run of them can be encoded as one longer frame:
// screen recordings are mostly still, and this skips drawing and encoding all the repeats. It covers everything drawFrame reads that
// changes over time (source frame, zoom, click ripples, cursor, key badge, marks, texts); the look and the edit are fixed during an export.
function frameKey(t, srcTs) {
  if (window.ATTN?.noMerge) return Math.random(); // tests compare against an export without merging
  // Exact values, never rounded: a cursor still settling by a hundredth of a pixel changes antialiasing, so it must change the key.
  const loc = locate(t), q = v => v, qa = v => v, k = [loc.card ? 'card' + loc.i : 'v' + srcTs];
  if (!loc.card) {
    const z = zoomAt(t), src = loc.src, fx = S.fx; k.push(q(z.z), q(z.fx), q(z.fy));
    if (fx.clicks) for (let i = lowerBound(EV.clicks, src - .6); i < EV.clicks.length && EV.clicks[i].t <= src; i++) k.push('c' + i + ':' + q(src - EV.clicks[i].t));
    if (fx.cursor && EV.hasCursor) {
      const p = cursorAt(src);
      if (p.a > 0) { const ci = lowerBound(EV.clicks, src - .15), down = ci < EV.clicks.length && EV.clicks[ci].t <= src + .02; k.push('p' + q(p.x) + ',' + q(p.y) + ',' + qa(p.a) + (down ? 'd' : '')); }
    }
    if (fx.keys && EV.keys.length) { const i = lowerBound(EV.keys, src + 1e-6) - 1, age = i >= 0 ? src - EV.keys[i].t : 9; if (age <= 1.3) k.push('k' + i + ':' + qa(age > 1.05 ? 1 - (age - 1.05) / .25 : 1)); }
    S.marks.forEach((m, i) => { if (t >= m.t0 && t <= m.t1) k.push('m' + i + ':' + qa(markAlpha(m, t))); });
  }
  S.texts.forEach((x, i) => { if (t >= x.t0 && t <= x.t1) k.push('t' + i + ':' + qa(Math.max(0, Math.min(1, (t - x.t0) / .2, (x.t1 - t) / .2)))); });
  return k.join('|');
}
const HOLD_MAX = 1; // seconds: a long still stretch still gets a fresh frame every second, which keeps players and seeking happy

function frame(now) {
  if (S.playing && !S.busy && !advance(now)) pause();
  if (S.playing && !S.busy) syncMusic(false);
  if (!S.busy && (S.playing || S.dirty)) { const g = S.segs[S.ci]; drawFrame(cv, S.t, Math.min(S.look.maxSide, PREVIEW), true, 2, vid, S.playing && g && !g.card ? vid.currentTime : null); S.dirty = false; syncTime(); }
  requestAnimationFrame(frame);
}
function syncTime() {
  $('#time').textContent = fmtT(S.t) + ' / ' + fmtT(total());
  const ph = $('#ph'); ph.style.left = S.t * S.pps + 'px';
  const sc = $('#scroll'), x = S.t * S.pps; if (S.playing && (x > sc.scrollLeft + sc.clientWidth - 30 || x < sc.scrollLeft)) sc.scrollLeft = x - 40;
}

/* ---------- history ---------- */
const snap = () => JSON.stringify({ segs: S.segs, zooms: S.zooms, texts: S.texts, marks: S.marks, look: S.look, fx: S.fx, guide: S.guide, music: S.music }, (k, v) => k[0] === '_' ? undefined : v);
let saveT;
const persist = o => { clearTimeout(saveT); saveT = setTimeout(() => chrome.storage.local.set({ ['edit_' + S.rec.id]: o }), 500); };
function commit() {
  const s = snap(); if (S.hist[S.hi] !== s) { S.hist = S.hist.slice(0, S.hi + 1); S.hist.push(s); if (S.hist.length > 80) S.hist.shift(); S.hi = S.hist.length - 1; }
  persist(JSON.parse(s)); syncUndo();
}
const syncUndo = () => { $('#undo').disabled = S.hi <= 0; $('#redo').disabled = S.hi >= S.hist.length - 1; };
function restore(i) {
  if (i < 0 || i >= S.hist.length) return; S.hi = i; const o = JSON.parse(S.hist[i]);
  S.segs = o.segs; S.zooms = o.zooms; S.texts = o.texts; S.marks = o.marks || []; S.look = o.look; S.fx = o.fx || S.fx; S.guide = o.guide || S.guide; S.music = o.music || null;
  S.ci = clamp(S.ci, 0, S.segs.length - 1); S.sel = { k: 'seg', i: 0 }; seekTl(Math.min(S.t, total())); syncUndo(); renderAll(); persist(o);
}
$('#undo').onclick = () => restore(S.hi - 1); $('#redo').onclick = () => restore(S.hi + 1);

/* ---------- editing ---------- */
const LISTS = ['zooms', 'texts', 'marks'];
// Removes [st, st+len) from the timeline: items inside go, items after move back.
function shiftItems(arr, st, len) {
  const en = st + len, out = [];
  for (const x of arr) {
    if (x.t0 >= st && x.t1 <= en) continue;
    if (x.t0 >= en) { x.t0 -= len; x.t1 -= len; }
    else if (x.t1 > st) { const a = x.t0 < st ? x.t0 : st, b = x.t1 > en ? x.t1 - len : st; x.t0 = a; x.t1 = b; if (b - a < .3) continue; }
    if (x.pts) { x.pts = x.pts.filter(p => p.t < st || p.t >= en).map(p => p.t >= en ? { ...p, t: p.t - len } : p); if (!x.pts.length) { delete x.pts; } }
    out.push(x);
  }
  return out;
}
// Opens a gap of len at time at: items from there on move later.
function insertShift(at, len) {
  for (const k of LISTS) for (const x of S[k]) { if (x.t0 >= at - 1e-6) { x.t0 += len; x.t1 += len; if (x.pts) x.pts.forEach(p => p.t += len); } else if (x.t1 > at) x.t1 += len; }
}
function splitHere() {
  const l = locate(S.t), g = S.segs[l.i]; if (g.card || l.src - g.s < .15 || g.e - l.src < .15) return;
  S.segs.splice(l.i, 1, { ...g, e: l.src }, { ...g, s: l.src }); S.sel = { k: 'seg', i: l.i + 1 }; commit(); renderAll();
}
function delSel() {
  const s = S.sel; if (!s) return;
  if (s.k === 'seg') {
    const g = S.segs[s.i]; if (!g || S.segs.length < 2) return;
    if (!g.card && S.segs.filter(x => !x.card).length < 2) return barMsg('Keep at least one clip of the recording.', closeBtn());
    const st = startOf(s.i), len = segLen(g); S.segs.splice(s.i, 1);
    for (const k of LISTS) S[k] = shiftItems(S[k], st, len);
    S.sel = { k: 'seg', i: Math.max(0, s.i - 1) }; S.ci = clamp(S.ci, 0, S.segs.length - 1); seekTl(Math.min(S.t, total()));
  } else { S[{ zoom: 'zooms', text: 'texts', mark: 'marks' }[s.k]].splice(s.i, 1); S.sel = { k: 'seg', i: 0 }; }
  commit(); renderAll();
}
$('#split').onclick = splitHere; $('#del').onclick = delSel;
function addZoom() { const T = total(), t0 = clamp(S.t, 0, Math.max(0, T - 1)); S.zooms.push({ t0, t1: Math.min(T, t0 + 3), scale: 2, fx: .5, fy: .5 }); S.zooms.sort((a, b) => a.t0 - b.t0); S.sel = { k: 'zoom', i: S.zooms.findIndex(z => z.t0 === t0) }; S.tab = 'zoom'; commit(); renderAll(); }
function addText() {
  const text = prompt('Text to show'); if (!text) return; const T = total(), t0 = clamp(S.t, 0, Math.max(0, T - 1));
  S.texts.push({ text, t0, t1: Math.min(T, t0 + 3), x: .5, y: .85, size: 5, color: '#ffffff', bg: true }); S.sel = { k: 'text', i: S.texts.length - 1 }; S.tab = 'text'; commit(); renderAll();
}
// A title or colour card: 3 seconds at the playhead, at the start or at the end.
function addCard(where) {
  let idx;
  if (where === 'start') idx = 0; else if (where === 'end') idx = S.segs.length;
  else {
    const l = locate(S.t), g = S.segs[l.i];
    if (g.card) idx = l.i + 1;
    else if (l.src - g.s < .15) idx = l.i; else if (g.e - l.src < .15) idx = l.i + 1;
    else { S.segs.splice(l.i, 1, { ...g, e: l.src }, { ...g, s: l.src }); idx = l.i + 1; }
  }
  const at = startOf(idx), d = 3;
  S.segs.splice(idx, 0, { card: { text: idx === 0 ? ($('#name').value || 'Title') : 'Thanks for watching', sub: '', bg: 'look', wall: 'aurora', color: '#15171c', tc: '#ffffff' }, dur: d, s: 0, e: 0, rate: 1 });
  insertShift(at, d); S.sel = { k: 'seg', i: idx }; S.tab = 'clip'; commit(); renderAll(); seekTl(at + .05);
}
function setCardDur(i, d) { const g = S.segs[i], old = g.dur, end = startOf(i) + old; d = clamp(d, .5, 30); if (d === old) return; g.dur = d; if (d > old) insertShift(end, d - old); else for (const k of LISTS) S[k] = shiftItems(S[k], end - (old - d), old - d); }
// Groups nearby clicks (and the typing that follows them) into zooms that glide from click to click.
function autoZoom() {
  const T = total(), pts = [];
  let lastClick = null;
  for (const e of EV.all) {
    if (e.k === 'click' && e.x != null) lastClick = e;
    if ((e.k === 'click' && e.x != null) || (e.k === 'type' && lastClick)) {
      const p = e.k === 'click' ? e : lastClick, t = tlOf(e.t);
      if (t != null && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) pts.push({ t, x: p.x, y: p.y });
    }
  }
  const groups = [];
  for (const p of pts) { const g = groups[groups.length - 1]; if (!g || p.t - g.last > 3) groups.push({ first: p.t, last: p.t, pts: [p] }); else { g.last = p.t; g.pts.push(p); } }
  const out = [];
  for (const g of groups) {
    const t0 = Math.max(0, g.first - .7), t1 = Math.min(T, g.last + 1.8), kf = [];
    for (const p of g.pts) { const l = kf[kf.length - 1]; if (l && Math.hypot(p.x - l.x, p.y - l.y) < .08) continue; kf.push({ t: Math.max(t0, p.t - .35), x: p.x, y: p.y }); }
    const prev = out[out.length - 1];
    if (prev && t0 < prev.t1) { prev.t1 = t1; prev.pts.push(...kf); continue; }
    out.push({ t0, t1, scale: S.fx.zscale, fx: kf[0].x, fy: kf[0].y, pts: kf, auto: true });
  }
  out.forEach(z => { if (z.pts.length < 2) delete z.pts; });
  S.zooms = S.zooms.filter(z => !z.auto && !out.some(o => z.t0 < o.t1 && z.t1 > o.t0)).concat(out).sort((a, b) => a.t0 - b.t0);
  return out.length;
}

/* ---------- step-by-step guide ---------- */
function stepText(e, typed) {
  const l = e.l ? `“${e.l}”` : '';
  switch (e.kind) {
    case 'field': return l ? `Click the ${l} field${typed ? ' and type' : ''}` : typed ? 'Click the field and type' : 'Click the field';
    case 'select': return l ? `Choose ${l}` : 'Choose an option';
    case 'check': return l ? `Tick ${l}` : 'Tick the box';
    case 'tab': return l ? `Open the ${l} tab` : 'Open the tab';
    default: return l ? `Click ${l}` : typed ? 'Click here and type' : 'Click here';
  }
}
function steps() {
  const out = []; let lastUrl = null;
  EV.all.forEach((e, i) => {
    if (e.k === 'nav') {
      if (!e.url || e.url === lastUrl) return;
      const first = lastUrl === null; lastUrl = e.url;
      const t = Math.min(S.dur - .05, e.t + (first ? .3 : .9)); if (tlOf(t) == null) return;
      out.push({ i, t, kind: 'nav', text: first ? `Open ${e.title ? '“' + e.title + '”' : host(e.url)}` : `You are now on ${e.title ? '“' + e.title + '”' : host(e.url)}`, url: e.url });
      return;
    }
    if (e.k === 'pick' && e.x != null && tlOf(e.t) != null) {
      const prev = out[out.length - 1], from = prev && prev.kind === 'click' && prev.e.kind === 'select' && e.t - prev.t < 30 ? out.pop() : null;
      out.push({ i, t: Math.min(S.dur - .05, e.t + .3), kind: 'click', e, text: `Choose “${e.l}”${from && from.e.l ? ` from “${from.e.l}”` : ''}` });
      return;
    }
    if (e.k !== 'click' || e.x == null || tlOf(e.t) == null) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'click' && prev.e.l === e.l && e.t - prev.e.t < .6) return; // double click
    let typed = false; for (let j = i + 1; j < EV.all.length; j++) { const n = EV.all[j]; if (n.k === 'type') { typed = true; break; } if (n.k === 'click' || n.k === 'nav') break; }
    out.push({ i, t: e.t, kind: 'click', e, text: stepText(e, typed) });
  });
  return out.map(s => ({ ...s, text: S.guide.texts[s.i] ?? s.text, off: !!S.guide.off[s.i] }));
}
const thumbs = new Map(); let gReady = null, gQueue = Promise.resolve();
async function stepCanvas(st, maxW = 1280) {
  if (!gReady) { gvid.src = vid.src; gReady = new Promise(r => gvid.onloadeddata = r); }
  await gReady; await seeked(gvid, clamp(st.kind === 'click' ? st.t - .12 : st.t, 0, Math.max(0, S.dur - .05)));
  const sc = Math.min(1, maxW / S.vw), W = Math.round(S.vw * sc), H = Math.round(S.vh * sc), c = el('canvas', { width: W, height: H }), g = c.getContext('2d');
  g.drawImage(gvid, 0, 0, W, H);
  if (st.kind === 'click') {
    const e = st.e, x = e.x * W, y = e.y * H, u = W / EV.cssW;
    if (e.r && e.r[2] > 0 && e.r[3] > 0) {
      const rx = e.r[0] * W - 6 * u, ry = e.r[1] * H - 6 * u, rw = e.r[2] * W + 12 * u, rh = e.r[3] * H + 12 * u;
      g.save(); g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.rect(0, 0, W, H); g.roundRect(rx, ry, rw, rh, 8 * u); g.fill('evenodd');
      g.strokeStyle = '#e0a33a'; g.lineWidth = 3 * u; rr(g, rx, ry, rw, rh, 8 * u); g.stroke(); g.restore();
    }
    g.save(); g.fillStyle = 'rgba(224,163,58,.35)'; g.strokeStyle = '#e0a33a'; g.lineWidth = 3 * u; g.beginPath(); g.arc(x, y, 14 * u, 0, 7); g.fill(); g.stroke(); g.restore();
  }
  return c;
}
const toBlob = (c, type = 'image/jpeg', q = .86) => new Promise(r => c.toBlob(r, type, q));
function thumbFor(st, img) {
  if (thumbs.has(st.i)) { img.src = thumbs.get(st.i); return; }
  gQueue = gQueue.then(async () => { const c = await stepCanvas(st, 360), u = URL.createObjectURL(await toBlob(c, 'image/jpeg', .75)); thumbs.set(st.i, u); img.src = u; }).catch(() => { });
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const b64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
async function exportGuide(kind) {
  const list = steps().filter(s => !s.off); if (!list.length) return barMsg('There are no steps to export.', closeBtn());
  const title = S.guide.title || $('#name').value || 'How to'; S.busy = true; S.cancel = false;
  try {
    const imgs = [];
    for (let i = 0; i < list.length && !S.cancel; i++) { progress(`Making step pictures… ${i + 1} of ${list.length}`); imgs.push(await toBlob(await stepCanvas(list[i]))); }
    if (S.cancel) return barMsg('Cancelled.', closeBtn());
    if (kind === 'html') {
      let body = '';
      for (let i = 0; i < list.length; i++) body += `<li><p>${esc(list[i].text)}</p><img alt="Step ${i + 1}" src="data:image/jpeg;base64,${await b64(imgs[i])}"></li>\n`;
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
body{margin:0;background:#f6f3ec;color:#1d1b17;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:900px;margin:0 auto;padding:40px 20px 80px}
h1{font-size:28px;margin:0 0 4px}.m{color:#7b7466;margin:0 0 28px}ol{list-style:none;counter-reset:s;padding:0;margin:0}
li{counter-increment:s;background:#fff;border:1px solid #e6dfd0;border-radius:14px;padding:18px;margin:0 0 18px;box-shadow:0 1px 2px #0000000a}
li p{margin:0 0 12px;font-weight:600;font-size:17px;display:flex;gap:12px;align-items:flex-start}li p::before{content:counter(s);flex:none;width:28px;height:28px;border-radius:50%;background:#b8873b;color:#fff;display:grid;place-items:center;font-size:14px}
img{width:100%;border-radius:8px;border:1px solid #eee;display:block}@media print{li{break-inside:avoid;box-shadow:none}body{background:#fff}}
</style></head><body><main><h1>${esc(title)}</h1><p class="m">${list.length} steps · made with Attention</p><ol>
${body}</ol></main></body></html>`;
      await saveBlob(new Blob([html], { type: 'text/html' }), safe(title) + '.html');
    } else {
      const enc = new TextEncoder(), files = [];
      let md = `# ${title}\n\n`;
      for (let i = 0; i < list.length; i++) { const n = String(i + 1).padStart(2, '0'); md += `${i + 1}. ${list[i].text}\n\n   ![Step ${i + 1}](images/step-${n}.jpg)\n\n`; files.push({ name: `images/step-${n}.jpg`, data: new Uint8Array(await imgs[i].arrayBuffer()) }); }
      files.unshift({ name: 'guide.md', data: enc.encode(md) });
      await saveBlob(makeZip(files), safe(title) + ' guide.zip');
    }
    barMsg(`Guide ready: ${list.length} steps.`, closeBtn());
  } catch (e) { barMsg('Guide export failed: ' + e.message, closeBtn()); }
  finally { S.busy = false; }
}

/* ---------- chapters: one per page visited ---------- */
// From the recording's page changes, placed on the edited timeline (a page whose moment was cut is left out). The first starts at 0;
// pages less than 2 s apart (redirects, quick hops) become one chapter, named after where you ended up.
function chapters() {
  const out = []; let last = null;
  for (const e of EV.all) {
    if (e.k !== 'nav' || !e.url || e.url === last) continue; last = e.url;
    const t = tlOf(Math.min(S.dur, e.t)) ?? tlNext(e.t); if (t == null) continue; // a page change inside a cut starts where the video resumes
    const c = { t: out.length ? t : 0, src: e.t, title: e.title || host(e.url), url: e.url }, prev = out[out.length - 1];
    // quick hops are measured in recording time: a cut that brings two pages close together doesn't merge them
    if (prev && e.t - prev.src < 2) out[out.length - 1] = { ...c, t: prev.t }; else out.push(c);
  }
  return out;
}
// The timeline moment where the recording resumes after `src`, if `src` itself was cut.
function tlNext(src) { let a = 0, best = null; for (const g of S.segs) { if (!g.card && g.s >= src && (best == null || a < best)) best = a; a += segLen(g); } return best; }
function splitAtChapters() {
  const ch = chapters().slice(1); let n = 0;
  for (const c of ch.reverse()) { const l = locate(c.t), g = S.segs[l.i]; if (g.card || l.src - g.s < .15 || g.e - l.src < .15) continue; S.segs.splice(l.i, 1, { ...g, e: l.src }, { ...g, s: l.src }); n++; }
  if (!n) return barMsg('No page changes to split at.', closeBtn());
  commit(); renderAll(); barMsg(`Split into ${n + 1} clips, one per page.`, closeBtn());
}

/* ---------- pauses ---------- */
// Quiet stretches in the recording's sound, in recording seconds. Loudness is measured every 20 ms; the threshold sits a little above
// this recording's own background noise, so a hum or a fan doesn't count as speech. Each pause keeps `pad` seconds at both ends.
async function findPauses(minLen = .8, pad = .2) {
  let buf = null;
  try { buf = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await S.rec.blob.arrayBuffer()); } catch { return null; }
  if (!buf || !buf.length) return null;
  const sr = buf.sampleRate, ch = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i)), win = Math.round(sr * .02), n = Math.floor(buf.length / win), db = new Float32Array(n);
  for (let w = 0; w < n; w++) { let sum = 0; for (const d of ch) for (let i = w * win, e = i + win; i < e; i++) sum += d[i] * d[i]; db[w] = 10 * Math.log10(sum / (win * ch.length) + 1e-12); }
  const sorted = Float32Array.from(db).sort(), floor = sorted[Math.floor(n * .1)], loud = sorted[Math.floor(n * .95)];
  if (loud - floor < 12) return []; // no clear speech above the background: nothing to call a pause
  const thr = Math.min(loud - 12, Math.max(floor + 10, -60)), out = [];
  for (let w = 0; w < n;) {
    if (db[w] >= thr) { w++; continue; }
    let e = w; while (e < n && db[e] < thr) e++;
    const a = w * .02, b = e * .02; if (b - a >= minLen && b - a - 2 * pad >= .3) out.push([a + pad, b - pad]);
    w = e;
  }
  return out;
}
// Removes a stretch of the recording wherever the timeline uses it; zooms, texts and marks after it slide left with the video.
function cutSource(a, b) {
  let removed = 0;
  for (let i = S.segs.length - 1; i >= 0; i--) {
    const g = S.segs[i]; if (g.card) continue;
    const s = Math.max(a, g.s), e = Math.min(b, g.e); if (e - s < .05) continue;
    const parts = []; if (s - g.s > .05) parts.push({ ...g, e: s }); if (g.e - e > .05) parts.push({ ...g, s: e });
    if (!parts.length && S.segs.filter(x => !x.card).length < 2) continue; // never remove the last clip
    const st = startOf(i) + (s - g.s) / g.rate, len = (e - s) / g.rate;
    S.segs.splice(i, 1, ...parts); for (const k of LISTS) S[k] = shiftItems(S[k], st, len); removed += len;
  }
  return removed;
}
async function removePauses() {
  if (S.busy) return; barMsg('Listening for pauses…');
  const p = await findPauses();
  if (p === null) return barMsg('This recording has no sound, so there are no pauses to find.', closeBtn());
  if (!p.length) return barMsg('No pauses longer than 0.8 s found.', closeBtn());
  let removed = 0, count = 0; for (const [a, b] of [...p].reverse()) { const r = cutSource(a, b); if (r > 0) { removed += r; count++; } }
  if (!count) return barMsg('The pauses are already cut.', closeBtn());
  S.sel = { k: 'seg', i: 0 }; commit(); renderAll(); await seekTl(Math.min(S.t, total()));
  window.ATTN.lastPauses = { count, removed };
  barMsg(`Removed ${count} pause${count > 1 ? 's' : ''}, ${removed.toFixed(1)} s in all. Undo brings them back.`, closeBtn());
}

/* ---------- interactive page ---------- */
// One HTML file to share: the edited video, a contents list (a chapter per page visited, the guide's steps under each) that follows
// playback, deep links (#t=42), keyboard control, light and dark. Everything is inside the file, video included.
async function exportInteractive() {
  let r = null; try { r = await exportFast('mp4'); } catch (e) { console.warn('MP4 failed, using WebM', e); r = await exportFast('webm'); }
  if (!r) return null;
  progress('Making the page…');
  const T = total(), title = $('#name').value || 'Recording', ch = chapters(), st = steps().filter(x => !x.off).map(x => ({ t: tlOf(x.t), text: x.text })).filter(x => x.t != null);
  const chs = ch.length ? ch : [{ t: 0, title }];
  for (const c of chs) { // a picture for each chapter, from just after it starts
    const t = Math.min(T - .05, c.t + .6), l = locate(t), cv2 = document.createElement('canvas');
    if (!l.card) await seeked(vid, l.src); drawFrame(cv2, t, 360, false, 2, vid, l.src); c.pic = cv2.toDataURL('image/jpeg', .8);
  }
  const { appearance: ui = {} } = await chrome.storage.local.get('appearance'), H = Number.isFinite(ui.accent) ? ui.accent : 228;
  const data = { title, duration: T, chapters: chs.map(c => ({ t: +c.t.toFixed(2), title: c.title, url: c.url || '', pic: c.pic })), steps: st.map(x => ({ t: +x.t.toFixed(2), text: x.text })) };
  const html = interactiveHtml(data, r.blob.type || 'video/mp4', await b64(r.blob), H);
  const blob = new Blob([html], { type: 'text/html' }); window.ATTN.lastExport = { ...(window.ATTN.lastExport || {}), kind: 'html', blob };
  return { blob, note: ` · ${chs.length} chapter${chs.length > 1 ? 's' : ''}, ${st.length} step${st.length === 1 ? '' : 's'}` };
}
const escH = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function interactiveHtml(d, mime, b64video, H) {
  const json = JSON.stringify(d).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(d.title)}</title>
<meta name="generator" content="Attention"><style>
:root{color-scheme:light dark;--h:${H};--bg:light-dark(oklch(97.5% .006 var(--h)),oklch(17% .02 var(--h)));--panel:light-dark(#fff,oklch(21% .025 var(--h)));--line:light-dark(oklch(91% .012 var(--h)),oklch(30% .03 var(--h)));
--text:light-dark(oklch(24% .03 var(--h)),oklch(95% .01 var(--h)));--mute:light-dark(oklch(52% .03 var(--h)),oklch(70% .03 var(--h)));--acc:light-dark(oklch(54% .13 var(--h)),oklch(68% .12 var(--h)));--acc-lo:oklch(from var(--acc) l c h / .14)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
header{max-width:1280px;margin:0 auto;padding:22px 20px 14px;display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}h1{margin:0;font-size:22px;letter-spacing:-.01em}header span{color:var(--mute);font-size:13px}
main{max-width:1280px;margin:0 auto;padding:0 20px 40px;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
@media (max-width:900px){main{grid-template-columns:1fr}}
.stage{position:sticky;top:12px}video{width:100%;display:block;border-radius:14px;background:#000;box-shadow:0 20px 50px -20px oklch(0% 0 0 / .45)}
.bar{display:flex;gap:8px;align-items:center;margin-top:10px;color:var(--mute);font-size:13px}.bar button{font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:6px 12px;cursor:pointer}
.bar button:hover{border-color:var(--acc)}.bar .sp{flex:1}kbd{font:600 11px system-ui;border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:1px 5px}
nav{background:var(--panel);border:1px solid var(--line);border-radius:14px;max-height:calc(100vh - 40px);overflow:auto;position:sticky;top:12px}
.ch{border-bottom:1px solid var(--line)}.ch:last-child{border-bottom:0}
.row{display:flex;gap:12px;align-items:flex-start;width:100%;padding:10px 14px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;position:relative}
.row:hover{background:var(--acc-lo)}.row.on{background:var(--acc-lo)}.row.on::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:3px;border-radius:3px;background:var(--acc)}
.row img{width:88px;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:7px;flex:none;border:1px solid var(--line)}
.row b{display:block;font-size:14px;line-height:1.35}.row small{color:var(--mute);font-variant-numeric:tabular-nums}.row a{color:var(--mute);font-size:12px;text-decoration:none;word-break:break-all}
.st{padding-left:24px}.st .row{padding:7px 14px;font-size:13.5px}.st .n{flex:none;width:22px;height:22px;border-radius:50%;background:var(--acc);color:#fff;display:grid;place-items:center;font:600 11px system-ui;margin-top:1px}
.st .row.on .n{box-shadow:0 0 0 3px var(--acc-lo)}footer{color:var(--mute);font-size:12px;text-align:center;padding:10px 0 30px}
</style></head><body>
<header><h1>${escH(d.title)}</h1><span id="meta"></span></header>
<main><div class="stage"><video id="v" controls playsinline preload="auto"></video>
<div class="bar"><button id="prev" title="Previous step (←)">← Previous</button><button id="next" title="Next step (→)">Next →</button><span class="sp"></span><span><kbd>Space</kbd> play · <kbd>←</kbd> <kbd>→</kbd> steps</span><button id="link" title="Copy a link to this moment">Copy link to here</button></div></div>
<nav id="toc" aria-label="Contents"></nav></main>
<footer>Made with Attention</footer>
<script id="data" type="application/json">${json}</script>
<script id="media" type="text/plain" data-type="${mime}">${b64video}</script>
<script>
const D = JSON.parse(document.getElementById('data').textContent), v = document.getElementById('v'), toc = document.getElementById('toc');
const m = document.getElementById('media'), bin = atob(m.textContent.trim()), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
v.src = URL.createObjectURL(new Blob([u8], { type: m.dataset.type })); m.remove();
const fmt = t => { t = Math.max(0, t); const mm = Math.floor(t / 60), ss = Math.floor(t % 60); return mm + ':' + String(ss).padStart(2, '0'); };
document.getElementById('meta').textContent = fmt(D.duration) + ' · ' + D.chapters.length + (D.chapters.length > 1 ? ' chapters' : ' chapter') + (D.steps.length ? ' · ' + D.steps.length + ' steps' : '');
const marks = [], el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
D.chapters.forEach((c, ci) => {
  const end = D.chapters[ci + 1] ? D.chapters[ci + 1].t : Infinity, box = el('section', 'ch');
  const r = el('button', 'row', '<img alt="" src="' + c.pic + '"><span><b>' + esc(c.title) + '</b><small>' + fmt(c.t) + '</small>' + (c.url ? '<br><a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.url.replace(/^https?:\\/\\//, '')) + '</a>' : '') + '</span>');
  r.onclick = e => { if (e.target.tagName !== 'A') go(c.t); }; box.append(r); marks.push({ t: c.t, el: r, kind: 'ch' });
  const mine = D.steps.filter(s => s.t >= c.t && s.t < end);
  if (mine.length) { const st = el('div', 'st'); mine.forEach(s => { const n = D.steps.indexOf(s) + 1, b = el('button', 'row', '<span class="n">' + n + '</span><span>' + esc(s.text) + ' <small>' + fmt(s.t) + '</small></span>'); b.onclick = () => go(s.t); st.append(b); marks.push({ t: s.t, el: b, kind: 'st' }); }); box.append(st); }
  toc.append(box);
});
const go = t => { v.currentTime = Math.max(0, t); v.play().catch(() => {}); };
const stepTimes = D.steps.length ? D.steps.map(s => s.t) : D.chapters.map(c => c.t);
const step = dir => { const now = v.currentTime + (dir > 0 ? .05 : -.6); const t = dir > 0 ? stepTimes.find(x => x > now) : [...stepTimes].reverse().find(x => x < now); if (t != null) go(t); else if (dir < 0) go(0); };
document.getElementById('prev').onclick = () => step(-1); document.getElementById('next').onclick = () => step(1);
document.getElementById('link').onclick = async e => { const u = location.href.split('#')[0] + '#t=' + v.currentTime.toFixed(1); try { await navigator.clipboard.writeText(u); e.target.textContent = 'Link copied'; } catch { location.hash = 't=' + v.currentTime.toFixed(1); e.target.textContent = 'Link in the address bar'; } setTimeout(() => e.target.textContent = 'Copy link to here', 1800); };
const paint = () => { const t = v.currentTime; let cur = { ch: null, st: null }; for (const mk of marks) if (mk.t <= t + .01) cur[mk.kind] = mk; for (const mk of marks) mk.el.classList.toggle('on', mk === cur.ch || mk === cur.st); };
v.addEventListener('timeupdate', paint); v.addEventListener('seeked', paint);
addEventListener('keydown', e => { if (e.target.closest('button,a,input') && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); v.paused ? v.play() : v.pause(); } });
const fromHash = () => { const mt = /t=([\\d.]+)/.exec(location.hash); if (mt) { v.currentTime = +mt[1]; } };
v.addEventListener('loadedmetadata', () => { fromHash(); paint(); }, { once: true }); addEventListener('hashchange', fromHash);
</script></body></html>`;
}

/* ---------- panel ---------- */
const head = (t, d) => [el('h2', {}, t), el('div', { class: 'desc' }, d)];
const btn = (t, fn, cls = '') => el('button', { class: 'wide ' + cls, textContent: t, onclick: fn });
function slider(label, get, set, min, max, step = 1, unit = '', after) {
  const v = get(), r = el('input', { type: 'range', min, max, step, value: v }), n = el('span', { class: 'val', textContent: v + unit });
  r.oninput = () => { set(+r.value); n.textContent = r.value + unit; redraw(); buildTL(); }; r.onchange = () => { commit(); after && after(); };
  return el('div', { class: 'row' }, el('div', { class: 'lbl' }, label, n), r);
}
const seg = (opts, cur, pick, cls = '') => el('div', { class: 'seg ' + cls }, opts.map(([v, t]) => el('button', { class: cur === v ? 'on' : '', textContent: t, onclick: () => { pick(v); commit(); buildPanel(); redraw(); buildTL(); } })));
const color = (label, get, set) => { const i = el('input', { type: 'color', value: get() }); i.oninput = () => { set(i.value); redraw(); }; i.onchange = commit; return el('div', { class: 'row lbl' }, label, i); };
const toggle = (label, sub, get, set) => { const i = el('input', { type: 'checkbox', checked: get() }); i.onchange = () => { set(i.checked); commit(); redraw(); }; return el('label', { class: 'tg' }, el('span', {}, label, sub ? el('small', {}, sub) : null), i, el('i')); };
const noEvents = () => el('div', { class: 'note' }, 'This recording has no click data. Record a Tab or an Area with this version of Attention to get automatic zoom, a smooth cursor, click effects and a step-by-step guide.');
const wallPick = (cur, pick) => el('div', { class: 'sws walls' }, WALL.list().map(w => { const c = el('canvas', { width: 96, height: 60 }); c.getContext('2d').drawImage(WALL.render(w.id, 192, 120), 0, 0, 96, 60); return el('button', { class: 'sw' + (cur === w.id ? ' on' : ''), title: w.name, onclick: () => { pick(w.id); commit(); buildPanel(); redraw(); } }, c); }));
const MTOOLS = [['select', 'Select'], ['arrow', 'Arrow'], ['box', 'Box'], ['hl', 'Highlight'], ['spot', 'Spotlight'], ['blur', 'Blur'], ['step', 'Step']];
const PANELS = {
  clip() {
    const g = S.sel && S.sel.k === 'seg' && S.segs[S.sel.i] ? S.segs[S.sel.i] : S.segs[S.ci];
    if (g.card) {
      const k = g.card, i = S.segs.indexOf(g), n = head('Title card', 'A card with a title on the video for a few seconds. It is silent, and background music keeps playing.');
      const t = el('textarea', { class: 'txt', rows: 2, value: k.text, placeholder: 'Title' }); t.oninput = () => { k.text = t.value; redraw(); buildTL(); }; t.onchange = commit;
      const s = el('input', { class: 'txt', value: k.sub || '', placeholder: 'Subtitle (optional)', style: 'margin-top:8px' }); s.oninput = () => { k.sub = s.value; redraw(); }; s.onchange = commit;
      n.push(t, s, slider('Duration', () => g.dur, v => setCardDur(i, v), .5, 15, .5, 's'), el('h3', {}, 'Background'), seg([['look', 'Look gradient'], ['wall', 'Wallpaper'], ['solid', 'Colour']], k.bg || 'look', v => k.bg = v));
      if (k.bg === 'wall') n.push(wallPick(k.wall, v => k.wall = v)); else if (k.bg === 'solid') n.push(color('Colour', () => k.color || '#15171c', v => k.color = v));
      n.push(color('Text colour', () => k.tc || '#ffffff', v => k.tc = v), btn('Delete card (Del)', delSel));
      return n;
    }
    const n = head('Clip', 'Split, trim and change speed. Drag a clip’s edges in the timeline to trim.');
    n.push(el('div', { class: 'desc' }, `Selected clip: ${fmtT(segLen(g))} on the timeline`), el('div', { class: 'lbl' }, 'Speed'),
      seg([[.25, '0.25×'], [.5, '0.5×'], [1, '1×'], [1.5, '1.5×'], [2, '2×'], [4, '4×']], g.rate, v => { g.rate = v; S.ci = clamp(S.ci, 0, S.segs.length - 1); if (!S.segs[S.ci].card) vid.playbackRate = S.segs[S.ci].rate; }),
      slider('Clip volume', () => Math.round((g.vol ?? 1) * 100), v => { g.vol = v / 100; if (A.mon) A.mon.gain.value = clipVol(); }, 0, 200, 5, '%'),
      seg([[false, 'Sound on'], [true, 'Muted']], (g.vol ?? 1) === 0, v => { g.vol = v ? 0 : 1; if (A.mon) A.mon.gain.value = clipVol(); }),
      btn('Split at playhead (S)', splitHere), btn('Delete clip (Del)', delSel),
      el('h3', {}, 'Tidy up'), btn('Remove pauses', removePauses), ...(chapters().length > 1 ? [btn(`Split at page changes (${chapters().length - 1})`, splitAtChapters)] : []),
      el('h3', {}, 'Title and colour cards'), el('div', { class: 'gbtn' }, el('button', { textContent: 'At playhead', onclick: () => addCard('here') }), el('button', { textContent: 'At start', onclick: () => addCard('start') }), el('button', { textContent: 'At end', onclick: () => addCard('end') })),
      btn('Reset all edits', () => { if (!confirm('Reset all edits?')) return; S.segs = [{ s: 0, e: S.dur, rate: 1 }]; S.zooms = []; S.texts = []; S.marks = []; S.sel = { k: 'seg', i: 0 }; if (EV.clicks.length) autoZoom(); commit(); seekTl(0); renderAll(); }));
    return n;
  },
  zoom() {
    const n = head('Zoom', 'Smoothly zoom into part of the screen for a moment.'), z = S.sel && S.sel.k === 'zoom' ? S.zooms[S.sel.i] : null;
    if (EV.clicks.length) {
      n.push(btn('Auto zoom from clicks', () => { const k = autoZoom(); commit(); renderAll(); barMsg(k ? `Added ${k} zoom${k > 1 ? 's' : ''} that follow your clicks.` : 'No clicks to zoom on in the kept clips.', closeBtn()); }, 'primary'),
        slider('Auto zoom strength', () => S.fx.zscale, v => { S.fx.zscale = v; S.zooms.forEach(z => { if (z.auto) z.scale = v; }); }, 1.2, 3, .1, '×'),
        btn('Remove auto zooms', () => { S.zooms = S.zooms.filter(z => !z.auto); S.sel = { k: 'seg', i: 0 }; commit(); renderAll(); }), el('h3', {}, 'Manual zoom'));
    }
    n.push(btn('Add zoom at playhead', addZoom, EV.clicks.length ? '' : 'primary'));
    if (z) n.push(el('div', { class: 'desc', style: 'margin-top:12px' }, z.pts ? 'This zoom follows your clicks. Click the preview to fix it on one spot instead.' : 'Click or drag on the preview to choose the zoom focus.'),
      slider('Zoom level', () => z.scale, v => { z.scale = v; z.auto = false; }, 1.2, 4, .1, '×'), slider('Duration', () => +(z.t1 - z.t0).toFixed(1), v => z.t1 = Math.min(total(), z.t0 + v), .8, 12, .1, 's'), btn('Delete zoom', delSel));
    else n.push(el('div', { class: 'desc', style: 'margin-top:12px' }, 'Select a zoom in the timeline to adjust it.'));
    return n;
  },
  text() {
    const n = head('Text', 'Add captions or callouts. Drag them on the preview.'), x = S.sel && S.sel.k === 'text' ? S.texts[S.sel.i] : null;
    n.push(btn('Add text at playhead', addText, 'primary'));
    if (x) {
      const i = el('input', { class: 'txt', value: x.text, style: 'margin-top:12px' }); i.oninput = () => { x.text = i.value; redraw(); buildTL(); }; i.onchange = commit;
      n.push(i, slider('Size', () => x.size, v => x.size = v, 2, 14, .5, '%'), slider('Duration', () => +(x.t1 - x.t0).toFixed(1), v => x.t1 = Math.min(total(), x.t0 + v), .8, 20, .1, 's'),
        color('Color', () => x.color, v => x.color = v), seg([[true, 'Dark pill'], [false, 'No pill']], x.bg, v => x.bg = v), btn('Delete text', delSel));
    } else n.push(el('div', { class: 'desc', style: 'margin-top:12px' }, 'Select a text in the timeline to edit it.'));
    return n;
  },
  marks() {
    const n = head('Marks', 'Pick a tool, then drag on the preview (Step needs one click). A mark shows for 3 seconds from the playhead; drag its block in the Marks row to change when.');
    n.push(el('div', { class: 'seg tools' }, MTOOLS.map(([v, t]) => el('button', { class: S.mtool === v ? 'on' : '', textContent: t, onclick: () => { S.mtool = v; buildPanel(); } }))));
    const m = S.sel && S.sel.k === 'mark' ? S.marks[S.sel.i] : null;
    if (m) n.push(el('h3', {}, 'Selected mark'), color('Colour', () => m.color, v => m.color = v), slider(m.type === 'blur' ? 'Strength' : 'Thickness', () => m.w, v => m.w = v, 1, 16, 1),
      ...(m.type === 'step' ? [slider('Size', () => m.size || 16, v => m.size = v, 8, 40, 1)] : []),
      slider('Duration', () => +(m.t1 - m.t0).toFixed(1), v => m.t1 = Math.min(total(), m.t0 + v), .5, 20, .1, 's'), btn('Delete mark (Del)', delSel));
    else n.push(el('div', { class: 'desc', style: 'margin-top:12px' }, `${S.marks.length} mark${S.marks.length === 1 ? '' : 's'}. Choose Select and click a mark on the preview to change it.`));
    return n;
  },
  fx() {
    const n = head('Effects', 'Drawn from what you did while recording, so they stay sharp at any zoom.');
    if (!EV.all.some(e => e.k !== 'nav')) { n.push(noEvents()); return n; }
    n.push(toggle('Smooth cursor', EV.hasCursor ? 'Glides between positions and fades when idle' : 'No pointer movement was recorded', () => S.fx.cursor, v => S.fx.cursor = v));
    if (S.fx.cursor) n.push(slider('Cursor size', () => S.fx.csize, v => S.fx.csize = v, .6, 3, .1, '×'));
    n.push(toggle('Click ripples', `${EV.clicks.length} click${EV.clicks.length === 1 ? '' : 's'} recorded`, () => S.fx.clicks, v => S.fx.clicks = v),
      toggle('Show shortcuts', EV.keys.length ? `${EV.keys.length} shortcut${EV.keys.length === 1 ? '' : 's'} like Ctrl + C. Typed text is never recorded.` : 'No shortcuts were pressed', () => S.fx.keys, v => S.fx.keys = v));
    return n;
  },
  audio() {
    const n = head('Audio', 'Background music under the whole video. It loops if it is shorter and fades out at the end. Set each clip’s own volume in Clip.');
    const fi = el('input', { type: 'file', accept: 'audio/*', hidden: true });
    fi.onchange = async () => {
      const f = fi.files[0]; if (!f) return; S.rec.music = f; await REC.put(S.rec); mus.src = URL.createObjectURL(f);
      S.music = { name: f.name, vol: S.music ? S.music.vol : .35 }; commit(); buildPanel(); syncMusic(true);
    };
    n.push(fi, btn(S.music ? 'Replace music' : 'Add music…', () => fi.click(), S.music ? '' : 'primary'));
    if (S.music) n.push(el('div', { class: 'desc', style: 'margin-top:10px' }, '♪ ' + S.music.name), slider('Music volume', () => Math.round(S.music.vol * 100), v => { S.music.vol = v / 100; syncMusic(false); }, 0, 100, 1, '%'),
      btn('Remove music', async () => { S.music = null; delete S.rec.music; await REC.put(S.rec); mus.pause(); mus.removeAttribute('src'); commit(); buildPanel(); }));
    return n;
  },
  guide() {
    const n = head('Guide', 'A step-by-step tutorial made from your clicks. Edit any step, untick ones you don’t need.');
    if (!EV.clicks.length) { n.push(noEvents()); return n; }
    const title = el('input', { class: 'txt', value: S.guide.title || $('#name').value || '', placeholder: 'Guide title' }); title.onchange = () => { S.guide.title = title.value; commit(); };
    const list = steps();
    n.push(el('div', { class: 'row' }, el('div', { class: 'lbl' }, 'Title'), title),
      el('div', { class: 'gbtn' }, el('button', { class: 'primary', textContent: 'Download guide', title: 'One HTML file with pictures. Opens in any browser, prints to PDF.', onclick: () => exportGuide('html') }),
        el('button', { textContent: 'Markdown + images', onclick: () => exportGuide('md') }),
        el('button', { textContent: 'Copy text', onclick: async () => { await navigator.clipboard.writeText(steps().filter(s => !s.off).map((s, i) => `${i + 1}. ${s.text}`).join('\n')); barMsg('Steps copied as text.', closeBtn()); } })),
      el('div', { class: 'desc', style: 'margin:10px 0 6px' }, `${list.filter(s => !s.off).length} of ${list.length} steps included`));
    let k = 0;
    n.push(el('div', { class: 'steps' }, list.map(st => {
      const img = el('img', { alt: '' }), num = st.off ? '–' : String(++k);
      thumbFor(st, img);
      const ta = el('textarea', { class: 'txt', rows: 2, value: st.text }); ta.onchange = () => { S.guide.texts[st.i] = ta.value; commit(); };
      const cb = el('input', { type: 'checkbox', checked: !st.off, title: 'Include this step' }); cb.onchange = () => { if (cb.checked) delete S.guide.off[st.i]; else S.guide.off[st.i] = true; commit(); buildPanel(); };
      const tl = tlOf(st.t);
      return el('div', { class: 'step' + (st.off ? ' off' : '') }, el('div', { class: 'sh' }, el('b', {}, num), cb, el('button', { class: 'go', textContent: tl != null ? fmtT(tl) : '', title: 'Jump here', onclick: () => tl != null && seekTl(tl) })), img, ta);
    })));
    return n;
  },
  look() {
    const lk = S.look, n = head('Look', 'Backdrop and framing around the video.');
    n.push(seg([['wall', 'Wallpaper'], ['gradient', 'Gradient'], ['solid', 'Solid'], ['none', 'None']], lk.bg, v => lk.bg = v));
    if (lk.bg === 'wall') n.push(wallPick(lk.wall, v => lk.wall = v));
    else if (lk.bg === 'gradient') n.push(el('div', { class: 'sws' }, PRESETS.map(([a, b]) => el('button', { class: 'sw' + (lk.c1 === a && lk.c2 === b ? ' on' : ''), style: `background:linear-gradient(135deg,${a},${b})`, onclick: () => { lk.c1 = a; lk.c2 = b; commit(); buildPanel(); redraw(); } }))),
      color('Start', () => lk.c1, v => lk.c1 = v), color('End', () => lk.c2, v => lk.c2 = v), slider('Angle', () => lk.angle, v => lk.angle = v, 0, 360, 1, '°'));
    else if (lk.bg === 'solid') n.push(color('Color', () => lk.color, v => lk.color = v));
    n.push(slider('Padding', () => lk.pad, v => lk.pad = v, 0, 20, 1, '%'), slider('Corners', () => lk.radius, v => lk.radius = v, 0, 60), slider('Shadow', () => lk.shadow, v => lk.shadow = v, 0, 100),
      el('h3', {}, 'Canvas shape'), seg([['auto', 'Auto'], ['16:9', 'YouTube 16:9'], ['9:16', 'TikTok 9:16'], ['1:1', 'Instagram 1:1'], ['4:3', 'Standard 4:3'], ['3:4', 'Portrait 3:4']], lk.ratio, v => lk.ratio = v, 'two'),
      el('h3', {}, 'Export size'), seg([[1280, '720p'], [1920, '1080p'], [2560, '1440p']], lk.maxSide, v => lk.maxSide = v));
    return n;
  }
};
const TABS = [['clip', 'Clip'], ['zoom', 'Zoom'], ['text', 'Text'], ['marks', 'Marks'], ['fx', 'Effects'], ['audio', 'Audio'], ['guide', 'Guide'], ['look', 'Look']];
const TAB_OF = { seg: 'clip', zoom: 'zoom', text: 'text', mark: 'marks' };
const buildPanel = () => $('#panel').replaceChildren(...PANELS[S.tab]());
function buildRail() { $('#rail').replaceChildren(...TABS.map(([k, t]) => el('button', { class: S.tab === k ? 'on' : '', onclick: () => transition(() => { S.tab = k; if (k === 'clip' && (!S.sel || S.sel.k !== 'seg')) S.sel = { k: 'seg', i: S.ci }; buildRail(); buildPanel(); buildTL(); redraw(); }) }, el('span', { class: 'pill' }), icon(k), t))); }
function renderAll() { buildRail(); buildPanel(); buildTL(); syncUndo(); redraw(); }

/* ---------- timeline ---------- */
// Dragged block edges snap to the playhead, clip boundaries and other blocks within 8 pixels. Hold Alt to place freely.
function snapPoints(skip) {
  const p = [0, total(), S.t]; let a = 0; for (const g of S.segs) { a += segLen(g); p.push(a); }
  for (const k of LISTS) for (const x of S[k]) if (x !== skip) p.push(x.t0, x.t1);
  return p;
}
function snapTo(t, pts, alt) {
  if (alt) return { t, hit: null }; let best = null, bd = 8 / S.pps;
  for (const c of pts) { const d = Math.abs(c - t); if (d < bd) { bd = d; best = c; } }
  return best == null ? { t, hit: null } : { t: best, hit: best };
}
function showSnap(t) { const s = $('#snap'); if (t == null) s.hidden = true; else { s.hidden = false; s.style.left = t * S.pps + 'px'; } }
function dragX(e, move, end) {
  S.fixPps = true; const x0 = e.clientX, mv = ev => { move((ev.clientX - x0) / S.pps, ev.altKey); buildTL(); redraw(); };
  window.addEventListener('mousemove', mv); window.addEventListener('mouseup', () => { window.removeEventListener('mousemove', mv); S.fixPps = false; showSnap(null); end && end(); }, { once: true });
}
function block(parent, cls, k, i, left, width, label, onEdges, onMove, onEnd, row = -1) {
  const on = S.sel && S.sel.k === k && S.sel.i === i;
  const b = el('div', { class: 'blk ' + cls + (on ? ' on' : ''), textContent: width * S.pps < 46 ? '' : label, title: label, style: `left:${left * S.pps}px;width:${Math.max(8, width * S.pps)}px` + (row >= 0 ? `;top:${4 + row * ROWH}px;bottom:auto;height:${ROWH - 8}px` : '') });
  const hl = el('div', { class: 'h l' }), hr = el('div', { class: 'h r' }); b.append(hl, hr);
  b.onmousedown = e => {
    e.stopPropagation(); S.sel = { k, i }; S.tab = TAB_OF[k]; buildRail(); buildPanel();
    const edge = e.target === hl ? 'l' : e.target === hr ? 'r' : 'm', o = onEdges.snapshot();
    if (edge === 'm') { const rect = $('#inner').getBoundingClientRect(); seekTl((e.clientX - rect.left) / S.pps); }
    dragX(e, (dx, alt) => onMove(edge, dx, o, alt), () => { onEnd && onEnd(o); commit(); renderAll(); }); buildTL();
  };
  parent.append(b);
}
// Moves or resizes a timed item (zoom, text, mark) with snapping.
function moveItem(x, edge, dx, o, alt, T) {
  const pts = snapPoints(x);
  if (edge === 'r') { const s = snapTo(o.t1 + dx, pts, alt); x.t1 = clamp(s.t, o.t0 + .3, T); showSnap(s.hit); }
  else if (edge === 'l') { const s = snapTo(o.t0 + dx, pts, alt); x.t0 = clamp(s.t, 0, o.t1 - .3); showSnap(s.hit); }
  else {
    const d = o.t1 - o.t0, a = snapTo(o.t0 + dx, pts, alt), b = snapTo(o.t1 + dx, pts, alt);
    let t0 = o.t0 + dx, hit = null;
    if (a.hit != null && (b.hit == null || Math.abs(a.t - (o.t0 + dx)) <= Math.abs(b.t - (o.t1 + dx)))) { t0 = a.t; hit = a.hit; } else if (b.hit != null) { t0 = b.t - d; hit = b.hit; }
    x.t0 = clamp(t0, 0, T - d); x.t1 = x.t0 + d; showSnap(hit);
    if (o.pts) x.pts = o.pts.map(p => ({ ...p, t: p.t + (x.t0 - o.t0) }));
  }
}
// Overlapping blocks get rows of their own, so nothing hides under another block.
const ROWH = 30;
function rows(items) { const ends = [], r = new Map(); [...items].sort((a, b) => a.t0 - b.t0).forEach(x => { let k = ends.findIndex(e => e <= x.t0 + 1e-3); if (k < 0) { k = ends.length; ends.push(0); } ends[k] = x.t1; r.set(x, k); }); return { r, n: Math.max(1, ends.length) }; }
function buildTL() {
  const T = total(), sc = $('#scroll');
  if (!S.fixPps) S.pps = Math.max(4, (sc.clientWidth - 24) / Math.max(T, 1) * S.zm); const inner = $('#inner'); inner.style.width = Math.max(sc.clientWidth, T * S.pps + 24) + 'px';
  const rl = $('#ruler'), step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => s * S.pps >= 70) || 600; rl.replaceChildren();
  for (let t = 0; t <= T + .01; t += step) rl.append(el('span', { style: `left:${t * S.pps}px`, textContent: fmtT(t).replace('.0', '') }));
  for (const c of chapters()) rl.append(el('b', { class: 'chap', style: `left:${c.t * S.pps}px`, title: `${c.title}\n${c.url}`, textContent: c.title, onclick: e => { e.stopPropagation(); seekTl(c.t); } }));
  const tv = $('#tv'), tz = $('#tz'), tt = $('#tt'), tm = $('#tm'); tv.replaceChildren(); tz.replaceChildren(); tt.replaceChildren(); tm.replaceChildren();
  S.segs.forEach((g, i) => {
    if (g.card) return block(tv, 'card', 'seg', i, startOf(i), segLen(g), `▣ ${(g.card.text || 'Card').split('\n')[0]} · ${g.dur}s`, { snapshot: () => ({ dur: g.dur }) },
      (edge, dx, o) => { if (edge === 'r') g.dur = clamp(Math.round((o.dur + dx) * 10) / 10, .5, 30); },
      o => { const nd = g.dur; g.dur = o.dur; setCardDur(i, nd); });
    block(tv, '', 'seg', i, startOf(i), segLen(g), `${fmtT(g.s).replace('.0', '')} to ${fmtT(g.e).replace('.0', '')}${g.rate !== 1 ? ' · ' + g.rate + '×' : ''}${(g.vol ?? 1) === 0 ? ' · muted' : ''}`,
      { snapshot: () => ({ s: g.s, e: g.e }) }, (edge, dx, o) => {
        if (edge === 'r') g.e = clamp(o.e + dx * g.rate, g.s + .2, S.dur); else if (edge === 'l') g.s = clamp(o.s + dx * g.rate, 0, g.e - .2);
      });
  });
  for (const c of EV.clicks) { const t = tlOf(c.t); if (t != null) tz.append(el('i', { class: 'mk', style: `left:${t * S.pps}px`, title: c.l || 'Click' })); }
  S.zooms.forEach((z, i) => block(tz, 'z' + (z.auto ? ' auto' : ''), 'zoom', i, z.t0, z.t1 - z.t0, `${z.auto ? 'Auto ' : 'Zoom '}${z.scale.toFixed(1)}×`, { snapshot: () => ({ ...z, pts: z.pts && z.pts.map(p => ({ ...p })) }) }, (edge, dx, o, alt) => moveItem(z, edge, dx, o, alt, T)));
  const RT = rows(S.texts), RM = rows(S.marks);
  tt.style.height = $('#labT').style.height = RT.n * ROWH + 6 + 'px'; tm.style.height = $('#labM').style.height = RM.n * ROWH + 6 + 'px';
  S.texts.forEach((x, i) => block(tt, 'x', 'text', i, x.t0, x.t1 - x.t0, x.text, { snapshot: () => ({ ...x }) }, (edge, dx, o, alt) => moveItem(x, edge, dx, o, alt, T), null, RT.r.get(x)));
  S.marks.forEach((m, i) => block(tm, 'm', 'mark', i, m.t0, m.t1 - m.t0, (MTOOLS.find(t => t[0] === m.type) || [, m.type])[1] + (m.type === 'step' ? ' ' + m.n : ''), { snapshot: () => ({ ...m }) }, (edge, dx, o, alt) => moveItem(m, edge, dx, o, alt, T), null, RM.r.get(m)));
  syncTime();
}
$('#inner').addEventListener('mousedown', e => {
  if (e.target.closest('.blk')) return; const rect = $('#inner').getBoundingClientRect();
  const go = ev => seekTl((ev.clientX - rect.left) / S.pps); if (S.playing) pause(); go(e);
  const mv = ev => go(ev); window.addEventListener('mousemove', mv); window.addEventListener('mouseup', () => window.removeEventListener('mousemove', mv), { once: true });
});
$('#zm').oninput = e => { S.zm = +e.target.value; buildTL(); };
addEventListener('resize', () => { buildTL(); redraw(); });

/* ---------- preview interaction ---------- */
const pt = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv._L.W / r.width, y: (e.clientY - r.top) * cv._L.H / r.height }; };
const norm = p => { const L = cv._L, V = cv._V || { vx: 0, vy: 0, vw: 1 }; return { x: V.vx + (p.x - L.cx) / L.cw * V.vw, y: V.vy + (p.y - L.cy) / L.ch * V.vw }; }; // preview point → spot in the recording
const setFocus = p => { const L = cv._L, z = S.zooms[S.sel.i]; z.fx = clamp((p.x - L.cx) / L.cw, 0, 1); z.fy = clamp((p.y - L.cy) / L.ch, 0, 1); delete z.pts; redraw(); };
cv.addEventListener('mousedown', e => {
  if (!cv._L) return; const p = pt(e);
  if (S.tab === 'zoom' && S.sel && S.sel.k === 'zoom') { setFocus(p); S.drag = { focus: true }; return; }
  if (S.tab === 'text') {
    const i = S.texts.map((x, j) => [x, j]).reverse().find(([x]) => x._cb && S.t >= x.t0 && S.t <= x.t1 && p.x >= x._cb[0] && p.x <= x._cb[2] && p.y >= x._cb[1] && p.y <= x._cb[3]);
    if (i) { S.sel = { k: 'text', i: i[1] }; S.drag = { text: i[0], last: p }; buildPanel(); buildTL(); redraw(); }
  }
  if (S.tab === 'marks' && !locate(S.t).card) {
    const q = norm(p);
    if (S.mtool === 'select') {
      const hit = S.marks.map((m, j) => [m, j]).reverse().find(([m]) => m._cb && S.t >= m.t0 && S.t <= m.t1 && p.x >= m._cb[0] - 8 && p.x <= m._cb[2] + 8 && p.y >= m._cb[1] - 8 && p.y <= m._cb[3] + 8);
      S.sel = hit ? { k: 'mark', i: hit[1] } : S.sel; if (hit) S.drag = { mark: hit[0], last: q }; buildPanel(); buildTL(); redraw(); return;
    }
    const T = total(), t0 = clamp(S.t, 0, Math.max(0, T - .5));
    const m = { type: S.mtool, t0, t1: Math.min(T, t0 + 3), x1: q.x, y1: q.y, x2: q.x, y2: q.y, color: S.mtool === 'hl' ? '#ffd400' : '#ff3b5c', w: S.mtool === 'blur' ? 6 : 4 };
    if (m.type === 'step') { m.n = S.marks.filter(x => x.type === 'step').length + 1; m.size = 16; }
    S.marks.push(m); S.sel = { k: 'mark', i: S.marks.length - 1 };
    if (m.type === 'step') { commit(); buildPanel(); buildTL(); redraw(); } else S.drag = { newMark: m };
  }
});
window.addEventListener('mousemove', e => {
  const d = S.drag; if (!d || !cv._L) return; const p = pt(e);
  if (d.focus) setFocus(p);
  else if (d.text) { d.text.x = clamp(d.text.x + (p.x - d.last.x) / cv._L.W, 0, 1); d.text.y = clamp(d.text.y + (p.y - d.last.y) / cv._L.H, 0, 1); d.last = p; redraw(); }
  else if (d.newMark) { const q = norm(p); d.newMark.x2 = q.x; d.newMark.y2 = q.y; redraw(); }
  else if (d.mark) { const q = norm(p), dx = q.x - d.last.x, dy = q.y - d.last.y; d.last = q; d.mark.x1 += dx; d.mark.x2 += dx; d.mark.y1 += dy; d.mark.y2 += dy; d.moved = true; redraw(); }
});
window.addEventListener('mouseup', () => {
  const d = S.drag; if (!d) return; S.drag = null;
  if (d.newMark) { const m = d.newMark; if (Math.abs(m.x2 - m.x1) + Math.abs(m.y2 - m.y1) < .01) { if (m.type === 'arrow' || m.type === 'box' || m.type === 'hl' || m.type === 'blur' || m.type === 'spot') { m.x2 = m.x1 + .12; m.y2 = m.y1 + (m.type === 'arrow' ? -.08 : .08); } } buildPanel(); buildTL(); }
  if (d.mark && !d.moved) return;
  commit(); if (d.focus) buildPanel();
});

/* ---------- keyboard ---------- */
const KEYS = [['Space', 'Play or pause'], ['S', 'Split the clip at the playhead'], ['Delete', 'Delete the selected clip, zoom, text or mark'], ['← / →', 'Move 0.1 s (Shift: 1 s)'],
  ['Ctrl + Z / Ctrl + Y', 'Undo / redo'], ['Alt while dragging', 'Place a block without snapping'], ['?', 'Show or hide this card']];
function keysCard() {
  const k = $('#keys'); if (!k.hidden) { k.hidden = true; return; }
  k.replaceChildren(el('div', { class: 'kc' }, el('h2', {}, 'Keyboard shortcuts'), ...KEYS.map(([a, b]) => el('div', { class: 'kr' }, el('kbd', {}, a), el('span', {}, b))), el('button', { textContent: 'Close', onclick: () => k.hidden = true })));
  k.hidden = false;
}
$('#help').onclick = keysCard; $('#keys').onclick = e => { if (e.target.id === 'keys') e.target.hidden = true; };
document.addEventListener('keydown', e => {
  const f = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !/range|checkbox|color/.test(document.activeElement.type); if (f) return;
  if (e.code === 'Space') { e.preventDefault(); $('#play').click(); }
  else if (e.key === '?') keysCard();
  else if (e.key === 'Escape') $('#keys').hidden = true;
  else if (e.key === 's' && !e.ctrlKey && !e.metaKey) splitHere();
  else if (e.key === 'Delete' || e.key === 'Backspace') delSel();
  else if (e.key === 'ArrowLeft') seekTl(S.t - (e.shiftKey ? 1 : .1)); else if (e.key === 'ArrowRight') seekTl(S.t + (e.shiftKey ? 1 : .1));
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); restore(e.shiftKey ? S.hi + 1 : S.hi - 1); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); restore(S.hi + 1); }
});

/* ---------- export ---------- */
const safe = n => n.replace(/[\\/:*?"<>|]/g, '-');
const bar = $('#bar');
const closeBtn = () => el('button', { textContent: 'Close', onclick: () => bar.hidden = true });
function progress(text) { if (bar.dataset.p) { bar.querySelector('.t').textContent = text; return; } barMsg(text, el('button', { textContent: 'Cancel', onclick: () => S.cancel = true })); bar.dataset.p = '1'; }
function barMsg(text, ...extra) { delete bar.dataset.p; bar.hidden = false; bar.replaceChildren(el('span', { class: 't', textContent: text }), ...extra); }
function showResult(blob, ext, mime, note = '') {
  const name = safe($('#name').value || 'video') + '.' + ext;
  const st = el('span', { class: 't' }); st.textContent = `Ready: ${name} (${(blob.size / 1048576).toFixed(1)} MB)${note}`;
  bar.hidden = false; delete bar.dataset.p;
  bar.replaceChildren(st, el('button', { textContent: 'Download', class: 'primary', onclick: () => saveBlob(blob, name) }), closeBtn());
}

// Fast export: decodes the recording with WebCodecs and encodes the edited video as fast as the computer allows,
// usually several times faster than playing it. Works in a background tab too.
let MB = null;
const loadMB = async () => MB || (MB = await import('./mb.min.js'));
// Frames for a list of moments, decoded in order. Chrome's recordings have no seek index, which makes jump-to-time lookups
// unreliable, so this reads straight through (restarting only if an edit goes backwards). The yielded frame is owned here
// and stays valid until the next one is requested.
async function* framesAt(M, vt, times) {
  let it = null, cur = null, nxt = null;
  const take = async () => { const r = await it.next(); return r.done ? null : r.value; };
  const open = async () => { if (it) await it.return(); cur && cur.close(); nxt && nxt.close(); it = new M.VideoSampleSink(vt).samples(); cur = await take(); nxt = cur && await take(); };
  try {
    await open();
    for (const t of times) {
      if (cur && t < cur.timestamp - .05) await open();
      while (nxt && nxt.timestamp <= t + 1e-3) { cur.close(); cur = nxt; nxt = await take(); }
      yield cur;
    }
  } finally { cur && cur.close(); nxt && nxt.close(); if (it) await it.return().catch(() => { }); }
}
// The frames of the edited video: a recording frame where there is one, nothing (a card is drawn instead) on title cards.
async function* planFrames(M, vt, n, fps) {
  const plan = Array.from({ length: n }, (_, i) => locate(i / fps));
  const it = framesAt(M, vt, plan.filter(l => !l.card).map(l => l.src));
  try { for (const l of plan) { if (l.card) { yield { l, smp: null }; continue; } const r = await it.next(); yield { l, smp: r.done ? null : r.value }; } }
  finally { await it.return().catch(() => { }); }
}
async function decodeMusic(sr) {
  if (!S.music || !S.rec.music) return null;
  try { return await new OfflineAudioContext(2, 1, sr).decodeAudioData(await S.rec.music.arrayBuffer()); } catch (e) { console.warn('Music could not be read', e); return null; }
}
async function exportFast(kind) {
  const M = await loadMB(), t0 = performance.now();
  const input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(S.rec.blob) });
  const vtrack = await input.getPrimaryVideoTrack(); if (!vtrack) throw new Error('No video track');
  const atrack = await input.getPrimaryAudioTrack();
  const L = layout(S.look.maxSide, 16), fps = clamp(Math.round(S.rec.fps || 30), 24, 60), T = total(), n = Math.max(1, Math.round(T * fps));
  const sr = atrack ? atrack.sampleRate : 48000, chN = atrack ? Math.min(2, atrack.numberOfChannels) : 2, music = await decodeMusic(sr);
  const vcodec = await M.getFirstEncodableVideoCodec(kind === 'mp4' ? ['avc', 'hevc', 'vp9'] : (navigator.hardwareConcurrency || 4) >= 8 ? ['vp9', 'vp8'] : ['vp8', 'vp9'], { width: L.W, height: L.H });
  if (!vcodec) throw new Error('No video encoder for ' + kind);
  const acodec = atrack || music ? await M.getFirstEncodableAudioCodec(kind === 'mp4' ? ['aac', 'opus'] : ['opus', 'vorbis'], { numberOfChannels: chN, sampleRate: sr }) : null;
  let target, handle = null;
  try { const root = await navigator.storage.getDirectory(); handle = await root.getFileHandle('export-' + Date.now() + '.' + kind, { create: true }); target = new M.StreamTarget(await handle.createWritable(), { chunked: true }); } // written to disk, not memory
  catch { handle = null; target = new M.BufferTarget(); }
  const out = new M.Output({ format: kind === 'mp4' ? new M.Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }) : new M.WebMOutputFormat(), target });
  const c = document.createElement('canvas'); drawFrame(c, 0, S.look.maxSide, false, 16, null);
  const vs = new M.CanvasSource(c, { codec: vcodec, quality: M.QUALITY_HIGH, keyFrameInterval: 2 }); out.addVideoTrack(vs, { frameRate: fps });
  let as = null; if (acodec) { as = new M.AudioBufferSource({ codec: acodec, bitrate: 160000 }); out.addAudioTrack(as); }
  await out.start();
  let drawn = 0;
  const video = async () => {
    // `held` is the frame on the canvas that hasn't gone to the encoder yet; it is sent once we know how long it lasts.
    let i = 0, held = null, heldKey = null;
    for await (const { l, smp } of planFrames(M, vtrack, n, fps)) {
      if (S.cancel) break;
      const t = i / fps, key = frameKey(t, smp ? smp.timestamp : -1);
      if (i % 15 === 0) { const sp = (t / ((performance.now() - t0) / 1000)); progress(`Exporting ${kind.toUpperCase()}… ${Math.round(i / n * 100)}% · ${sp.toFixed(1)}× real time`); }
      i++;
      if (key === heldKey && t - held < HOLD_MAX - 1e-6) continue; // same picture: the held frame just lasts longer
      if (held !== null) await vs.add(held, t - held);
      if (key !== heldKey) { drawFrame(c, t, S.look.maxSide, false, 16, smp ? smp.toCanvasImageSource() : null, l.src); drawn++; }
      held = t; heldKey = key;
    }
    if (held !== null && !S.cancel) await vs.add(held, n / fps - held);
  };
  const sound = async () => {
    if (!as) return;
    let gen = editedAudio(atrack ? new M.AudioBufferSink(atrack) : null, sr, chN);
    if (music) gen = withMusic(gen, sr, chN, music, S.music.vol, Math.round(T * sr));
    for await (const b of gen) { if (S.cancel) break; await as.add(b); }
  };
  try { await Promise.all([video(), sound()]); }
  catch (e) { await out.cancel().catch(() => { }); throw e; }
  if (S.cancel) { await out.cancel().catch(() => { }); return null; }
  await out.finalize();
  const mime = kind === 'mp4' ? 'video/mp4' : 'video/webm', blob = handle ? new Blob([await handle.getFile()], { type: mime }) : new Blob([target.buffer], { type: mime });
  const secs = (performance.now() - t0) / 1000;
  window.ATTN.lastExport = { kind, drawn, frames: n, seconds: secs, xRealtime: T / secs, blob };
  return { blob, drawn, frames: n, note: ` · made in ${secs.toFixed(1)} s (${(T / secs).toFixed(1)}× real time)` };
}
// Yields the edited soundtrack: cut to the kept clips, each at its own volume, sped up or slowed down without changing pitch,
// silence for title cards and gaps.
async function* editedAudio(sink, sr, chN) {
  const mk = (chs, gain = 1) => { const b = new AudioBuffer({ length: Math.max(1, chs[0].length), numberOfChannels: chN, sampleRate: sr }); chs.forEach((d, i) => { if (gain !== 1) { d = Float32Array.from(d, v => clamp(v * gain, -1, 1)); } b.copyToChannel(d, i); }); return b; };
  const silence = len => Array.from({ length: chN }, () => new Float32Array(len));
  for (const g of S.segs) {
    const want = Math.round(segLen(g) * sr), gain = g.card ? 0 : (g.vol ?? 1); let made = 0;
    if (!g.card && sink && gain > 0) {
      const parts = []; let pos = g.s;
      for await (const wb of sink.buffers(g.s, g.e)) {
        const b = wb.buffer, ts = wb.timestamp, len = b.length;
        if (ts > pos + 2 / sr) { const gap = Math.round((ts - pos) * sr); parts.push(silence(gap)); pos = ts; }
        const a = clamp(Math.round((pos - ts) * sr), 0, len), z = clamp(Math.round((g.e - ts) * sr), 0, len); if (z <= a) continue;
        parts.push(Array.from({ length: chN }, (_, ch) => b.getChannelData(Math.min(ch, b.numberOfChannels - 1)).slice(a, z))); pos = ts + z / sr;
        if (g.rate === 1) { for (const p of parts.splice(0)) { const k = Math.min(p[0].length, want - made); if (k > 0) { yield mk(p.map(d => d.subarray(0, k)), gain); made += k; } } }
      }
      if (g.rate !== 1 && parts.length) {
        const len = parts.reduce((s, p) => s + p[0].length, 0), joined = Array.from({ length: chN }, (_, ch) => { const o = new Float32Array(len); let off = 0; for (const p of parts) { o.set(p[ch], off); off += p[0].length; } return o; });
        const st = stretch(joined, g.rate, sr);
        for (let off = 0; off < st[0].length && made < want; off += sr) { const k = Math.min(sr, st[0].length - off, want - made); yield mk(st.map(d => d.subarray(off, off + k)), gain); made += k; }
      }
    }
    while (made < want) { const k = Math.min(sr, want - made); yield mk(silence(k)); made += k; }
  }
}
// Mixes the background music into the soundtrack: looped, at its volume, faded out over the last 1.5 seconds.
async function* withMusic(gen, sr, chN, mb, vol, totalN) {
  const ml = mb.length, m0 = mb.getChannelData(0), m1 = mb.getChannelData(Math.min(1, mb.numberOfChannels - 1)), fadeN = Math.round(1.5 * sr); let pos = 0;
  for await (const b of gen) {
    for (let ch = 0; ch < chN; ch++) {
      const d = b.getChannelData(ch), m = chN === 1 ? null : ch ? m1 : m0;
      for (let i = 0; i < d.length; i++) {
        const p = pos + i, f = Math.min(1, (totalN - p) / fadeN); if (f <= 0) continue;
        const k = p % ml, mv = m ? m[k] : (m0[k] + m1[k]) / 2; d[i] = clamp(d[i] + mv * vol * f, -1, 1);
      }
    }
    pos += b.length; yield b;
  }
}
// WSOLA time-stretch: changes speed while keeping voices at their normal pitch.
function stretch(chs, rate, sr) {
  const n = chs[0].length, outLen = Math.round(n / rate), N = sr > 32000 ? 2048 : 1024, Hs = N / 2, Ha = Hs * rate, tol = Math.round(sr * .012);
  if (n < N * 2) return chs.map(c => { const o = new Float32Array(outLen); for (let i = 0; i < outLen; i++) o[i] = c[Math.min(n - 1, Math.floor(i * rate))] || 0; return o; });
  const win = new Float32Array(N); for (let j = 0; j < N; j++) win[j] = .5 - .5 * Math.cos(2 * Math.PI * j / N);
  let mono = chs[0]; if (chs.length > 1) { mono = new Float32Array(n); for (const c of chs) for (let i = 0; i < n; i++) mono[i] += c[i] / chs.length; }
  const out = chs.map(() => new Float32Array(outLen + N)); let prev = 0;
  for (let k = 0, op = 0; op < outLen; k++, op += Hs) {
    const ideal = Math.min(Math.round(k * Ha), n - N); let best = Math.max(0, ideal);
    if (k > 0) {
      const nat = prev + Hs; let bc = -Infinity;
      if (nat + N <= n) for (let d = -tol; d <= tol; d += 2) { const s = ideal + d; if (s < 0 || s + N > n) continue; let cc = 0; for (let j = 0; j < N; j += 4) cc += mono[s + j] * mono[nat + j]; if (cc > bc) { bc = cc; best = s; } }
    }
    for (let ch = 0; ch < chs.length; ch++) { const src = chs[ch], o = out[ch]; for (let j = 0; j < N; j++) o[op + j] += src[best + j] * win[j]; }
    prev = best;
  }
  return out.map(o => o.subarray(0, outLen));
}

// Old real-time export, kept as a fallback for browsers without WebCodecs encoders.
const MIMES = {
  mp4: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1.640028,opus', 'video/mp4;codecs=avc1,opus'],
  webm: (navigator.hardwareConcurrency || 4) >= 8 ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
};
async function exportRealtime(kind) {
  if (S.segs.some(g => g.card) || S.music) throw new Error('This browser can’t export title cards or music. Remove them, or try WebM.');
  const mimes = MIMES[kind];
  const mime = mimes.find(m => MediaRecorder.isTypeSupported(m)); if (!mime) throw new Error(kind.toUpperCase() + ' recording isn’t supported in this browser. Try WebM.');
  await audio(); A.mon.gain.value = 0;
  const c = document.createElement('canvas'); drawFrame(c, 0, S.look.maxSide, false, 16);
  const stream = c.captureStream(0), vtr = stream.getVideoTracks()[0]; A.dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
  await seekTl(0);
  const chunks = []; const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12e6 });
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(r => rec.onstop = r); rec.start(500);
  const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),33)'])));
  const T = total(); S.busy = true; vid.playbackRate = S.segs[0].rate; S.playing = true; lastNow = performance.now(); await vid.play();
  await new Promise(res => {
    w.onmessage = () => {
      const more = advance(performance.now()) && !S.cancel; drawFrame(c, S.t, S.look.maxSide, false, 16, vid, vid.currentTime); vtr.requestFrame();
      progress(`Exporting ${kind.toUpperCase()}… ${Math.round(S.t / T * 100)}%. Keep this tab open.`);
      if (!more) res();
    };
  });
  w.terminate(); vid.pause(); S.playing = false; S.busy = false; rec.stop(); await done; A.mon.gain.value = 1; $('#play').textContent = 'Play';
  if (S.cancel) return null; return { blob: new Blob(chunks, { type: mime.split(';')[0] }), note: '' };
}
async function exportGif() {
  const fps = 10, T = total(), n = Math.min(Math.floor(T * fps), 900), c = document.createElement('canvas'), gif = GIFEncoder();
  c.getContext('2d', { willReadFrequently: true });
  // Identical frames become one frame shown longer (GIF delays are per frame): smaller files, and no repeated quantizing.
  let held = null, drawn = 0;
  const flush = () => { if (held) gif.writeFrame(held.px, held.w, held.h, { palette: held.pal, delay: held.delay }); held = null; };
  const frameOut = (i, img, src, key) => {
    progress(`Making GIF… ${Math.round((i + 1) / n * 100)}%`);
    if (held && key != null && key === held.key && held.delay < HOLD_MAX * 1000) { held.delay += 1000 / fps; return; }
    flush(); drawFrame(c, i / fps, 640, false, 2, img, src); drawn++;
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, pal = quantize(d, 256);
    held = { px: applyPalette(d, pal), pal, w: c.width, h: c.height, delay: 1000 / fps, key };
  };
  let fast = false;
  try { // decode frames in order instead of seeking for each one
    const M = await loadMB(), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(S.rec.blob) }), vt = await input.getPrimaryVideoTrack();
    if (vt && await vt.canDecode()) {
      fast = true; let i = 0;
      for await (const { l, smp } of planFrames(M, vt, n, fps)) {
        if (S.cancel) break;
        frameOut(i, smp ? smp.toCanvasImageSource() : null, l.src, frameKey(i / fps, smp ? smp.timestamp : -1)); i++;
        if (i % 4 === 0) await new Promise(r => setTimeout(r));
      }
    }
  } catch (e) { console.warn('Fast GIF failed, using the slower path', e); if (fast) throw e; }
  if (!fast) for (let i = 0; i < n && !S.cancel; i++) { const l = locate(i / fps); if (!l.card) await seeked(vid, l.src); frameOut(i, vid, l.src); if (i % 4 === 0) await new Promise(r => setTimeout(r)); }
  if (S.cancel) return null; flush(); gif.finish(); window.ATTN.lastExport = { kind: 'gif', drawn, frames: n };
  return { blob: new Blob([gif.bytes()], { type: 'image/gif' }), note: '' };
}
// A single picture of the frame under the playhead, at the export size.
async function exportStill() {
  const c = document.createElement('canvas'); drawFrame(c, S.t, S.look.maxSide, false, 2, vid, null);
  await saveBlob(await toBlob(c, 'image/png'), `${safe($('#name').value || 'frame')} ${fmtT(S.t).replace(':', '.')}.png`); barMsg('Saved the frame at ' + fmtT(S.t) + ' as a PNG.', closeBtn());
}
$('#exp').onclick = async () => {
  if (S.busy) return; if (S.playing) pause(); S.cancel = false; const kind = $('#fmt').value;
  if (kind === 'png') return exportStill();
  $('#exp').disabled = true; S.busy = true;
  try {
    barMsg('Preparing export…'); let r;
    if (kind === 'gif') r = await exportGif();
    else if (kind === 'html') r = await exportInteractive();
    else {
      try { r = await exportFast(kind); }
      catch (e) { if (S.cancel) throw e; console.warn('Fast export failed, using real-time export', e); progress('Using the slower export for this file…'); S.busy = false; r = await exportRealtime(kind); }
    }
    if (r) showResult(r.blob, kind, r.blob.type, r.note); else barMsg('Export cancelled.', closeBtn());
  } catch (e) { barMsg('Export failed: ' + e.message, closeBtn()); }
  S.busy = false; $('#exp').disabled = false; await seekTl(S.t);
};

/* ---------- boot ---------- */
(async () => {
  const id = location.hash.slice(1), rec = id && await REC.get(id);
  if (!rec) { $('#load').textContent = 'Recording not found. It may have been cleared. Open Recordings and choose Edit.'; return; }
  S.rec = rec; $('#name').value = rec.name; vid.src = URL.createObjectURL(rec.blob);
  $('#name').onchange = () => { rec.name = $('#name').value; REC.put(rec); };
  await new Promise(r => vid.onloadedmetadata = r);
  if (!isFinite(vid.duration)) { vid.currentTime = 1e7; await new Promise(r => vid.addEventListener('timeupdate', r, { once: true })); }
  S.dur = isFinite(vid.duration) ? vid.duration : rec.duration; S.vw = vid.videoWidth; S.vh = vid.videoHeight;
  S.segs = [{ s: 0, e: S.dur, rate: 1 }];
  prepEvents(rec); S.fx.cursor = EV.hasCursor;
  const saved = (await chrome.storage.local.get('edit_' + id))['edit_' + id];
  if (saved && saved.segs && saved.segs.length && saved.segs.every(g => g.card || (g.s >= 0 && g.e <= S.dur + .5))) {
    S.segs = saved.segs; S.zooms = saved.zooms || []; S.texts = saved.texts || []; S.marks = saved.marks || []; Object.assign(S.look, saved.look || {}); Object.assign(S.fx, saved.fx || {});
    S.guide = { ...S.guide, ...(saved.guide || {}) }; S.music = saved.music || null;
  } else if (EV.clicks.length) autoZoom(); // first open: zooms follow your clicks straight away
  if (S.music && rec.music) mus.src = URL.createObjectURL(rec.music); else S.music = null;
  if (S.segs[0].card) S.ci = 0; else await seeked(vid, S.segs[0].s);
  $('#load').hidden = true; S.hist = [snap()]; S.hi = 0; renderAll(); requestAnimationFrame(frame);
  // clean up exports from earlier sessions
  try { const root = await navigator.storage.getDirectory(); for await (const [n] of root.entries()) if (n.startsWith('export-')) root.removeEntry(n).catch(() => { }); } catch { }
})();
window.ATTN = { S, total, seekTl, commit, renderAll, locate, drawFrame, frameKey, loadMB, chapters, findPauses, removePauses, prepEvents, steps, tlOf, get mus() { return mus; }, get vid() { return vid; } }; // handle for automated tests

/* ---------- command palette ---------- */
initPalette({
  trigger: '#name',
  actions: () => [
    { id: 'ed-play', title: S.playing ? 'Pause' : 'Play', group: 'Video', icon: S.playing ? 'pause' : 'play', keys: 'Space', run: () => $('#play').click() },
    { id: 'ed-split', title: 'Split at playhead', group: 'Video', icon: 'scissors', keys: 'S', kw: 'cut', run: () => splitHere() },
    { id: 'ed-del', title: 'Delete selection', group: 'Video', icon: 'trash', keys: 'Del', kw: 'remove', run: () => delSel() },
    { id: 'ed-export', title: `Export ${$('#fmt').selectedOptions[0]?.textContent || ''}`.trim(), group: 'Video', icon: 'download', kw: 'save render', run: () => $('#exp').click() },
    ...[...$('#fmt').options].map(o => ({ id: 'ed-fmt-' + o.value, title: `Export format: ${o.textContent}`, group: 'Video', icon: 'film', hidden: o.selected,
      run: () => { $('#fmt').value = o.value; $('#fmt').dispatchEvent(new Event('change', { bubbles: true })); } })),
    { id: 'ed-undo', title: 'Undo', group: 'Video', icon: 'undo', keys: [MOD, 'Z'], hidden: $('#undo').disabled, run: () => $('#undo').click() },
    { id: 'ed-redo', title: 'Redo', group: 'Video', icon: 'redo', keys: [MOD, 'Y'], hidden: $('#redo').disabled, run: () => $('#redo').click() },
    { id: 'ed-pauses', title: 'Remove pauses', sub: 'Cut silences longer than 0.8 s from the sound', group: 'Video', icon: 'scissors', kw: 'silence quiet trim gaps dead air', run: () => removePauses() },
    ...chapters().map((c, i) => ({ id: 'ed-ch-' + i, title: `Go to chapter: ${c.title}`, sub: fmtT(c.t), group: 'Chapters', icon: 'play', kw: 'page navigation section', transient: true, run: () => seekTl(c.t) })),
    { id: 'ed-keys', title: 'Show keyboard shortcuts', group: 'Video', icon: 'keyboard', keys: '?', run: () => keysCard() },
    ...TABS.map(([k, t]) => ({ id: 'ed-panel-' + k, title: `Show ${t} panel`, group: 'Panels', icon: 'panel', run: () => $('#rail').children[TABS.findIndex(x => x[0] === k)]?.click() })),
  ],
});
