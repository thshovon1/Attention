// Six art-directed collections. Each one is a set of ordinary settings: applying it is a single step that Undo takes back, everything in
// it can be changed afterwards, and what someone chose to keep stays as it is. Sizes are for a picture whose shorter side is 1000.
import { LOOK } from './look.js';
import { unit } from './look-art.js';
export const COLLECTIONS = [
  { id: 'atelier', name: 'Atelier', text: 'Warm paper and a soft shadow', inset: .09, radius: 6, title: { size: 56, weight: 500, align: 'left', place: 'above', color: '#332B24', rule: '#A4532F' },
    art: { stops: [[0, '#F8F4EC'], [1, '#EFE8DA']], angle: 125, light: 292, lift: 62, ambient: 42, contact: 26, shade: '#5A4632', grain: 42, tilt: [0, 0] } },
  { id: 'eclipse', name: 'Eclipse', text: 'A floating screen in the dark', inset: .105, radius: 12, title: { size: 64, weight: 600, align: 'left', place: 'above', color: '#F4F6FA' },
    art: { stops: [[0, '#191E29'], [1, '#0B0D13']], angle: 150, light: 318, lift: 74, ambient: 78, contact: 92, shade: '#000000', grain: 10, tilt: [2.5, -5], key: 62, keyColor: '#9DB9E8', rim: 80, rimColor: '#C8DAFF' } },
  { id: 'glacier', name: 'Glacier', text: 'Translucent layers and a raised detail', inset: .1, radius: 14, title: { size: 52, weight: 500, align: 'left', place: 'above', color: '#142D46' }, detail: true,
    art: { stops: [[0, '#EAF4FC'], [1, '#C6DFF3']], angle: 165, light: 350, lift: 48, ambient: 40, contact: 26, shade: '#1E4B78', grain: 0, tilt: [0, 0], planes: 2, rim: 100, rimColor: '#ffffff' } },
  { id: 'gallery', name: 'Gallery', text: 'Flat and quiet, with a caption', inset: .12, radius: 0, title: { size: 40, weight: 500, align: 'center', place: 'below', color: '#202225' },
    art: { stops: [[0, '#FFFFFF']], angle: 0, light: 0, lift: 4, ambient: 0, contact: 9, shade: '#202225', grain: 0, tilt: [0, 0], keyline: 20 } },
  { id: 'prism', name: 'Prism', text: 'Bright colour with a split shadow', inset: .1, radius: 16, title: { size: 60, weight: 700, align: 'left', place: 'above', color: '#241A5C', back: '#ffffffe0' },
    art: { base: 'mesh', stops: [[0, '#6550DB'], [.55, '#FF9986'], [1, '#FFE4A3']], angle: 130, light: 325, lift: 58, ambient: 60, contact: 40, shade: '#2A1C7A', grain: 8, tilt: [0, 0], split: 70, rim: 60 } },
  { id: 'blueprint', name: 'Blueprint', text: 'A measured grid with numbered notes', inset: .1, radius: 2, title: { size: 48, weight: 600, align: 'left', place: 'above', color: '#D5F1FF' },
    art: { stops: [[0, '#102842']], angle: 0, light: 0, lift: 10, ambient: 20, contact: 40, shade: '#04101E', grain: 0, tilt: [0, 0], grid: 100, gridColor: '#D5F1FF', keyline: 60, keylineColor: '#D5F1FF', lineColor: '#D5F1FF', measure: true, leaders: true } }];
export const collection = id => COLLECTIONS.find(c => c.id === id);
export const KEEP = [['backdrop', 'Background'], ['spacing', 'Spacing'], ['frame', 'Frame'], ['light', 'Light'], ['title', 'Title']];
const LIGHT = ['light', 'lift', 'ambient', 'contact', 'tilt'], BACK = ['base', 'stops', 'angle', 'grain', 'seed', 'key', 'keyColor', 'grid', 'gridColor'];
const some = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] !== undefined).map(k => [k, o[k]])), copy = v => structuredClone(v);

