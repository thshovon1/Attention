// Shared by editor thumbnails, main preview and the queue. Every format is
// a crop of the same edited timeline. Keep layout data out of recording blobs.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const formats = [
  ['wide','16:9',16/9], ['v','9:16',9/16], ['square','1:1',1],
  ['feed','4:5',4/5], ['photo','3:2',3/2], ['custom','Custom',0]
];
export const validView = id => formats.some(row => row[0] === id) ? id : 'o';
export const formatTitle = id => formats.find(row => row[0] === id)?.[1] || 'Original';
export function aspect(id, config) {
  const row = formats.find(row => row[0] === id);
  if (!row) return null;
  if (row[2]) return row[2];
  const {width = 1200, height = 900} = config?.custom || {};
  return clamp((+width / +height) || 4/3, .2, 5);
}
// A tall or square format can show the page above and a detail below, or a title above the picture. Shares of the output: { strip, head }.
export const LAYOUTS = [['', 'Fill'], ['context', 'Page and detail'], ['title', 'Title above']];
const GAP = .006;
export function panes(id, config, source = 16/9) {
  const row = config?.[id], ratio = aspect(id, config); if (!row?.layout || !ratio) return null;
  if (row.layout === 'title') return {head:clamp(.17/Math.max(ratio,.5625), .12, .3), strip:0};
  // The page takes its natural height, up to the share that was chosen with the divider.
  const divide = clamp(row.divide ?? .32, .12, .6), natural = ratio/source;
  return {head:0, strip:Math.min(divide, natural), divide, natural};
}
export function paneAspect(id, config, source) {
  const ratio = aspect(id, config), p = ratio && panes(id, config, source); if (!p) return ratio;
  return ratio/(1 - (p.head || p.strip + GAP));
}
export function cropLayout(id, config, maxSide, source) {
  const ratio = aspect(id, config);
  if (!ratio) return null;
  const even = x => Math.max(2, Math.round(x / 2) * 2);
  // Cap still exports at a 1920 px edge and honor requested video resolutions.
  const edge = maxSide > 4096 ? 1920 : maxSide;
  const W = even(edge * Math.min(1,ratio)), H = even(edge / Math.max(1,ratio));
  const L = {W,H,cx:0,cy:0,cw:W,ch:H,s:Math.min(W,H)/1080,u:Math.min(W,H),v:true}, p = panes(id, config, source); if (!p) return L;
  const top = Math.round(H*(p.head || p.strip + GAP)); L.cy = top; L.ch = H - top;
  if (p.head) L.head = {x:0,y:0,w:W,h:top}; else { const sh = H*p.strip, w = Math.min(W, sh*source); L.strip = {x:(W-w)/2, y:(sh - w/source)/2, w, h:w/source, full:sh}; }
  return L;
}
export function framingKey(state) {
  return JSON.stringify([state.rec?.id, state.vw, state.vh, state.fx.smooth, state.fx.ease,
    state.segs.map(g => g.card ? [g.dur] : [g.s,g.e,g.rate]),
    state.zooms.map(z=>[z.t0,z.t1,z.ramp,z.glide,z.ease,z.scale,z.fx,z.fy,z.pts,z.cutIn,z.cutOut])]);
}
// Compute samples only through the requested point, in chunks, so opening a
// 30-minute video no longer requires a full 30-minute path. Full-precision
// integrator state stays alive between chunks for deterministic seeking.
export class FocusPath {
  constructor(duration, ratio, sample) {
    this.duration = duration; this.ratio = ratio; this.sample = sample;
    this.x = this.y = .5; this.vx = this.vy = 0; this.count = 0;
    this.limit = Math.ceil(duration * 30) + 2;
    this.parts = [];
  }
  point(t) {
    const k = clamp(t * 30, 0, this.limit - 2), j = Math.floor(k), u = k - j;
    while (this.count <= j + 1) {
      const i = this.count, time = Math.min(i/30, this.duration);
      const {x,y,z} = this.sample(time,i);
      const dx = .3 * Math.min(1, this.ratio) / z, dy = dx / this.ratio;
      const w = 3.2;
      const ax = x == null ? 0 : x - clamp(x, this.x - dx, this.x + dx);
      const ay = y == null ? 0 : y - clamp(y, this.y - dy, this.y + dy);
      this.vx += (w*w*ax - 2*w*this.vx)/30;
      this.vy += (w*w*ay - 2*w*this.vy)/30;
      this.x += this.vx/30; this.y += this.vy/30;
      const part = this.parts[i >> 10] ||= new Float32Array(2048);
      const n = (i % 1024)*2;
      part[n] = this.x; part[n+1] = this.y; this.count++;
    }
    const a = this.parts[j>>10], b = this.parts[(j+1)>>10], i = j%1024*2, h = (j+1)%1024*2;
    return [a[i]*(1-u)+b[h]*u, a[i+1]*(1-u)+b[h+1]*u];
  }
}
// The same path with less movement: the frame stays where it is until the subject would leave it, then jumps to where the path settles.
FocusPath.prototype.steps = function (t) {
  this.held ||= []; const reach = .22 * Math.min(1, this.ratio), n = Math.floor(clamp(t, 0, this.duration) * 5);
  while (this.held.length <= n) { const i = this.held.length, p = this.point(i / 5), last = this.held[i - 1]; this.held.push(!last || Math.abs(p[0] - last[0]) > reach || Math.abs(p[1] - last[1]) > reach ? this.point(Math.min(this.duration, i / 5 + .8)) : last); }
  return this.held[n];
};
// The window that shows a chosen area of the recording. It has the shape of its pane and never leaves the picture.
export function subjectWindow(ratio, area, config) {
  const k = clamp((config?.zoom || 100)/100,1,2), h = Math.min(1, 1/ratio, Math.max(area.h*1.16, area.w*1.16/ratio))/k, w = h*ratio;
  return {x:clamp(area.x+area.w/2+(config?.x||0)/100-w/2,0,1-w), y:clamp(area.y+area.h/2+(config?.y||0)/100-h/2,0,1-h), w, h};
}
// How much the chosen area counts at a moment of the recording: 0…1, eased at both ends of its time range.
export function areaWeight(area, src, calm) {
  if (!area || src == null) return 0; const a = area.t0 ?? -Infinity, b = area.t1 ?? Infinity; if (src < a || src > b) return 0;
  if (calm) return 1; const u = clamp(Math.min(src-a, b-src)/Math.min(.5, (b-a)/3 || .5), 0, 1); return u*u*(3-2*u);
}
export function cropWindow(ratio, zoom, config, center) {
  const scale = zoom * clamp((config?.zoom || 100)/100,1,2);
  const w = Math.min(1,ratio)/scale, h=w/ratio;
  const anchor = config?.fixed ? [.5,.5] : center;
  const x = anchor[0] + (config?.x || 0)/100;
  const y = anchor[1] + (config?.y || 0)/100;
  return {x:clamp(x-w/2,0,1-w), y:clamp(y-h/2,0,1-h), w,h};
}
// Flexible screen-relative camera poses are attached to original media time.
// Splitting or shortening the recording never moves one to unrelated footage.
export function cameraAt(camera, src) {
  const points = camera?.points;
  if (!points?.length || src == null) return camera;
  let left = camera, at = 0;
  for (const p of points) {
    if (src >= p.t) {left = p; at = p.t; continue;}
    const d = Math.min(camera.transition ?? .55, p.t - at);
    if (d <= 0 || src <= p.t-d) break;
    const t = (src-p.t+d)/d, u=t*t*(3-2*t);
    const result = {...camera};
    for (const key of ['x','y','size']) result[key]=left[key]+(p[key]-left[key])*u;
    return result;
  }
  return left===camera ? camera : {...camera,x:left.x,y:left.y,size:left.size};
}
export function setPose(camera, src, pose, fps) {
  const points = camera.points ||= [];
  const old = points.find(p=>Math.abs(src-p.t) <= .5/fps);
  if (old) Object.assign(old, pose);
  else points.push({t:src,...pose});
  points.sort((a,b)=>a.t-b.t);
}
export function issues(boxes,W,H) {
  const out = new Set();
  for (const [i,a] of boxes.entries()) {
    if (a.x < .04*W || a.x+a.w > .96*W || a.y < .04*H || a.y+a.h > .96*H) out.add(a.name + ' near edge');
    for (let j=0;j<i;j++) {
      const b=boxes[j];
      if (a.x < b.x+b.w && b.x < a.x+a.w && a.y < b.y+b.h && b.y < a.y+a.h) out.add(a.name + ' overlaps ' + b.name.toLowerCase());
    }
  }
  return [...out];
}
export function peakVolume(st, clip) {
  const from=Math.max(0,Math.floor(clip.s*st.hz)), to=Math.min(st.peak.length,Math.ceil(clip.e*st.hz));
  let peak=0;
  for(let i=from;i<to;i++) peak=Math.max(peak,st.peak[i]);
  return peak > .001 ? Math.min(2, Math.floor(100*.89125/peak)/100) : null;
}
export function captionWord(phrase, src) {
  const words=phrase.text.trim().split(/\s+/);
  if (phrase.words?.length === words.length && phrase.words.every((w,i) => Number.isFinite(w.t0) && Number.isFinite(w.t1) && w.text === words[i])) {
    return phrase.words.findIndex(w=>w.t0<=src && w.t1>src);
  }
  // Recognition usually supplies phrases only. Estimate beats for that style,
  // never change the underlying subtitle timings.
  return clamp(Math.floor(words.length*(src-phrase.t0)/Math.max(.01,phrase.t1-phrase.t0)),0,words.length-1);
}

