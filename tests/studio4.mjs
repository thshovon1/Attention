// Studio 4 rendering and state regression suite. Node 22.13+, @napi-rs/canvas.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {LOOK} from '../extension/look.js';
import {swatch,suggestions,historyWindow,matchesHistory,formatSpecs,outputFormats,layoutFormat,outputView,groupMembers,blocks,makeGroup,splitGroup,moveLayer} from '../extension/studio-model.js';
const {createCanvas}=createRequire(import.meta.url)('@napi-rs/canvas');
globalThis.OffscreenCanvas=function(w,h){return createCanvas(w,h)};
const canvas=createCanvas(640,360),g=canvas.getContext('2d');
g.fillStyle='#fafafa';g.fillRect(0,0,640,360);
g.fillStyle='#128ffe';g.fillRect(20,30,200,100);
const palette=swatch(g.getImageData(0,0,640,360).data);
assert.deepEqual(palette,{rgb:[18,143,254],dark:false});
assert.deepEqual(swatch([0,0,0,0]),{rgb:[96,119,146],dark:false});
const original=LOOK.norm({crop:{x:5,y:5,w:600,h:320},brand:{text:'Test'}});
const choices=suggestions(original,canvas,palette);
assert.deepEqual(choices.map(s=>s.name),['Tint','Frame','Nocturne']);
assert.equal(choices[1].settings.mockup,'browser-light');
assert.equal(suggestions(LOOK.DEF(),{width:480,height:950},{...palette,dark:true})[1].settings.mockup,'phone');
const marks=[{id:'a',t:'rect',x1:40,y1:70,x2:190,y2:110,color:'#990022',w:5,shadow:true},
  {id:'b',t:'pixelate',x1:145,y1:70,x2:250,y2:95,w:5}];
const formats=outputFormats({Custom:{w:1267,h:378,x:70,z:130}});
assert.equal(formats.length,6);
assert.equal(outputFormats({Custom:{w:-1,h:1e9,x:-2,z:-10}}).at(-1).h,8192);
for(const [i,c] of choices.entries()){
  const f={settings:c.settings,annotations:structuredClone(marks)};
  assert.deepEqual(f.settings.crop,original.crop);
  assert.deepEqual(f.settings.brand,original.brand);
  const target=createCanvas(1,1), base=createCanvas(1,1), preview=createCanvas(1,1);
  const view={w:502,h:370,s:.85,ox:5,oy:-20};
  const L=LOOK.render(f,base,canvas,null,{view,skipMarks:true});
  preview.width=view.w; preview.height=view.h;
  const ctx=preview.getContext('2d');
  ctx.drawImage(base,0,0); LOOK.renderMarks(ctx,f,L,canvas);
  LOOK.render(f,target,canvas,null,{view});
  assert.ok(preview.toBuffer('image/png').equals(target.toBuffer('image/png')),'Cached and exported pixels differ for '+c.name);
  for(const format of formats){
    const size=settings=>LOOK.size({...f,settings},canvas);
    const settings=layoutFormat(c.settings,format,size), dimensions=size(settings);
    const v=outputView(dimensions,format,i===0?Infinity:480);
    LOOK.render({...f,settings},target,canvas,null,{view:v});
    if(i===0) assert.deepEqual([target.width,target.height],[format.w,format.h]);
    else assert.equal(Math.max(target.width,target.height),480);
    assert(v.ox<=.501&&v.oy<=.501);
    assert(Math.abs(v.w/v.h-format.w/format.h)<.02);
  }
}
assert.deepEqual(original.pad,[0,0,0,0]);
assert.equal(formatSpecs[0][0],'16:9');
const snapshot=JSON.stringify({s:original,a:marks});
const history=Array.from({length:80},(_,id)=>JSON.stringify({s:original,a:marks,id}));
const window=historyWindow(history,58,700);
assert.equal(window.hist.length,32);assert.equal(window.hist[window.hi],history[58]);
assert(matchesHistory(window,history[58],700));
assert(!matchesHistory(window,history[58],701));
assert(!matchesHistory(window,snapshot,700));
assert(!matchesHistory({hist:['!'],hi:0,updated:700},'!',700));
assert.equal(historyWindow([snapshot],0,700,1),null);
const ordered=['a','b','c','d','e'].map(id=>({id}));
const list=makeGroup(ordered,new Set(['a','c']),'set','Pair');
assert.deepEqual(list.map(x=>x.id),['b','a','c','d','e']);
assert.equal(blocks(list).length,4);
const [b,a,c,d]=list;
assert.deepEqual(groupMembers(list,a),[a,c]);
assert.deepEqual(moveLayer(list,a,d,true).map(x=>x.id),['b','d','a','c','e']);
assert.deepEqual(moveLayer(list,c,a,false).map(x=>x.id),['b','c','a','d','e']);
assert.deepEqual(moveLayer(list,b,c,true).map(x=>x.id),['a','c','b','d','e']);
splitGroup([a,c]);assert.equal(blocks(list).length,5);
console.log('PASS Studio 4 palette, smart styles, cached annotation pixel parity, six exact output sizes, persisted history and groups');
