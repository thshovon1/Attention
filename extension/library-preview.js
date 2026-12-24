import { lineMatches } from './library-privacy.js';
import { openImage } from './tile-image.js';

// Decode a single masked thumbnail at a time. Never fall back to displaying
// the raw image or its old thumbnail on a crop, blur or pixelation failure.
export async function protectedThumb(f, LOOK) {
  const image=await openImage(f);
  try {
    const frame={...f,settings:LOOK.norm(f.settings)};
    const {W,H}=LOOK.size(frame,image), s=Math.min(1,340/W);
    const c=new OffscreenCanvas(1,1);
    await LOOK.rendered(frame,c,image,null,{view:{s,ox:0,oy:0,w:Math.ceil(W*s),h:Math.min(300,Math.ceil(H*s))}});
    return await c.convertToBlob();
  } finally {image.close?.();}
}

export async function finishedPreview(f, terms, LOOK) {
  let layout;
  const blob=await LOOK.exportBlob(f,{type:'image/png',preview:cv=>{layout=cv._L;}});
  // An untouched PNG needs no renderer and therefore has no layout callback.
  if (!layout && blob===f.src && LOOK.isPlain(LOOK.norm(f.settings),f.annotations))
    layout={ix:0,iy:0,k:1,W:f.w,H:f.h,cr:{x:0,y:0}};
  return {blob,lines:lineMatches(f,terms,layout)};
}

// Anchor the match to the finished image instead of the original frame, so
// the crop, mockup, padding and aspect-ratio controls remain effective.
export function navigateMatches(stage,dialog,media,lines,zoom,h,icon) {
  const label=h('span',{class:'hit-count', role:'status','aria-live':'polite'});
  const marker=h('div',{class:'line-mask','aria-hidden':'true'});
  const page=h('div',{class:'line-page'},media,marker);
  const tick=h('span',{class:'current-tick'});
  const map=h('button',{class:'line-map',type:'button','aria-label':'Jump to nearest matching line',title:'Jump to a match'});
  // Limit miniature markers for repeated words on long pages.
  const pins=lines.filter((_,i)=>i % Math.ceil(lines.length/260)===0);
  for (const {y,h:height} of pins) map.append(h('i',{style:'top:'+100*(y+height/2)+'%'}));
  map.append(tick);
  let i=0, pending;
  const show=(n,actual=true)=>{
    i=(n+lines.length)%lines.length;
    if (actual && !dialog.classList.contains('zoomed')) zoom.click();
    const {x,y,w,h:height}=lines[i];
    Object.assign(marker.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:height*100+'%'});
    tick.style.top=100*(y+height/2)+'%';
    label.textContent='Match '+(i+1)+' of '+lines.length;
    cancelAnimationFrame(pending);
    pending=requestAnimationFrame(()=>{
      if (!page.isConnected) return;
      const a=marker.getBoundingClientRect(), b=stage.getBoundingClientRect();
      stage.scrollBy({left:a.left-b.left+Math.min(a.width,b.width*.9)/2-b.width/2,top:a.top-b.top+a.height/2-b.height/2,behavior:'instant'});
    });
  };
  const step=(name,ic,k)=>h('button',{class:'btn ghost icon sm','aria-label':name,title:name,onclick:()=>show(i+k)},icon(ic,'i sm'));
  const bar=h('div',{class:'line-controls'},step('Previous match','chevron-left',-1),label,step('Next match','chevron-right',1));
  const wrap=h('div',{class:'line-tools'},bar,map);
  const onKey=e=>{if(e.key==='F3'){e.preventDefault();show(i+(e.shiftKey?-1:1));}};
  const onZoom=()=>show(i,false);
  map.onclick=e=>{
    if(e.detail===0){show(i+1);return;}
    const a=map.getBoundingClientRect(),y=(e.clientY-a.top)/a.height;
    let best=Infinity, match=0;
    lines.forEach((line,n)=>{const d=Math.abs(line.y+line.h/2-y); if(d<best){best=d;match=n;}});
    show(match);
  };
  function resize(){
    if(!media.naturalWidth) return;
    const s=dialog.classList.contains('zoomed') ? 1 : Math.min(1,(stage.clientWidth-34)/media.naturalWidth,(stage.clientHeight-34)/media.naturalHeight);
    page.style.width=Math.max(1,media.naturalWidth*s)+'px';
    page.style.height=Math.max(1,media.naturalHeight*s)+'px';
  }
  const ro=new ResizeObserver(()=>{resize();show(i,false);});
  const onZoomResize=()=>{resize(); onZoom();};
  stage.replaceChildren(page); dialog.append(wrap);
  dialog.addEventListener('keydown',onKey);
  zoom.addEventListener('click',onZoomResize);
  ro.observe(stage);
  media.onload=()=>{resize();show(0);};
  if(media.complete && media.naturalWidth) media.onload();
  return ()=>{
    cancelAnimationFrame(pending); ro.disconnect(); media.onload=null;
    zoom.removeEventListener('click',onZoomResize);dialog.removeEventListener('keydown',onKey);
    wrap.remove();
  };
}
