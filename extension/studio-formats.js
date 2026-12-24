import { h, icon } from './ui.js';
import { LOOK } from './look.js';
import { saveBlob } from './save.js';
import { S, save, strip, withImage } from './studio.js';
import { outputFormats, layoutFormat, outputView } from './studio-model.js';
import { ARRANGEMENTS, natural } from './arrange.js';
import { drawShot, shared } from './shot-layout.js';
import { subjectMap, ownSettings } from './format-tools.js';
import { pickDetail } from './collections.js';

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
  const framing=h('div',{class:'variant-part'},ranges.map(r=>r.row),h('button',{class:'btn',onclick:()=>{Object.assign(active,{x:50,y:50,z:100});paint();persist();}},icon('rotate-ccw','i sm'),'Reset framing'),
    h('p',{class:'hint'},'Drag a preview to reframe it. Zoom in to pan a fitted edge. Check titles and watermarks before exporting.'));
  const layout=h('select',{class:'field','aria-label':'Layout',onchange:()=>{ if(layout.value) active.layout=layout.value; else delete active.layout; changed(); }},h('option',{value:''},'As styled'),ARRANGEMENTS.map(a=>h('option',{value:a.id},a.name)));
  const about=h('p',{class:'hint'}), arranged=h('div',{class:'variant-part'});
  const panel=h('aside',{class:'variant-controls'},h('span',{class:'eyebrow'},'Framing'),name,custom,h('label',{},h('span',{},'Layout'),layout),about,framing,arranged,
    h('button',{class:'btn ghost',onclick:()=>{ for(const o of formats) o.layout=natural(o.w/o.h); changed(true); }},icon('wand-sparkles','i sm'),'Suggested layout for each'));
  const grid=h('section',{class:'variant-grid','aria-label':'Preview formats'});
  const d=h('dialog',{class:'workbench variants','aria-label':'Multi-format export'},
    h('header',{},icon('layout-grid'),h('h2',{},'Formats'),h('span',{class:'ellipsis'},filename),h('span',{class:'grow'}),close),
    h('div',{class:'variant-body'},grid,panel),
    h('footer',{},live,h('span',{class:'grow'}),stop,many,one));
  // Clone only editing data. Renderer scratch fields must never affect hit testing in Studio.
  const model={...f,annotations:strip(f.annotations),settings:strip(f.settings),formats:{shared:{...f.formats?.shared}}};
  // What every arranged format shares is kept once. A format only stores what was changed for it alone.
  const all=model.formats.shared, OWN=[['title','Title'],['caption','Caption'],['subject','Focus area'],['divide','Divider'],['zoom','Zoom'],['px','Horizontal'],['py','Vertical']];
  const value=k=>active[k] ?? shared(model)[k], put=(k,v)=>{ if(active[k]!=null) active[k]=v; else all[k]=v; };
  const changed=(every)=>{ paint(); if(every) cards.forEach((c,i)=>paintCard(i)); persist(); };
  const spread=()=>{ next ||= requestAnimationFrame(()=>{next=0;cards.forEach((c,i)=>{ if(formats[i].layout || formats[i]===active) paintCard(i); });}); };
  function words(key,label,rows){
    const own=active[key]!=null, box=h('textarea',{class:'field',rows,maxLength:key==='title'?140:400,value:value(key)||'','aria-label':label,placeholder:key==='title'?'A short title':'What should people notice?',oninput:()=>{put(key,box.value);spread();},onchange:persist});
    return h('label',{},h('span',{},label,h('button',{class:'btn ghost sm',type:'button','aria-pressed':String(own),onclick:e=>{ e.preventDefault(); if(own) delete active[key]; else active[key]=value(key)||''; changed(true); }},own?'Only here':'Everywhere')),box);
  }
  function range(key,label,min,max,step,base,text){
    const out=h('output',{class:'tnum'}), r=h('input',{type:'range',min,max,step,value:active[key]??base,'aria-label':label}), show=()=>{ out.textContent=text(+r.value); r.style.setProperty('--p',(r.value-min)/(max-min)*100+'%'); };
    r.oninput=()=>{ active[key]=+r.value; show(); spread(); }; r.onchange=()=>changed(); show(); return h('label',{},h('span',{},label,out),r);
  }
  function arrangedPanel(){
    const img=S.bmp[f.id], area=()=>value('subject'), hold=document.activeElement?.classList?.contains('subject-map');
    const map=subjectMap({ratio:img.width/img.height,get:area,set:(r,done)=>{ if(active.subject) active.subject=r||undefined; else if(r) all.subject=r; else delete all.subject; if(active.subject===undefined) delete active.subject; done?changed(true):spread(); },
      paint:c=>{ const k=Math.min(1,480/img.width); c.width=Math.max(1,Math.round(img.width*k)); c.height=Math.max(1,Math.round(img.height*k)); const flat={...model.settings,...LOOK.preset('plain'),crop:null,size:100,brand:{text:''},art:undefined}; LOOK.render({...model,annotations:model.annotations.filter(a=>!a.presentationTitle),settings:LOOK.norm(flat)},c,img,null,{fit:{w:c.width,h:c.height}}); }});
    arranged.replaceChildren(ownSettings(OWN.filter(([k])=>active[k]!=null),k=>{delete active[k];changed(true);}),words('title','Title',2),words('caption','Caption',3),
      h('div',{class:'variant-area'},h('span',{},'Focus area'),map,h('div',{class:'acts'},h('button',{class:'btn sm',onclick:()=>{ const d=pickDetail({...model,annotations:model.annotations.filter(a=>!a.presentationTitle)},img), r={x:d.x/img.width,y:d.y/img.height,w:d.w/img.width,h:d.h/img.height}; put('subject',r); changed(true); }},icon('wand-sparkles','i sm'),'Suggest'),area() && h('button',{class:'btn ghost sm',onclick:()=>{ delete active.subject; delete all.subject; changed(true); }},'Clear'),area() && h('button',{class:'btn ghost sm','aria-pressed':String(!!active.subject),onclick:()=>{ if(active.subject) delete active.subject; else active.subject={...area()}; changed(true); }},active.subject?'Only here':'Everywhere'))),
      ...active.layout==='vertical'?[range('divide','Page and detail',.15,.7,.01,.34,x=>Math.round(x*100)+'%')]:[], ...['desktop','documentation'].includes(active.layout)?[]:[range('zoom','Zoom',.5,3,.05,1,x=>x.toFixed(2)+'×')]);
    if(hold) map.focus({preventScroll:true});
  }
  for(const fmt of formats){
    const canvas=h('canvas'), detail=h('span',{class:'tnum'}), state=h('small',{class:'variant-state'});
    const btn=h('button',{class:'variant-card',onclick:()=>{active=fmt;paint();}},
      h('span',{},canvas),h('b',{},fmt.name,detail),state);
    grid.append(btn);cards.push({canvas,detail,btn,state});
    let drag;
    canvas.onpointerdown=e=>{
      if(busy || e.button || drag) return;
      active=fmt; paint();
      if(fmt.layout){ // the divider or the detail is moved
        const b=canvas.getBoundingClientRect(), k=Math.min(b.width/canvas.width,b.height/canvas.height)*canvas._k, p=canvas._plan, y=(e.clientY-b.top-(b.height-fmt.h*k)/2)/k, top=p.panels[0], d=p.panels.at(-1);
        const line=fmt.layout==='vertical' && p.panels.length>1 && Math.abs(y-(top.y+top.h+p.gap/2))<p.gap*1.6; if(!line && d.crop.w>=1 && d.crop.h>=1) return;
        drag={arranged:true,line,k,px:e.clientX,py:e.clientY,x:fmt.px||0,y:fmt.py||0,at:top.h/(top.h+d.h+p.gap),room:top.h+d.h+p.gap,d}; canvas.setPointerCapture(e.pointerId); return;
      }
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
      if(drag.arranged){
        const dx=(e.clientX-drag.px)/drag.k, dy=(e.clientY-drag.py)/drag.k, c=drag.d.crop, lim=v=>Math.max(-1,Math.min(1,v)); if(!dx && !dy) return; drag.moved=true;
        if(drag.line) fmt.divide=Math.max(.15,Math.min(.7,Math.round((drag.at+dy/drag.room)*100)/100));
        else { if(c.w<1) fmt.px=lim(drag.x-dx/drag.d.w*c.w/(1-c.w)); if(c.h<1) fmt.py=lim(drag.y-dy/drag.d.h*c.h/(1-c.h)); }
        next ||= requestAnimationFrame(()=>{next=0;paintCard(formats.indexOf(fmt));}); return;
      }
      const anchor=(base,delta,room)=>Math.abs(room)<1?base:Math.max(0,Math.min(100,Math.round(base+100*delta/room)));
      fmt.x=anchor(drag.x,e.clientX-drag.px,drag.dx);fmt.y=anchor(drag.y,e.clientY-drag.py,drag.dy);
      next ||= requestAnimationFrame(()=>{next=0;paint();});
    };
    canvas.onlostpointercapture=()=>{if(drag?.arranged){ if(drag.moved) changed(); }
      else if(drag && (fmt.x!==drag.x || fmt.y!==drag.y))persist();drag=null;};
  }
  function persist(){
    if(S.cur!==f) return;
    f.formats={...Object.fromEntries(formats.map(o=>[o.name,{...o}])),...Object.keys(all).length && {shared:{...all}}}; save();
  }
  function render(canvas, fmt, img, bgi, limit) {
    if(fmt.layout) return drawShot(canvas,model,img,bgi,fmt,limit);
    canvas._plan=null;
    const size=settings=>LOOK.size({...model,settings},img);
    const settings=layoutFormat(model.settings,fmt,size);
    const view=outputView(size(settings),fmt,limit);
    LOOK.render({...model,settings},canvas,img,bgi,{view});
  }
  function paintCard(i){
    const fmt=formats[i],{canvas,detail,btn,state}=cards[i];
    detail.textContent=fmt.w+' × '+fmt.h;
    try {
      render(canvas,fmt,S.bmp[f.id],S.bgi[f.id],480);
      const p=canvas._plan, own=fmt.layout?OWN.some(([k])=>fmt[k]!=null):fmt.z!==100||fmt.x!==50||fmt.y!==50, bad=p?.issues[0]?.text;
      btn.dataset.state=bad?'warn':own?'own':'linked'; state.replaceChildren(icon(bad?'triangle-alert':own?'unlink':'link-2','i sm'),bad?bad+'. Adjust framing':(fmt.layout?ARRANGEMENTS.find(a=>a.id===fmt.layout).name+' · ':'')+(own?'Changed':'Linked'));
    } catch { live.textContent='Preview unavailable. Reopen the screenshot and try again.'; }
  }
  function paint(){
    live.textContent='';
    custom.hidden=active.name!=='Custom';
    width.value=active.w; height.value=active.h;
    name.textContent=active.name+' · '+active.w+' × '+active.h;
    ranges.forEach(r=>r.update()); layout.value=active.layout||''; about.textContent=active.layout?ARRANGEMENTS.find(a=>a.id===active.layout).hint:'The picture with its style, fitted into this shape.';
    framing.hidden=!!active.layout; arranged.hidden=!active.layout; if(active.layout) arrangedPanel();
    cards.forEach(({btn},i)=>btn.setAttribute('aria-pressed',String(active===formats[i])));
    paintCard(formats.indexOf(active));
  }
  async function download(every){
    if (busy) return;
    const requested=every?formats:[active], count=requested.length;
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
      if (every) {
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
