// Node 22+. Runtime-only tests for time stretching, ordered queue handoff, errors and
// cancellation. The downloads and DOM surfaces are fakes. BroadcastChannel, Blob,
// exports, state cloning, the audio engine and subtitle generation are the actual code.
import assert from 'node:assert/strict';
import { editedAudio, stretchBlocks } from '../extension/export-audio.js';
import { setTimeout as sleep } from 'node:timers/promises';
const sr = 48000;
const tone = (n, offset = 0) => Float32Array.from({length:n}, (_,i) => Math.sin((i + offset) * Math.PI / 60));
for (const rate of [.5, 1.25, 1.75, 3]) {
  const samples = sr * 5 + 251, length = Math.round(samples / rate);
  let produced = 0, maxBlock = 0, zeros = 0, last = 0;
  async function* blocks() {
    for (let i = 0; i < samples; i += 731) {
      const s = tone(Math.min(731, samples-i), i); yield [s,s];
    }
  }
  for await (const [a,b] of stretchBlocks(blocks(),rate,sr,2,length)) {
    assert.deepEqual(a,b);
    for (const x of a) {
      assert.ok(Number.isFinite(x)); if (x > 0 && last <= 0) zeros++; last = x;
    }
    produced += a.length; maxBlock = Math.max(maxBlock,a.length);
  }
  assert.equal(produced,length); assert.ok(maxBlock <= 16384);
  assert.ok(Math.abs(zeros * sr / length - 400) < 6, 'pitch preserved at ' + rate);
}
globalThis.AudioBuffer = class {
  constructor({length,numberOfChannels}) {
    this.length=length; this.numberOfChannels=numberOfChannels;
    this.ch=Array.from({length:numberOfChannels},()=>new Float32Array(length));
  }
  getChannelData(i) { return this.ch[i]; }
  copyToChannel(data,i) { this.ch[i].set(data); }
};
const E={S:{segs:[{s:0,e:1,rate:1,vol:.5},{card:{},dur:.25},{s:0,e:1,rate:2}]},segLen:g=>g.dur??(g.e-g.s)/g.rate};
const sink = { async *buffers() {
  const b = new AudioBuffer({length:12000,numberOfChannels:1});
  b.ch[0].fill(1);
  yield {timestamp:.25,buffer:b}; yield {timestamp:.75,buffer:b};
} };
const out = [];
for await (const b of editedAudio(E,sink,sr,2)) out.push(...b.ch[1]);
assert.equal(out.length,sr * 1.75); assert.deepEqual([0,12500,25000,38000,50000].map(i=>out[i]),[0,.5,0,.5,0]);
console.log('PASS 4 playback rates, pitch, sample count, gaps, levels, silence and block size');

class El {
  constructor() {this.dataset={}; this.style={setProperty(){}}; this.classList={add(){}};this.children=[];}
  append(...kids) { for(const child of kids) { const el=typeof child==='string'?{textContent:child}:child; el.parent=this;this.children.push(el); } }
  remove() { if (this.parent) this.parent.children=this.parent.children.filter(k=>k!==this);this.parent=null; }
  replaceChildren(...kids) { this.children=[]; this.append(...kids); }
  get lastChild(){return this.children.at(-1);}
  get isConnected(){return !!this.parent;}
  matches(){return false;}
  hidePopover(){} showPopover(){} setAttribute(k,v){this[k]=v;}
  removeAttribute(){} load(){}
}
const downloads=[], nodes=new Map(), listener={addListener(){},removeListener(){}};
const body = new El();
const page={body,documentElement:new El(),fonts:{load:async()=>{}},
  querySelector(k){if(!nodes.has(k))nodes.set(k,new El());return nodes.get(k);},
  createElement:()=>new El(),createElementNS:()=>new El()};
