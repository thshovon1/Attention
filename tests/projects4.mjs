// Attention 4.0's project behaviour, unchanged from the outside, on the 5.0 store. A real IndexedDB implementation
// stands in for Chrome's, so saves, restores and failures go through the production transactions.
import './idb.mjs';
import assert from 'node:assert/strict';
import { packProject, unpackProject, remapProject, installProject, collectProject } from '../extension/project-archive.js';
import { newProject, addProject, updateProject, listProjects, getProjectIds, getProjectStyle, expandAssets } from '../extension/project-data.js';
import { editGuard, readEdit } from '../extension/edit-guard.js';
import {DB,REC,CORE} from '../extension/db.js';
const store={}, backup=new Map();
globalThis.localStorage={setItem:(k,v)=>backup.set(k,v),getItem:k=>backup.get(k)||null,removeItem:k=>backup.delete(k)};
globalThis.chrome={storage:{local:{
  async get(key){return structuredClone({[key]:store[key]});},
  async set(o){Object.assign(store,structuredClone(o));},
  async remove(keys){for(const k of [keys].flat())delete store[k];}
}}};
const p=newProject('Studio · ঢাকা',['a','v','a'],{format:'4:5',notes:'draft'});
await addProject(p);
assert.equal((await getProjectStyle('v')).format,'4:5');
assert.deepEqual([...await getProjectIds()],['a','v']);
const src=new Blob(['photo'],{type:'image/png'});
const frames=[{id:'a',w:400,h:50,src,formats:{wide:{z:110}},versions:[{src}],live:{url:'https://example.test/'},board:{items:[{id:'a'},{id:'b'}]},settings:{crop:{x:1,y:1,w:25,h:25}},thumb:src},
 {id:'b',w:25,h:46,src,annotations:[],board:{items:[{id:'a'}]}}];
for(const f of frames) await DB.put(f);
assert.equal((await DB.summaries()).find(f=>f.id==='a').thumb,null);
assert.deepEqual([...expandAssets(p.ids,await DB.summaries())],['a','v','b']);
const video={id:'v',w:1920,h:1080,blob:new Blob([new Uint8Array(1048581),'end'],{type:'video/webm'}),camBlob:new Blob(['webcam']),music:new File(['beat'],'song.wav',{type:'audio/wav',lastModified:10})};
await REC.put(video);
const edit={segs:[{s:0,e:1}],view:'square',texts:[{text:'new'}]};
let statuses=[],retry;
const guard=editGuard(x=>statuses.push(x),(has,run)=>{assert(has);retry=run;});
const originalSet=chrome.storage.local.set;
const inFlight=guard.save('v',edit);assert.equal(store.edit_v.view,'square');
guard.checkpoint(); assert.equal(backup.size,1);
await inFlight; assert.equal(backup.size,0); assert.equal(statuses.at(-1),'Saved');
chrome.storage.local.set=async()=>{throw Error('Quota');};
await guard.save('v',{...edit,view:'wide'});assert(guard.pending);
assert.equal((await readEdit('v')).state.view,'wide');assert((await readEdit('v')).recovered);
chrome.storage.local.set=originalSet;
await guard.retry();assert(!guard.pending);assert.equal(backup.size,0);
const data=await collectProject(p);
assert.equal(data.assets.length,3);
const archive=await packProject(data);
const decoded=await unpackProject(archive);
assert.equal(decoded.project.name,p.name);
const mapped=remapProject(decoded);
const [a,v,b]=mapped.records;
assert.notEqual(a.id,'a');assert.deepEqual(mapped.project.ids,[a.id,v.id]);
assert.equal(a.board.items[1].id,b.id);assert.equal(b.board.items[0].id,a.id);assert(!a.live);
assert.equal(a.formats.wide.z,110);assert.equal(await a.versions[0].src.text(),'photo');
assert.equal(v.music.name,'song.wav');assert.equal(await v.camBlob.text(),'webcam');
assert.equal(v.blob.size,video.blob.size);assert.equal(mapped.edits['edit_'+v.id].view,'wide');
for(const at of [0,86,archive.size-2]){
  const old=new Uint8Array(await archive.slice(at,at+1).arrayBuffer());
  old[0]^=1;
  await assert.rejects(unpackProject(new Blob([archive.slice(0,at),old,archive.slice(at+1)])));
}
await assert.rejects(unpackProject(archive.slice(0,-1)));
await assert.rejects(packProject(data,AbortSignal.abort()));
await assert.rejects(collectProject({...p,ids:['missing']}));
// A media write that fails part way leaves no media, project, version or staged setting behind.
const realMedia=CORE.putMedia; let writes=0;
CORE.putMedia=(...a)=>{if(++writes===2) throw Error('Media write failed');return realMedia(...a);};
await assert.rejects(installProject(decoded),/Media write failed/);
CORE.putMedia=realMedia;
assert.deepEqual(Object.keys(store).filter(k=>k.startsWith('edit_')),['edit_v']);
assert.equal((await DB.keys()).length,2);assert.equal((await REC.keys()).length,1);assert.equal((await listProjects()).length,1);
assert.equal((await CORE.transaction('intents','readonly',t=>t.objectStore('intents').count())),0);
const fresh=await installProject(decoded);
assert.equal((await DB.keys()).length+(await REC.keys()).length,6);
assert.equal((await listProjects()).length,2);
assert.equal((await getProjectIds()).size,4);
await updateProject(fresh.id,()=>false);
assert.equal((await listProjects())[0].id,p.id);
assert.deepEqual([...await getProjectIds()],['a','v']);
console.log('PASS project membership and dependency cycles, archive restore, corruption checks, draft recovery, retry, failed import rollback.');
