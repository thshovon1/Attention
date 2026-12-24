// Native full-page streaming and isolated-world transport. Simulated Chrome page,
// real PNGs, canvas masks, compression, byte transfer and image decoding.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { captureStrips } from '../extension/capture-stream.js';
import { streamRadius, CAP_DEFAULT } from '../extension/capstyle.js';
import { LOOK } from '../extension/look.js';
import { pngWriter } from '../extension/capture-png.js';
const { createCanvas, loadImage } = createRequire(import.meta.url)('@napi-rs/canvas');
const canvasRequests = [];
globalThis.OffscreenCanvas = function(w, h) { canvasRequests.push([w,h]);return createCanvas(w, h); };
const decode = async b => loadImage(Buffer.from(await b.arrayBuffer()));
const at = (image, x, y) => {
  const ctx = createCanvas(1,1).getContext('2d');
  ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
  return [...ctx.getImageData(0,0,1,1).data];
};
const width = process.argv.includes('--large') ? 1440 : 168;
const height = 24000;
const original = [34,51,68,255], edge = [204,68,0,255];
assert.equal(streamRadius(CAP_DEFAULT,1.25),15);
assert.equal(streamRadius(LOOK.preset('plain'),1),0);
assert.equal(streamRadius(LOOK.preset('gradient'),1),null);
assert.equal(streamRadius(LOOK.norm({brand:{text:'Logo'}}),1),null);
const code = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const slice = (a,b) => {const i=code.indexOf(a), j=code.indexOf(b,i);assert(i>=0 && j>i); return code.slice(i,j);};
const tab = {id:3};
const captureJobs = new WeakMap([[tab,{style:Promise.resolve(CAP_DEFAULT)}]]);
let held=0, tiles=0, detached=0, y=0;
const chrome={debugger:{
  attach:async()=>{},detach:async()=>{detached++;},
  sendCommand: async (target,cmd,o)=>{
    if (cmd === 'Runtime.evaluate') return {result:{value:[width,900,1]}};
    if(cmd === 'Page.getLayoutMetrics') return {cssContentSize:{height},cssLayoutViewport:{clientWidth:width}};
    assert.equal(cmd,'Page.captureScreenshot');
    const box=o.clip;
    assert.equal(box.y,y); assert.equal(box.width,width);
    assert.equal(held,0,'retained previous tile');
    assert(box.width*box.height<=4194304);
    y+=box.height;
    tiles++;
    const c=createCanvas(width,box.height), g=c.getContext('2d');
    g.fillStyle='#223344';g.fillRect(0,0,width,box.height);
    g.fillStyle='#cc4400';g.fillRect(30,0,20,1);
    g.clearRect(56,0,5,2);
    return {data:c.toBuffer('image/png').toString('base64')};
  }
}};
const capture = runInNewContext(slice('const MAXH =','/* ---------- permission log')+slice('const b64blob =','/* ---------- one element')+'\nnativeCapture',{
  setTimeout:fn=>queueMicrotask(fn), sleep:async()=>{}, chrome, logUse(){}, captureJobs, Blob, fetch, streamRadius, captureStrips,
  createImageBitmap: async b=>{ const image=await decode(b); image.close=()=>held--;held++;return image; },
  readText: async()=>[{s:'Safe text'}],
});
const n=await capture(tab,{full:true,vh:950,text:{}});
assert.equal(n.w,width);assert.equal(n.h,height);
assert.equal(n.text[0].s,'Safe text');
assert.equal(n.bmp,undefined);assert.equal(n.stream.blob,n.blob);
assert.equal(detached,1);assert.equal(held,0);assert.equal(y,height);
assert(tiles>1);
assert(canvasRequests.every(([w,h])=>w*h <=1048576), JSON.stringify(canvasRequests));
const top = await decode(n.stream.cardThumb);
assert.equal(top.width,352);assert.equal(top.height,224);assert(at(top,0,0)[3]<64); // Downsampled 2.93 px corner carries partial antialiasing.
const thumb=await decode(n.stream.thumb);
assert.equal(thumb.width,Math.min(320,width));
const step=Math.floor(Math.min(4096,4194304/width));
for (const [raw,blob] of [[true,n.blob],[false,n.stream.png]]) {
  const img=await decode(blob);
  assert.equal(img.width,width);assert.equal(img.height,height);
  for (let i=0;i<height;i+=step) {
    assert.deepEqual(at(img,32,i),edge,'row '+i);
    assert.equal(at(img,57,i)[3],0);
    if (i) assert.deepEqual(at(img,32,i-1),original);
    assert.deepEqual(at(img,32,i+2),original);
  }
  assert.deepEqual(at(img,width>>1,height-1),original);
  for(const [x,y] of [[0,0],[width-1,0],[0,height-1],[width-1,height-1]]) assert.equal(at(img,x,y)[3],raw?255:0);
}
// Fractional page scale and last fragment. Uniform source means missing lines
// appear as reduced alpha. Ensure both original and custom styles avoid a second encoder.
for (const radius of [0,null]) {
  const scale=1.25,cssHeight=8541,height=Math.round(cssHeight*scale);
  const result=await captureStrips({width:40,height,cssHeight,scale,radius,read:async(y,h)=>{
    const c=createCanvas(40,Math.round(h*scale));
    const g=c.getContext('2d');g.fillStyle='#223344';g.fillRect(0,0,c.width,c.height);
    return c;
  }});
  assert.equal(result.png,radius===0 ? result.blob:null);
  const img=await decode(result.blob);
  const ctx=createCanvas(1,height).getContext('2d');ctx.drawImage(img,0,0);
  const rows=ctx.getImageData(0,0,1,height).data;
  for(let y=0;y<height;y++) assert.equal(rows[4*y+3],255,'fractional capture seam at '+y);
}
const incomplete=pngWriter(1,2);
await incomplete.write(Uint8Array.of(0,0,0,0,0));
await assert.rejects(()=>incomplete.finish(),/Missing PNG rows/);
await incomplete.abort(Error('Stopped'));
await assert.rejects(()=>captureStrips({width:10,height:9000,cssHeight:9000,scale:1,radius:4,
  read:async y=>{if(y) throw Error('Browser disconnected');return createCanvas(10,4096);}}),/Browser disconnected/);
