// The light, depth and texture of an art-directed look: what lies behind a screenshot, how it is lit, and how a tilted one is drawn.
// Everything is measured from the finished picture's shorter side (R is a thousandth of it), so a small preview, a double-size file and
// a page made of tiles all show the same picture. Texture comes from a fixed seed. Screenshots reach this code with covers applied.
import { paint } from './tile-image.js';
const mk = (w, h) => typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h);
const rad = d => d * Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const rgba = (hex, a) => { const n = parseInt(String(hex || '#000000').slice(1, 7), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
export const unit = (W, H) => Math.min(W, H) / 1000;

/* ---------- behind the screenshot ---------- */
let noise = null, noiseSeed = null;
function grainTile(seed) {
  if (noise && noiseSeed === seed) return noise; noise = mk(256, 256); noiseSeed = seed; const g = noise.getContext('2d'), d = g.createImageData(256, 256); let s = (seed || 1) >>> 0;
  for (let i = 0; i < d.data.length; i += 4) { s = Math.imul(s ^ s >>> 15, 2246822519) + 2654435769 >>> 0; const v = (s >>> 24) - 128; d.data[i] = d.data[i + 1] = d.data[i + 2] = v < 0 ? 0 : 255; d.data[i + 3] = Math.abs(v); } g.putImageData(d, 0, 0); return noise;
}
function linear(c, W, H, angle, stops) { const a = rad(angle), dx = Math.sin(a), dy = -Math.cos(a), r = (Math.abs(W * dx) + Math.abs(H * dy)) / 2, g = c.createLinearGradient(W / 2 - dx * r, H / 2 - dy * r, W / 2 + dx * r, H / 2 + dy * r); for (const [p, col] of stops) g.addColorStop(clamp(p, 0, 1), col); return g; }
export function artBackdrop(c, art, W, H) {
  const R = unit(W, H), stops = art.stops, one = stops[0][1]; c.fillStyle = stops.length > 1 && art.base !== 'mesh' ? linear(c, W, H, art.angle ?? 160, stops) : one; c.fillRect(0, 0, W, H);
  if (art.base === 'mesh') for (const [x, y, r, i] of [[.92, .06, .82, 1], [.70, .98, .62, 2], [.02, .72, .5, 1], [.34, .18, .55, 0]]) { const col = stops[i % stops.length][1], g = c.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * Math.max(W, H)); g.addColorStop(0, rgba(col, .95)); g.addColorStop(.45, rgba(col, .45)); g.addColorStop(1, rgba(col, 0)); c.fillStyle = g; c.fillRect(0, 0, W, H); }
  if (art.key) { // one narrow light from where the light comes from
    const a = rad(art.light), S = Math.max(W, H), sx = W / 2 + Math.sin(a) * S * .62, sy = H / 2 - Math.cos(a) * S * .62; c.save(); c.translate(sx, sy); c.rotate(a + Math.PI); c.scale(.34, 1); const g = c.createRadialGradient(0, 0, 0, 0, 0, S * 1.05), k = art.key / 100; g.addColorStop(0, rgba(art.keyColor || '#ffffff', .5 * k)); g.addColorStop(.4, rgba(art.keyColor || '#ffffff', .16 * k)); g.addColorStop(1, rgba(art.keyColor || '#ffffff', 0)); c.fillStyle = g; c.beginPath(); c.arc(0, 0, S * 1.05, 0, 7); c.fill(); c.restore();
  }
  if (art.grid) { const col = art.gridColor || '#ffffff'; for (const [step, w, a] of [[25, 1, .055], [125, 1.2, .13]]) { c.fillStyle = rgba(col, a * art.grid / 100); for (let x = 0; x <= W; x += step * R) c.fillRect(x - w * R / 2, 0, w * R, H); for (let y = 0; y <= H; y += step * R) c.fillRect(0, y - w * R / 2, W, w * R); } }
  if (art.grain) { c.save(); c.globalAlpha = art.grain / 100 * .34; c.globalCompositeOperation = 'soft-light'; c.scale(R * 1.1, R * 1.1); c.fillStyle = c.createPattern(grainTile(art.seed || 7), 'repeat'); c.fillRect(0, 0, W / R, H / R); c.restore(); }
}

/* ---------- a tilted plane ---------- */
// The screenshot turned a few degrees about its centre and seen from a fixed distance. `to` takes a place on the flat plane to where it
// is seen; `from` is the exact way back, which is what makes marks on a tilted screenshot pick up under the pointer.
export function projection(tilt, x0, y0, W, H) {
  const [ax, ay] = tilt || [0, 0]; if (!ax && !ay) return null; const cx = Math.cos(rad(ax)), sx = Math.sin(rad(ax)), cy = Math.cos(rad(ay)), sy = Math.sin(rad(ay)), D = 2.1 * Math.max(W, H);
  const m = [cy, 0, 0, sy * sx, cx, 0, -sy * cx / D, sx / D, 1], [a, b, c, d, e, f, g, h, i] = m, inv = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
  const go = n => (x, y) => { const u = x - x0, v = y - y0, w = n[6] * u + n[7] * v + n[8]; return [x0 + (n[0] * u + n[1] * v + n[2]) / w, y0 + (n[3] * u + n[4] * v + n[5]) / w]; }; return { to: go(m), from: go(inv), inv, x0, y0 };
}
// A rounded rectangle on the plane, as it is seen.
export function cardPath(c, x, y, w, h, r, p) {
  r = Math.max(0, Math.min(r, w / 2, h / 2)); c.beginPath(); if (!p) { c.roundRect(x, y, w, h, r); return; }
  const n = r > .5 ? 8 : 0; for (const [ox, oy, from] of [[x + r, y + r, 180], [x + w - r, y + r, 270], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90]]) for (let i = 0; i <= n; i++) { const a = rad(from + 90 * (n ? i / n : 0)); c.lineTo(...p.to(ox + Math.cos(a) * r, oy + Math.sin(a) * r)); } c.closePath();
}
// Draws `scene(ctx, L)` on the plane and puts it on the canvas as it is seen from the front. The plane is drawn a little larger than
// needed and read back between its pixels, so small text stays readable. Reading positions don't depend on which tile is being drawn.
export function drawTilted(ctx, L, p, scene) {
  const { fs, ox, oy, W, H } = L, cv = ctx.canvas, vw = cv.width, vh = cv.height, ex = Math.max(W, H) * .25, X = v => clamp(v, -ex, W + ex), Y = v => clamp(v, -ex, H + ex), cs = [[0, 0], [vw, 0], [vw, vh], [0, vh]].map(([x, y]) => p.from(X((x - ox) / fs), Y((y - oy) / fs)));
  let ss = fs * 1.3; const x0 = Math.max(-ex, Math.min(...cs.map(q => q[0])) - 2 / fs), y0 = Math.max(-ex, Math.min(...cs.map(q => q[1])) - 2 / fs), x1 = Math.min(W + ex, Math.max(...cs.map(q => q[0])) + 2 / fs), y1 = Math.min(H + ex, Math.max(...cs.map(q => q[1])) + 2 / fs); if (x1 <= x0 || y1 <= y0) return;
  ss *= Math.min(1, Math.sqrt(2.4e7 / ((x1 - x0) * (y1 - y0) * ss * ss)), 15000 / (Math.max(x1 - x0, y1 - y0) * ss)); const bx = Math.floor(x0 * ss), by = Math.floor(y0 * ss), sw = Math.ceil(x1 * ss) - bx, sh = Math.ceil(y1 * ss) - by, src = mk(sw, sh), g = src.getContext('2d', { willReadFrequently: true });
  g.setTransform(ss, 0, 0, ss, -bx, -by); g.imageSmoothingQuality = ss < .5 ? 'high' : 'low'; scene(g, { ...L, fs: ss, ox: -bx, oy: -by, pw: sw, ph: sh }); g.setTransform(1, 0, 0, 1, 0, 0); const S = new Uint32Array(g.getImageData(0, 0, sw, sh).data.buffer);
  const out = mk(vw, vh), o = out.getContext('2d'), img = o.createImageData(vw, vh), D = new Uint32Array(img.data.buffer), n = p.inv, { x0: cx, y0: cy } = p;
  for (let j = 0; j < vh; j++) {
    const v = (j + .5 - oy) / fs - cy; let u = (.5 - ox) / fs - cx; const du = 1 / fs; let a = n[0] * u + n[1] * v + n[2], b = n[3] * u + n[4] * v + n[5], w = n[6] * u + n[7] * v + n[8]; const da = n[0] * du, db = n[3] * du, dw = n[6] * du;
    for (let i = 0, k = j * vw; i < vw; i++, k++, a += da, b += db, w += dw) {
      const px = (cx + a / w) * ss - bx - .5, py = (cy + b / w) * ss - by - .5, xi = Math.floor(px), yi = Math.floor(py); if (xi < 0 || yi < 0 || xi >= sw - 1 || yi >= sh - 1) continue;
      const q = yi * sw + xi, A = S[q], B = S[q + 1], C = S[q + sw], E = S[q + sw + 1]; if (A === B && A === C && A === E) { D[k] = A; continue; }
      const fx = px - xi, fy = py - yi, wa = (1 - fx) * (1 - fy) * (A >>> 24), wb = fx * (1 - fy) * (B >>> 24), wc = (1 - fx) * fy * (C >>> 24), we = fx * fy * (E >>> 24), al = wa + wb + wc + we; if (al < .5) continue;
      const r = (wa * (A & 255) + wb * (B & 255) + wc * (C & 255) + we * (E & 255)) / al, gg = (wa * (A >> 8 & 255) + wb * (B >> 8 & 255) + wc * (C >> 8 & 255) + we * (E >> 8 & 255)) / al, bb = (wa * (A >> 16 & 255) + wb * (B >> 16 & 255) + wc * (C >> 16 & 255) + we * (E >> 16 & 255)) / al; D[k] = (al + .5 | 0) << 24 | (bb + .5 | 0) << 16 | (gg + .5 | 0) << 8 | (r + .5 | 0);
    }
  }
  src.width = src.height = 1; o.putImageData(img, 0, 0); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(out, 0, 0); ctx.restore(); out.width = out.height = 1;
}

