// Small, deterministic utilities shared by the Studio controls and offline checks.
const clamp = (v, a, b) => Math.max(a,Math.min(b,v));
const hex = rgb => '#' + rgb.map(n => clamp(Math.round(n),0,255).toString(16).padStart(2,'0')).join('');
const tint = (rgb, end, weight) => hex(rgb.map(c => c + (end-c)*weight));

// Choose a frequently occurring, colourful swatch. White margins and dark text
// should not overwhelm a small accent. Keep gray screenshots gently neutral.
export function swatch(data) {
  const bins = new Map();
  let light=0, n=0;
  for (let i=0; i<data.length; i+=4) {
    if (data[i+3] < 180) continue;
    const [r,g,b] = [data[i],data[i+1],data[i+2]];
    light += .2126*r + .7152*g + .0722*b; n++;
    const contrast = Math.max(r,g,b)-Math.min(r,g,b);
    if (contrast < 24) continue;
    const key = (r >> 5)*64+(g >> 5)*8+(b >> 5);
    let v = bins.get(key);
    if (!v) bins.set(key,v={sum:[0,0,0], count:0, score:0});
    v.sum[0]+=r; v.sum[1]+=g; v.sum[2]+=b; v.count++; v.score+=Math.sqrt(contrast);
  }
  const hit = [...bins.values()].sort((a,b)=>b.score-a.score)[0];
  return { rgb:hit && hit.count>=n*.003 ? hit.sum.map(v=>Math.round(v/hit.count)) : [96,119,146], dark:n>0 && light/n<130 };
}
export function suggestions(st, img, palette, dpr=1) {
  const {rgb,dark} = palette, w=st.crop?.w||img.width, h=st.crop?.h||img.height;
  const pad=clamp(Math.round(Math.min(w,h)*.096), 10, 200);
  const neutral = dark ? '#1c2029' : '#f9fafb';
  const frame = w/h<.7 && w/h>.4 ? 'phone' : w/h>1.05 ? 'browser-'+(dark?'dark':'light') : 'window-'+(dark?'dark':'light');
  const make = (name, mockup, bg, k, shade) => {
    const p=Math.max(6,Math.round(pad*k));
    return {name,accent:hex(rgb),settings:{...st,art:undefined,pad:Array(4).fill(p),link:true,mockup,
      bg:{...st.bg,...bg},radius:clamp(Math.round(p/dpr*.21),3,24),size:100,bdRadius:0,border:0,
      shadow:clamp(Math.round(p*shade/dpr),4,90),shadowKind:'soft',shadowColor:tint(rgb,0,.78)}};
  };
  return [
    make('Tint','none',{type:'gradient',c1:tint(rgb,255,.78),c2:tint(rgb,255,.31),angle:142},1,.62),
    make('Frame',frame,{type:'solid',color:neutral},1.15,.42),
    make('Nocturne','none',{type:'gradient',c1:tint(rgb,0,.45),c2:tint(rgb,0,.88),angle:154},1.38,.75),
  ];
}

// Persist a bounded window of history around the current revision. Snapshots
// contain JSON editing instructions only. Never duplicate source image blobs.
export function historyWindow(hist, hi, updated, budget=192*1024, max=32) {
  if (hi<0 || !hist[hi] || hist[hi].length>budget) return null;
  let left=hi, right=hi, room=budget-hist[hi].length;
  while (right-left+1<max) {
    const back=hist[left-1]?.length, next=hist[right+1]?.length;
    if (back<=room && (!(next<=room) || hi-left<=right-hi)) { left--; room-=back; }
    else if (next<=room) { right++; room-=next; }
    else break;
  }
  return {hist:hist.slice(left,right+1),hi:hi-left,updated};
}
export function matchesHistory(v, now, updated) {
  return !!v && v.updated===updated && Number.isInteger(v.hi) && Array.isArray(v.hist)
    && v.hist.length<=80 && v.hist[v.hi]===now && v.hist.every(raw=>{
      if (typeof raw!=='string') return false;
      try { const entry=JSON.parse(raw); return Array.isArray(entry.a) && Array.isArray(entry.s?.pad) && !!entry.s.bg; }
      catch { return false; }
    });
}

