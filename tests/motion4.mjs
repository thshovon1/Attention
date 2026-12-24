// Node regression suite. Uses the real editor renderer on native canvas with
// inert page controls. No webcam, browser permissions, source files or network.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {sharedTargets,timelineTargets,formats,aspect,cropLayout,validView,FocusPath,framingKey,cropWindow,
  cameraAt,setPose,issues,peakVolume,captionWord} from '../extension/editor-formats.js';
import {cameraDefaults} from '../extension/editor-motion.js';
const {createCanvas,Path2D} = createRequire(import.meta.url)('@napi-rs/canvas');
const configs={custom:{width:5,height:3}};
assert.equal(validView('nope'),'o');
assert.equal(cropLayout('o',configs,1920),null);
assert.equal(aspect('custom',{custom:{width:300,height:1}}),5);
for(const [view] of formats) {
  const r=aspect(view,configs);
  const L=cropLayout(view,configs,1920);
  assert(L.W%2===0 && L.H%2===0 && Math.max(L.W,L.H)===1920);
  assert(Math.abs(L.W/L.H-r)<.003);
  for(const z of [1,2,3]) for(const p of [[0,0],[1,.2],[1.2,-.7]]) {
    const q=cropWindow(r*9/16,z,{zoom:155,x:30,y:-4},p);
    assert(q.x>=0 && q.y>=0 && q.x+q.w<=1.00001 && q.y+q.h<=1.00001);
    assert(Math.abs(q.w/q.h*16/9-r)<1e-5);
  }
}
let work=0;
const sample=t=>{work++;return {x:.6*Math.sin(t)+.5,y:.4*Math.cos(t)+.5,z:t%10>5?1.4:1};};
const path=new FocusPath(1800,9/16,sample);
path.point(0); assert.equal(work,2);
const previous=path.point(80.45);
assert(work<2420);
const end=path.point(1799.99);
assert.deepEqual(path.point(80.45),previous);
assert.deepEqual(new FocusPath(1800,9/16,sample).point(1799.99),end);
assert.equal(path.parts.length,53);
work=0;
const shared=sharedTargets(sample);
const a=new FocusPath(1800,9/16,shared), b=new FocusPath(1800,1,shared);
a.point(800);const ticks=work;
b.point(799);assert.equal(work,ticks);
b.point(801);assert.equal(work,ticks+30);
const timed=timelineTargets([{s:4,e:8,rate:2},{card:{},dur:2},{s:0,e:3,rate:1}],
  [{t0:1,t1:3},{t0:2,t1:6},{t0:7,t1:15}]);
assert.deepEqual([1,2,3,4,5,7,1,6].map(t=>timed(t).src),[6,null,null,0,1,3,6,2]);
assert.deepEqual(timed(6).zooms.map(z=>z.t0),[2,7]);
const state={vw:1920,vh:1080,rec:{id:'example'},fx:{ease:'soft',smooth:60},segs:[{s:0,e:20,rate:1}],zooms:[]};
const original=framingKey(state);
state.segs[0].vol=.8; state.texts=[{text:'A new caption'}]; state.fx.pointer='dot';
assert.equal(framingKey(state),original);
state.segs[0].rate=2;
assert.notEqual(framingKey(state),original);
const camera=cameraDefaults({camBlob:new Blob(['sample'])});
camera.transition=1;
setPose(camera,2,{x:.85,y:.75,size:30},30);
setPose(camera,1,{x:.25,y:.25,size:20},30);
setPose(camera,2.001,{x:.75,y:.75,size:30},30);
assert.equal(camera.points.length,2);
assert.equal(cameraAt(camera,1.5).x,.5);
assert.equal(cameraAt(camera,1.5).size,25);
assert.equal(cameraAt(camera,5).size,30);
const cls=issues([{name:'Caption',x:12,y:15,w:45,h:10},{name:'Camera',x:20,y:10,w:70,h:40}],100,100);
assert.deepEqual(cls,['Camera overlaps caption']);
const phrase={text:'Hello again',t0:2,t1:6};
assert.equal(captionWord(phrase,4.5),1);
phrase.words=[{text:'Hello',t0:2,t1:3},{text:'again',t0:3,t1:6}];
assert.equal(captionWord(phrase,3.5),1);
const st={hz:1,peak:[0,.5,.9,.05]};
assert.equal(peakVolume(st,{s:0,e:1}),null);
assert.equal(peakVolume(st,{s:3,e:4}),2);
assert.equal(peakVolume(st,{s:1,e:2}),1.78);