// Serialize each isolated-world function independently, as the browser does.
const assembled = [], win={};
let interrupt=false, count=0;
const run=async(tabId,fn,args)=>{
  if(fn.name==='attnCard') {
    const [o]=args;
    if(!o.multipart) assembled.push(Buffer.from(o.b64,'base64'));
    else {
      const state=win.__attnParts;
      assert.equal(state.size,o.multipart);
      clearTimeout(state.timer); delete win.__attnParts;
      assembled.push(Buffer.from(await new Blob(state.parts).arrayBuffer()));
    }
    return 'copied';
  }
  count++;
  if(interrupt && args[1]>0) throw Error('Navigation');
  return runInNewContext('('+fn+')',{window:win,Uint8Array,Blob,atob,setTimeout,clearTimeout})(...args);
};
const deliver=runInNewContext(slice('const b64 = async','// When a page can\'t show the card')+'\ndeliverCard',{run,btoa,attnCard:function attnCard(){}});
for(const len of [13,7*1024*1024+7]) {
  const b=Buffer.alloc(len,0xa6);b[len-1]=43;
  assert.equal(await deliver(tab.id,new Blob([b]),{id:'x'}),'copied');
  assert(b.equals(assembled.pop()));
}
assert.equal(count,3);
interrupt=true;
await assert.rejects(()=>deliver(tab.id,new Blob([Buffer.alloc(4*1024*1024)]),{id:'y'}),/Navigation/);
assert.equal(win.__attnParts,undefined);
console.log('PASS native capture '+width+' × '+height+', '+tiles+' tiles, original and rounded PNGs, fractional scale, thumbnails, cleanup, multipart transport');
// A refresh must not expose an intermediate, unmasked capture, or lose project settings.
const {needsMask,safeLines} = await import('../extension/library-privacy.js');
const {expandAssets} = await import('../extension/project-data.js');
const records = new Map([['item',{id:'item', live:{mode:'full',url:'https://example.test/'},privacyApplied:true,
  src:new Blob(['before']), thumb:new Blob(['sensitive']),w:200,h:100,dpr:1,settings:{radius:12},
  annotations:[{t:'blur',x1:1,y1:1,x2:40,y2:40}]}]]);
const db={
  get:async id=>structuredClone(records.get(id)),put:async f=>{assert.equal(f.id,'item');records.set(f.id,f);},
  del:async id=>records.delete(id),summaries:async()=>[{id:'board',links:['item']}]
};
const page = {url:'https://example.test/',id:1,windowId:1,status:'complete'};
let recaptureWidth=200;
const refresh=runInNewContext(slice('const settle = async tabId','/* ---------- the same page')+'\nrefreshShot',{
  DB:db, chrome:{tabs:{query:async()=>[page],get:async()=>page,update:async()=>{}},windows:{update:async()=>{}}},
  sleep:async()=>{},hideCards(){},run:async()=>{}, captureJobs, safeLines, needsMask,
  withPrivacy:async(tab,fn,required)=>{assert.equal(required,true);return fn();},
  capFull:async tab=>{
    const job=captureJobs.get(tab);assert(job.refresh);
    job.frame={src:new Blob(['after']),w:recaptureWidth,h:100,dpr:1,text:[
      {x:5,y:5,w:10,h:20,s:'hidden'},{x:55,y:5,w:10,h:20,s:'allowed'}]};
    records.get('item').settings.radius=14;
  }
});
assert((await refresh('item')).ok);
const record=records.get('item');
assert.equal(record.settings.radius,14); assert.equal(record.annotations.length,1); assert.equal(record.text.length,1);
assert.equal(record.text[0].s,'allowed');assert.equal(record.versions[0].thumb,null);
recaptureWidth=220;
await assert.rejects(()=>refresh('item'),/changed size/);
assert.equal(records.get('item').w,200);
let ids=['board'];
const act=runInNewContext(slice('async function cardAct(', '/* ---------- recording state')+'\ncardAct',{
  DB:db,projectLock:fn=>fn(),getProjectIds:async()=>new Set(ids),ensureSafeIndex:async()=>{},expandAssets
});
const del=()=>act({act:'delete',id:'item'},{});
assert.equal(await del(),'protected');assert(records.has('item'));
ids=['item'];assert.equal(await del(),'protected');assert(records.has('item'));
ids=[];assert.equal(await del(),'deleted');assert(!records.has('item'));
console.log('PASS refreshed capture preserves style and privacy, refuses shifted masks and protects linked assets');
