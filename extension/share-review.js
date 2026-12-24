// Only the finished files reach this dialog. Keep the final share call on a
// direct user gesture and release the temporary preview URL as soon as possible.
import {h,icon,toast} from './ui.js';
export async function reviewFiles(files,copyInstead=false) {
  if(!files.length) return;
  const supported=navigator.canShare?.({files}) ?? !!navigator.share;
  if(!supported && !copyInstead) return toast('Sharing is unavailable for this selection. Download the files instead.',{tone:'err'});
  const view=h('div',{class:'review-media'});
  const info=h('b',{class:'review-name'}), status=h('p',{role:'status'});
  const prev=h('button',{class:'btn icon', 'aria-label':'Previous file',onclick:()=>show(index-1)},icon('chevron-left'));
  const next=h('button',{class:'btn icon', 'aria-label':'Next file',onclick:()=>show(index+1)},icon('chevron-right'));
  const count=h('span',{class:'tnum'});
  const zoom=h('button',{class:'btn ghost',onclick:()=>{
    const big=view.classList.toggle('actual');
    zoom.textContent=big?'Fit':'Actual pixels';
    zoom.setAttribute('aria-pressed',String(big));
  }},'Actual pixels');
  const done=h('button',{class:'btn primary',onclick:async()=>{
    done.disabled=true;
    try {
      if (supported) await navigator.share({files});
      else await navigator.clipboard.write([new ClipboardItem({'image/png':files[0]})]);
      if(!supported) toast('Copied the reviewed image.',{tone:'ok'});
      d.close();
    } catch(e) {
      if(e.name!=='AbortError')status.textContent='Couldn’t share the selection. Try downloading instead.';
    } finally {done.disabled=seen.size!==files.length;}
  }},supported?'Share…':'Copy image');
  const d=h('dialog',{class:'dialog share-check','aria-label':'Check files before sharing'},
    h('header',{},h('h2',{},'Check before sharing'),status),
    h('section',{},info,view),
    h('footer',{},prev,count,next,zoom,h('span',{class:'grow'}),
      h('button',{class:'btn',onclick:()=>d.close()},'Cancel'),done));
  let index=0,url;
  const seen=new Set();
  function release() {
    const video=view.querySelector('video');
    if(video){video.pause();video.removeAttribute('src');video.load();}
    if(url)URL.revokeObjectURL(url);
    view.replaceChildren();url=null;
  }
  function show(i) {
    release();index=i;
    const file=files[i],movie=file.type.startsWith('video/');
    status.textContent=movie?'This is the original recording. Cuts, blur and other editor changes are excluded. To share an edited video, use Export in the editor.':
      'Inspect the final image, including the edges of any crops and masks.'+(files.length>1?' Preview every file to enable sharing.':'');
    info.textContent=file.name;count.textContent=(i+1)+' / '+files.length;
    view.classList.remove('actual');zoom.hidden=movie;zoom.textContent='Actual pixels';zoom.setAttribute('aria-pressed','false');
    prev.disabled=!i;next.disabled=i===files.length-1;done.disabled=true;
    const media=h(movie?'video':'img',movie?{controls:true,preload:'metadata'}:{alt:file.name});
    media[movie?'onloadedmetadata':'onload']=()=>{
      if(!media.isConnected || index!==i)return;
      seen.add(i);done.disabled=seen.size!==files.length;
    };
    media.onerror=()=>{if(media.isConnected){seen.delete(i);done.disabled=true;status.textContent='Cannot preview this file. Review it in the editor before sharing.';}};
    view.append(media);media.src=url=URL.createObjectURL(file);
  }
  d.addEventListener('close',()=>{release();d.remove();},{once:true});
  document.body.append(d);d.showModal(); show(0);
}
