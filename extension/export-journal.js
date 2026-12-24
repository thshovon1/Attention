// Interrupted work can be picked up again for 24 hours. No source media is duplicated
// here; finished stretches of a video are kept separately (export-parts.js). Edits remain immutable,
// and a restart requires the same recording and any referenced music.
import { clearParts, forgetParts, getState, partProgress, sweepParts } from './export-parts.js';
const day = 24 * 60 * 60 * 1000;
const dbName = 'attention-export-jobs';
const lockName = id => 'attention-export:' + id;
const keyFor = rec => ({
  id: rec.id, created: rec.created, size: rec.blob.size, camera: rec.camBlob?.size || 0, ...rec.micBlob?.size && { mic: rec.micBlob.size }
});
const musicFor = f => f && { name:f.name, size:f.size, lastModified:f.lastModified };
// A project's own track is a stored sound that its version refers to; the Library edit keeps its track on the recording.
const musicOf = (state, rec, file) => state.music?.source ? file : file || rec.music;
// A story depends on several captures. Its job names each of them and their exact edits, but holds none of their media.
const thin = f => ({ ...f, assets:f.assets.map(({record, ...a}) => ({...a, key:storyKey(record)})), sounds:f.sounds.map(s => ({id:s.id, name:s.name, size:s.blob.size})) });
const storyKey = r => r.src ? {id:r.id, w:r.w, h:r.h, size:r.src.size, rev:r.srcRev || 0} : {id:r.id, created:r.created, size:r.blob.size, camera:r.camBlob?.size || 0, mic:r.micBlob?.size || 0};
export function checkpointOf(job, now = Date.now()) {
  if (job.story) {
    const {uid, kind, name, options, output, project, story} = job, recordings = story.assets.map(a => a.id);
    return {head:{uid, kind, name, output, label:job.label, recording:recordings[0] || '', recordings, saved:now, expires:now + day}, body:{uid, kind, name, label:job.label, options, output, project, story:thin(story)}};
  }
  const {rec, musicFile, ...state} = job.state;
  const {uid, kind, name, options, noMerge, project} = job;
  if (!rec?.id || !rec.blob?.size) return null;
  const head = {uid, kind, name, recording:rec.id, saved:now, expires:now + day};
  const body = {uid, kind, name, options, noMerge, ...project && {project}, state, source:keyFor(rec), music:state.music ? musicFor(musicOf(state, rec, musicFile)) : null};
  return {head, body};
}
export function restoreExport(data, rec, now = Date.now(), sound = null) {
  if (!data?.body || !data.head || data.head.uid !== data.body.uid || !(data.head.expires > now)) throw new Error('This export is no longer available.');
  const {source, music, state, ...job} = data.body;
  if (!rec?.blob?.size || JSON.stringify(keyFor(rec)) !== JSON.stringify(source))
    throw new Error('The original recording is missing or has changed. Open the recording and start another export.');
  if (state.music && (!music || JSON.stringify(musicFor(musicOf(state, rec, sound))) !== JSON.stringify(music)))
    throw new Error('The music has changed. Open the recording to review the soundtrack and export it again.');
  return { ...job, type:'job', state:{...state,rec,...sound && {musicFile:sound}} };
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
// Names exactly what an output was made from. Finished stretches are only reused for the very same thing.
export async function jobSource(job) {
  const c = checkpointOf(job, 0); if (!c) return null; const digest = async v => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(v))))].map(v => v.toString(16).padStart(2, '0')).join('');
  if (job.story) { const { at, ...story } = c.body.story; void at; return digest([story, c.body.kind, c.body.options, c.body.output]); }
  const { source, music, state, kind, options, noMerge } = c.body;
  const { t, view, ...edit } = state; void t; void view; // where the playhead was doesn't change a video
  return digest([source, music, edit, kind, options, !!noMerge]);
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
  await transact('readwrite',(h,b) => { h.delete(uid); b.delete(uid); }); await forgetParts(uid).catch(() => {});
}
export async function clearExportJobs() {
  if (!globalThis.indexedDB) return;
  await transact('readwrite',(h,b) => { h.clear(); b.clear(); }); await clearParts().catch(() => {});
}
export async function deleteExportJobs(recordingId) {
  if (!globalThis.indexedDB) return;
  const gone = await transact('readwrite',(h,b) => {
    const out = [], req = h.getAll();
    req.onsuccess = () => { for (const x of req.result) if (x.recording === recordingId || x.recordings?.includes(recordingId)) { out.push(x.uid); h.delete(x.uid); b.delete(x.uid); } };
    return () => out;
  });
  for (const uid of gone || []) await forgetParts(uid).catch(() => {});
}
async function rows() {
  if (!globalThis.indexedDB) return [];
  return transact('readonly', h => { const req = h.getAll(); return () => req.result; });
}
export async function protectedExportIds() {
  const now = Date.now();
  return new Set((await rows()).filter(x => x.expires > now).flatMap(x => x.recordings || [x.recording]));
}
export async function pruneExportJobs() {
  if (!globalThis.indexedDB) return;
  // Parts are matched against the list as it is after this pass, so nothing abandoned stays behind.
  const parts = async () => sweepParts((await rows()).map(x => x.uid)).catch(() => {});
  // A job that is still being rendered is never cleaned up, however long it takes.
  const now = Date.now(), held = new Set((await globalThis.navigator?.locks?.query?.())?.held.map(l => l.name));
  await transact('readwrite',(h,b) => {
    const req = h.openCursor();
    req.onsuccess = () => {
      const row = req.result;
      if (!row) return;
      if (row.value.expires <= now && !held.has(lockName(row.key))) { b.delete(row.key); row.delete(); }
      row.continue();
    };
  });
  await parts();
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
// What can be done about each interrupted export: how much is finished, whether its recording is still the same, and whether
// Chrome had in fact saved the file already when the tab went away.
export async function listExportJobs({ inspect = false } = {}) {
  const now = Date.now(), jobs = (await rows()).filter(x => x.expires > now);
  const locks = await globalThis.navigator?.locks?.query?.();
  const held = new Set(locks?.held.map(lock => lock.name)), out = [];
  for (const x of jobs.sort((a,b) => b.saved - a.saved)) {
    const job = {...x, active:held.has(lockName(x.uid))};
    if (inspect && !job.active) {
      const state = await getState(x.uid).catch(() => null);
      if (state?.download != null) {
        const [d] = await chrome.downloads.search({id:state.download}).catch(() => []);
        if (d?.state === 'complete' && d.exists !== false) { await forgetExportJob(x.uid); continue; }
      }
      const { body } = await readExportJob(x.uid);
      if (body?.story) {
        const { thickStory } = await import('./story-export.js'), { timeline, pickScenes } = await import('./story-model.js');
        job.source = await thickStory(body.story).then(() => 'same', () => 'changed'); job.finished = await partProgress(x.uid).catch(() => 0); job.length = timeline(body.story.story, pickScenes(body.story.story, body.output)).total / 1e6; job.story = body.project; out.push(job); continue;
      }
      const { REC } = await import('./db.js'), rec = await REC.get(x.recording).catch(() => null);
      job.source = !rec?.blob?.size ? 'missing' : JSON.stringify(keyFor(rec)) === JSON.stringify(body?.source) ? 'same' : 'changed';
      job.finished = await partProgress(x.uid).catch(() => 0); job.length = body?.state?.segs?.reduce((n,g) => n + (g.card ? g.dur : (g.e - g.s) / (g.rate || 1)), 0) || 0;
    }
    out.push(job);
  }
  return out;
}
