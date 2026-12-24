// Keep project membership independent of any one library view. Multiple projects can share an asset.
const KEY = 'projects4';
export function projectLock(run) {
  return globalThis.navigator?.locks ? navigator.locks.request('attention-project-membership', run) : run();
}
export async function listProjects() {
  const current = (await chrome.storage.local.get(KEY))[KEY] || [];
  if (!Array.isArray(current) || current.some(x => !x || !Array.isArray(x.ids))) throw Error('Could not read project membership. Cleanup paused.');
  return current;
}
export async function getProjectIds() {
  return new Set((await listProjects()).flatMap(p => p.ids));
}
export function expandAssets(roots, frames) {
  const found = new Set(roots), linked = new Map(frames.filter(f => f.links?.length).map(f => [f.id, f.links]));
  for (const id of found) for (const child of linked.get(id) || []) found.add(child);
  return found;
}
export async function getProjectStyle(id) {
  const [rows, {projectLast4:last}] = await Promise.all([listProjects(),chrome.storage.local.get('projectLast4')]);
  const matches=rows.filter(p=>p.ids.includes(id) && (p.kit || (p.format && p.format!=='auto')));
  const p=matches.find(row=>row.id===last) || matches[0];
  return p && {name:p.name, kit:p.kit || null, format:p.format || 'auto'};
}
export const cleanName = n => String(n || '').trim().slice(0,80);
export function newProject(name, ids=[], more={}) {
  const title=cleanName(name);
  if(!title) throw Error('Give your project a name.');
  return {id:crypto.randomUUID(),name:title,ids:[...new Set(ids)],created:Date.now(),changed:Date.now(),
    notes:String(more.notes || '').slice(0,6000),format:['16:9','9:16','1:1','4:5','3:2','4:3','3:4'].includes(more.format)?more.format:'auto',kit:more.kit || null};
}
export async function insertProject(p) {
  const all=await listProjects();
  if (all.some(row => row.id===p.id)) throw Error('This project already exists.');
  await chrome.storage.local.set({[KEY]:[p,...all]});
  return p;
}
export const addProject = p => projectLock(()=>insertProject(p));
export const updateProject = (id, change) => projectLock(async ()=>{
  const all=await listProjects(), p=all.find(x=>x.id===id);
  if (!p) throw Error('This project is no longer available.');
  const keep=change(p)!==false;
  p.changed=Date.now();
  const rows=all.filter(x=>x.id!==id);
  if(keep) rows.unshift(p);
  await chrome.storage.local.set({[KEY]:rows});
  return p;
});
