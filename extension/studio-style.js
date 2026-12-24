// Style panel: one-press looks shown as live previews of the current picture, then the backdrop, canvas, corners, shadow, border,
// frame and watermark, and my capture style (the look every new capture starts with).
import { h, icon, menu, toast } from './ui.js';
import { resolveKit } from './kit-model.js';
import { swatch, suggestions } from './studio-model.js';
import { needsMask } from './library-privacy.js';
import { kitPicker } from './kits.js';
import { LOOK } from './look.js';
import { collections } from './studio-art.js';
import { WALL } from './wallpapers.js';
import { S, P, everyShot, shotCount, store, openFormats, strip, hydrate, ensure, commit, buildPanel, draw, drawSoon, change, head, sec, slider, seg, tog, colour } from './studio.js';

// The look of a screenshot: everything in its settings that is not about this one picture (its crop and window title).
const LOOK_KEYS = ['pad', 'link', 'ratio', 'size', 'radius', 'bdRadius', 'shadow', 'shadowKind', 'shadowColor', 'border', 'borderColor', 'mockup', 'bg', 'brand', 'art'];
const lookOf = st => strip(Object.fromEntries(LOOK_KEYS.map(k => [k, st[k]])));
const withLook = (look, st) => ({ ...LOOK.norm(strip(look)), crop: st.crop, mockTitle: st.mockTitle, ...st.lock && { lock: st.lock } });
chrome.storage.local.get('capStyle').then(o => { S.capStyle = o.capStyle || null; });