let ruler = null; const measure = (text, size, weight) => { ruler ||= (typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1)).getContext('2d'); ruler.font = `${weight} 100px ${LOOK.FONTS.inter}`; return ruler.measureText(text).width * size / 100; };
function wrap(text, size, weight, max) { const out = []; for (const para of String(text).split('\n')) { let l = ''; for (const w of para.split(/\s+/)) { const t = l ? l + ' ' + w : w; if (l && measure(t, size, weight) > max) { out.push(l); l = w; } else l = t; } out.push(l); } return out; }
export const titleOf = f => f.annotations?.find(a => a.presentationTitle && !a.hidden);
// Room around the screenshot and the place of its title. Both depend on the size of the finished picture, which depends on them, so this
// settles in a few rounds. Returns the changed settings and the title mark, or no mark when there is no title.
export function arrange(f, settings, img, id) {
  const st = { ...settings, art: { ...settings.art } }, art = st.art, T = art.title || {}, dpr = f.dpr || 1, k = st.size / 100, u = dpr * k, mark = titleOf(f), text = String(mark?.text || '').replace(/\s*\n\s*/g, ' ').trim(), steps = art.leaders && f.annotations.some(a => a.t === 'step' && !a.hidden), labels = steps && f.annotations.some(a => a.t === 'step' && a.label);
  const bare = LOOK.size({ ...f, settings: { ...st, pad: [0, 0, 0, 0], ratio: 'auto' } }, img), keep = settings.lock?.spacing, scale = (T.scale || 100) / 100, below = T.place === 'below'; let R = Math.min(bare.W, bare.H) / 800, pad = st.pad, lines = [], size = 0, gap = 0, high = 0;
  for (let n = 0; n < 24; n++) {
    size = T.size * scale * R; let max = bare.W; lines = text ? wrap(text, size, T.weight, max) : []; for (let s = 0; lines.length > 2 && s < 10; s++) { size *= .92; lines = wrap(text, size, T.weight, max); }
    high = lines.length * size * 1.18; gap = (T.back ? 44 : 34) * R; const edge = (art.inset ?? .1) * 1000 * R, extra = text ? high + gap : 0, side = Math.max(edge, art.measure ? 84 * R : 0); if (!keep) pad = [edge * (text && !below ? .82 : 1) + (below ? 0 : extra), steps ? Math.max(side, (labels ? 330 : 130) * R) : side, edge * (text && below ? .82 : 1) + (below ? extra : 0) + (art.measure ? 14 * R : 0), side].map(Math.round);
    const now = LOOK.size({ ...f, settings: { ...st, pad } }, img), next = unit(now.W, now.H); if (Math.abs(next - R) < 1e-4 * R) break; R = next;
  }
  st.pad = pad; st.link = pad.every(p => p === pad[0]); if (!mark) return { settings: st, mark: null }; if (settings.lock?.title && id) return { settings: st, mark };
  const cr = st.crop || { x: 0, y: 0 }, wide = Math.max(...lines.map(l => measure(l, size, T.weight))), top = bare.H - (st.crop?.h || img.height) * k, bez = /phone|tablet/.test(st.mockup) ? top / 2 : 0, left = T.align === 'center' ? (bare.W - wide) / 2 : 0, x = cr.x + (left - bez) / k, y = below ? cr.y + (bare.H - (/phone|tablet/.test(st.mockup) ? bez : top) + gap) / k : cr.y - ((/phone|tablet/.test(st.mockup) ? bez : top) + gap + high) / k;
  const { autoBg, ...rest } = mark; void autoBg; return { settings: st, mark: { ...rest, text: lines.join('\n'), x1: x, y1: y, x2: x, y2: y, size: size / u, font: 'inter', weight: T.weight, lead: 1.18, align: T.align === 'center' ? 'center' : undefined, color: T.color, bg: T.back || null, rule: T.rule || null, clean: true, shadow: false } };
}
// f: the screenshot, img: its size or picture, detail: a suggested area to raise. Nothing is changed in place.
export function applyCollection(f, id, img, { detail = null } = {}) {
  const C = collection(id), st = copy(f.settings), old = st.art, lock = st.lock || {}, art = { id, seed: 7, inset: C.inset, ...copy(C.art), title: { ...C.title, scale: 100 } };
  if (lock.light && old) Object.assign(art, some(old, LIGHT)); if (lock.backdrop && old) { for (const k of BACK) delete art[k]; Object.assign(art, some(old, BACK)); } if (lock.title && old?.title) art.title = copy(old.title); if (lock.spacing && old) art.inset = old.inset;
  if (C.detail && detail) art.details = old?.details?.length ? copy(old.details) : [{ id: 'd1', scale: 1.5, at: [.8, .8], ...detail }]; else if (old?.details?.length && old.own) art.details = copy(old.details); if (old?.own) art.own = true;
  const next = { ...st, art, size: 100, bdRadius: 0, shadow: 0, shadowKind: 'none', ...!lock.backdrop && { bg: { ...st.bg, type: 'art' } }, ...!lock.frame && { mockup: 'none', radius: C.radius, border: 0 } }, r = arrange(f, next, img, id);
  return { settings: r.settings, annotations: r.mark ? f.annotations.map(a => a === titleOf(f) ? r.mark : a) : f.annotations };
}
// Colours of the screenshot worked into a collection's own ones. rgb comes from what is visible after covers and crops.
export function blend(id, rgb, amount) { const C = collection(id), k = amount / 100 * .34, mix = hex => { const n = parseInt(hex.slice(1), 16); return '#' + [n >> 16 & 255, n >> 8 & 255, n & 255].map((v, i) => Math.round(v + (rgb[i] - v) * k).toString(16).padStart(2, '0')).join(''); }; return C.art.stops.map(([p, c]) => [p, mix(c)]); }

