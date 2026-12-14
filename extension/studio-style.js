// Style panel: one-press looks shown as live previews of the current picture, then the backdrop, canvas, corners, shadow, border,
// frame and watermark, and the looks you keep (my style, my capture style).
import { h, icon, toast } from './ui.js';
import { DB } from './db.js';
import { LOOK } from './look.js';
import { WALL } from './wallpapers.js';
import { S, strip, ensure, commit, buildPanel, draw, drawSoon, change, head, sec, slider, seg, tog, colour } from './studio.js';

// The look of a screenshot: everything in its settings that is not about this one picture (its crop and window title).
const KIT = ['pad', 'link', 'ratio', 'size', 'radius', 'bdRadius', 'shadow', 'shadowKind', 'shadowColor', 'border', 'borderColor', 'mockup', 'bg', 'brand'];
const lookOf = st => strip(Object.fromEntries(KIT.map(k => [k, st[k]])));
const withLook = (look, st) => ({ ...LOOK.norm(strip(look)), crop: st.crop, mockTitle: st.mockTitle });
chrome.storage.local.get(['brandKit', 'capStyle']).then(o => { S.kit = o.brandKit || null; S.capStyle = o.capStyle || null; });

export function applyPreset(id) {
  const st = S.cur.settings; S.cur.settings = { ...LOOK.preset(id), crop: st.crop, mockTitle: st.mockTitle, brand: st.brand }; commit(); buildPanel(); draw();
}
// My style: a look you saved (backdrop, layout, frame, watermark). Only applied when you ask.
export async function saveMine() {
  const st = S.cur.settings, kit = { settings: lookOf(st), bgImg: st.bg.type === 'image' ? S.cur.bgImg || null : null };
  try { await chrome.storage.local.set({ brandKit: kit }); S.kit = kit; toast('Saved as my style', { tone: 'ok' }); buildPanel(); }
  catch { toast('Couldn’t save this style. Try a smaller backdrop image.', { tone: 'err' }); }
}
export async function applyMine() {
  const f = S.cur, kit = S.kit; if (!f || !kit) return;
  f.settings = withLook(kit.settings, f.settings);
  if (kit.bgImg) { f.bgImg = kit.bgImg; delete S.bgi[f.id]; await ensure(f); }
  commit(); buildPanel(); draw();
}
// My capture style: the look every new capture starts with (the capture side reads chrome.storage.local capStyle). A backdrop image
// belongs to one screenshot, so it is left out.
export async function saveCapStyle() {
  const look = lookOf(S.cur.settings), image = look.bg.type === 'image';
  if (image) look.bg.type = 'none';
  await chrome.storage.local.set({ capStyle: look }); S.capStyle = look; buildPanel();
  toast(image ? 'New captures will use this style, without the backdrop image' : 'New captures will use this style', { tone: 'ok' });
}
export function applyCapStyle() { if (S.cur && S.capStyle) change(() => { S.cur.settings = withLook(S.capStyle, S.cur.settings); }); }
function applyAll() {
  const look = lookOf(S.cur.settings);
  for (const f of S.frames) if (f !== S.cur) { f.settings = withLook(look, LOOK.norm(f.settings)); f.bgImg = S.cur.bgImg; delete S.bgi[f.id]; DB.put(f); }
  toast(`Applied to all ${S.frames.length} screenshots`, { tone: 'ok' });
}

/* ---------- live previews of the looks ---------- */
// Each tile shows the top of the current picture with that look, rendered once per picture and crop, after the panel is up.
const previews = new Map();
function preview(id, settings) {
  const f = S.cur, img = S.bmp[f.id], st = f.settings, key = `${f.id}|${id}|${JSON.stringify(st.crop)}|${id === 'mine' ? JSON.stringify(S.kit.settings) : ''}`;
  let c = previews.get(key);
  if (!c) {
    c = h('canvas'); previews.set(key, c); if (previews.size > 40) previews.delete(previews.keys().next().value);
    const top = st.crop || { x: 0, y: 0, w: img.width, h: Math.min(img.height, Math.round(img.width * .62)) };
    (window.requestIdleCallback || setTimeout)(() => LOOK.render({ ...f, annotations: [], settings: { ...settings, crop: top } }, c, img, S.bgi[f.id], { fit: { w: 220, h: 150 } }));
  }
  return c;
}
const same = (st, s) => JSON.stringify(lookOf(st)) === JSON.stringify(lookOf(s));
function looks() {
  const st = S.cur.settings, tiles = Object.entries(LOOK.PRESETS).map(([id, p]) => [id, p.name, LOOK.preset(id), () => applyPreset(id)]);
  if (S.kit) tiles.push(['mine', 'My style', LOOK.norm(S.kit.settings), applyMine]);
  return h('div', { class: 'looks' }, tiles.map(([id, name, s, run]) =>
    h('button', { class: 'look', 'aria-pressed': String(same(st, s)), dataset: { look: id }, onclick: run }, h('span', { class: 'pv' }, preview(id, s)), h('span', {}, name))));
}

