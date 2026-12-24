// A kit keeps the original controls for its own medium. When switching between stills
// and video we map pixels to a percentage of a 1280px reference canvas.
const designs = [
  ['Obsidian','obsidian',64,15,52,'window-dark'],
  ['Porcelain','porcelain',68,12,28,'none'],
  ['Aurora','aurora',84,18,48,'none'],
  ['Glass','prism',80,18,44,'none'],
  ['Studio','spotlight',96,14,66,'none'],
  ['Blueprint','blueprint',56,5,18,'none'],
  ['Minimal',null,0,0,0,'none']
];
export const signatures = designs.map(([name,wall,pad,radius,shadow,mockup]) => ({
  name, shot: { bg:wall ? {type:'wall',wall} : {type:'none'}, pad:Array(4).fill(pad), link:true,
    radius, shadow, shadowKind:shadow ? 'soft' : 'none', mockup, shadowColor:wall==='porcelain'?'#665542':'#000000',
    border:wall==='prism'?3:wall==='blueprint'?1:0, borderColor:wall==='blueprint'?'#9ad9ff':'#ffffff',
    bdRadius:0, size:100 }
}));
export const blankBrand = () => ({text:'',pos:'br',opacity:78,size:100,font:'sans',colour:'#ffffff'});
export function makeKit(name, look, video, brand) {
  const data = structuredClone(look);
  delete data.crop; delete data.mockTitle; delete data.brand;
  if (!video && data.bg.type === 'image') throw new Error('Choose a wallpaper, gradient or colour before saving this kit.');
  const kit = {id:crypto.randomUUID(),name:name.trim().slice(0,42),brand:structuredClone(brand)};
  if (!kit.name) throw new Error('Give your kit a name.');
  kit[video ? 'video' : 'shot'] = data;
  return kit;
}
export function resolveKit(kit, current, video = false) {
  const st = structuredClone(current), own = kit[video ? 'video' : 'shot'];
  const data = kit.shot || kit.video;
  const brand = structuredClone(kit.brand || st.brand || blankBrand());
  if (own) {
    const v = structuredClone(own);
    return {...st, ...(!video && {art:undefined}), ...v, bg:video ? v.bg : {...st.bg,...v.bg}, brand};
  }
  if (video) {
    const {type:kind, ...bg} = data.bg, type = kind==='art' ? 'gradient' : kind;
    // A video has no paper or planes: it takes the collection's colours.
    if (kind==='art' && data.art) { const s=data.art.stops; Object.assign(bg,{c1:s[0][1],c2:s.at(-1)[1],angle:data.art.angle||160}); }
    return {...st,...bg,bg:type==='blur'?'wall':type, pad:Math.min(20, Math.round(Math.max(...data.pad)/12.8)),
      shadow:Math.min(data.shadow,100),radius:data.radius,ratio:data.ratio||st.ratio,brand};
  }
  const {bg, wall, color, angle, c1, c2, pad, shadow, radius, ratio} = data;
  return {...st, bg:{...st.bg,type:bg,wall,color,angle,c1,c2}, pad:Array(4).fill(Math.round(pad*12.8)), link:true,
    shadow,shadowKind:shadow?'soft':'none',radius,ratio,brand,mockup:'none',border:0,bdRadius:0,size:100};
}
export function paintBrand(c, brand, W, H) {
  if(!brand?.text) return;
  const {text,pos,opacity,size,font,colour} = {...blankBrand(), ...brand};
  const fonts = {sans:'system-ui,sans-serif',serif:'Georgia,serif',mono:'ui-monospace,monospace',round:'"Arial Rounded MT Bold",system-ui,sans-serif'};
  const fs = Math.max(8,Math.round(W*.018*size/100)), m = fs*1.2;
  c.save(); c.globalAlpha=opacity/100; c.fillStyle=colour;
  c.shadowColor='rgba(0,0,0,.45)'; c.shadowBlur=fs/6; c.textBaseline='middle';
  c.font='600 '+fs+'px '+(fonts[font]||fonts.sans);
  c.textAlign=pos==='c'?'center':pos.endsWith('l')?'left':'right';
  c.fillText(text,pos==='c'?W/2:pos.endsWith('l')?m:W-m,pos==='c'?H/2:pos.startsWith('t')?m+fs/2:H-m-fs/2,Math.max(1,W-2*m));
  c.restore();
}
