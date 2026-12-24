// Hardware-free integration checks for recorder state, incremental checkpoints and secondary streams.
// Run with node tests/recorder3.mjs. Browser capture is covered separately by tests/rec.mjs.
import assert from 'node:assert/strict';
import {CHUNKS, LIVE, RecStore} from '../extension/db.js';
let listener, failWrites = false;
const chunks = [], heartbeats = [], final = [], messages = [];
LIVE.put = async data => heartbeats.push(data);
LIVE.del = async () => {};
CHUNKS.put = async part => { if (failWrites) throw new Error('Disk is full'); chunks.push(part); };
RecStore.assemble = async (id, meta) => {final.push(meta); return id;};
globalThis.chrome = {runtime:{onMessage:{addListener(fn){listener=fn;}},sendMessage: async m=>messages.push(m)}};
globalThis.Worker = class {
  postMessage(ms) { this.ms = ms; }
  terminate() { this.stopped = true; }
};
class Track extends EventTarget {
  enabled = true;
  stats = { deliveredFrames:0, discardedFrames:0 };
  readyState = 'live';
  clone() { return new Track(); }
  stop() { this.readyState='ended'; }
  getSettings() { return {width:1920,height:1080,frameRate:60}; }
  async applyConstraints(c) { this.constraints=c; }
}
globalThis.MediaStream = class {
  constructor(tracks) { this.tracks = tracks; }
  getVideoTracks(){return this.tracks;}
  getAudioTracks(){return this.tracks;}
};
globalThis.MediaRecorder = class {
  static isTypeSupported(t){return t.startsWith('video/webm');}
  constructor(stream, opts) { this.stream=stream;this.mimeType=opts.mimeType;this.state='inactive'; }
  start() { this.state='recording'; }
  pause() { this.state='paused'; }
  resume() { this.state='recording'; }
  stop() {
    this.state='inactive';
    queueMicrotask(()=>{this.ondataavailable?.({data:new Blob(['chunk'])});this.onstop?.();});
  }
};
const {Engine} = await import('../extension/engine.js');
const source = new Track(), camera = new Track(), mic = new Track();
const done = Promise.withResolvers();
const id = await Engine.start({video:source,cam:new MediaStream([camera]),mic:new MediaStream([mic]),camera:{layout:'bubble',editable:true},
  bubble:{x:.2,y:.8,size:'l'}, quality:'auto',tabId:11, mode:'tab', onDone:(id,err)=>done.resolve([id,err])});
const s = Engine.session;
assert.equal(s.rec.stream.tracks[0],source);
assert.equal(s.camRec.stream.tracks[0],s.camTrack);
assert.notEqual(camera,s.camTrack);
assert.equal(Engine.live.editable,true);
assert.equal(s.tk.ms,1000);
const tick = async drop => {
  s.previous=performance.now()-1000;
  source.stats.deliveredFrames+=20;
  source.stats.discardedFrames+=drop;
  s.tk.onmessage({data:Date.now()});
  await s.writes;
};
const event = tabId => listener({type:'rec-ev',e:{k:'move',x:20,y:60,vw:100,vh:100}}, {tab:{id:tabId}});
event(11); event(12);
await tick(0);
assert.equal(chunks[0].r,id+'-ev');
assert.equal(chunks[0].events.length,1);
assert.deepEqual([chunks[0].events[0].x,chunks[0].events[0].y],[.2,.6]);
assert.equal(s.events.length,0);
await tick(5);await tick(5);
assert.equal(chunks.length,1);
assert.ok(s.health.adjusted);
assert.ok(s.health.fps >= 19 && s.health.fps <= 21);
for(let i=0;i<10;i++)await tick(0);
assert.equal(s.health.adjusted,false);
Engine.setMic(false); assert.equal(mic.enabled,false);
Engine.setCam(false); assert.equal(s.camTrack.enabled,false); assert.equal(camera.enabled,true);
Engine.setLayout('side'); assert.equal(Engine.live.layout,'bubble');
Engine.toggle(); assert.equal(s.camRec.state,'paused'); assert.equal(s.rec.state,'paused');
event(11);
Engine.toggle(); assert.equal(s.camRec.state,'recording');
Engine.setCam(true);
s.tx.push({t0:1,t1:2,text:'test'});
Engine.stop();
assert.deepEqual(await done.promise,[id,undefined]);
assert.equal(Engine.state,'idle');
assert.equal(s.tk.stopped,true);
assert.equal(s.camTrack.readyState,'ended');
assert.equal(final[0].camera.bubble.size,'l');
assert.equal(final[0].camera.editable,true);
assert.ok(chunks.some(c=>c.r===id+'-cam' && c.b.size));
assert.ok(chunks.some(c=>c.r===id && c.b.size));
assert.ok(heartbeats.every(h=>!h.events && !h.transcript));
assert.equal(chunks.filter(c=>c.r===id+'-ev').length,2);
assert.deepEqual(chunks.filter(c=>c.r===id+'-ev')[1].events.map(e=>e.layout),['none','bubble']);
assert.equal(chunks.filter(c=>c.r===id+'-ev')[1].transcript[0].text,'test');
assert.ok(messages.some(m=>m.type==='rec-tick'&&m.health.adjusted));
for(const [x,y] of [[0,0],[1,1],[.5,.5]]) {
  const [l,t,w,h]=Engine.boxes('bubble',500,1000,.5,{x,y,size:'l'}).cam;
  assert.ok(l>=0&&t>=0&&w+l<=500&&t+h<=1000);
}
const abnormal=Promise.withResolvers();
await Engine.start({video:new Track(),fps:60,quality:'auto',onDone:(_,err)=>abnormal.resolve(err)});
const u=Engine.session;
assert.equal(u.adaptive,false);
assert.equal(u.fps,60);
failWrites=true;
u.rec.ondataavailable({data:new Blob(['data'])});
assert.match((await abnormal.promise).message,/Disk is full/);
assert.equal(Engine.state,'idle');
console.log('PASS recorder lifecycle, editable camera, incremental event batches, automatic pacing, failure handling');