/* ---------- light and depth ---------- */
// A shadow without the thing that casts it, so a transparent capture stays transparent.
function cast(c, fs, path, colour, blur, dx, dy) { if (blur <= 0 && !dx && !dy) return; const far = 1e5; c.save(); c.shadowColor = colour; c.shadowBlur = blur * fs; c.shadowOffsetX = (far + dx) * fs; c.shadowOffsetY = dy * fs; c.fillStyle = '#000'; c.translate(-far, 0); path(c); c.fill(); c.restore(); }
export function artDepth(c, art, card, L, p) {
  const { x, y, w, h, r } = card, R = unit(L.W, L.H), a = rad(art.light), dx = -Math.sin(a), dy = Math.cos(a), lift = art.lift / 100, path = g => cardPath(g, x, y, w, h, r, p), col = art.shade || '#000000';
  for (let i = art.planes || 0; i > 0; i--) { const o = i * 17 * R, s = i * 9 * R; c.save(); cardPath(c, x + s + o * .35, y - o, w - 2 * s, h - s, r + i * 4 * R, p); c.fillStyle = rgba(art.plane || '#ffffff', .40 / i); c.fill(); c.strokeStyle = rgba('#ffffff', .75 / i); c.lineWidth = 1.5 * R; c.stroke(); c.restore(); }
  if (art.ambient && lift) for (const [k, tone, side] of art.split ? [[.5, '#ff4f7b', -1], [.5, '#38b6ff', 1], [.55, col, 0]] : [[1, col, 0]]) cast(c, L.fs, path, rgba(tone, art.ambient / 100 * .62 * k), (26 + 84 * lift) * R, (dx * 72 * lift + dy * side * 11 * art.split / 100) * R || 0, (dy * 72 * lift - dx * side * 11 * (art.split || 0) / 100) * R);
  if (art.contact) cast(c, L.fs, path, rgba(col, art.contact / 100 * .7), (3 + 13 * lift) * R, dx * (2 + 10 * lift) * R, dy * (2 + 10 * lift) * R);
}
// The lit edge: brightest where the light meets it and gone on the far side.
export function artEdge(c, art, card, L, p) {
  const { x, y, w, h, r } = card, R = unit(L.W, L.H); if (art.keyline) { c.save(); cardPath(c, x, y, w, h, r, p); c.strokeStyle = rgba(art.keylineColor || '#202225', art.keyline / 100); c.lineWidth = Math.max(1 / L.fs, R); c.stroke(); c.restore(); }
  if (!art.rim) return; const a = rad(art.light), mx = x + w / 2, my = y + h / 2, l = Math.abs(Math.sin(a)) * w / 2 + Math.abs(Math.cos(a)) * h / 2, g = c.createLinearGradient(mx + Math.sin(a) * l, my - Math.cos(a) * l, mx - Math.sin(a) * l, my + Math.cos(a) * l), k = art.rim / 100; g.addColorStop(0, rgba(art.rimColor || '#ffffff', k)); g.addColorStop(.42, rgba(art.rimColor || '#ffffff', k * .22)); g.addColorStop(.7, rgba(art.rimColor || '#ffffff', 0)); c.save(); cardPath(c, x, y, w, h, r, p); c.strokeStyle = g; c.lineWidth = 2.2 * R; c.stroke(); c.restore();
}

