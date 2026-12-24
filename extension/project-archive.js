// Versioned, portable backup. JSON describes editable state and blob references.
// Raw media follows the header, so large files never pass through base64.
// Integrity hashes detect damage, they do not authenticate the file's creator.
import { fingerprint } from './library.duplicates.js';
import { newProject, projectLock, insertProject, expandAssets } from './project-data.js';
import { DB, REC, RecStore } from './db.js';
import { readEdit } from './edit-guard.js';
const magic='ATTN004\n', fixed=magic.length + 12 + 64, maxHeader=64*1024*1024;
const invalid=()=>{throw Error('Invalid or damaged Attention archive. No items were imported.');};
const check=ok=>{if(!ok) invalid();};
const safeKey=k=>k!=='__proto__' && k!=='constructor' && k!=='prototype';
function validate(data) {
  check(data?.project && typeof data.project.name==='string' && Array.isArray(data.project.ids) && Array.isArray(data.assets) && data.assets.length<=10000);
  const ids=new Set();
  for(const {record:f,edit} of data.assets) {
    check(f && typeof f.id==='string' && f.id.length<256 && !ids.has(f.id));
    ids.add(f.id);
    check(!!f.src !== !!f.blob);
    const raw=f.src || f.blob;
    check(raw instanceof Blob && raw.size>0);
    check(Number.isFinite(f.w) && Number.isFinite(f.h) && f.w>=0 && f.h>=0 && f.w<=100000 && f.h<=100000);
    if(f.src) check(!raw.type || /^image\//i.test(raw.type));
    if(f.blob) check(!raw.type || /^video\//i.test(raw.type));
    if(f.bgImg) check(typeof f.bgImg==='string' && /^data:image\/[a-z0-9+.-]+;base64,/i.test(f.bgImg));
    for(const key of ['camBlob','music','thumb']) if(f[key]) check(f[key] instanceof Blob);
    for(const key of ['text','annotations','events','versions','transcript']) if(f[key]) check(Array.isArray(f[key]));
    if(edit) check(f.blob && Array.isArray(edit.segs));
    if(f.board) check(Array.isArray(f.board.items));
  }
  check(data.project.ids.every(id=>ids.has(id)));
  for (const {record:f} of data.assets) check(!f.board || f.board.items.every(i=>ids.has(i.id)));
}
export async function packProject(data, signal=new AbortController().signal, progress=()=>{}) {
  validate(data);
  const parts=[], refs=[],seen=new Map();
  const json=JSON.stringify(data,(key,value)=>{
    if (!safeKey(key) || (value && typeof value==='object' && Object.hasOwn(value,'$attentionMedia'))) invalid();
    if (!(value instanceof Blob)) return value;
    if (!seen.has(value)) {seen.set(value, parts.length); parts.push(value);}
    return {$attentionMedia:seen.get(value)};
  });
  const bytes=parts.reduce((n,b)=>n+b.size,0);
  let at=0;
  for (const b of parts) {
    signal.throwIfAborted();
    const hash=await fingerprint(b,signal);
    refs.push({type:b.type,size:b.size,hash,...(b instanceof File && {name:b.name,modified:b.lastModified})});
    progress(at+=b.size,bytes);
  }
  const header=new Blob(['{"parts":',JSON.stringify(refs),',"data":',json,'}']);
  if(header.size>maxHeader) throw Error('Too much edit history for one archive. Split the project into smaller projects.');
  const digest=await fingerprint(header,signal);
  return new Blob([magic,String(header.size).padStart(12,'0'),digest,header,...parts],{type:'application/octet-stream'});
}
export async function unpackProject(file, signal=new AbortController().signal, progress=()=>{}) {
  const prefix=await file.slice(0,fixed).text();
  check(prefix.startsWith(magic) && /^\d{12}[0-9a-f]{64}$/.test(prefix.slice(magic.length)));
  const size=Number(prefix.slice(magic.length,magic.length+12));
  check(size>0 && size<=maxHeader && file.size>=fixed+size);
  const head=file.slice(fixed,fixed+size);
  check(await fingerprint(head,signal)===prefix.slice(-64));
  const {parts,data}=JSON.parse(await head.text(),(k,v)=>{check(safeKey(k));return v;});
  check(Array.isArray(parts) && parts.length<=100000);
  let off=fixed+size;
  const blobs=[];
  for(const p of parts) {
    signal.throwIfAborted();
    check(Number.isSafeInteger(p.size) && p.size>=0 && off+p.size<=file.size && typeof p.type==='string');
    const content=file.slice(off,off+p.size,p.type);
    check(await fingerprint(content,signal)===p.hash);
    blobs.push(p.name ? new File([content],p.name,{type:p.type,lastModified:p.modified}) : content);
    off+=p.size; progress(off,file.size);
  }
  check(off===file.size);
  function materialize(obj,depth=0) {
    check(depth<80);
    if(!obj || typeof obj!=='object') return obj;
    if(Object.hasOwn(obj,'$attentionMedia')) {
      const i=obj.$attentionMedia;
      check(Object.keys(obj).length===1 && Number.isInteger(i) && i>=0 && i<blobs.length);
      return blobs[i];
    }
    for(const k of Object.keys(obj)) obj[k]=materialize(obj[k],depth+1);
    return obj;
  }
  materialize(data); validate(data);
  return data;
}
export async function collectProject(project) {
  const frames=await DB.summaries(), shots=new Set(frames.map(x=>x.id)), assets=[];
  for (const id of expandAssets(project.ids,frames)) {
    const record=await (shots.has(id)?DB:REC).get(id);
    if(!record) throw Error('A linked capture is missing. Remove its link or update the artboard before backing up.');
    const edit=record.blob ? (await readEdit(id)).state : undefined;
    assets.push({record,edit});
  }
  return {project,assets};
}
// Always restore as copies. Preserve internal artboard links; old page refresh
// pointers are deliberately removed so an imported item cannot navigate a tab.
export function remapProject(data) {
  validate(data);
  const renamed=new Map(data.assets.map(({record:r})=>[r.id, crypto.randomUUID()]));
  const records=[],edits={};
  for(const {record,edit} of data.assets) {
    const f={...record,id:renamed.get(record.id)};
    delete f.live; delete f.device;
    if(f.board) f.board={...f.board,items:f.board.items.map(x=>({...x,id:renamed.get(x.id)}))};
    if(edit) edits['edit_'+f.id]=edit;
    records.push(f);
  }
  const p=newProject(data.project.name+' (restored)',data.project.ids.map(id=>renamed.get(id)),data.project);
  return {project:p,records,edits};
}
export function installProject(data) {
  const {project,records,edits}=remapProject(data);
  return projectLock(async()=>{
    // Preflight local-settings space before committing media to IndexedDB.
    let inserted=false;
    try {
      if(Object.keys(edits).length) await chrome.storage.local.set(edits);
      await RecStore.importAssets(records); inserted=true;
      return await insertProject(project);
    } catch(e) {
      if(inserted) await Promise.allSettled(records.map(r=>(r.src?DB:REC).del(r.id)));
      if(Object.keys(edits).length) await chrome.storage.local.remove(Object.keys(edits));
      throw e;
    }
  });
}
