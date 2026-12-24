// Run in Node 22+. The synthetic corpus and cards carry no personal content.
import assert from 'node:assert/strict';
import { buildIndex } from '../extension/library-index.js';
import { searchClient, matchesTerms } from '../extension/library-query.js';
import { safeLines, needsMask, lineMatches } from '../extension/library-privacy.js';
import { layoutRows, windowAt, neighbor } from '../extension/library-window.js';
import { DB } from '../extension/db.js';

const f={id:'x',thumb:new Blob(['original']),text:[
  {s:'Red apple',x:20,y:30,w:60,h:14},
  {s:'Long invoice',x:20,y:2000,w:100,h:12},
  {s:'Hidden bank code',x:45,y:2010,w:100,h:15},
  {s:'Unpositioned',x:0,y:0,w:0,h:0},
  {s:'Outside',x:90,y:4500,w:80,h:40}
]};
const visible=f.text.slice(0,2);
assert.equal(safeLines(f).length,5);
assert.equal(needsMask(f),false);
f.annotations=[{t:'blur',x1:150,y1:2040,x2:124,y2:2009}];
f.settings={crop:{x:15,y:25,w:400,h:2200}};
assert.equal(needsMask(f),true);
assert.equal(DB.summary(f).thumb,null);
assert.deepEqual(safeLines(f),visible);
const layout={W:1000,H:5000,k:2,ix:100,iy:150,cr:f.settings.crop};
assert.deepEqual(lineMatches(f,['invoice','red','bank'],layout),[
  {x:.11,y:.032,w:.12,h:.0056},
  {x:.11,y:.82,w:.2,h:.0048}
]);
f.annotations[0].t='pixelate';
assert.deepEqual(safeLines(f),visible);
f.annotations[0].hidden=true;
assert.equal(safeLines(f).length,3);
f.annotations[0]={t:'blur',x1:NaN};
assert.equal(safeLines(f).length,0);
delete f.settings.crop;
f.annotations=[];
assert.equal(DB.summary(f).thumb,f.thumb);

const plain=[{id:'old',words:'secret record'},{id:'new',visibleV4:true,words:'A café — invoice details'},
  {id:'movie',transcript:[{text:'First.',t0:0},{text:'A detail about products',t0:58.4}]}];
for(const budget of [0,1,13,1000]) {
  const idx=buildIndex(plain,budget);
  assert.equal(idx.size,2);
  assert.equal(idx.search(['secret']).size,0);
  const pairs=idx.search(['café','detail','first']);
  assert.deepEqual(pairs.get('new').hits,[0,1]);
  assert.deepEqual(pairs.get('movie').hits,[1,2]);
  assert.equal(pairs.get('movie').t0,58.4);
  assert.equal(matchesTerms(['café','detail','first'],'first document',pairs.get('new')),true);
  assert.equal(matchesTerms(['café','detail','first'],'first document',pairs.get('movie')),false);
  assert.equal(idx.search(['o']).size,2);
}
const records=Array.from({length:10000},(_,i)=>({id:String(i),visibleV4:true,
  words:'Example quarterly invoice '+i+' for '+(i===9718?'Metallic purple':'Acorn' )}));
const index=buildIndex(records);
assert.equal(index.size,10000);
assert.equal(index.search(['invoice']).size,10000);
assert.equal(index.search(['xyzz']).size,0);
assert.deepEqual([...index.search(['purpl']).keys()],['9718']);
for (const t of ['9','46','729','5012','y invoice','xample','purple','quart',' 23','ric']) {
  const want=records.filter(r=>r.words.toLowerCase().includes(t)).map(r=>r.id);
  assert.deepEqual([...index.search([t]).keys()],want);
}

const items=records.map((r,i)=>({...r,day:Math.floor(i/19)}));
for (const width of [200,620,861,1536,2500]) for(const size of ['small','regular','large']) for (const list of [true,false]) {
  for (const grouped of [true,false]) {
    const opt={width,list,size,grouped,searching:true};
    const {rows,height,columns}=layoutRows(items,opt);
    assert.equal(rows.reduce((a,b)=>a+b.length,0),items.length);
    assert.ok(columns>0);
    assert.equal(neighbor(items,rows,items[0],-1),undefined);
    assert.equal(neighbor(items,rows,items.at(-1),1),undefined);
    for (let ix=0;ix<items.length;ix+=391) {
      const it=items[ix],row=rows[it.row];
      assert.equal(it.pos,ix);
      assert.equal(row.start+it.col,ix);
      assert.equal(it.day,grouped?row.day:it.day);
      if(it.row+1<rows.length) assert.equal(neighbor(items,rows,it,1).row,it.row+1);
      const here=windowAt(rows,row.top,860);
      assert.ok(here.includes(it.row));
      assert.ok(here.length<=24);
    }
    assert.ok(windowAt(rows,height-860,860).includes(rows.length-1));
  }
}
// A stale worker reply is ignored even when a keystroke arrives during its warm-up.
let worker;
globalThis.Worker=class {constructor(){worker=this;} postMessage({seq}){this.seq=seq;} terminate(){this.ended=true;}};
let errors=0;
const client=searchClient(()=>{errors++;});
const older=client.search(['old']), newer=client.search(['new']);
assert.equal(await older,null);
worker.onmessage({data:{seq:1,results:new Map([['old',{}]])}});
worker.onmessage({data:{seq:2,results:new Map([['new',{}]])}});
assert.deepEqual([...(await newer).keys()],['new']);
const last=client.search(['next']);
worker.onmessage({data:{seq:3,error:true}});
assert.equal((await last).size,0);
assert.ok(worker.ended && errors===1);
client.release();
console.log('PASS Library: 10,000-row indexed search, privacy, transcript times, stale replies, grouped grid/list windowing and keyboard navigation.');
