// Versioned, portable backup. JSON describes editable state and blob references.
// Raw media follows the header, so large files never pass through base64.
// Integrity hashes detect damage, they do not authenticate the file's creator.
import { fingerprint } from './library.duplicates.js';
import { newProject, projectLock } from './project-data.js';
import { projectGraph, publishProject, stageImport, dropImport } from './project-store.js';
import { DB, REC } from './db.js';
import { readEdit } from './edit-guard.js';
// ATTN004 (Attention 4.0) holds captures and one edit each. ATTN005 adds the project's branches, versions, stories and pinned sources.
const magic='ATTN005\n', older='ATTN004\n', fixed=magic.length + 12 + 64, maxHeader=64*1024*1024;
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
    for(const key of ['camBlob','micBlob','music','thumb']) if(f[key]) check(f[key] instanceof Blob);
    for(const key of ['text','annotations','events','versions','transcript']) if(f[key]) check(Array.isArray(f[key]));
    if(edit) check(f.blob && Array.isArray(edit.segs));
    if(f.board) check(Array.isArray(f.board.items));
  }
  check(data.project.ids.every(id=>ids.has(id)));
  for (const {record:f} of data.assets) check(!f.board || f.board.items.every(i=>ids.has(i.id)));
  if (data.graph) validateGraph(data.graph, ids);
}
// Every reference inside the project's history must land on something in the archive, and versions may not loop.
function validateGraph({branches,revisions,edits,sources}, ids) {
  check([branches,revisions,edits,sources].every(Array.isArray) && branches.length>0 && branches.length<=1000 && revisions.length<=20000 && edits.length<=50000 && sources.length<=20000);
  const map=rows=>{const m=new Map(rows.map(r=>[r?.id,r]));check(m.size===rows.length && [...m.keys()].every(id=>typeof id==='string' && id.length>0 && id.length<300));return m;};
  const R=map(revisions), E=map(edits), P=map(sources), B=map(branches);
  for (const s of sources) check(s.blob instanceof Blob && ['image','sound','narration'].includes(s.kind) && (s.kind!=='image' || ids.has(s.asset)));
  for (const e of edits) {
    check(['shot','video','story'].includes(e.kind) && e.data && typeof e.data==='object' && (e.kind==='story' ? e.asset==null : ids.has(e.asset)));
    if (e.kind==='video' && e.data.segs) check(Array.isArray(e.data.segs));
    if (e.data.board) check(Array.isArray(e.data.board.items) && e.data.board.items.every(i=>ids.has(i.id)));
    if (e.kind==='story') {
      check(Array.isArray(e.data.scenes) && e.data.scenes.length<=5000);
      const seen=new Set();
      for (const s of e.data.scenes) {check(typeof s?.id==='string' && !seen.has(s.id) && (s.asset==null || ids.has(s.asset)));seen.add(s.id);}
    }
    for (const id of soundRefs(e.data)) check(P.has(id));
  }
  for (const r of revisions) {
    check(B.has(r.branch) && Number.isSafeInteger(r.seq) && r.edits && typeof r.edits==='object' && r.sources && typeof r.sources==='object');
    for (const [asset,id] of Object.entries(r.edits)) check(ids.has(asset) && E.get(id)?.asset===asset);
    for (const asset of Object.keys(r.sources)) check(ids.has(asset));
    check(r.story==null || E.get(r.story)?.kind==='story');
    check(r.parent==null || R.has(r.parent));
  }
  for (const b of branches) check(R.get(b.head)?.branch===b.id && (b.from==null || R.has(b.from)) && typeof b.name==='string');
  const state=new Map(); // 1: on the current path, 2: known to end
  for (const r of revisions) {
    const path=[];
    for (let at=r; at && state.get(at.id)!==2; at=R.get(at.parent)) {check(state.get(at.id)!==1);state.set(at.id,1);path.push(at.id);}
    for (const id of path) state.set(id,2);
  }
}
const soundRefs=data=>[...JSON.stringify(data).matchAll(/"source":"(sound:[^"]+)"/g)].map(m=>m[1]);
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
  if(header.size>maxHeader) {
    const lean=data.graph && namedOnly(data.graph);
    if(lean && lean.revisions.length<data.graph.revisions.length) return packProject({...data,graph:lean},signal,progress);
    throw Error('Too much edit history for one archive. Split the project into smaller projects.');
  }
  const digest=await fingerprint(header,signal);
  return new Blob([magic,String(header.size).padStart(12,'0'),digest,header,...parts],{type:'application/octet-stream'});
}
// Keeps the newest state of each branch, its starting point and every named version.
function namedOnly(g) {
  const pin=new Set(g.branches.flatMap(b=>[b.head,b.from])), keep=g.revisions.filter(r=>r.name || pin.has(r.id)), ids=new Set(keep.map(r=>r.id)), used=new Set(keep.flatMap(r=>[...Object.values(r.edits),r.story]));
  return {...g, revisions:keep.map(r=>({...r,parent:ids.has(r.parent)?r.parent:null})), edits:g.edits.filter(e=>used.has(e.id))};
}
export async function unpackProject(file, signal=new AbortController().signal, progress=()=>{}) {
  const prefix=await file.slice(0,fixed).text();
  if(/^ATTN\d{3}\n/.test(prefix) && prefix.slice(4,7)>'005') throw Error('This backup was made by a newer version of Attention. Update Attention to restore it.');
  check((prefix.startsWith(magic) || prefix.startsWith(older)) && /^\d{12}[0-9a-f]{64}$/.test(prefix.slice(magic.length)));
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
  materialize(data); if(prefix.startsWith(older)) delete data.graph;
  validate(data);
  return data;
}
export async function collectProject(project) {
  const graph=await projectGraph(project.id), wanted=new Set(project.ids);
  for (const e of graph?.edits || []) {
    if (e.asset) wanted.add(e.asset);
    for (const i of e.data.board?.items || []) wanted.add(i.id);
    for (const s of e.data.scenes || []) if (s.asset) wanted.add(s.asset);
  }
  const ids=[...wanted], assets=[], seen=new Set(), missing=[];
  for (const id of ids) {
    if (seen.has(id)) continue; seen.add(id);
    const record=await DB.get(id) || await REC.get(id);
    if (!record) {missing.push(id);continue;}
    for (const i of record.board?.items || []) ids.push(i.id);
    const edit=record.blob ? (await readEdit(id)).state : undefined;
    assets.push({record,edit});
  }
  if (missing.length) throw Error('A linked capture is missing. Remove its link or update the artboard before backing up.');
  const {id,name,notes,format,kit,created,changed,branch}=project;
  return {project:{id,name,notes,format,kit,created,changed,branch,ids:project.ids},assets,...graph && {graph}};
}
// Always restore as copies. Preserve internal artboard links; old page refresh
// pointers are deliberately removed so an imported item cannot navigate a tab.
const REFS=new Set(['asset','source']);
export function remapProject(data) {
  validate(data);
  const fresh=()=>crypto.randomUUID(), renamed=new Map(data.assets.map(({record:r})=>[r.id, fresh()]));
  const records=[],edits={}, g=data.graph;
  const sounds=new Map((g?.sources || []).filter(s=>s.kind!=='image').map(s=>[s.id,'sound:'+fresh()]));
  // `asset@revision` follows its asset; sounds have their own names.
  const source=id=>{if(sounds.has(id)) return sounds.get(id);const cut=typeof id==='string' ? id.lastIndexOf('@') : -1, asset=cut>0 && renamed.get(id.slice(0,cut));return asset ? asset+id.slice(cut) : id;};
  const board=b=>({...b,items:b.items.map(x=>({...x,id:renamed.get(x.id)}))});
  const relink=(v,k)=>{
    if (typeof v==='string') return !REFS.has(k) ? v : k==='asset' ? renamed.get(v) ?? v : source(v);
    if (!v || typeof v!=='object' || v instanceof Blob) return v;
    if (Array.isArray(v)) return v.map(x=>relink(x));
    return Object.fromEntries(Object.entries(v).map(([key,x])=>[key,key==='board' && x?.items ? board(x) : relink(x,key)]));
  };
  for(const {record,edit} of data.assets) {
    const f={...record,id:renamed.get(record.id)};
    delete f.live; delete f.device;
    if(f.board) f.board=board(f.board);
    if(edit) edits['edit_'+f.id]=edit;
    records.push(f);
  }
  const p=newProject(data.project.name+' (restored)',data.project.ids.map(id=>renamed.get(id)),data.project);
  if(!g) return {project:p,records,edits,graph:null};
  const B=new Map(g.branches.map(b=>[b.id,fresh()])), R=new Map(g.revisions.map(r=>[r.id,fresh()])), E=new Map(g.edits.map(e=>[e.id,fresh()]));
  const graph={
    branches:g.branches.map(b=>({...b,id:B.get(b.id),project:p.id,head:R.get(b.head),from:R.get(b.from) ?? null})),
    revisions:g.revisions.map(({held,...r})=>({...r,id:R.get(r.id),project:p.id,branch:B.get(r.branch),parent:R.get(r.parent) ?? null,story:E.get(r.story) ?? null,
      edits:Object.fromEntries(Object.entries(r.edits).map(([a,e])=>[renamed.get(a),E.get(e)])),
      sources:Object.fromEntries(Object.entries(r.sources).map(([a,s])=>[renamed.get(a),source(s)])),
      ...r.links && {links:Object.fromEntries(Object.entries(r.links).filter(([a])=>renamed.has(a)).map(([a,l])=>[renamed.get(a),l.map(x=>renamed.get(x)).filter(Boolean)]))},
      ...r.restored && {restored:R.get(r.restored) ?? null}})),
    edits:g.edits.map(e=>({...e,id:E.get(e.id),project:p.id,asset:renamed.get(e.asset) ?? null,data:relink(e.data)})),
    sources:g.sources.map(s=>({...s,id:source(s.id),asset:renamed.get(s.asset) ?? null})),
  };
  p.branch=B.get(data.project.branch) || graph.branches[0].id;
  return {project:p,records,edits,graph};
}
// The settings part is staged first, under a written intent. Media, projects and versions then appear together in one
// transaction that also removes the intent, so the restore is either complete or leaves nothing behind.
export function installProject(data) {
  const {project,records,edits,graph}=remapProject(data), keys=Object.keys(edits);
  return projectLock(async()=>{
    const intent=await stageImport(keys);
    try {
      if(keys.length) await chrome.storage.local.set(edits);
      return await publishProject({project,records,graph,intent:intent.id});
    } catch(e) { await dropImport(intent.id).catch(()=>{}); throw e; }
    finally { intent.release(); }
  });
}
