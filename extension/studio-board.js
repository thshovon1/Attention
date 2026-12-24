// The layout belongs to the active capture and stores geometry plus IDs only.
// Previews and exports use Studio's renderer, so crops and redactions carry through.
import { h, icon, clamp, toast } from './ui.js';
import { saveBlob } from './save.js';
import { LOOK } from './look.js';
import { S, save, withImage, strip, hydrate } from './studio.js';
import { bounds, arrange, snap } from './studio-board-geometry.js';

export async function openBoard() {
  const owner = S.cur;
  if (!owner || document.querySelector('dialog[open]')) return;
  const sources = new Map(S.frames.map(f => [f.id, f]));
  const make = (f, item = {}) => {
    const { W, H } = LOOK.size({ ...f, settings: LOOK.norm(f.settings) }, { width: f.w, height: f.h });
    const w = item.w || W;
    return { id: f.id, x: item.x || 0, y: item.y || 0, w, h: Math.max(1, Math.round(H * w / W)), ratio: H / W };
  };
  const initial = owner.board?.items?.filter(b => sources.has(b.id)).map(b => make(sources.get(b.id), b));
  try {
    for (const b of (S.picked.size ? S.frames.filter(f => S.picked.has(f.id)) : initial || [])) await hydrate(sources.get(b.id));
  } catch { toast('A screenshot is unavailable. Reopen Studio to refresh the list.', {tone:'err'}); return; }
  if (S.cur !== owner || document.querySelector('dialog[open]')) return;
  let items = S.picked.size ? S.frames.filter(f => S.picked.has(f.id)).map(f => make(f)) : initial?.map(b => make(sources.get(b.id),b));
  if (!items?.length) items = [make(owner)];
  if (S.picked.size || !initial?.length) arrange(items, 'grid');
  let selected = items[0], z = 1, x = 0, y = 0, drag, exporting = false, preview = Promise.resolve(), raf = 0;
  const nodes = new Map(), history = [];
  const button = (ic, name, run) => h('button', { class: 'btn ghost icon', 'aria-label': name, dataset: { tip: name }, onclick: run }, icon(ic));
  const field = (label, pairs, change) => h('select', { class: 'field', 'aria-label': label, onchange: change }, pairs.map(([v,t]) => h('option', { value:v },t)));
  const add = field('Add screenshot', [], async () => {
    const f = sources.get(add.value); if (!f) return;
    try { await hydrate(f); } catch { toast('This screenshot is unavailable.',{tone:'err'}); return; }
    if (!d.open || exporting || items.some(b => b.id === f.id)) return;
    remember();
    const b = bounds(items);
    selected = make(f, { x: b.x + b.w, y: b.y + 40 });
    items.push(selected); update(); fit();
  });
  const back = field('Background', [['#f6f5f2','Paper'],['#15171c','Graphite'],['none','Transparent']], () => { update(); });
  back.value = owner.board?.back || '#f6f5f2';
  const scene = h('div', { class: 'board-scene' });
  const surface = h('section', { class: 'board-stage stage', 'aria-label': 'Artboard workspace' }, scene);
  const info = h('span', { class: 'tnum board-status', role: 'status' });
  const size = h('input', { class: 'field tnum', type:'number', min:1, max:65536, 'aria-label': 'Selected width in pixels', onchange: () => {
    if (size.valueAsNumber > 0) { remember(); resize(size.valueAsNumber); update(); }
    else size.value = selected.w;
  } });
  const undo = button('undo-2', 'Undo layout change', stepBack);
  function remember() {
    history.push({ items: structuredClone(items), selected: selected.id });
    if (history.length > 40) history.shift(); undo.disabled = false;
  }
  function stepBack() {
    if (!history.length || exporting) return;
    const prev = history.pop(); items = prev.items; selected = items.find(b => b.id === prev.selected) || items[0]; update(); fit();
  }
  function remove() {
    if (items.length < 2 || exporting) return;
    remember(); items.splice(items.indexOf(selected), 1); selected = items.at(-1); update(); fit();
  }
  const drop = button('trash-2', 'Remove from artboard', remove);
  const top = button('bring-to-front', 'Bring to front', () => { remember(); items.splice(items.indexOf(selected), 1); items.push(selected); update(); });
  const fitButton = h('button', { class: 'btn ghost sm tnum', onclick: fit, 'aria-label': 'Fit artboards', dataset: {tip:'Fit artboards'} });
  const download = h('button', { class: 'btn primary', onclick: exportBoard }, icon('download', 'i sm'), 'Export PNG');
  const d = h('dialog', { class: 'workbench boards', 'aria-label': 'Artboards' },
    h('header', {}, icon('layout-template'), h('h2', {}, 'Artboards'), add, back, h('span', {class:'grow'}), undo,
      ...[['row','columns-3','Arrange in a row'], ['column','rows-3','Arrange in a column'], ['grid','grid-2x2','Arrange in a grid']].map(([mode, ic, tip]) =>
        button(ic, tip, () => { remember(); arrange(items, mode); update(); fit(); })),
      download, button('x','Close', () => d.close())),
    surface,
    h('footer', {}, h('label', {},'Width', size,'px'), top, drop, h('small', {}, 'Space to pan · Alt for free placement'), h('span', {class:'grow'}), info,
      button('minus','Zoom out',() => zoom(.8)), fitButton, button('plus','Zoom in',() => zoom(1.25))));
  function addNode(b) {
    const f = sources.get(b.id), cv = h('canvas');
    const node = h('div', { class:'board-page', role:'button', tabIndex:0, 'aria-label':f.name || 'Screenshot',
      onfocus: () => { selected = items.find(p => p.id === b.id) || selected; paint(); } }, cv, h('span', {}, f.name || 'Screenshot'), h('i', { class:'resize' }));
    nodes.set(b.id,node);
    preview = preview.then(async () => {
      if (!node.isConnected) return;
      try {
        await withImage(f, (img, bgi) => LOOK.rendered({ ...f, annotations:strip(f.annotations) }, cv, img, bgi, { fit:{ w:960, h:880 } }));
      } catch { if (node.isConnected) node.querySelector('span').textContent = 'Preview unavailable'; }
    });
  }
  function update() {
    const ids = new Set(items.map(b => b.id));
    for (const [id,node] of nodes) if (!ids.has(id)) { node.remove(); nodes.delete(id); }
    for (const b of items) if (!nodes.has(b.id)) addNode(b);
    scene.replaceChildren(...items.map(b => nodes.get(b.id)));
    add.replaceChildren(h('option', { value:'',disabled:true,selected:true }, 'Add screenshot…'),
      [...sources.values()].reverse().filter(f => !ids.has(f.id)).map(f => h('option', {value:f.id}, f.name || 'Screenshot')));
    add.disabled = ids.size === sources.size;
    drop.disabled = items.length === 1; undo.disabled = !history.length;
    paint(); persist();
  }
  function persist() {
    if (S.cur !== owner) return;
    owner.board = { back:back.value, items:items.map(({id,x,y,w}) => ({id,x,y,w})) };
    save();
  }
  function paint() {
    raf = 0;
    const b = bounds(items);
    Object.assign(scene.style, { left:x + b.x * z + 'px', top:y + b.y * z + 'px', width:b.w * z + 'px', height:b.h * z + 'px',
      backgroundColor:back.value === 'none' ? 'transparent' : back.value });
    for (const i of items) {
      const node = nodes.get(i.id);
      Object.assign(node.style,{left:(i.x-b.x)*z+'px',top:(i.y-b.y)*z+'px',width:i.w*z+'px',height:i.h*z+'px'});
      node.setAttribute('aria-pressed',String(i === selected));
    }
    if (document.activeElement !== size) size.value = selected.w;
    top.disabled = selected === items.at(-1);
    fitButton.textContent = Math.round(z * 100) + '%';
    info.textContent = b.width + ' × ' + b.height + (b.scale < 1 ? ' · reduced' : ' px');
  }
  function resize(width) {
    selected.w = clamp(Math.round(width), 1, 65536); selected.h = Math.max(1, Math.round(selected.w * selected.ratio));
  }
  function fit() {
    const b = bounds(items);
    z = Math.max(.0001,Math.min(2,(surface.clientWidth-100)/b.w,(surface.clientHeight-100)/b.h));
    x = surface.clientWidth / 2 - (b.x + b.w / 2) * z; y = surface.clientHeight / 2 - (b.y + b.h / 2) * z; paint();
  }
  function zoom(f, cx = surface.clientWidth/2, cy = surface.clientHeight/2) {
    const next = clamp(z*f, .0001, 8);
    x = cx - (cx-x)*next/z; y = cy - (cy-y)*next/z; z = next; paint();
  }
  surface.onwheel = e => {
    e.preventDefault(); const r = surface.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * .002), e.clientX-r.left, e.clientY-r.top);
  };
  let space=false;
  d.onkeyup=e=>{if(e.code==='Space'){space=false;surface.classList.remove('hand');}};
  surface.onpointerdown = e => {
    if (![0,1].includes(e.button) || exporting) return;
    e.preventDefault(); surface.setPointerCapture(e.pointerId);
    const node = space || e.button===1 ? null : e.target.closest('.board-page');
    if (node) { selected = items.find(b => nodes.get(b.id) === node); node.focus({preventScroll:true}); }
    drag = { x:e.clientX, y:e.clientY, b: { ...selected }, resize:e.target.classList.contains('resize'), pan:!node, dx:x, dy:y };
    paint();
  };
  surface.onpointermove = e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.pan) { x = drag.dx + dx; y = drag.dy + dy; }
    else {
      if (!drag.moved) { remember(); drag.moved = true; }
      if (drag.resize) resize(drag.b.w + (dx + dy * selected.ratio) / ((1+selected.ratio**2)*z));
      else {
        const threshold = e.altKey ? 0 : 6/z;
        selected.x = snap(items,selected,drag.b.x+dx/z,'x',threshold);
        selected.y = snap(items,selected,drag.b.y+dy/z,'y',threshold);
      }
    }
    raf ||= requestAnimationFrame(paint);
  };
  surface.onlostpointercapture = () => { if (drag?.moved) persist(); drag = null; };
  d.onkeydown = e => {
    if (e.target.matches('input,select') || exporting) return;
    if(e.code==='Space' && !e.target.matches('button')) {e.preventDefault();space=true;surface.classList.add('hand');return;}
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); stepBack(); return; }
    if (['Delete','Backspace'].includes(e.key)) { e.preventDefault(); remove(); return; }
    const p = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }[e.key];
    if (p) { e.preventDefault(); if (!e.repeat) remember(); selected.x += p[0]*(e.shiftKey?10:1); selected.y += p[1]*(e.shiftKey?10:1); paint(); persist(); }
  };
  async function exportBoard() {
    if (exporting) return;
    exporting = true;
    d.querySelectorAll('header,footer,section').forEach(el => el.inert = true);
    try {
      const b = bounds(items), out = new OffscreenCanvas(b.width,b.height), g = out.getContext('2d');
      if (back.value !== 'none') { g.fillStyle = back.value; g.fillRect(0,0,b.width,b.height); }
      const page = new OffscreenCanvas(1,1);
      for (const [n,i] of items.entries()) {
        if (!d.open) return;
        info.textContent = 'Rendering ' + (n+1) + ' of ' + items.length;
        const f = sources.get(i.id), w = Math.max(1,Math.round(i.w*b.scale)), height = Math.max(1,Math.round(i.h*b.scale));
        await withImage(f,(img,bgi) => {
          const model = { ...f,annotations:strip(f.annotations) };
          const s = Math.min(w/LOOK.size(model,img).W,height/LOOK.size(model,img).H);
          return LOOK.rendered(model,page,img,bgi,{view:{w,h:height,s,ox:0,oy:0}});
        });
        g.drawImage(page, Math.round((i.x-b.x)*b.scale), Math.round((i.y-b.y)*b.scale));
      }
      const file = await out.convertToBlob();
      if (d.open) await saveBlob(file, (owner.name || 'Attention').replace(/[\\/:*?"<>|]/g,'-') + ' artboards.png');
    } catch { toast('Couldn’t export artboards. Try fewer images or smaller widths.',{tone:'err'}); }
    finally { exporting = false; d.querySelectorAll('header,footer,section').forEach(el => el.inert = false); paint(); }
  }
  const observer = new ResizeObserver(fit);
  d.onclose = () => { observer.disconnect(); cancelAnimationFrame(raf); d.remove(); };
  document.body.append(d); d.showModal(); update(); fit(); observer.observe(surface);
}