/* ---------- backdrop ---------- */
const SOLIDS = ['#f4f1ea', '#ffffff', '#e9edf2', '#15171c', '#0b0d12', '#1f2a3c'];
const GRADS = [['#3a6fd8', '#6fd1e0'], ['#ff7e5f', '#feb47b'], ['#11998e', '#38ef7d'], ['#ee9ca7', '#ffdde1'], ['#0f2027', '#2c5364'], ['#d9e3ed', '#a9bccf']];
let moreWalls = false;
const tile = (label, on, style, run, art) => h('button', { class: 'wp', 'aria-label': label, 'aria-pressed': String(on), dataset: { tip: label }, style, onclick: run }, art);
const wallTile = (w, b) => {
  const c = h('canvas', { width: 64, height: 64 }); c.getContext('2d').drawImage(WALL.render(w.id, 64, 64), 0, 0);
  return tile(w.name, b.type === 'wall' && b.wall === w.id, '', () => setBg({ type: 'wall', wall: w.id }), c);
};
// A backdrop needs room around the picture to show, so the first one also adds padding.
const roomFor = st => { if (st.bg.type !== 'none' && !st.pad.some(Boolean)) st.pad = [64, 64, 64, 64]; };
const setBg = o => change(() => { Object.assign(S.cur.settings.bg, o); roomFor(S.cur.settings); });
function chooseImage() {
  const fi = h('input', { type: 'file', accept: 'image/*' });
  fi.onchange = () => {
    const r = new FileReader();
    r.onload = async () => { S.cur.bgImg = r.result; delete S.bgi[S.cur.id]; await ensure(S.cur); setBg({ type: 'image' }); };
    if (fi.files[0]) r.readAsDataURL(fi.files[0]);
  };
  fi.click();
}
function backdrop() {
  const b = S.cur.settings.bg, kind = { none: 'none', wall: 'wall', blur: 'wall', solid: 'colour', gradient: 'colour', image: 'image' }[b.type];
  const n = [seg([['none', 'None'], ['wall', 'Wallpaper'], ['colour', 'Colour'], ['image', 'Image']], () => kind, v => {
    if (v === 'image' && !S.cur.bgImg) return chooseImage();
    b.type = { none: 'none', wall: 'wall', colour: 'gradient', image: 'image' }[v]; roomFor(S.cur.settings);
  })];
  if (kind === 'wall') {
    const walls = WALL.list(), img = S.bmp[S.cur.id], blurred = h('canvas', { width: 64, height: 64 }), g = blurred.getContext('2d');
    g.filter = 'blur(5px)'; g.drawImage(img, 0, 0, img.width, Math.min(img.height, img.width), -8, -8, 80, 80);
    n.push(h('div', { class: 'walls' }, walls.filter(w => w.calm).map(w => wallTile(w, b)), tile('Blurred picture', b.type === 'blur', '', () => setBg({ type: 'blur' }), blurred),
      moreWalls && walls.filter(w => !w.calm).map(w => wallTile(w, b))),
    h('button', { class: 'btn ghost sm more', onclick: () => { moreWalls = !moreWalls; buildPanel(); } }, moreWalls ? 'Fewer wallpapers' : 'More wallpapers'));
    if (b.type === 'blur') n.push(slider('Blur', () => b.blur, v => { b.blur = v; }, 5, 120));
  } else if (kind === 'colour') {
    n.push(h('div', { class: 'walls' }, SOLIDS.map(c => tile(c, b.type === 'solid' && b.color === c, `background:${c}`, () => setBg({ type: 'solid', color: c }))),
      GRADS.map(([c1, c2]) => tile(`${c1} to ${c2}`, b.type === 'gradient' && b.c1 === c1 && b.c2 === c2, `background:linear-gradient(135deg,${c1},${c2})`, () => setBg({ type: 'gradient', c1, c2 })))));
    if (b.type === 'solid') n.push(colour('Colour', () => b.color, v => { b.color = v; }));
    else n.push(colour('From', () => b.c1, v => { b.c1 = v; }), colour('To', () => b.c2, v => { b.c2 = v; }), slider('Angle', () => b.angle, v => { b.angle = v; }, 0, 360, '°'));
  } else if (kind === 'image') n.push(h('button', { class: 'btn block', onclick: chooseImage }, icon('image', 'i sm'), 'Replace image'));
  return sec('Background', ...n);
}