// Share sampled cursor/zoom targets across the aspect-specific springs.
// Cache up to ~4 MiB. A longer project falls back to resampling the tail.
// Time keys are integer ticks so seeking, preview and export see the same input.
export function sharedTargets(sample) {
  const chunks=[];
  let count=0;
  return (time,tick)=>{
    if (tick>=(170*1024) || tick>count) return sample(time);
    const a=chunks[tick>>10] ||= new Float64Array(3072);
    const i=(tick%1024)*3;
    if(tick===count) {
      const {x,y,z}=sample(time);
      a[i]=x??NaN; a[i+1]=y??NaN; a[i+2]=z; count++;
    }
    return {x:Number.isNaN(a[i])?null:a[i], y:Number.isNaN(a[i+1])?null:a[i+1], z:a[i+2]};
  };
}

// The time of a sample increases monotonically during path construction.
// Advance over clips once, and group zooms into short time ranges in source
// order so simultaneous zooms retain the same winner as a full linear scan.
export function timelineTargets(segs,zooms) {
  const bins=new Map();
  for(const z of zooms) {
    const end=Math.floor(z.t1/5), start=Math.floor(z.t0/5);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end-start>20000) continue;
    for(let i=start;i<=end;i++) {
      if (!bins.has(i)) bins.set(i,[]);
      bins.get(i).push(z);
    }
  }
  let i=0,at=0;
  const empty=[];
  return t=>{
    if(t<at) {i=0; at=0;}
    for(;;) {
      const g=segs[i], l=g.card?g.dur:(g.e-g.s)/g.rate;
      if(t<at+l || i===segs.length-1) {
        const src=g.card?null:g.s+clamp(t-at,0,l)*g.rate;
        return {src,zooms:bins.get(Math.floor(t/5))||empty};
      }
      at+=l; i++;
    }
  };
}
