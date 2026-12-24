// A picture that is drawn from tiles instead of one decoded surface. It has a width and a height like an ImageBitmap, and is
// drawn with paint() below. paint() works for ordinary images too, so callers never need to know which kind they hold.
import { TILE, levelsOf, tileName } from './tile-pyramid.js';
import { tileKey, tileEngine } from './tile-engine.js';
export const TILED_FROM = 12e6; // smaller pictures keep the direct path
const LIMIT = 28, AHEAD = 1;
let worker = null, tokens = 0, direct = null, clock = 0; const live = new Map();
function heard({ data }) { live.get(data.token)?.message(data); }
function send(m) {
  if (typeof Worker === 'undefined') { direct ||= tileEngine(data => heard({ data })); return void direct(m); } // the background page has no workers
  if (!worker) { worker = new Worker(new URL('./tile.worker.js', import.meta.url), { type: 'module' }); worker.onmessage = heard; worker.onerror = e => { e.preventDefault(); worker?.terminate(); worker = null; for (const t of [...live.values()]) t.message({ type: 'failed', error: 'The picture reader stopped' }); }; }
  worker.postMessage(m);
}
const canvas = (w, h) => typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
export class TileImage {
  tiles = true;
  constructor(f, blob = f.src) {
    this.id = f.id; this.width = f.w; this.height = f.h; this.key = tileKey(f.id, f.srcRev, blob.size); this.token = ++tokens; this.levels = levelsOf(f.w, f.h); this.top = this.levels.length - 1;
    this.held = new Map(); this.asked = new Map(); this.sheets = new Map(); this.listeners = new Set(); this.views = new Set(); this.collect = null; this.closed = false; this.version = 0;
    live.set(this.token, this);
    this.ready = new Promise((ok, no) => { this.ok = ok; this.no = no; }).then(() => this.load(this.names(this.top, 0, 0, this.width, this.height)));
    this.built = new Promise(ok => { this.packed = ok; }); this.ready.catch(() => {}); send({ type: 'open', token: this.token, key: this.key, id: f.id, blob, w: f.w, h: f.h });
  }
  message(m) {
    if (m.type === 'ready') { this.how = m.how; this.ok(); } else if (m.type === 'built') this.packed(); else if (m.type === 'failed') { const e = m.limit ? new RangeError(m.error) : Error(m.error); this.no(e); for (const w of this.asked.values()) w.no(e); this.asked.clear(); }
    else if (m.type === 'tile') {
      const want = this.asked.get(m.name); this.asked.delete(m.name); if (this.closed || !m.bmp) { m.bmp?.close(); want?.no(Error('A part of this picture is missing')); return; }
      this.held.get(m.name)?.bmp.close(); this.held.set(m.name, { bmp: m.bmp, used: ++clock }); this.trim(); this.version++; this.place(m.name); for (const v of this.views) v.place(m.name); want?.ok(); for (const f of this.listeners) f(m.name);
    }
  }
  names(l, x0, y0, x1, y1) {
    const k = 2 ** l * TILE, { w, h } = this.levels[l], out = [], X = Math.min(Math.ceil(w / TILE) - 1, Math.floor(Math.max(0, x1 - 1e-6) / k)), Y = Math.min(Math.ceil(h / TILE) - 1, Math.floor(Math.max(0, y1 - 1e-6) / k));
    for (let y = Math.max(0, Math.floor(y0 / k)); y <= Y; y++) for (let x = Math.max(0, Math.floor(x0 / k)); x <= X; x++) out.push([l, x, y]); return out;
  }
  // Ask the worker for parts it hasn't been asked for already. Resolves when all of them are here.
  load(names) {
    const need = [], waits = [];
    for (const [l, x, y] of names) { const n = tileName(l, x, y), t = this.held.get(n); if (t) { t.used = ++clock; continue; } let w = this.asked.get(n); if (!w) { w = {}; w.done = new Promise((ok, no) => { w.ok = ok; w.no = no; }); w.done.catch(() => {}); this.asked.set(n, w); need.push(n); } waits.push(w.done); }
    if (need.length && !this.closed) send({ type: 'want', token: this.token, key: this.key, names: need }); return Promise.all(waits);
  }
  trim() {
    let n = this.held.size - LIMIT - (this.pinned?.size || 0); if (n <= 0) return;
    for (const [name, t] of [...this.held].sort((a, b) => a[1].used - b[1].used)) { if (n <= 0) break; if (name.startsWith(this.top + '/') || this.pinned?.has(name)) continue; t.bmp.close(); this.held.delete(name); n--; }
  }
  // Tiles are put together once on a sheet at the level's own resolution. Drawing that single sheet leaves no seams at
  // fractional zooms, and panning within it costs one drawImage.
  sheet(l, x0, y0, x1, y1) {
    for (const s of this.sheets.values()) if (s.l === l && s.x0 <= x0 && s.y0 <= y0 && s.x1 >= x1 && s.y1 >= y1 && (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1) <= 4 * (x1 - x0 + 2) * (y1 - y0 + 2)) { s.used = ++clock; return s; }
    const id = [l, x0, y0, x1, y1].join('/'); let s;
    const { w, h } = this.levels[l], cw = Math.min(w, (x1 + 1) * TILE) - x0 * TILE, ch = Math.min(h, (y1 + 1) * TILE) - y0 * TILE;
    // The previous sheet's canvas is used again where it fits, so a long pan doesn't allocate a surface per step.
    const old = [...this.sheets].filter(([, o]) => o.kind === (l === this.top ? 'top' : 'view')); while (old.length > 2) { const [k, o] = old.sort((a, b) => b[1].used - a[1].used).pop(); this.sheets.delete(k); o.c.width = o.c.height = 1; }
    const c = canvas(cw, ch), g = c.getContext('2d'); s = { id, l, x0, y0, x1, y1, c, g, missing: new Set(), used: ++clock, kind: l === this.top ? 'top' : 'view' };
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!this.put(s, x, y)) { this.rough(s, x, y); s.missing.add(tileName(l, x, y)); }
    this.sheets.set(id, s); return s;
  }
  put(s, x, y) { const t = this.held.get(tileName(s.l, x, y)); if (!t) return false; const dx = (x - s.x0) * TILE, dy = (y - s.y0) * TILE; s.g.clearRect(dx, dy, TILE, TILE); s.g.drawImage(t.bmp, dx, dy); t.used = ++clock; this.cover?.(s, dx, dy); return true; }
  // Until a part arrives, the overview stands in for it.
  rough(s, x, y) {
    const k = 2 ** (this.top - s.l), dx = (x - s.x0) * TILE, dy = (y - s.y0) * TILE, sx = x * TILE / k, sy = y * TILE / k, sw = TILE / k, sh = TILE / k; if (s.l === this.top) return;
    s.g.save(); s.g.beginPath(); s.g.rect(dx, dy, TILE, TILE); s.g.clip(); for (const [l, tx, ty] of this.names(this.top, x * TILE * 2 ** s.l, y * TILE * 2 ** s.l, (x + 1) * TILE * 2 ** s.l, (y + 1) * TILE * 2 ** s.l)) { const t = this.held.get(tileName(l, tx, ty)); if (t) s.g.drawImage(t.bmp, dx + (tx * TILE - sx) * k, dy + (ty * TILE - sy) * k, t.bmp.width * k, t.bmp.height * k); } s.g.restore(); this.cover?.(s, dx, dy);
  }
  place(name) { const [l, x, y] = name.split('/').map(Number); for (const s of this.sheets.values()) if (s.l === l && s.missing.has(name) && this.put(s, x, y)) s.missing.delete(name); }
  draw(ctx, sx, sy, sw, sh, dx, dy, dw, dh) {
    if (this.closed || !(sw > 0 && sh > 0 && dw && dh)) return;
    const T = ctx.getTransform(), kx = dw / sw, ky = dh / sh, det = T.a * T.d - T.b * T.c, scale = Math.sqrt(Math.abs(det * kx * ky)); if (!scale) return;
    // Only the part that lands on the canvas, plus what a blur reaches past its edges.
    const blur = /blur\(([\d.]+)px\)/.exec(ctx.filter || ''), bleed = 2 + (blur ? blur[1] * 3 : 0), W = ctx.canvas.width + bleed, H = ctx.canvas.height + bleed; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [X, Y] of [[-bleed, -bleed], [W, -bleed], [-bleed, H], [W, H]]) { const px = X - T.e, py = Y - T.f, ux = (T.d * px - T.c * py) / det, uy = (T.a * py - T.b * px) / det, ix = sx + (ux - dx) / kx, iy = sy + (uy - dy) / ky; x0 = Math.min(x0, ix); x1 = Math.max(x1, ix); y0 = Math.min(y0, iy); y1 = Math.max(y1, iy); }
    x0 = Math.max(0, sx, x0); y0 = Math.max(0, sy, y0); x1 = Math.min(this.width, sx + sw, x1); y1 = Math.min(this.height, sy + sh, y1); if (x1 <= x0 || y1 <= y0) return;
    const l = ctx.exact ? 0 : Math.max(0, Math.min(this.top, Math.floor(Math.log2(1 / scale) + 1e-9))), names = this.names(l, x0, y0, x1, y1); if (!names.length) return;
    if (this.collect) { for (const n of names) this.collect.set(tileName(...n), n); return; }
    const [, tx0, ty0] = names[0], [, tx1, ty1] = names.at(-1), s = this.sheet(l, tx0, ty0, tx1, ty1), m = 2 ** l, lw = this.levels[l].w, lh = this.levels[l].h;
    if (s.missing.size) { this.load(names).catch(() => {}); if (this.strict) throw Error('A part of this picture isn’t ready'); }
    else if (l < this.top && !this.pinned) this.ahead(l, tx0, ty0, tx1, ty1);
    // The visible part, in level pixels. Odd sizes round up, so the scale is taken from the sizes themselves.
    const rx = lw / this.width, ry = lh / this.height, whole = m === 1, ex0 = whole ? x0 : x0 * rx, ey0 = whole ? y0 : y0 * ry, ew = whole ? x1 - x0 : (x1 - x0) * rx, eh = whole ? y1 - y0 : (y1 - y0) * ry;
    ctx.drawImage(s.c, ex0 - s.x0 * TILE, ey0 - s.y0 * TILE, ew, eh, dx + (x0 - sx) * kx, dy + (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
  }
  // One row or column further in the direction of travel.
  ahead(l, x0, y0, x1, y1) {
    const p = this.last; this.last = { l, x0, y0 }; if (!p || p.l !== l) return; const dy = Math.sign(y0 - p.y0), dx = Math.sign(x0 - p.x0); if (!dx && !dy) return;
    const { w, h } = this.levels[l], X = Math.ceil(w / TILE) - 1, Y = Math.ceil(h / TILE) - 1, out = [];
    if (dy) { const y = dy > 0 ? y1 + AHEAD : y0 - AHEAD; if (y >= 0 && y <= Y) for (let x = x0; x <= x1; x++) out.push([l, x, y]); }
    if (dx) { const x = dx > 0 ? x1 + AHEAD : x0 - AHEAD; if (x >= 0 && x <= X) for (let y = y0; y <= y1; y++) out.push([l, x, y]); }
    this.load(out).catch(() => {});
  }
  get cost() { let n = 0; for (const t of this.held.values()) n += t.bmp.width * t.bmp.height; for (const v of [this, ...this.views]) for (const s of v.sheets.values()) n += s.c.width * s.c.height; return n; }
  close() {
    if (this.closed) return; this.closed = true; send({ type: 'close', token: this.token }); live.delete(this.token); for (const t of this.held.values()) t.bmp.close(); this.held.clear(); for (const v of [this, ...this.views]) { for (const s of v.sheets.values()) s.c.width = s.c.height = 1; v.sheets.clear(); }
    for (const w of this.asked.values()) w.no(new DOMException('Closed', 'AbortError')); this.asked.clear(); this.no(new DOMException('Closed', 'AbortError')); this.width = this.height = 0; this.listeners.clear();
    if (!live.size && worker) { const w = worker; setTimeout(() => { if (!live.size && worker === w) { w.terminate(); worker = null; } }, 20000); }
  }
}
// Permanent redaction. The covered areas are filled on the picture itself, before any scaling, blur, lens or perspective reads
// from it, so nothing downstream can carry a trace of what was there. Coarser levels cover every pixel a hidden one was mixed into.
const cover = (g, r, k, ox, oy) => { const x = Math.floor(Math.min(r.x, r.x + r.w) / k), y = Math.floor(Math.min(r.y, r.y + r.h) / k), X = Math.ceil(Math.max(r.x, r.x + r.w) / k), Y = Math.ceil(Math.max(r.y, r.y + r.h) / k); g.fillStyle = r.fill || '#111318'; g.fillRect(x - ox, y - oy, X - x, Y - y); };
const guards = new WeakMap();
export function redacted(img, regions) {
  if (!regions?.length || !img || img.guard) return img;
  const sign = JSON.stringify(regions.map(r => [r.x, r.y, r.w, r.h, r.fill])), had = guards.get(img); if (had?.sign === sign) return had.view; let view;
  if (img.tiles) {
    if (had) { for (const s of had.view.sheets.values()) s.c.width = s.c.height = 1; img.views.delete(had.view); }
    view = Object.create(img); view.sheets = new Map(); view.last = null; img.views.add(view);
    view.cover = (s, dx, dy) => { s.g.save(); s.g.beginPath(); s.g.rect(dx, dy, TILE, TILE); s.g.clip(); for (const r of regions) cover(s.g, r, 2 ** s.l, s.x0 * TILE, s.y0 * TILE); s.g.restore(); };
  } else { view = had?.view || canvas(img.width, img.height); const g = view.getContext('2d'); g.clearRect(0, 0, view.width, view.height); g.drawImage(img, 0, 0); for (const r of regions) cover(g, r, 1, 0, 0); }
  view.guard = true; guards.set(img, { sign, view }); return view;
}
// Runs a drawing that must be complete. A tiled picture fetches exactly the parts the drawing touches first.
export async function complete(imgs, run) {
  const tiled = [imgs].flat().filter(i => i?.tiles).map(i => i.guard ? Object.getPrototypeOf(i) : i); if (!tiled.length) return run();
  for (const t of tiled) t.collect = new Map(); try { run(); } finally { for (const t of tiled) { t.wanted = t.collect; t.collect = null; t.pinned = new Set([...t.pinned || [], ...t.wanted.keys()]); } }
  try { await Promise.all(tiled.map(t => t.load([...t.wanted.values()]))); for (const t of tiled) t.strict = true; return run(); }
  finally { for (const t of tiled) { t.strict = false; t.pinned = null; t.trim(); } }
}
// Same arguments as drawImage after the picture.
export function paint(ctx, img, ...a) {
  if (!img?.tiles) return ctx.drawImage(img, ...a);
  if (a.length === 2) a = [0, 0, img.width, img.height, a[0], a[1], img.width, img.height]; else if (a.length === 4) a = [0, 0, img.width, img.height, ...a];
  img.draw(ctx, ...a);
}
// The picture of a capture, by whichever path suits its size.
export async function openImage(f, blob = f.src) {
  if (f.w * f.h >= TILED_FROM && typeof indexedDB !== 'undefined') {
    const t = new TileImage(f, blob);
    try { await t.ready; return t; } catch (e) { t.close(); if (e instanceof RangeError) throw e; console.warn('Tiles are unavailable, opening the whole picture', e); }
  }
  return createImageBitmap(blob);
}
