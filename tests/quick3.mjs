// Exercise the serialized Quick Edit function in isolation using native canvas pixels.
// Standalone test, Node 22+ and @napi-rs/canvas. No extension or clipboard data is accessed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { quickEdit } from '../extension/capture-quick.js';
const { createCanvas, loadImage } = createRequire(import.meta.url)('@napi-rs/canvas');
const src = createCanvas(320, 180), ctx = src.getContext('2d');
ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 320, 180);
ctx.fillStyle = '#000'; ctx.fillRect(80, 20, 15, 20);
const original = await src.convertToBlob({ type: 'image/png' });
const root = {adoptedStyleSheets:[]};
const buttons = {};
let canvas, closed = 0, clipboard = null, label;
class Element {
  style = {}; children = []; classList = { add: () => {} };
  clientWidth = 350; clientHeight = 210; scrollTop = 0;
  setAttribute(k, v) { this[k] = v; if (k === 'aria-label') buttons[v] = this; }
  append(...nodes) { this.children.push(...nodes); }
  getRootNode() { return root; }
  matches() { return false; }
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose(); }
  remove() {}
}
const card = { id:'test', line:{pause(){}}, resume(){}, blob:original, touch(){}, copied(){}, say(a,b,c){label=c;} };
const S = {cards:[card], stack:new Element(), host:{isConnected:true}};
const globals = {
  window: { __attnStack:S }, devicePixelRatio:1, OffscreenCanvas:function(w,h){return createCanvas(w,h);},
  document:{
    createElementNS: () => new Element(),
    createElement: tag => {
      if (tag !== 'canvas') return new Element();
      canvas = createCanvas(1, 1);
      Object.assign(canvas, {style:{}, setPointerCapture(){}, setAttribute(){}});
      return canvas;
    }
  },
  CSSStyleSheet:class{replaceSync(){}}, ResizeObserver:class{observe(){} disconnect(){}},
  createImageBitmap:async source=>Object.assign(await loadImage(Buffer.from(await source.arrayBuffer())), {close(){closed++;}}),
  requestAnimationFrame:f=>setImmediate(f), cancelAnimationFrame:clearImmediate,
  ClipboardItem:class { constructor(data){this.data=data;} }
};
Object.assign(globalThis, globals);
Object.defineProperty(navigator, 'clipboard', {value:{write: async ([item])=>{clipboard = await item.data['image/png'];}}});
async function begin() {
  assert.equal(await quickEdit(card.id), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(canvas.width, 320); assert.equal(canvas.height, 180);
}
async function copy() {
  await buttons['Copy image'].onclick();
  assert.equal(label, 'Edit copied'); assert.equal(S.editing, null); assert.equal(root.adoptedStyleSheets.length, 0);
  const img = await loadImage(Buffer.from(await clipboard.arrayBuffer())), c = createCanvas(img.width, img.height);
  const g = c.getContext('2d'); g.drawImage(img,0,0);
  return {w:img.width, h:img.height, rgba:(x,y)=>[...g.getImageData(x,y,1,1).data]};
}
function drag(name,x,y,u,v) {
  buttons[name].onclick();
  const ev = (clientX, clientY) => ({pointerId:1, button:0, clientX, clientY});
  canvas.onpointerdown(ev(x,y));canvas.onpointermove(ev((u+x)/2,(v+y)/2));canvas.onpointerup(ev(u,v));
}
await begin();
drag('Arrow',10,20,70,20);
drag('Draw',10,60,50,60);
drag('Blur',75,15,102,47);
drag('Highlight',120,20,160,45);
drag('Crop',5,5,205,105);
buttons.Undo.onclick(); buttons.Redo.onclick();
const a = await copy();
assert.equal(a.w,200); assert.equal(a.h,100);
assert.deepEqual(a.rgba(30,15),[244,67,82,255]);
assert.deepEqual(a.rgba(20,55),[244,67,82,255]);
assert(a.rgba(80,25)[0]>0 && a.rgba(80,25)[0]<255);
assert(a.rgba(130,25)[2]<220);
assert.equal(card.blob,original);
await begin();drag('Crop',0,0,70,45);buttons.Undo.onclick();await copy();
assert.equal(clipboard,original);assert.equal(closed,2);
console.log('Quick Edit passed. Arrow, pen, blur, highlight, crop, undo, redo, edited clipboard PNG, original retained and modal cleanup.');
