// Combine: several screenshots, each with its own look, laid out in a row, a column or a grid on one backdrop, as a new screenshot.
import { h, dialog, toast } from './ui.js';
import { makeThumb } from './db.js';
import { LOOK } from './look.js';
import { WALL } from './wallpapers.js';
import { S, uid, withImage, addShot } from './studio.js';

const BACKS = [['none', 'None'], ['light', 'Light'], ['dark', 'Dark'], ['wall', 'Wallpaper']];
const MAX = 16000; // the biggest side a canvas can safely have

// Where each picture goes, in picture pixels at full size: rows share a height, columns a width, grid cells the narrowest width.
function layout(sizes, { kind, gap }) {
  const n = sizes.length, cols = kind === 'row' ? n : kind === 'column' ? 1 : Math.ceil(Math.sqrt(n)), boxes = [];
  const unit = kind === 'row' ? Math.min(...sizes.map(s => s.H)) : Math.min(...sizes.map(s => s.W));
  let x = gap, y = gap, rowH = 0, W = 0;
  sizes.forEach((s, i) => {
    const k = kind === 'row' ? unit / s.H : unit / s.W, w = s.W * k, hh = s.H * k;
    if (i && i % cols === 0) { x = gap; y += rowH + gap; rowH = 0; }
    boxes.push({ x, y, w, h: hh }); x += w + gap; rowH = Math.max(rowH, hh); W = Math.max(W, x);
  });
  return { boxes, W: Math.round(W), H: Math.round(y + rowH + gap) };
}
async function render(frames, opts, fit) {
  const sizes = frames.map(f => LOOK.size({ ...f, settings: LOOK.norm(f.settings) }, { width: f.w, height: f.h })), L = layout(sizes, opts), s = Math.min(1, MAX / Math.max(L.W, L.H), fit ? Math.min(fit.w / L.W, fit.h / L.H) : 1);
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(L.W * s)), height: Math.max(1, Math.round(L.H * s)) }), g = c.getContext('2d');
  if (opts.back === 'wall') g.drawImage(WALL.render('glacier', c.width, c.height), 0, 0);
  else if (opts.back !== 'none') { g.fillStyle = opts.back === 'light' ? '#f4f4f2' : '#15171c'; g.fillRect(0, 0, c.width, c.height); }
  for (const [i, f] of frames.entries()) {
    const b = L.boxes[i], part = document.createElement('canvas');
    await withImage(f, (img, bgi) => LOOK.rendered(f, part, img, bgi, { fit: { w: b.w * s, h: b.h * s } }));
    g.drawImage(part, b.x * s, b.y * s, b.w * s, b.h * s);
  }
  return c;
}

export async function combine(frames) {
  let version = 0;
  const opts = { kind: frames.length > 3 ? 'grid' : 'row', gap: 40, back: 'light' }, view = h('div', { class: 'combine-view' });
  const paint = async () => {
    const v = ++version;
    await new Promise(resolve => setTimeout(resolve, 90));
    if (v !== version) return;
    const c = await render(frames, { ...opts }, { w: 1120, h: 640 });
    if (v === version) view.replaceChildren(c);
  };
  const pick = (k, list) => {
    const box = h('div', { class: 'seg block', role: 'group' });
    const make = () => box.replaceChildren(...list.map(([v, label]) => h('button', { 'aria-pressed': String(opts[k] === v), onclick: () => { opts[k] = v; make(); paint(); } }, label)));
    make(); return box;
  };
  const gap = h('input', { type: 'range', min: 0, max: 160, value: opts.gap, 'aria-label': 'Gap', oninput: e => { opts.gap = +e.target.value; paint(); } });
  const body = h('div', { class: 'combine' }, view,
    h('div', { class: 'combine-opts' }, h('label', {}, h('span', { class: 'eyebrow' }, 'Layout'), pick('kind', [['row', 'Row'], ['column', 'Column'], ['grid', 'Grid']])),
      h('label', {}, h('span', { class: 'eyebrow' }, 'Gap'), gap), h('label', {}, h('span', { class: 'eyebrow' }, 'Backdrop'), pick('back', BACKS))));
  paint();
  const go = await dialog({ title: `Combine ${frames.length} screenshots`, text: 'Each keeps its own look. The result is a new screenshot.', body, wide: true,
    actions: [{ label: 'Cancel', value: false }, { label: 'Combine', value: true, primary: true }] });
  version++; if (!go) return;
  const c = await render(frames, opts), blob = await new Promise(r => c.toBlob(r, 'image/png')), bmp = await createImageBitmap(blob);
  const f = { id: uid(), name: `${frames[0].name} and ${frames.length - 1} more`, src: blob, thumb: await makeThumb(bmp), w: c.width, h: c.height, dpr: 1, title: '', url: '',
    created: Date.now(), settings: null, annotations: [], named: true };
  S.bmp[f.id] = bmp; await addShot(f); toast(`Combined ${frames.length} screenshots`, { tone: 'ok' });
}