/* ---------- raised details ---------- */
// Parts of the screenshot lifted off it and shown larger. Their places are shares of the finished picture. hide(ctx, M, L) repeats what is
// blurred on the screenshot, so a detail never shows more than the screenshot does.
export function detailBox(d, L) { const w = Math.min(L.W * .8, d.w * L.k * d.scale), h = w * d.h / d.w; return { x: d.at[0] * L.W - w / 2, y: d.at[1] * L.H - h / 2, w, h }; }
export function artDetails(c, art, L, img, hide) {
  const R = unit(L.W, L.H); L.details = []; for (const d of art.details || []) {
    const b = detailBox(d, L), r = Math.min(b.w, b.h) * .06, path = g => { g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, r); }, a = rad(art.light), dx = -Math.sin(a), dy = Math.cos(a); L.details.push({ id: d.id, ...b }); cast(c, L.fs, path, rgba(art.shade || '#000000', .34), 60 * R, dx * 26 * R, dy * 26 * R); cast(c, L.fs, path, rgba(art.shade || '#000000', .3), 9 * R, dx * 4 * R, dy * 4 * R);
    c.save(); path(c); c.clip(); c.fillStyle = '#fff'; c.fillRect(b.x, b.y, b.w, b.h); paint(c, img, d.x, d.y, d.w, d.h, b.x, b.y, b.w, b.h); const k = b.w / d.w; hide(c, (x, y) => [b.x + (x - d.x) * k, b.y + (y - d.y) * k], { ...L, k, u: L.u * k / L.k }); c.restore();
    c.save(); path(c); c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = 3 * R; c.stroke(); c.restore();
  }
}

