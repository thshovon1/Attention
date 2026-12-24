// A screenshot in one of the five arrangements. The screenshot itself, its marks and its covers are untouched: an arrangement decides
// what part is shown where, and which words go with it. Shared settings live in formats.shared; a format can have its own.
import { LOOK } from './look.js';
import { arrange, natural } from './arrange.js';
import { drawArrangement, subjectOf, FONT } from './arrange-draw.js';
import { paintBrand } from './kit-model.js';
const surface = (w, h) => globalThis.document ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h);
let ruler = null; const measure = (text, size, weight = 600) => { ruler ||= surface(1, 1).getContext('2d'); ruler.font = `${weight} ${size}px ${FONT}`; return ruler.measureText(text).width; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const PAPER = { type: 'solid', color: '#f1f3f6' };
// Words, area and marks this format works with, and where each came from.
export function shared(f) { const s = f.formats?.shared || {}, t = f.annotations?.find(a => a.presentationTitle && !a.hidden); return { title: s.title ?? (t?.text || '').replace(/\s*\n\s*/g, ' ').trim(), caption: s.caption ?? '', subject: s.subject || null }; }
export function planShot(f, img, fmt) {
  const st = f.settings, cr = st.crop || { x: 0, y: 0, w: img.width, h: img.height }, all = shared(f), seen = f.annotations.filter(a => !a.hidden && !a.presentationTitle), area = fmt.subject || all.subject || subjectOf({ layers: seen.filter(a => a.t !== 'blur' && a.t !== 'pixelate') }, img.width, img.height);
  const sub = area && { x: clamp((area.x * img.width - cr.x) / cr.w, 0, .99), y: clamp((area.y * img.height - cr.y) / cr.h, 0, .99), w: Math.min(1, area.w * img.width / cr.w), h: Math.min(1, area.h * img.height / cr.h) }, kind = fmt.layout === 'auto' ? natural(fmt.w / fmt.h) : fmt.layout;
  const notes = kind === 'documentation' ? seen.filter(a => a.t === 'step').map(a => ({ n: a.n, text: a.label || `Step ${a.n}`, x: (a.x1 - cr.x) / cr.w, y: (a.y1 - cr.y) / cr.h })) : [];
  const p = arrange(kind, { W: fmt.w, H: fmt.h, w: cr.w, h: cr.h, subject: sub, title: fmt.title ?? all.title, caption: fmt.caption ?? all.caption, steps: notes, tune: { divide: fmt.divide, zoom: fmt.zoom, x: fmt.px, y: fmt.py }, measure });
  return Object.assign(p, { cr, hide: notes.length ? new Set(['step']) : null });
}
// Draws the arrangement on cv, at full size or no larger than `limit`. Returns the plan, with the scale it was drawn at.
export function drawShot(cv, f, img, bgi, fmt, limit = Infinity) {
  const st = f.settings, k = Math.min(1, limit / Math.max(fmt.w, fmt.h)), W = Math.max(1, Math.round(fmt.w * k)), H = Math.max(1, Math.round(fmt.h * k)), p = planShot(f, img, fmt), pic = LOOK.redacted(img, f.privacy?.regions), dpr = f.dpr || 1; if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H; const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H); c.setTransform(k, 0, 0, k, 0, 0); c.imageSmoothingQuality = 'high'; LOOK.backdrop(c, st.bg.type === 'none' ? { ...st, bg: PAPER } : st, fmt.w, fmt.h, pic, bgi, dpr);
  // Light or dark words, from the backdrop that is really there.
  const s = surface(16, 16), g = s.getContext('2d', { willReadFrequently: true }); g.drawImage(cv, 0, 0, 16, 16); const d = g.getImageData(0, 0, 16, 16).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114; const light = sum / 256 / 255 > .52;
  const layers = f.annotations.filter(a => !a.presentationTitle && !p.hide?.has(a.t)).map(a => ({ ...a }));
  drawArrangement(c, p, { look: { radius: st.radius, shadow: st.bg.type === 'none' ? 14 : 30 }, light, accent: st.art?.lineColor, ink: st.art?.title && (st.bg.type === 'art') ? st.art.title.color : undefined, panel: (c, q) => {
    const px = { x: p.cr.x + q.crop.x * p.cr.w, y: p.cr.y + q.crop.y * p.cr.h, w: q.crop.w * p.cr.w, h: q.crop.h * p.cr.h }, z = q.w / px.w; LOOK.paint(c, pic, px.x, px.y, px.w, px.h, q.x, q.y, q.w, q.h);
    LOOK.renderMarks(c, { ...f, annotations: layers, privacy: null, settings: { ...LOOK.preset('plain'), brand: { text: '' } } }, { W: fmt.w, H: fmt.h, ix: q.x, iy: q.y, iw: q.w, ih: q.h, k: z, cr: px, fs: k, ox: 0, oy: 0, u: dpr * z }, pic);
  } });
  if (st.brand?.text) paintBrand(c, st.brand, fmt.w, fmt.h); c.setTransform(1, 0, 0, 1, 0, 0); cv._plan = p; cv._k = k; return p;
}