export function applyPreset(id) {
  const st = S.cur.settings; S.cur.settings = { ...LOOK.preset(id), crop: st.crop, mockTitle: st.mockTitle, brand: st.brand }; commit(); buildPanel(); draw();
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
async function applyAll() {
  await everyShot(); const original = S.cur, look = lookOf(original.settings), files = [...S.frames];
  try {
    for (const f of files) if (f !== original) {
      await hydrate(f); if (!S.frames.includes(f)) continue;
      f.settings = withLook(look, LOOK.norm(f.settings)); f.bgImg = original.bgImg;
      S.bgi[f.id]?.close(); delete S.bgi[f.id];
      await store(f);
    }
    if (S.cur !== original && S.cur) { await ensure(S.cur); buildPanel(); draw(); }
    toast(`Applied to all ${files.length} screenshots`, { tone: 'ok' });
  } catch { toast('Couldn’t apply the style to every screenshot.', { tone:'err' }); }
}

/* ---------- live previews of the looks ---------- */
// Each tile shows the top of the current picture with that look, rendered once per picture and crop, after the panel is up.
const previews = new Map();
function preview(id, settings) {
  const f = S.cur, img = S.bmp[f.id], st = f.settings;
  const masked=needsMask(f), key = `${f.id}:${f.updated || 0}|${id}|${JSON.stringify(st.crop)}|${masked?JSON.stringify([strip(f.annotations), f.privacy]):''}|`;
  let c = previews.get(key);
  if (!c) {
    c = h('canvas'); previews.set(key, c); if (previews.size > 40) previews.delete(previews.keys().next().value);
    const top = st.crop || { x: 0, y: 0, w: img.width, h: Math.min(img.height, Math.round(img.width * .62)) };
    (window.requestIdleCallback || setTimeout)(() => { if (!img.width) { previews.delete(key); return; } LOOK.render({ ...f, annotations: masked ? strip(f.annotations):[], settings: { ...settings, crop: top } }, c, img, S.bgi[f.id], { fit: { w: 320, h: 220 } }); });
  }
  return c;
}
// The current look: a preset keeps the picture's watermark when applied, so the watermark doesn't count.
const same = (st, s) => JSON.stringify({ ...lookOf(st), brand: 0 }) === JSON.stringify({ ...lookOf(s), brand: 0 });
function looks() {
  const st = S.cur.settings, tiles = Object.entries(LOOK.PRESETS).map(([id, p]) => [id, p.name, LOOK.preset(id), () => applyPreset(id)]);
  return h('div', { class: 'looks' }, tiles.map(([id, name, s, run]) =>
    h('button', { class: 'look', 'aria-pressed': String(same(st, s)), dataset: { look: id }, onclick: run }, h('span', { class: 'pv' }, preview(id, s)), h('span', {}, name))));
}

// Suggestions sample only a tiny crop-aware downscale. Previews use the final
// renderer so a saved mark keeps the same position as the frame changes.
function smartStyles(){
  const f=S.cur, settings=f.settings, img=S.bmp[f.id];
  const label=h('span',{class:'eyebrow'},'Smart composition');
  const intro=h('div',{class:'smart-title'},icon('sparkles','i sm'),label);
  const cards=h('div',{class:'smart-looks','aria-label':'Suggested styles'});
  const title=h('button',{class:'btn ghost sm',onclick:async()=>{(await import('./studio-title.js')).openTitle();}},
    icon('text-cursor-input','i sm'),f.annotations.some(a=>a.presentationTitle)?'Edit title layout':'Add a title');
  const launch=h('button',{class:'btn block',onclick:openFormats},icon('layout-grid','i sm'),'Formats and framing');
  const style=h('button',{class:'btn block project-look',hidden:true},icon('folder-open','i sm'),'Use project style');
  import('./project-data.js').then(m=>m.getProjectStyle(f.id, P?.ctx)).then(p=>{
    if(!p || !style.isConnected || f!==S.cur) return;
    style.hidden=false; style.dataset.tip=p.name;
    style.onclick=()=>change(()=>{
      const next=p.kit?resolveKit(p.kit,f.settings):{...f.settings};
      if(p.format && p.format!=='auto') next.ratio=p.format;
      f.settings=withLook(next,f.settings);
    });
  }).catch(()=>{});
  (window.requestIdleCallback || setTimeout)(()=>{
    if(!cards.isConnected || S.cur!==f || !img?.width) return;
    const sample=h('canvas',{width:60,height:48}), g=sample.getContext('2d',{willReadFrequently:true});
    const crop=settings.crop||{x:0,y:0,w:img.width,h:img.height};
    LOOK.paint(g,LOOK.redacted(img,f.privacy?.regions),crop.x,crop.y,crop.w,crop.h,0,0,sample.width,sample.height);
    const palette=swatch(g.getImageData(0,0,sample.width,sample.height).data);
    const options=suggestions(settings,img,palette,f.dpr);
    const dot=h('i',{style:'background:'+options[0].accent, title:'Sampled accent '+options[0].accent});
    intro.append(dot);
    const marks=strip(f.annotations);
    for(const opt of options) {
      const c=h('canvas');
      const apply=()=>change(()=>{f.settings=opt.settings;});
      cards.append(h('button',{class:'look','aria-pressed':String(same(settings,opt.settings)),onclick:apply},
        h('span',{class:'pv'},c),h('span',{},opt.name)));
      LOOK.render({...f,annotations:marks,settings:opt.settings},c,img,null,{fit:{w:220,h:180}});
    }
  },{timeout:600});
  return sec('',intro,cards,title,launch,style);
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
    r.onload = async () => { S.cur.bgImg = r.result; S.bgi[S.cur.id]?.close(); delete S.bgi[S.cur.id]; await ensure(S.cur); setBg({ type: 'image' }); };
    if (fi.files[0]) r.readAsDataURL(fi.files[0]);
  };
  fi.click();
}
function backdrop() {
  const b = S.cur.settings.bg, kind = { none: 'none', wall: 'wall', blur: 'wall', solid: 'colour', gradient: 'colour', image: 'image', art: 'art' }[b.type];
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
  const own = () => { if (st.art) st.lock = { ...st.lock, spacing: true }; }; // spacing set by hand stays
  const st = S.cur.settings, frame = st.mockup.replace(/-(light|dark)$/, ''), bar = frame === 'browser' || frame === 'window', br = st.brand;
  return [
    head('Style', 'Background and finish for the export'),
    ...collections(), smartStyles(),
    sec('Looks', looks()),
    kitPicker({ get: () => S.cur.settings, apply: s => change(() => { S.cur.settings = withLook(s, S.cur.settings); }) }),
    sec('Canvas', seg([['auto', 'Auto'], ['16:9', '16:9'], ['4:3', '4:3'], ['1:1', '1:1'], ['9:16', '9:16'], ['4:5', '4:5'], ['3:2','3:2'], ['3:4','3:4']], () => st.ratio, v => { st.ratio = v; },'shape-grid'),
      slider('Picture size', () => st.size, v => { st.size = v; }, 30, 130, '%')),
    backdrop(),
    sec('', st.link ? lead('Padding', () => st.pad[0], v => { st.pad = [v, v, v, v]; own(); }, 0, 300)
      : [h('span', { class: 'eyebrow' }, 'Padding'), ['Top', 'Right', 'Bottom', 'Left'].map((l, i) => slider(l, () => st.pad[i], v => { st.pad[i] = v; own(); }, 0, 300))],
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
    shotCount() > 1 && sec('', h('button', { class: 'btn block', onclick: applyAll }, icon('copy', 'i sm'), `Apply to all ${shotCount()} screenshots`)),
    h('footer', { class: 'foot' }, h('button', { class: 'btn ghost sm', onclick: () => applyPreset('plain') }, icon('rotate-ccw', 'i sm'), 'Reset'),
      h('div', { class: 'split' }, h('button', { class: 'btn sm', dataset: { act: 'capstyle-save', tip: 'New captures start with this look' }, onclick: saveCapStyle }, 'Use as my capture style'),
        h('button', { class: 'btn sm icon', 'aria-label': 'More', 'aria-haspopup': 'menu', dataset: { act: 'capstyle-more' }, onclick: e => menu(e.currentTarget,
          [{ label: 'Reset to my capture style', icon: 'rotate-ccw', disabled: !S.capStyle, run: applyCapStyle }], { end: true, up: true }) }, icon('chevron-down', 'i sm')))),
  ];
}
