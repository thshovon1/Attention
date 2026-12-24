import { h, icon, dialog, toast, unsaved, settled } from './ui.js';
import { signatures, resolveKit, makeKit, blankBrand } from './kit-model.js';
import { WALL } from './wallpapers.js';
export { paintBrand } from './kit-model.js';

const sheet = h('link',{rel:'stylesheet',href:new URL('./kits.css',import.meta.url).href});
document.head.append(sheet);
const KEY = 'attentionBrandKits';
let saved = [];
const pickers = new Set();
function refresh(list) {
  saved = Array.isArray(list) ? list : [];
  for (const p of pickers) if (!p.isConnected) pickers.delete(p); else p.update();
}
const initial = chrome.storage.local.get(KEY).then(o => refresh(o[KEY])).catch(()=>{});
chrome.storage.onChanged.addListener((c,a)=>{if(a==='local' && c[KEY]) refresh(c[KEY].newValue);});
const NOKIT='Couldn’t save this kit. Check available storage.';
async function modify(fn) {
  try {
    const update = async () => {
      const latest = (await chrome.storage.local.get(KEY))[KEY] || [], next = fn(latest);
      await chrome.storage.local.set({[KEY]:next}); refresh(next);
    };
    if(navigator.locks) await navigator.locks.request(KEY,update); else await update();
    settled(NOKIT); return true;
  } catch { unsaved(NOKIT,()=>modify(fn)); return false; }
}

const field = (name, control) => h('label',{},h('span',{},name), control);
const options = (items, value) => h('select',{class:'field'},items.map(([key,label])=>h('option',{value:key,selected:key===value},label)));
async function configure(api, existing) {
  const first = api.get(), brand = {...blankBrand(),...first.brand,...existing?.brand};
  const title = h('input',{class:'field',maxLength:42,placeholder:'Project name',value:existing?.name||''});
  const mark = h('input',{class:'field',maxLength:72,placeholder:'Optional',value:brand.text});
  const face = options([['sans','Sans'],['serif','Serif'],['mono','Monospace'],['round','Rounded']],brand.font);
  const position = options([['tl','Top left'],['tr','Top right'],['c','Centre'],['bl','Bottom left'],['br','Bottom right']],brand.pos);
  const colour = h('input',{type:'color',value:brand.colour});
  const opacity = h('input',{type:'range',min:10,max:100,value:brand.opacity});
  const size = h('input',{type:'range',min:40,max:300,value:brand.size});
  const box = h('div',{class:'kitbox'},field('Kit name',title),field('Watermark',mark),field('Typeface',face),field('Position',position),
    field('Colour',colour),field('Opacity',opacity),field('Size',size));
  const save = h('button',{class:'btn primary',disabled:!title.value.trim(),onclick:()=>d.close('save')},existing?'Save changes':'Save kit');
  const d = h('dialog',{class:'dialog kitdialog','aria-label':'Brand kit'},
    h('header',{},h('h2',{},existing?'Edit brand kit':'Save a brand kit'),h('p',{},existing?'Edit your watermark and kit name. The saved framing stays the same.':
      'Reuse your current framing, colours and watermark in Studio and the video editor.')),
    h('section',{},box),
    h('footer',{},existing && h('button',{class:'btn ghost danger',onclick:()=>d.close('delete')},'Delete kit'),h('span',{class:'grow'}),
      h('button',{class:'btn',onclick:()=>d.close()},'Cancel'),save));
  title.oninput = () => save.disabled = !title.value.trim();
  d.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'&&e.target.matches('input[type=text],input:not([type])'))save.click();});
  document.body.append(d); d.showModal(); title.focus();
  await new Promise(r => d.addEventListener('close',r,{once:true})); d.remove();
  if(d.returnValue==='delete') {
    if(await dialog({title:'Delete “'+existing.name+'”?',text:'Captures using this kit keep their current look.',actions:[
      {label:'Cancel',value:false},{label:'Delete',value:true,danger:true}]})) await modify(list=>list.filter(k=>k.id!==existing.id));
    return;
  }
  if(d.returnValue!=='save') return;
  const br = {...brand,text:mark.value.trim(),pos:position.value,font:face.value,opacity:+opacity.value,size:+size.value,colour:colour.value};
  try {
    const kit = existing ? {...existing,name:title.value.trim(),brand:br} : makeKit(title.value,first,api.video,br);
    if(await modify(list=>[kit,...list.filter(k=>k.id!==kit.id)])) {
      api.apply(resolveKit(kit,first,api.video)); toast('Saved “'+kit.name+'”',{tone:'ok'});
    }
  } catch(e) { toast(e.message,{tone:'err'}); }
}
function sample(s, api) {
  const b = h('button',{type:'button',class:'kitSample','aria-label':s.name,dataset:{tip:s.name},onclick:()=>api.apply(resolveKit(s,api.get(),api.video))});
  const id = s.shot.bg.wall;
  if(id) {
    const c = h('canvas',{width:96,height:72});
    c.getContext('2d').drawImage(WALL.render(id,96,72),0,0); b.append(c);
  } else b.classList.add('transparent');
  b.append(h('span',{},s.name)); return b;
}
export function kitPicker(api) {
  const mine = h('div',{class:'savedKits'});
  const panel = h('section',{class:'sec kitPicker'},h('div',{class:'kitHead'},h('span',{class:'eyebrow'},'Brand kits'),
    h('button',{type:'button',class:'btn ghost sm',onclick:()=>configure(api)},icon('plus','i sm'),'Save kit')),
    h('div',{class:'kitSamples'},signatures.map(s=>sample(s,api))),mine);
  const apply = k => api.apply(resolveKit(k,api.get(),api.video));
  panel.update = () => {
    mine.replaceChildren(...saved.map(k=>h('div',{class:'kitRow'},
      h('button',{type:'button',class:'btn ghost sm',onclick:()=>apply(k)},icon('palette','i sm'),h('span',{},k.name)),
      h('button',{type:'button',class:'btn ghost icon sm','aria-label':'Edit '+k.name,onclick:()=>configure(api,k)},icon('pencil','i sm')))));
  };
  for(const old of pickers) if(!old.isConnected) pickers.delete(old);
  panel.update(); pickers.add(panel); initial.then(()=>{ if(panel.isConnected) panel.update(); });
  return panel;
}
