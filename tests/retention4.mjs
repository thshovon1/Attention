// Execute the production housekeeping routine with synthetic catalogs.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import {expandAssets} from '../extension/project-data.js';
const src=readFileSync(new URL('../extension/background.js',import.meta.url),'utf8');
const code=src.slice(src.indexOf('const DAY = '),src.indexOf('// Only closing a Studio tab'));
const old=Date.now()-14*864e5, now=Date.now();
const removed=[], state={imgKeep:'day',recKeep:'day'};
const getURL=f=>'chrome-extension://test/'+f;
const rows=list=>list.map(x=>({created:old,...(typeof x==='string'?{id:x}:x)}));
let blocked=false,warning=false;
const fixture={
  ensureSafeIndex:async()=>{},pruneExportJobs:async()=>{},projectLock:async cb=>cb(),
  expandAssets, getProjectIds:async()=>{if(blocked)throw Error('offline');return new Set(['root','mp4']);},
  protectedExportIds:async()=>new Set(['retry']),
  DB:{summaries:async()=>rows([{id:'root',links:['mid']},{id:'mid',links:['linked']},{id:'linked',links:['root']},'discard','studio',{id:'pin',pinned:true},{id:'young',created:now}]),del:async id=>removed.push(id)},
  REC:{summaries:async()=>rows(['active','discard-video','mp4','retry',{id:'pinned-video',keep:true}]),del:async id=>removed.push(id)},
  chrome:{runtime:{getURL},storage:{local:{get:async()=>({store:state}),remove:async key=>removed.push(key)}},
    tabs:{query:async()=>[{url:getURL('studio.html#studio?text=hello')},{url:getURL('editor.html#active')}]}},
  console:{warn:()=>{warning=true;}}
};
const purge=runInNewContext(code+'\npurge',fixture);
await purge();
assert.deepEqual(removed,['discard','discard-video','edit_discard-video']);
removed.length=0;
state.imgKeep='close';state.recKeep='never';await purge();assert.deepEqual(removed,[]);
blocked=true;state.imgKeep='day';state.recKeep='day';await purge();assert(warning);assert.deepEqual(removed,[]);
console.log('PASS automatic cleanup skips projects, linked assets, open editors, pinned items, queued exports and unavailable catalogs.');
