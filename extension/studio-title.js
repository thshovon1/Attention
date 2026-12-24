// A presentation title becomes a normal editable annotation in the margin.
// Keep image pixels, existing marks, border and crop unchanged.
import { h, dialog } from './ui.js';
import { LOOK } from './look.js';
import { S, strip, change, uid } from './studio.js';
import { arrange, readable } from './collections.js';

export async function openTitle(){
  const f=S.cur, source=S.bmp[f?.id];
  if(!source || document.querySelector('dialog[open]'))return;
  const pending=f.annotations.find(a=>a.presentationTitle);
  const title=h('input',{class:'field',maxLength:90,'aria-label':'Title',placeholder:'Enter a title',
    value:String(pending?.text || f.name || '').split('\n')[0].slice(0,90)});
  const choose=(label,values,selected)=>h('select',{class:'field','aria-label':label},
    Object.entries(values).map(([v,label])=>h('option',{value:v,selected:v===selected},label)));
  const style=choose('Typeface',{sans:'Sans',serif:'Serif',mono:'Mono',round:'Round'},pending?.font||'sans');
  const align=choose('Alignment',{left:'Left',center:'Centre',right:'Right'},pending?.presentationTitle || 'left');
  const cv=h('canvas'), g=cv.getContext('2d');
  const dark=f.settings.bg.type==='none' || f.settings.bg.type==='wall' || f.settings.bg.type==='image';
  const colour=h('input',{type:'color','aria-label':'Title colour',value:pending?.color || (dark?'#fcfcfc':'#141722')});
  const box=h('div',{class:'title-layout'},h('span',{},cv),title,!f.settings.art && h('div',{},style,align,colour));
  let frame=0;
  const primary=()=>box.closest('dialog')?.querySelector('button.primary');
  // In a collection the title takes its place, size and colour from it; only the words are asked for.
  const art=f.settings.art;
  const model=()=>{
    const settings=strip(f.settings), text=title.value.trim();
    if(art){
      const own=pending || {id:uid(),layerName:'Title',t:'text',x1:0,y1:0,x2:0,y2:0,size:10,w:1,hidden:false,presentationTitle:art.title.align==='center'?'center':'left'};
      const draft={...f,settings,annotations:[...strip(f.annotations.filter(a=>a!==pending)),{...strip(own),text}]}, r=arrange(draft,settings,source,art.id);
      const mark=pending?.placed?{...r.mark,x1:pending.x1,y1:pending.y1,x2:pending.x1,y2:pending.y1}:r.mark;
      return {settings:r.settings,mark:readable({...draft,settings:r.settings,annotations:[...draft.annotations.slice(0,-1),mark]},source,S.bgi[f.id]) || mark};
    }
    const crop=settings.crop || {x:0,y:0,w:source.width,h:source.height};
    const dpr=f.dpr||1, k=settings.size/100, u=dpr*k;
    if(settings.bg.type==='none') settings.bg={...settings.bg,type:'solid',color:'#171b24'};
    const width=crop.w*k;
    g.setTransform(1,0,0,1,0,0); g.font='700 100px '+LOOK.FONTS[style.value];
    const units=Math.max(.01,g.measureText(text).width/100);
    const size=Math.max(1,Math.floor(Math.min(124,width*.058/u,width/units/u)));
    const margin=Math.ceil(Math.max(8,Math.min(100,width*.06))), line=Math.ceil(size*u*1.25);
    settings.pad=settings.pad.map((p,i)=>Math.max(p,i?margin:2*margin+line)); settings.link=false;
    const bar=/^(browser|window)/.test(settings.mockup)?Math.round(36*u):0;
    const bez=['phone','tablet'].includes(settings.mockup)?Math.round(Math.min(crop.w,crop.h)*k*(settings.mockup==='phone'?.035:.045)+8*u):0;
    const x=crop.x+(width-size*u*units)*({left:0,center:.5,right:1})[align.value]/k;
    const y=crop.y-(bar+bez+margin+line)/k;
    const mark={...pending,id:pending?.id||uid(),layerName:'Title',t:'text',x1:x,y1:y,x2:x,y2:y,
      size,font:style.value,color:colour.value,text,w:1,hidden:false,presentationTitle:align.value};
    return {settings,mark};
  };
  const paint=()=>{
    frame=0;
    if(!box.isConnected || f!==S.cur || !source.width) return;
    const {mark,settings}=model();
    const annotations=strip(f.annotations.filter(a=>a!==pending));
    if(mark.text) annotations.push(mark);
    if(primary()) primary().disabled=!mark.text;
    LOOK.render({...f,settings,annotations},cv,source,S.bgi[f.id],{fit:{w:1100,h:600}});
  };
  box.oninput=()=>{frame ||= requestAnimationFrame(paint);};
  title.onkeydown=e=>{if(e.key==='Enter' && title.value.trim())primary()?.click();};
  const result=dialog({title:'Presentation title',text:`This adds a movable text layer ${art?.title?.place==='below'?'below':'above'} your image. Adjust its position in the canvas.`,wide:true,body:box,
    actions:[{label:'Cancel',value:false},{label:pending?'Update title':'Add title',value:true,primary:true}]});
  paint(); title.focus(); title.select();
  const ok=await result;
  cancelAnimationFrame(frame);
  if(!ok || S.cur!==f || !title.value.trim())return;
  const {mark,settings}=model();
  change(()=>{
    f.settings=settings;
    if(pending)Object.assign(pending,mark);
    else f.annotations.push(mark);
    S.sel=null;
  });
}
