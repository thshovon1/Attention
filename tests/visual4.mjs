// Test appearance persistence, popup behaviour and editor header overflow with a
// minimal DOM. Real measurements at different zoom levels belong in Chromium.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const file = path => readFileSync(new URL('../extension/'+path,import.meta.url),'utf8');
const domIds = html => new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g),m=>m[1]));
const markup=file('popup.html'), ids=domIds(markup);
assert.equal(ids.size,[...markup.matchAll(/\bid="/g)].length,'Duplicate popup ID');
for (const [,id] of file('popup.js').matchAll(/\$\(\s*['"]#([\w-]+)/g))
  assert(ids.has(id),'Missing popup element '+id);
// 5.0 keeps the icons in the page (icons.js), so every page is checked, not only the popup.
const sprite=domIds(file('public/icons.js')); assert(sprite.size>150);
for (const page of ['popup','recorder','options','library','projects','welcome','editor','story','help','studio']) {
  const body=file(page+'.html'), own=domIds(body); assert(body.includes('<script src="/icons.js"></script>'),page+' has no icons');
  for (const [,ref] of body.matchAll(/<use[^>]+href="#([^"]+)"/g)) assert(own.has(ref)||sprite.has(ref),page+' missing SVG ref '+ref);
}
for (const page of ['editor','studio']) {
  const body=file(page+'.html');
  for (const id of ['editor-more','name','saved','undo','redo']) assert(domIds(body).has(id),page+' missing '+id);
  assert(body.includes('editor-header.css') && body.includes('editor-header.js'));
}
for (const f of ['popup','theme','options','editor-header']) {
  const css=file(f+'.css'); assert.equal(css.split('{').length,css.split('}').length);
}
class Element extends EventTarget {
  onclick=null; dataset={}; attrs={}; style={setProperty(k,v){ this[k]=v; }}; children=[];
  classList={toggle(){}};
  setAttribute(k,v){this.attrs[k]=String(v);}
  getAttribute(k){return this.attrs[k];}
  append(...els){this.children.push(...els);}
  after(){} focus(){} matches(){return false;}
  replaceChildren(...els){this.children=els;}
  querySelector(sel){return find(sel);}
  querySelectorAll(){return [];}
  getClientRects(){return [];}
  getBoundingClientRect(){return {right:300};}
  showPopover(){this.open=true;}
  hidePopover(){this.open=false;}
}
const elements=new Map(), storage=new Map();
function find(k){if(!elements.has(k)) elements.set(k,new Element());return elements.get(k);}
const document=Object.assign(new Element(),{body:find('body'),documentElement:find('html'),createElement:()=>new Element(), createElementNS:()=>new Element()});
const localStorage={setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)};
const win=new EventTarget(), reduced=Object.assign(new EventTarget(),{matches:false});
let appearance={theme:'dark',accent:238}, level, disconnected=0, opened,closed=0;
const listeners=[];
Object.assign(globalThis,{
  window:Object.assign(win,{requestIdleCallback:()=>0}), document,localStorage,location:{search:''},
  addEventListener:win.addEventListener.bind(win),dispatchEvent:win.dispatchEvent.bind(win),
  MutationObserver:class{observe(){}},matchMedia:()=>reduced,close(){closed++;},
  requestIdleCallback:()=>0,
  chrome:{
    tabs:{query:async()=>[{url:'https://example.test',id:1}], create:o=>opened=o.url},
    commands:{getAll:async()=>[]},
    storage:{
      local:{get:async key=>key==='appearance'?{appearance}:{ui:{tab:'rec'}},set:async o=>{if(o.appearance) appearance=o.appearance;}},
      session:{get:async()=>({})},onChanged:{addListener:f=>listeners.push(f)}
    },
    runtime:{connect:({name})=>{
      assert.equal(name,'popup-meter');
      return {onMessage:{addListener:f=>level=f},onDisconnect:{addListener(){}},disconnect(){disconnected++;}};
    },getURL:p=>'chrome-extension://test/'+p}
  }
});
const {getUI,setUI,currentScheme}=await import('../extension/theme.js');
assert.equal((await getUI()).compact,false);
await Promise.all([setUI({theme:'midnight'}),setUI({accent:168}),setUI({compact:true})]);
assert.equal(currentScheme(),'dark'); assert.equal(appearance.theme,'midnight'); assert.equal(appearance.compact,true);assert.equal(appearance.accent,168);
const root=new Element();
runInNewContext(file('public/boot.js'),{document:{documentElement:root},localStorage});
assert.equal(root.dataset.theme,'midnight');assert.equal(root.dataset.compact,'true');
await import('../extension/popup.js');
await new Promise(r=>setImmediate(r));
assert.equal(find('#density').getAttribute('aria-pressed'),'true');
await find('#density').onclick();
assert.equal(document.documentElement.dataset.compact,undefined);
assert.equal(find('#density').getAttribute('aria-pressed'),'false');
find('#projects').onclick();
assert.equal(opened,'chrome-extension://test/projects.html');assert.equal(closed,1);
function live(s){ for(const on of listeners) on({recState:{newValue:s && {s,t0:Date.now(),acc:0}}},'session'); }
live('recording');level({level:.57});
assert.equal(find('#wave').getAttribute('aria-valuenow'),'57');
assert.equal(find('#wave').hidden,false);
assert.equal(find('#wave').children.length,9);
level({level:2});assert.equal(find('#wave').getAttribute('aria-valuenow'),'100');
live('paused');assert.equal(disconnected,1); assert.equal(find('#wave').hidden,true);
live('recording');reduced.matches=true;reduced.dispatchEvent(new Event('change'));
assert.equal(disconnected,2);live(null);
assert(find('#live').hidden);
find('#saved').textContent='Retry save';
await import('../extension/editor-header.js');
assert.equal(find('#saved').dataset.state,'error');
let ran=0; find('#share').click=()=>{ran++;};
find('#editor-more').onclick();
const menu=document.body.children.at(-1);
const share=menu.children.find(x=>x.children.some(el=>el?.children?.includes('Share…')));
assert(share,'Share missing from overflow menu');
share.onclick();assert.equal(ran,1);
console.log('PASS appearance migration, concurrent changes, first paint cache, compact mode, Projects, live audio meter, reduced motion and header actions.');

// A share must remain blocked until all finished files have a working preview.
const { reviewFiles }=await import('../extension/share-review.js');
let shared;
navigator.canShare=()=>true;
navigator.share=async ({files})=>{shared=files;};
Element.prototype.showModal=function(){this.open=true;};
Element.prototype.close=function(){this.open=false;this.dispatchEvent(new Event('close'));};
Element.prototype.remove=function(){this.removed=true;};
Element.prototype.isConnected=true;
Element.prototype.classList={remove(){}};
Element.prototype.pause=function(){};
Element.prototype.load=function(){};
Element.prototype.removeAttribute=function(k){delete this.attrs[k];};
const mk=document.createElement;
document.createElement=tag=>{const el=mk();el.classList.remove=()=>{};el.tag=tag;return el;};
const selection=[new File(['still'],'Edited.png',{type:'image/png'}),new File(['film'],'Raw.webm',{type:'video/webm'})];
await reviewFiles(selection, false, { original: true }); // 5.0: only an untouched recording is called the original
const d=document.body.children.at(-1);
const [header,section,footer]=d.children;
const view=section.children[1], next=footer.children[2], done=footer.children.at(-1);
assert.equal(done.disabled,true);
view.children[0].onload();
assert(done.disabled); next.onclick();
assert.match(header.children.at(-1).textContent,/original recording/);
assert(done.disabled);view.children[0].onloadedmetadata();
assert(!done.disabled);
await done.onclick();assert.equal(shared,selection);assert(d.removed);
console.log('PASS finished-file sharing review, original video warning and preview gating');