// Import the editor with no recording selected, then supply a synthetic clip.
class El {
  constructor() {
    this.children=[];this.style={setProperty(){},removeProperty(){}};this.dataset={};this.classList={add(){},remove(){},toggle(){},contains(){return false;}};
    this.clientHeight=320;this.clientWidth=640;this.value='';this.scrollTop=0;
  }
  addEventListener(){} after(){} removeAttribute(){} remove(){} load(){}
  querySelectorAll(){return [];} querySelector(k){return get(k);}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(k,v){this[k]=v;}
  get lastChild(){return this.children.at(-1);}
  getBoundingClientRect(){return {width:640,height:360,left:0,top:0};}
}
const nodes=new Map();
function get(k) { if(!nodes.has(k))nodes.set(k,new El()); return nodes.get(k); }
get('#time').append(new El(),new El());
Object.assign(globalThis,{
  Path2D,window:{requestIdleCallback(){}},location:{search:'',hash:''},Audio:El,OffscreenCanvas:function(w,h){return createCanvas(w,h);},
  localStorage:{getItem(){return null;},setItem(){},removeItem(){}},MutationObserver:class{observe(){}},ResizeObserver:class{observe(){}},
  getComputedStyle(){return {color:'#8cf'};},addEventListener(){},removeEventListener(){},dispatchEvent(){},
  requestAnimationFrame(){return 1;},cancelAnimationFrame(){},matchMedia:()=>({matches:false}),
  chrome:{storage:{onChanged:{addListener(){}},local:{get:async()=>({}),set:async()=>{}}}},
  document:{body:new El(),head:new El(),documentElement:new El(),addEventListener(){},querySelector:get,querySelectorAll:()=>[],createElementNS:()=>new El(),
    createElement(tag){return tag==='canvas'?Object.assign(createCanvas(1,1),{setAttribute(){},append(){},style:{}}):new El();}}
});
await import('../extension/editor.js');
const E=window.ATTN,S=E.S;
Object.assign(S,{rec:{id:'preview',events:[]},dur:10,vw:1280,vh:720,fps:30,segs:[{s:0,e:10,rate:1}],camera,
  formats:configs,tr:[{text:'Hello world',t0:0,t1:4}],cap:{burn:true,style:'words',size:'m',pos:'bottom',bg:'dark'}});
E.prepEvents(S.rec);
const screen=createCanvas(1280,720),cam=createCanvas(80,80);
screen.getContext('2d').fillStyle='#048088';screen.getContext('2d').fillRect(0,0,1280,720);
cam.getContext('2d').fillStyle='#11ee00';cam.getContext('2d').fillRect(0,0,80,80);
for(const [view] of [['o'],...formats]){
  E.setView(view);
  const c=createCanvas(1,1);
  E.drawFrame(c,1.5,640,false,16,screen,1.5,view,cam);
  assert.equal(c.width,E.layout(640,16,view).W);
  assert.equal(c.height,E.layout(640,16,view).H);
  assert.equal(c._L.boxes.length,2);
  assert.equal(c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data[1],238);
  assert.notEqual(E.frameKey(1.5,0,view),E.frameKey(1.6,0,view),'camera animation '+view);
  assert.notEqual(E.frameKey(1.99,0,view),E.frameKey(2.01,0,view),'caption changes '+view);
}
S.camera=null;
assert.notEqual(E.frameKey(1.9,0),E.frameKey(2.1,0));
S.cap.burn=false;
assert.equal(E.frameKey(1.9,0),E.frameKey(2.1,0));
S.camera=camera;
for(const tab of ['clip','camera','formats','captions','look','audio','text','marks','fx','zoom']) {
  S.tab=tab;
  E.renderAll();
  assert(get('#panel').children.length>0);
}
S.segs=[{card:{text:'An intro',motion:'rise',bg:'solid'},dur:3,s:0,e:0,rate:1},...S.segs];
S.tab='clip';E.renderAll();
assert.notEqual(E.frameKey(.1,0),E.frameKey(.2,0));
E.drawFrame(createCanvas(1,1),.2,640,false,16,null,null,'v');
E.resetGuideSource();
console.log('PASS format previews, rendering, frame keys, 30-minute focus cache, camera motion, active words, audio peak and inspectors');