// The busiest quiet-edged part of a screenshot, or what someone marked: where a raised detail starts out.
export function pickDetail(f, img) {
  const cr = f.settings.crop || { x: 0, y: 0, w: img.width, h: img.height }, w = Math.round(cr.w * .26), h = Math.round(Math.min(cr.h * .4, w * .56)), put = (x, y) => ({ x: Math.round(Math.max(cr.x, Math.min(cr.x + cr.w - w, x - w / 2))), y: Math.round(Math.max(cr.y, Math.min(cr.y + cr.h - h, y - h / 2))), w, h });
  const m = f.annotations?.find(a => !a.hidden && ['spot', 'rect', 'ellipse', 'hl', 'step', 'mag'].includes(a.t)); if (m) return put((m.x1 + (m.t === 'step' || m.t === 'mag' ? m.x1 : m.x2)) / 2, (m.y1 + (m.t === 'step' || m.t === 'mag' ? m.y1 : m.y2)) / 2);
  const N = 96, M = Math.max(4, Math.min(140, Math.round(N * Math.min(cr.h, cr.w * 1.4) / cr.w))), c = new OffscreenCanvas(N, M), g = c.getContext('2d', { willReadFrequently: true }), hh = Math.min(cr.h, cr.w * 1.4); LOOK.paint(g, LOOK.redacted(img, f.privacy?.regions), cr.x, cr.y, cr.w, hh, 0, 0, N, M); const d = g.getImageData(0, 0, N, M).data, L = (x, y) => { const i = (y * N + x) * 4; return d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11; }, bw = Math.max(2, Math.round(N * .26)), bh = Math.max(2, Math.round(M * h / hh)); let best = -1, at = [N / 2, M / 2];
  // Sums over any rectangle in one step. What the edge of the crop would cut through counts against it.
  const sum = new Float64Array((N + 1) * (M + 1)), box = (x, y, w, h) => sum[(y + h) * (N + 1) + x + w] - sum[y * (N + 1) + x + w] - sum[(y + h) * (N + 1) + x] + sum[y * (N + 1) + x];
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) sum[(y + 1) * (N + 1) + x + 1] = sum[y * (N + 1) + x + 1] + sum[(y + 1) * (N + 1) + x] - sum[y * (N + 1) + x] + (x ? Math.abs(L(x, y) - L(x - 1, y)) : 0) + (y ? Math.abs(L(x, y) - L(x, y - 1)) : 0);
  for (let y = 1; y + bh < M; y++) for (let x = 1; x + bw < N; x++) { let s = box(x, y, bw, bh) - 2.5 * (box(x, y, bw, 2) + box(x, y + bh - 2, bw, 2) + box(x, y, 2, bh) + box(x + bw - 2, y, 2, bh)); s *= 1 - .25 * Math.hypot((x + bw / 2) / N - .5, (y + bh / 2) / M - .5); if (s > best) { best = s; at = [x + bw / 2, y + bh / 2]; } } return put(cr.x + at[0] / N * cr.w, cr.y + at[1] / M * hh);
}
// Gives a title a backing when the backdrop behind it is too close to its colour, and takes it away again when it isn't needed.
const lin = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lumOf = (r, g, b) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
export function readable(f, img, bgi) {
  const t = titleOf(f); if (!t || !f.settings.art || t.bg && !t.autoBg) return t; const cv = new OffscreenCanvas(1, 1), L = LOOK.render({ ...f, annotations: [{ ...t, bg: null, autoBg: undefined }], settings: { ...f.settings, brand: { ...f.settings.brand, text: '' } } }, cv, img, bgi, { fit: { w: 360, h: 360 } });
  const clear = new OffscreenCanvas(1, 1); LOOK.render({ ...f, annotations: [], settings: { ...f.settings, brand: { ...f.settings.brand, text: '' } } }, clear, img, bgi, { fit: { w: 360, h: 360 } }); const [x1, y1, x2, y2] = L.title || [0, 0, 0, 0], x = Math.max(0, Math.floor(x1 * L.fs)), y = Math.max(0, Math.floor(y1 * L.fs)), w = Math.min(clear.width - x, Math.ceil((x2 - x1) * L.fs)), h = Math.min(clear.height - y, Math.ceil((y2 - y1) * L.fs)); if (w < 1 || h < 1) return t;
  const d = clear.getContext('2d').getImageData(x, y, w, h).data, n = parseInt(String(t.color).slice(1, 7), 16), c = lumOf(n >> 16 & 255, n >> 8 & 255, n & 255); let bad = 0; for (let i = 0; i < d.length; i += 4) { const b = lumOf(d[i], d[i + 1], d[i + 2]); if ((Math.max(b, c) + .05) / (Math.min(b, c) + .05) < 4.5) bad++; }
  const need = bad / (d.length / 4) > .04; if (need === !!t.autoBg) return t; return need ? { ...t, bg: c > .4 ? '#0d1016d9' : '#ffffffe6', autoBg: true } : { ...t, bg: null, autoBg: undefined };
}