/* ---------- measured drawing ---------- */
// Numbered leaders from the steps to one aligned column of labels, and the size of the screenshot along its edges.
export function artTechnical(c, art, L, steps, font) {
  const R = unit(L.W, L.H), col = art.lineColor || '#D5F1FF', { ix, iy, iw, ih, cr, k, u } = L; c.save(); c.strokeStyle = c.fillStyle = col; c.lineWidth = 1.2 * R; c.textBaseline = 'middle';
  if (art.measure) { const y = iy + ih + 22 * R, x = ix - 22 * R, t = 5 * R, css = u / k; c.globalAlpha = .75; c.beginPath(); c.moveTo(ix, y); c.lineTo(ix + iw, y); c.moveTo(ix, y - t); c.lineTo(ix, y + t); c.moveTo(ix + iw, y - t); c.lineTo(ix + iw, y + t); c.moveTo(x, iy); c.lineTo(x, iy + ih); c.moveTo(x - t, iy); c.lineTo(x + t, iy); c.moveTo(x - t, iy + ih); c.lineTo(x + t, iy + ih); c.stroke(); c.font = `500 ${15 * R}px ${font}`; c.textAlign = 'center'; c.fillText(`${Math.round(cr.w / css)} px`, ix + iw / 2, y + 17 * R); c.save(); c.translate(x - 17 * R, iy + ih / 2); c.rotate(-Math.PI / 2); c.fillText(`${Math.round(cr.h / css)} px`, 0, 0); c.restore(); c.globalAlpha = 1; }
  if (art.leaders && steps.length) {
    const X = ix + iw + 44 * R, room = L.W - X - 28 * R, gap = 58 * R, rows = steps.map(a => { const [x, y] = [ix + (a.x1 - cr.x) * k, iy + (a.y1 - cr.y) * k]; return { a, x, y, to: y }; }).sort((p, q) => p.y - q.y); let last = iy - gap; for (const q of rows) { q.to = Math.max(q.y, last + gap); last = q.to; } const over = last - (iy + ih - 12 * R); if (over > 0) for (const q of rows) q.to -= over * Math.min(1, (q.to - iy) / (last - iy || 1));
    // Over the screenshot, whose colours are unknown, a line has an edge in the opposite tone.
    const n = parseInt(col.slice(1, 7), 16), pale = (n >> 16 & 255) * .3 + (n >> 8 & 255) * .59 + (n & 255) * .11 > 140;
    for (const { a, x, y, to } of rows) { const r = a.size * .6 * u; c.save(); c.strokeStyle = pale ? '#10233a' : '#ffffff'; c.lineWidth = 3.6 * R; c.beginPath(); c.moveTo(x + r, y); c.lineTo(Math.max(x + r, ix + iw), y); c.stroke(); c.restore(); c.beginPath(); c.moveTo(x + r, y); c.lineTo(Math.max(x + r, X - 34 * R), y); c.lineTo(X - 10 * R, to); c.stroke(); c.beginPath(); c.arc(X - 8 * R, to, 2.6 * R, 0, 7); c.fill(); if (room < 40 * R) continue; c.textAlign = 'left'; c.font = `600 ${17 * R}px ${font}`; const no = String(a.n).padStart(2, '0'); c.fillText(no, X, to); if (a.label) { const nx = X + c.measureText(no + '  ').width; c.font = `450 ${17 * R}px ${font}`; const words = a.label.split(/\s+/), lines = []; let s = ''; for (const w of words) { const n = s ? s + ' ' + w : w; if (s && c.measureText(n).width > L.W - nx - 24 * R) { lines.push(s); s = w; } else s = n; } lines.push(s); lines.slice(0, 3).forEach((t, i) => c.fillText(t, nx, to + i * 21 * R)); } }
  } c.restore();
}
