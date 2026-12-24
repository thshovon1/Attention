// Node-only tests for the data paths behind Studio 3. No browser or production data required.
import { strict as assert } from 'node:assert';
import { imagePool } from '../extension/studio-cache.js';
import { bounds, arrange, snap } from '../extension/studio-board-geometry.js';
import { distances, paintDistances } from '../extension/studio-guides.js';
import { findChanges } from '../extension/diff.js';
import { LOOK } from '../extension/look.js';

const box = () => ({w:160,h:90});
const items = [box(),box(),box(),box()];
arrange(items,'grid',10);
assert.deepEqual(items.map(p => [p.x,p.y]),[[0,0],[170,0],[0,100],[170,100]]);
assert.deepEqual(bounds(items,5),{x:-5,y:-5,w:340,h:200,scale:1,width:340,height:200});
assert.equal(snap(items,items[0],168,'x',5),170);
assert.equal(snap(items,items[0],168,'x',0),168);
arrange(items,'column',10);
assert.equal(items[3].y,300);
const page = bounds([{x:-10,y:-30,w:44000,h:25000}]);
assert.ok(page.width <= 16000 && page.width * page.height <= 40010000 && page.scale < 1);
// 4.0 read its loop variable before it had a value here, so dragging a mark stopped the drawing half way in every frame.
{ const said = [], calls = []; const ctx = new Proxy({ measureText: t => ({ width: t.length * 6 }), fillText: t => said.push(t) }, { get: (o, k) => o[k] ?? ((...a) => calls.push(k)), set: () => true });
  paintDistances(ctx, { _cb: [50, 50, 100, 90] }, [{ _cb: [160, 55, 200, 80] }], { ix: 0, iy: 0, iw: 400, ih: 300, k: 1 }, 1, 'blue', 'white'); assert.deepEqual(said.sort(), ['210', '50', '50', '60']); assert.equal(calls.filter(c => c === 'save').length, calls.filter(c => c === 'restore').length); }
const chart = distances([50,50,100,90],[[0,50,25,70],[0,55,42,68],[50,15,100,35],[70,95,90,110],[190,54,199,84]]);
assert.deepEqual(chart.map(d => d.len),[8,90,15,5]);
const test = {w:1440,h:24000,settings:LOOK.norm({radius:12})};
assert.deepEqual(LOOK.exportSize(test),{w:1440,h:24000,s:1,scaled:false});
assert.equal(LOOK.exportSize(test,null,{scale:2}).h,48000);
assert.equal(LOOK.exportSize(test,null,{type:'image/jpeg'}).h,16000);

const S = {bmp:{}, bgi:{},cur:{id:'a'}};
const closes = [], opens = [];
globalThis.createImageBitmap = async k => {
  opens.push(k);
  return {width:10,height:10,close:()=>closes.push(k)};
};
const pool = imagePool(S,200), frame = id => ({id,src:id});
await pool.load(frame('a'));
await Promise.all([pool.load(frame('b')),pool.load(frame('b'))]);
assert.deepEqual(opens,['a','b']);
await pool.use(frame('c'),async () => {
  await pool.load(frame('d'));
  assert.ok(S.bmp.a && S.bmp.c && S.bmp.d);
});
assert.deepEqual(closes,['b','c']);
assert.deepEqual(Object.keys(S.bmp),['a','d']);

// Supply a stripe of flat colour to exercise the diff algorithm and cancellation.
globalThis.OffscreenCanvas = class {
  getContext() { return this; }
  clearRect() {}
  drawImage(src) { this.src = src; }
  getImageData(x,y,w,h) {
    const data = new Uint8Array(w*h*4);
    if (this.src.changed) for (let p=1; p<=9; p++) data[4*p]=255;
    return {data};
  }
};
const old = {width:128,height:64};
assert.deepEqual(await findChanges(old,{...old,changed:true}),{regions:[{x:0,y:0,w:16,h:16}],grown:false});
assert.equal((await findChanges(old,{...old,height:160})).grown,true);
assert.deepEqual(await findChanges(old,{...old,changed:true},{cancelled:()=>true}),{regions:[],grown:false});
console.log('PASS Studio 3 geometry, spacing, export dimensions, image budget, diff and cancellation');