export const formatSpecs = [['16:9',1920,1080],['9:16',1080,1920],['1:1',1080,1080],['4:5',1080,1350],['3:2',1800,1200],['Custom',1200,800]];
export function outputFormats(saved={}) {
  const val=(v, a,b, fallback) => Number.isFinite(v) ? clamp(Math.round(v),a,b) : fallback;
  return formatSpecs.map(([name,w,h])=>{
    const f=saved?.[name]||{}, custom=name==='Custom';
    return {name,w:custom?val(f.w,32,8192,w):w,h:custom?val(f.h,32,8192,h):h,
      z:val(f.z,100,400,100), x:val(f.x,0,100,50), y:val(f.y,0,100,50),
      // An arrangement and what this format has of its own. Without a layout the styled picture is framed as before.
      ...Object.fromEntries(['layout','divide','zoom','px','py','title','caption','subject'].filter(k=>f[k]!=null).map(k=>[k,f[k]]))};
  });
}
// Padding extends the current canvas to fill each output, without stretching
// its image. A separate zoom & anchor can then crop the composition.
export function layoutFormat(base, format, size) {
  const st = {...base,ratio:'auto', pad:[...base.pad]}, {W,H}=size(st);
  const ratio=format.w/format.h;
  const dx=Math.max(0, Math.round(H*ratio-W)), dy=Math.max(0,Math.round(W/ratio-H));
  const l=Math.round(dx*format.x/100), t=Math.round(dy*format.y/100);
  st.pad[3]+=l; st.pad[1]+=dx-l; st.pad[0]+=t; st.pad[2]+=dy-t;
  return st;
}
export function outputView(size,format,limit=Infinity) {
  const k=Math.min(1,limit/Math.max(format.w,format.h));
  const w=Math.max(1,Math.round(format.w*k)), h=Math.max(1,Math.round(format.h*k));
  const s=Math.max(format.w/size.W,format.h/size.H)*format.z/100*k;
  return {w,h,s,ox:(w-size.W*s)*format.x/100,oy:(h-size.H*s)*format.y/100};
}
export function groupMembers(marks,a) {
  return !a ? [] : !a.groupId ? [a] : marks.filter(x=>x.groupId===a.groupId);
}
export function blocks(marks) {
  const rows=[], seen=new Map();
  for(const a of marks) {
    if(!a.groupId) { rows.push([a]); continue; }
    if(!seen.has(a.groupId)){ seen.set(a.groupId,[]); rows.push(seen.get(a.groupId)); }
    seen.get(a.groupId).push(a);
  }
  return rows;
}
export function makeGroup(marks, selection, id, name) {
  const picked=marks.filter(a=>selection.has(a.id));
  if(picked.length<2) return marks;
  const at=marks.indexOf(picked.at(-1))-picked.length+1;
  const others=marks.filter(a=>!selection.has(a.id));
  others.splice(at,0,...picked.map(a=>({...a,groupId:id,groupName:name})));
  return others;
}
export function splitGroup(list){
  for(const a of list){delete a.groupId;delete a.groupName;}
}

// Crossing a group boundary moves an entire stack. Within the same group just
// reorder its two members, preserving their shared canvas movement.
export function moveLayer(marks, from, to, above) {
  if (!from || !to || from===to || !marks.includes(from) || !marks.includes(to)) return marks;
  const local=from.groupId && from.groupId===to.groupId;
  const moving=local?[from]:groupMembers(marks,from), target=local?[to]:groupMembers(marks,to);
  const rest=marks.filter(x=>!moving.includes(x));
  rest.splice(rest.indexOf(above?target.at(-1):target[0])+(above?1:0),0,...moving);
  return rest;
}
