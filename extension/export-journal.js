// Interrupted work can be rendered again from frame zero for 24 hours. No source
// media or partially encoded output is duplicated here. Edits remain immutable,
// and a restart requires the same recording and any referenced music.
const day = 24 * 60 * 60 * 1000;
const dbName = 'attention-export-jobs';
const lockName = id => 'attention-export:' + id;
const keyFor = rec => ({
  id: rec.id, created: rec.created, size: rec.blob.size, camera: rec.camBlob?.size || 0
});
const musicFor = f => f && { name:f.name, size:f.size, lastModified:f.lastModified };
export function checkpointOf(job, now = Date.now()) {
  const {rec, ...state} = job.state;
  const {uid, kind, name, options, noMerge} = job;
  if (!rec?.id || !rec.blob?.size) return null;
  const head = {uid, kind, name, recording:rec.id, saved:now, expires:now + day};
  const body = {uid, kind, name, options, noMerge, state, source:keyFor(rec), music:state.music ? musicFor(rec.music) : null};
  return {head, body};
}
export function restoreExport(data, rec, now = Date.now()) {
  if (!data?.body || !data.head || data.head.uid !== data.body.uid || !(data.head.expires > now)) throw new Error('This export is no longer available.');
  const {source, music, state, ...job} = data.body;
  if (!rec?.blob?.size || JSON.stringify(keyFor(rec)) !== JSON.stringify(source))
    throw new Error('The original recording is missing or has changed. Open the recording and start another export.');
  if (state.music && (!music || JSON.stringify(musicFor(rec.music)) !== JSON.stringify(music)))
    throw new Error('The music has changed. Open the recording to review the soundtrack and export it again.');
  return { ...job, type:'job', state:{...state,rec} };
}

// Keep listing and retention independent of the potentially large timeline.
let db;
function open() {
  if (db) return db;
  return db = new Promise((resolve,reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('heads', {keyPath:'uid'}).createIndex('recording', 'recording');
      req.result.createObjectStore('snapshots', {keyPath:'uid'});
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); db = null; };
      resolve(req.result);
    };
    req.onerror = () => { db = null; reject(req.error); };
  });
}
async function transact(mode, fn) {
  const d = await open();
  return new Promise((resolve,reject) => {
    const tx = d.transaction(['heads','snapshots'],mode);
    tx.onabort = () => reject(tx.error || Error('Could not save the export checkpoint.'));
    try {
      const get = fn(tx.objectStore('heads'), tx.objectStore('snapshots'));
      tx.oncomplete = () => resolve(get?.());
    } catch (e) { tx.abort(); reject(e); }
  });
}
export async function saveExportJob(job) {
  const checkpoint = checkpointOf(job);
  if (!checkpoint || !globalThis.indexedDB) return false;
  await transact('readwrite', (head,body) => {
    head.put(checkpoint.head); body.put(checkpoint.body);
  });
  return true;
}
export async function readExportJob(uid) {
  return transact('readonly',(heads, bodies) => {
    const head = heads.get(uid), body = bodies.get(uid);
    return () => ({head:head.result,body:body.result});
  });
}
export async function forgetExportJob(uid) {
  if (!globalThis.indexedDB) return;
  await transact('readwrite',(h,b) => { h.delete(uid); b.delete(uid); });
}
export async function clearExportJobs() {
  if (!globalThis.indexedDB) return;
  await transact('readwrite',(h,b) => { h.clear(); b.clear(); });
}
export async function deleteExportJobs(recordingId) {
  if (!globalThis.indexedDB) return;
  await transact('readwrite',(h,b) => {
    const req = h.index('recording').getAllKeys(recordingId);
    req.onsuccess = () => { for (const id of req.result) { h.delete(id); b.delete(id); } };
  });
}
async function rows() {
  if (!globalThis.indexedDB) return [];
  return transact('readonly', h => { const req = h.getAll(); return () => req.result; });
}
export async function protectedExportIds() {
  const now = Date.now();
  return new Set((await rows()).filter(x => x.expires > now).map(x => x.recording));
}
export async function pruneExportJobs() {
  if (!globalThis.indexedDB) return;
  const now = Date.now();
  await transact('readwrite',(h,b) => {
    const req = h.openCursor();
    req.onsuccess = () => {
      const row = req.result;
      if (!row) return;
      if (row.value.expires <= now) { b.delete(row.key); row.delete(); }
      row.continue();
    };
  });
}

// A browser lock vanishes on tab/process loss. No heartbeats or polling needed.
// A renderer owns the lock from queue admission until completion or cancellation.
export function claimExport(uid) {
  if (!globalThis.navigator?.locks?.request) return Promise.resolve(() => {});
  return new Promise((resolve,reject) => {
    navigator.locks.request(lockName(uid), {ifAvailable:true}, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise(unlock => resolve(unlock));
    }).catch(reject);
  });
}
export async function listExportJobs() {
  const now = Date.now(), jobs = (await rows()).filter(x => x.expires > now);
  const locks = await globalThis.navigator?.locks?.query?.();
  const held = new Set(locks?.held.map(lock => lock.name));
  return jobs.sort((a,b) => b.saved - a.saved).map(x => ({...x, active:held.has(lockName(x.uid))}));
}
