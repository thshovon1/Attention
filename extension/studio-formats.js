import { h, icon } from './ui.js';
import { LOOK } from './look.js';
import { saveBlob } from './save.js';
import { S, save, strip, withImage } from './studio.js';
import { outputFormats, layoutFormat, outputView } from './studio-model.js';

export function openFormats() {
  const f=S.cur;
  if(!f || document.querySelector('dialog[open]')) return;
  const formats=outputFormats(f.formats), cards=[], live=h('span',{class:'tnum',role:'status'}), name=h('strong',{});
  const filename=(f.name||'Screenshot').replace(/[\\/:*?"<>|]/g,'-');
  let active=formats[0], busy=false, next=0, controller;
  const close=h('button',{class:'btn ghost icon','aria-label':'Close',onclick:()=>d.close()},icon('x'));
  const one=h('button',{class:'btn primary',onclick:()=>download(false)},icon('download','i sm'),'Export PNG');
  const many=h('button',{class:'btn',onclick:()=>download(true)},icon('archive','i sm'),'All as ZIP');
  const stop=h('button',{class:'btn',hidden:true,onclick:()=>controller?.abort()},'Cancel');
  const field=(key,label,min,max)=> {
    const node=h('input',{class:'field tnum',type:'number',min,max,'aria-label':label,onchange:()=>{
      if (node.checkValidity() && Number.isInteger(node.valueAsNumber)) { active[key]=node.valueAsNumber; paint(); persist(); }
      else { node.value=active[key]; live.textContent='Use whole numbers from '+min+' to '+max+'.'; }
    }});
    return node;
  };
  const width=field('w','Custom width',32,8192), height=field('h','Custom height',32,8192);
  const custom=h('div',{class:'variant-size'},h('label',{},'Width',width),'×',h('label',{},'Height',height));
  const ranges=['z','x','y'].map((key,i)=>{
    const label=['Zoom','Horizontal anchor','Vertical anchor'][i], value=h('output',{class:'tnum'});
    const range=h('input',{type:'range',min:i?0:100,max:i?100:400,'aria-label':label,
      oninput:()=>{active[key]=+range.value; value.textContent=range.value+'%'; next ||= requestAnimationFrame(()=>{next=0;paintCard(formats.indexOf(active));});},
      onchange:persist});
    const row=h('label',{},h('span',{},label,value),range);
    return {row,update(){range.value=active[key];value.textContent=range.value+'%';range.style.setProperty('--p',(range.value-range.min)/(range.max-range.min)*100+'%');}};
  });
  const panel=h('aside',{class:'variant-controls'},h('span',{class:'eyebrow'},'Framing'),name,custom,
    ranges.map(r=>r.row),h('button',{class:'btn',onclick:()=>{Object.assign(active,{x:50,y:50,z:100});paint();persist();}},icon('rotate-ccw','i sm'),'Reset framing'),
    h('p',{class:'hint'},'Drag a preview to reframe it. Zoom in to pan a fitted edge. Check titles and watermarks before exporting.'));
  const grid=h('section',{class:'variant-grid','aria-label':'Preview formats'});
  const d=h('dialog',{class:'workbench variants','aria-label':'Multi-format export'},
    h('header',{},icon('layout-grid'),h('h2',{},'Formats'),h('span',{class:'ellipsis'},filename),h('span',{class:'grow'}),close),
    h('div',{class:'variant-body'},grid,panel),
    h('footer',{},live,h('span',{class:'grow'}),stop,many,one));
  // Clone only editing data. Renderer scratch fields must never affect hit testing in Studio.
  const model={...f,annotations:strip(f.annotations),settings:strip(f.settings)};
  for(const fmt of formats){
    const canvas=h('canvas'), detail=h('span',{class:'tnum'});
    const btn=h('button',{class:'variant-card',onclick:()=>{active=fmt;paint();}},
      h('span',{},canvas),h('b',{},fmt.name,detail));
    grid.append(btn);cards.push({canvas,detail,btn});
    let drag;
    canvas.onpointerdown=e=>{
      if(busy || e.button || drag) return;
      active=fmt; paint();
      const r=canvas.getBoundingClientRect();
      const size=LOOK.size({...model,settings:{...model.settings,ratio:'auto'}},S.bmp[f.id]);
      const scale=Math.min(r.width/canvas.width,r.height/canvas.height);
      const L=canvas._L;
      if(!L || !scale) return;
      // The extra margin and zoom crop travel in opposite directions.
      // The remaining travel is the difference between viewport and base.
      drag={px:e.clientX,py:e.clientY,x:fmt.x,y:fmt.y,
        dx:(canvas.width-size.W*L.fs)*scale,dy:(canvas.height-size.H*L.fs)*scale};
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove=e=>{
      if(!drag || !canvas.hasPointerCapture(e.pointerId))return;
      const anchor=(base,delta,room)=>Math.abs(room)<1?base:Math.max(0,Math.min(100,Math.round(base+100*delta/room)));
      fmt.x=anchor(drag.x,e.clientX-drag.px,drag.dx);fmt.y=anchor(drag.y,e.clientY-drag.py,drag.dy);
      next ||= requestAnimationFrame(()=>{next=0;paint();});
    };
    canvas.onlostpointercapture=()=>{if(drag && (fmt.x!==drag.x || fmt.y!==drag.y))persist();drag=null;};
  }
  function persist(){
    if(S.cur!==f) return;
    f.formats=Object.fromEntries(formats.map(o=>[o.name,{...o}])); save();
  }
  function render(canvas, fmt, img, bgi, limit) {
    const size=settings=>LOOK.size({...model,settings},img);
    const settings=layoutFormat(model.settings,fmt,size);
    const view=outputView(size(settings),fmt,limit);
    LOOK.render({...model,settings},canvas,img,bgi,{view});
  }
  function paintCard(i){
    const fmt=formats[i],{canvas,detail}=cards[i];
    detail.textContent=fmt.w+' × '+fmt.h;
    try {
      render(canvas,fmt,S.bmp[f.id],S.bgi[f.id],480);
    } catch { live.textContent='Preview unavailable. Reopen the screenshot and try again.'; }
  }
  function paint(){
    live.textContent='';
    custom.hidden=active.name!=='Custom';
    width.value=active.w; height.value=active.h;
    name.textContent=active.name+' · '+active.w+' × '+active.h;
    ranges.forEach(r=>r.update());
    cards.forEach(({btn},i)=>btn.setAttribute('aria-pressed',String(active===formats[i])));
    paintCard(formats.indexOf(active));
  }
  async function download(all){
    if (busy) return;
    const requested=all?formats:[active], count=requested.length;
    if(requested.some(v=>v.w*v.h>40e6)){live.textContent='Use a custom size of 40 megapixels or less.';return;}
    busy=true; panel.inert=grid.inert=one.disabled=many.disabled=true;stop.hidden=false;
    controller=new AbortController();
    const {signal}=controller;
    async function* files() {
      for (const [i,v] of requested.entries()){
        signal.throwIfAborted();
        live.textContent='Rendering '+(i+1)+' of '+count;
        const blob=await withImage(f,async(img,bgi)=>{
          const c=new OffscreenCanvas(1,1);
          try {
            render(c,v,img,bgi);
            const png=await c.convertToBlob({type:'image/png'});
            if(!png.size || c.width!==v.w || c.height!==v.h) throw Error('The requested size could not be rendered.');
            return png;
          } finally {c.width=c.height=1;}
        });
        signal.throwIfAborted();
        yield {name:filename+' '+(v.name==='Custom'?'custom ':'')+v.w+'x'+v.h+'.png',blob};
      }
    }
    try {
      if (all) {
        const {saveZip}=await import('./zip.js');
        await saveZip(files(),filename+' formats.zip',{signal});
      } else for await(const part of files()) await saveBlob(part.blob,part.name);
      live.textContent='Download requested';
    } catch(e){live.textContent=signal.aborted?'Cancelled':e.message||'Could not export the selection.';}
    finally {busy=false; panel.inert=grid.inert=one.disabled=many.disabled=false;stop.hidden=true;}
  }
  d.onclose=()=>{controller?.abort();cancelAnimationFrame(next);d.remove();};
  document.body.append(d); d.showModal(); paint();
  // Yield between secondary preview draws on long pages.
  let n=1;
  const frame=()=>{if(d.open && n<cards.length){paintCard(n++);requestAnimationFrame(frame);}};
  requestAnimationFrame(frame);
}