const closes=[];
Object.assign(globalThis,{document:page, window:{close:()=>closes.push(1)},location:{},addEventListener(){},removeEventListener(){},dispatchEvent(){},matchMedia:()=>({matches:false}),
  MutationObserver:class{observe(){} disconnect(){}}, OffscreenCanvas:class extends El{constructor(w,h){super();this.width=w;this.height=h;}},
  chrome:{
    runtime:{getURL:url=>'chrome-extension://test/'+url},storage:{local:{get:async()=>({})},onChanged:listener},
    downloads:{onChanged:listener,search:async()=>[{state:'complete'}], async download({url,filename}){
      const s=await (await fetch(url)).text(); downloads.push([filename,s]);return downloads.length;
    }},
    tabs:{onRemoved:listener, update:async()=>{},remove:async()=>{},create:async({url,active})=>{
      assert.equal(active,false);location.search=new URL(url).search;
      const r={ S:{ver:0},vid:new El(),docName:()=>page.querySelector('#name').value,resetGuideSource(){}, prepEvents(){},
        capList(){return this.S.tr.map(x=>({text:x.text,at:[[0,2]]}));} };
      runQueue(r); return {id:3};
    }}
  }});
const {enqueue,runQueue}=await import('../extension/export-queue.js');
const original={S:{rec:{blob:new Blob(['test'])},vw:100,vh:90,view:'o',fps:30,t:0,dur:2,busy:false},docName:()=>'Example'};
const snapshot={tr:[{text:'First'}]};
const first=enqueue(original,'captions',{sub:'srt'},snapshot);
snapshot.tr[0].text='Second';
const none=enqueue(original,'captions',{sub:'srt'},{tr:[]});
const second=enqueue(original,'captions',{sub:'vtt'},snapshot);
snapshot.tr[0].text='Third';
assert.equal(original.S.busy,false);
const results=await Promise.allSettled([first,none,second]);
assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected','fulfilled']);
assert.equal(downloads.length,2);assert.match(downloads[0][1],/First/);assert.match(downloads[1][1],/Second/);assert.equal(original.lastExport.kind,'captions');
await sleep(40);
assert.equal(closes.length,1);
const cancelled=enqueue(original,'captions',{sub:'srt'},snapshot);
page.querySelector('#hud').children[0].children[3].onclick();
await cancelled; await sleep(40);
assert.equal(downloads.length,2);
assert.equal(closes.length,2);
console.log('PASS ordered exports, snapshot isolation, nonblocking editor, job failure recovery, cancellation and cleanup');

// Exercise both decoding clocks including a backward jump, held frames and a title card.
const {exportAs}=await import('../extension/vexport.js');
const seen=[], encoded=[], closed=new Set();
const track=name=>({name});
const M={
  BlobSource:class{}, Input:class{async getPrimaryVideoTrack(){return track('cam');} dispose(){}},
  VideoSampleSink:class{
    constructor(t){this.t=t;}
    async *samples(){
      for(const timestamp of this.t.name==='cam'?[0,.1,.2,.3]:[0,.3]){
        const x={name:this.t.name,timestamp};
        yield {timestamp,toCanvasImageSource(){assert.ok(!closed.has(x));return x;},close(){closed.add(x);}};
      }
    }
  },
  getFirstEncodableVideoCodec:async()=> 'avc', BufferTarget:class{buffer=new Uint8Array(1);},
  Mp4OutputFormat:class{}, Output:class{addVideoTrack(){} async start(){} async finalize(){}},
  CanvasSource:class{async add(start,dur){encoded.push([start,dur]);}}
};
const F={
  S:{fps:24,camera:{show:true},rec:{camBlob:new Blob(['cam'])}},
  docName:()=> 'Demo',loadMB:async()=>M, openInput:()=>({getPrimaryAudioTrack:async()=>null,getPrimaryVideoTrack:async()=>track('screen')}),
  layout:()=>({W:640,H:360}),total:()=>.5, HOLD_MAX:1, progress(){},
  frameKey(t,src){return 'source:'+src;}, locate:t=>t<.3?{src:t}:t<.4?{card:true,src:null}:{src:t-.4},
  drawFrame(cv,t,size,ui,al,screen,src,view,cam){if(src!==null||t>0)seen.push([screen?.timestamp,cam?.timestamp]);}
};
const result=await exportAs(F,'mp4',{size:640});
assert.deepEqual(seen,[[0,0],[0,.1],[0,.2],[undefined,undefined],[0,0]]);
assert.equal(result.stats.frames,12);
assert.equal(result.stats.drawn,5);
assert.ok(Math.abs(encoded.reduce((s,[a,d])=>s+d,0)-.5)<1e-6);
assert.equal(closed.size,10);
console.log('PASS dual camera decoder clocks, merged frames, backward cut, title card and sample release');