/* ---------- the panel ---------- */
const FRAMES = [['none', 'None'], ['browser', 'Browser'], ['window', 'Window'], ['phone', 'Phone'], ['tablet', 'Tablet']];
const POS = [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right'], ['c', 'Centre']];
// A section led by its main slider: the name and value on one line, as a heading.
const lead = (label, get, set, min, max) => slider(label, get, set, min, max, 'px', 1, 'top');
export function panel() {
  const st = S.cur.settings, frame = st.mockup.replace(/-(light|dark)$/, ''), bar = frame === 'browser' || frame === 'window', br = st.brand;
  return [
    head('Style', 'Background and finish for the export'),
    sec('Looks', looks()),
    sec('Canvas', seg([['auto', 'Auto'], ['16:9', '16:9'], ['4:3', '4:3'], ['1:1', '1:1'], ['9:16', '9:16']], () => st.ratio, v => { st.ratio = v; }),
      slider('Picture size', () => st.size, v => { st.size = v; }, 30, 130, '%')),
    backdrop(),
    sec('', st.link ? lead('Padding', () => st.pad[0], v => { st.pad = [v, v, v, v]; }, 0, 300)
      : [h('span', { class: 'eyebrow' }, 'Padding'), ['Top', 'Right', 'Bottom', 'Left'].map((l, i) => slider(l, () => st.pad[i], v => { st.pad[i] = v; }, 0, 300))],
    tog('Same on every side', () => st.link, v => { st.link = v; if (v) st.pad = Array(4).fill(st.pad[0]); })),
    sec('', lead('Corners', () => st.radius, v => { st.radius = v; }, 0, 60), slider('Backdrop corners', () => st.bdRadius, v => { st.bdRadius = v; }, 0, 120)),
    sec('', lead('Shadow', () => st.shadow, v => { st.shadow = v; }, 0, 160),
      seg([['none', 'None'], ['soft', 'Soft'], ['medium', 'Deep'], ['hard', 'Hard'], ['glow', 'Glow']], () => st.shadowKind, v => { st.shadowKind = v; if (v !== 'none' && !st.shadow) st.shadow = 40; }),
      st.shadowKind !== 'none' && colour('Shadow colour', () => st.shadowColor, v => { st.shadowColor = v; })),
    sec('', lead('Border', () => st.border, v => { st.border = v; }, 0, 20), st.border > 0 && colour('Border colour', () => st.borderColor, v => { st.borderColor = v; })),
    sec('Frame', seg(FRAMES, () => frame, v => { st.mockup = v === 'browser' || v === 'window' ? `${v}-${st.mockup.endsWith('dark') ? 'dark' : 'light'}` : v; }),
      bar && seg([['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']], () => st.mockup.endsWith('dark') ? 'dark' : 'light', v => { st.mockup = `${frame}-${v}`; }),
      bar && h('input', { class: 'field', value: st.mockTitle, placeholder: 'Title (the page address)', 'aria-label': 'Window title', oninput: e => { st.mockTitle = e.target.value; drawSoon(); }, onchange: commit })),
    sec('Watermark', h('input', { class: 'field', value: br.text, placeholder: 'yoursite.com', 'aria-label': 'Watermark text', oninput: e => { br.text = e.target.value; drawSoon(); }, onchange: () => change(() => { }) }),
      br.text && [h('select', { class: 'field', 'aria-label': 'Watermark position', onchange: e => change(() => { br.pos = e.target.value; }) }, POS.map(([v, l]) => h('option', { value: v, selected: br.pos === v }, l))),
        slider('Opacity', () => br.opacity, v => { br.opacity = v; }, 10, 100, '%'), slider('Size', () => br.size, v => { br.size = v; }, 40, 300, '%')]),
    sec('Capture style', h('p', { class: 'hint' }, S.capStyle ? 'New captures start with your capture style.' : 'Make this look the one every new capture starts with.'),
      h('div', { class: 'acts' }, h('button', { class: 'btn ghost sm', dataset: { act: 'capstyle-save' }, onclick: saveCapStyle }, 'Use as my capture style'),
        S.capStyle && h('button', { class: 'btn ghost sm', dataset: { act: 'capstyle-apply' }, onclick: applyCapStyle }, 'Reset to my capture style'))),
    S.frames.length > 1 && sec('', h('button', { class: 'btn block', onclick: applyAll }, icon('copy', 'i sm'), `Apply to all ${S.frames.length} screenshots`)),
    h('footer', { class: 'foot' }, h('button', { class: 'btn ghost sm', onclick: () => applyPreset('plain') }, icon('rotate-ccw', 'i sm'), 'Reset'),
      h('button', { class: 'btn sm', onclick: saveMine }, 'Save as my style')),
  ];
}
