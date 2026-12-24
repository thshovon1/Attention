// One extension renderer per active editor. Both endpoints use structured clone, so
// media is handed off as immutable Blob references and never base64-encoded for IPC.
import { $, h, icon, toast } from './ui.js';
import { saveUrl } from './save.js';
import { saveExportJob, readExportJob, forgetExportJob, restoreExport, claimExport, jobSource } from './export-journal.js';
import { forgetParts, setState } from './export-parts.js';
import { renderSet, timingOf, together } from './export-set.js';
import { verifyExport } from './export-verify.js';
import { openQuestions } from './privacy.js';

const names = { mp4:'MP4', webm:'WebM', gif:'GIF', vertical:'Vertical', html:'Interactive page', guide:'Guide', png:'PNG', captions:'Captions', web:'Interactive walkthrough', shots:'Screenshots', cover:'Cover' };
// These are drawn by export-set.js, several at a time where they share cuts and media.
const VIDEOS = new Set(['mp4', 'webm', 'vertical']);
const viewOf = j => j.kind === 'vertical' ? 'v' : j.options.view || 'o', sizeOf = j => j.kind === 'vertical' ? 1920 : j.options.size;
const bytes = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const channel = key => new BroadcastChannel('attention-export-' + key);
let client = null;

function editorQueue(E) {
  const key = crypto.randomUUID(), link = channel(key), waiting = new Map();
  let tabId = null, ready = false, closed = false, bootTimer;
  const hud = $('#hud'), status = h('span', { class:'pct tnum' }), title = h('b');
  const bar = h('progress', { class:'bar', max:1, 'aria-label':'Export progress' });
  const more = h('button', { class:'btn ghost sm', dataset:{tip:'Open the export queue'}, onclick:async () => {
    if (tabId) await chrome.tabs.update(tabId, { active:true }).catch(() => {});
  }}, icon('list-ordered','i sm'), 'Queue');
  const cancel = h('button', { class:'btn sm', onclick:() => {
    const open = [...waiting.values()].filter(x => !x.cancelled), going = open.filter(x => x.p > 0 && !x.saving), list = going.length > 1 ? going : open.slice(0, 1).filter(x => !x.saving);
    if (!list.length) return;
    for (const j of list) {
      j.cancelled = true;
      if (ready) link.postMessage({ type:'cancel', uid:j.uid });
      else { j.resolve(); waiting.delete(j.uid); }
    }
    toast(list.length > 1 ? list.length + ' exports cancelled' : 'Export cancelled');
    paint();
    if (!waiting.size) stop();
  }}, 'Cancel');
  const row = h('div', { style:'display:flex;align-items:center;gap:10px;max-width:100%;flex-wrap:wrap' },title,bar,status,cancel,more);
  // Captions and tracking use this HUD for foreground tasks. Give it back immediately.
  function paint() {
    if (E.S.busy || closed) return;
    const jobs = [...waiting.values()].filter(x => !x.cancelled), j = jobs[0], busy = jobs.filter(x => x.p > 0);
    if (!j) {
      if (row.isConnected) { hud.hidden = true; row.remove(); }
      return;
    }
    if (!row.isConnected) hud.replaceChildren(row);
    if (hud.hidden) hud.hidden = false;
    // Outputs made together show as one: how far they are on average.
    const many = busy.length > 1, p = many ? busy.reduce((n, x) => n + x.p, 0) / busy.length : j.p;
    title.textContent = many ? busy.length + ' videos' : j.label || names[j.kind];
    if (p > 0) bar.value = p; else bar.removeAttribute('value');
    cancel.disabled = !!j.saving; cancel.textContent = many ? 'Cancel all' : 'Cancel';
    const left = p > .03 && j.started ? Math.ceil((Date.now() - j.started) / 1000 * (1 - p) / p) : null;
    status.textContent = j.saving && !many ? 'Saving…' : j.checking && !many ? 'Checking file…' : p ? Math.round(p * 100) + '%' +
      (left ? ' · ' + (left >= 60 ? Math.ceil(left / 60) + ' min' : left + ' s') : '') : 'Queued';
    more.lastChild.textContent = jobs.length > 1 ? 'Queue (' + jobs.length + ')' : 'Queue';
  }
  const observer = new MutationObserver(paint);
  observer.observe(hud, { attributes:true, attributeFilter:['hidden'] });
  const closedByUser = id => { if (id === tabId) stop('Export tab closed. Check Pending exports in the Library to restart saved jobs.'); };
  const detach = () => stop();
  function stop(message) {
    if (closed) return;
    closed = true;
    clearTimeout(bootTimer); observer.disconnect();
    if (row.isConnected) { hud.hidden = true; row.remove(); }
    chrome.tabs.onRemoved.removeListener(closedByUser);
    removeEventListener('pagehide', detach);
    link.postMessage({ type:'detach' }); link.close();
    for (const j of waiting.values()) if (message && !j.cancelled) j.reject(new Error(message)); else j.resolve();
    waiting.clear(); client = null;
  }
  // A set goes over in one message, so its outputs share one copy of the recording and are admitted together.
  function send(list) {
    const own = list.filter(j => j.payload); if (!own.length) return;
    try { link.postMessage({ type:'jobs', jobs:own.map(j => j.payload) }); for (const j of own) j.payload = null; }
    catch (e) { for (const j of own) { waiting.delete(j.uid); j.reject(e); } }
  }
  link.onmessageerror = () => stop('The export tab could not return its result.');
  link.onmessage = ({ data }) => {
    if (data.type === 'closed') return stop('Export tab closed. Check Pending exports in the Library to restart saved jobs.');
    if (data.type === 'ready') {
      if (ready) return;
      clearTimeout(bootTimer); ready = true;
      send([...waiting.values()]);
    } else {
      const j = waiting.get(data.uid);
      if (!j) return;
      if (data.type === 'volatile') {
        toast('Keep the export tab open. Storage is unavailable for restarting this job.', {tone:'err'});
        return;
      }
      if (data.type === 'progress') {
        j.started ||= Date.now(); j.p = data.p; j.saving = data.saving; j.checking = data.checking; E.onExport?.({ uid:j.uid, p:j.p, saving:!!j.saving });
      } else {
        waiting.delete(j.uid);
        if (data.type === 'complete') {
          E.lastExport = { ...data.stats, kind:j.kind, blob:data.blob, size:data.size, name:data.name };
          if (!E.quiet) toast('Exported ' + data.name + ' · ' + bytes(data.size), {tone:'ok', ms:5000});
        } else if (data.type === 'failed') { j.reject(Object.assign(new Error(data.error), { uid:data.saved && j.uid })); }
        else if (!j.cancelled) toast('Export cancelled');
        j.resolve(data.type === 'complete');
      }
    }
    paint();
    if (!waiting.size) stop();
  };
  chrome.tabs.onRemoved.addListener(closedByUser);
  addEventListener('pagehide', detach);
  bootTimer = setTimeout(() => stop('The export tab did not start. Please retry.'), 30000);
  const url = chrome.runtime.getURL('editor.html?render=' + key);
  chrome.tabs.create({ url, active:false }).then(tab => {
    tabId = tab.id;
    if (closed && !ready) chrome.tabs.remove(tabId).catch(() => {});
    else if (!closed) chrome.tabs.update(tabId, { autoDiscardable:false }).catch(() => {});
  }).catch(e => stop(e.message));
  return { cancel(uid) {
    const j = waiting.get(uid); if (!j || j.saving || j.cancelled) return; j.cancelled = true; if (ready) link.postMessage({ type:'cancel', uid }); else { j.resolve(); waiting.delete(uid); } paint(); if (!waiting.size) stop();
  }, add(payloads) {
    const list = [], results = payloads.map(payload => new Promise((resolve,reject) => {
      const j = { uid:payload.uid, kind:payload.kind, label:payload.label, p:0, payload, resolve, reject }; waiting.set(j.uid,j); list.push(j);
    }));
    if (ready) send(list);
    paint(); if (!waiting.size) stop();
    return results;
  }};
}

// list: [{ kind, options }]. Resolves when every file is saved; a failed one rejects with what can be tried again in `uid`.
export function enqueueSet(E, list, edit) {
  if (openQuestions(edit?.privacy).length) return list.map(() => Promise.reject(new Error('A cover needs checking before this can be exported.')));
  // Clone before starting the renderer, including playhead, track visibility, user
  // edits and music. A later edit, rename or deletion cannot change these jobs.
  const { rec, dur, vw, vh, fps, t, view, musicFile } = E.S, at = E.ctx, state = { ...edit, rec, dur, vw, vh, fps, t, view, ...edit.music && musicFile && { musicFile } };
  const jobs = structuredClone(list.map(({ kind, options }) => {
    const v = kind === 'vertical' ? 'v' : options.view, framing = v && v !== 'o' && VIDEOS.has(kind) && E.formatLabel?.(v);
    return { type:'job', uid:crypto.randomUUID(), kind, options, label:names[kind] + (framing && kind !== 'vertical' ? ' · ' + framing : ''), name:E.docName(), noMerge:!!E.noMerge,
      ...at && { project:{ project:at.project, branch:at.branch, revision:at.head, source:at.source } }, state };
  }));
  if (at?.head) import('./project-store.js').then(m => m.holdRevision(at.head)).catch(() => {});
  client ||= editorQueue(E);
  return client.add(jobs);
}
// Outputs of one story. Every job carries the same frozen version, so edits made while it renders change nothing.
export async function enqueueStory(E, list, frozen, prints = {}) {
  const { holdRevision } = await import('./project-store.js'); await holdRevision(frozen.at.revision).catch(() => {});
  const jobs = structuredClone(list.map(({ kind, output, options, label }) => ({ type:'job', uid:crypto.randomUUID(), kind, output, options, label, name:E.docName(), project:frozen.at, story:frozen, print:prints[output], state:{} })));
  client ||= editorQueue(E); const done = client.add(jobs); return jobs.map((j, i) => ({ uid:j.uid, done:done[i] }));
}
export const cancelExport = uid => client?.cancel(uid);
export const enqueue = (E, kind, options, edit) => enqueueSet(E, [{ kind, options }], edit)[0];

async function download(blob, name, uid) {
  const url = URL.createObjectURL(blob);
  try {
    const id = await saveUrl(url,name);
    // Remembered, so a tab that closes during the save doesn't lead to the same file being offered twice.
    if (uid) await setState(uid, { download:id, name }).catch(() => {});
    // Chrome may continue to consume the object URL after returning a download id.
    await new Promise((resolve,reject) => {
      let done = false;
      const finish = (state,reason) => {
        if (done) return;
        if (state !== 'complete' && state !== 'interrupted') return;
        done = true;
        chrome.downloads.onChanged.removeListener(changed);
        if (state === 'complete') resolve();
        else reject(new Error(reason === 'USER_CANCELED' ? 'Save cancelled.' : 'Download interrupted. Check the Downloads page.'));
      };
      const changed = d => { if (d.id === id) finish(d.state?.current, d.error?.current); };
      chrome.downloads.onChanged.addListener(changed);
      chrome.downloads.search({id}).then(([d]) => finish(d?.state || 'interrupted', d?.error))
        .catch(e => { chrome.downloads.onChanged.removeListener(changed); reject(e); });
    });
  } finally { URL.revokeObjectURL(url); }
}

async function cleanup(paths) {
  if (!paths.length) return;
  try {
    const dir = await navigator.storage.getDirectory();
    await Promise.allSettled(paths.map(path => dir.removeEntry(path)));
  } catch { /* Private browsing may not expose a file system. */ }
}

async function recoverTempFiles() {
  try {
    const dir = await navigator.storage.getDirectory();
    for await (const name of dir.keys()) {
      const match = /^export-(\d{13})-[\da-f-]{36}\.(mp4|webm)$/.exec(name);
      if (match && Date.now() - Number(match[1]) > 86400000) await cleanup([name]);
    }
  } catch { }
}

async function render(E, job, report) {
  const { S, vid } = E;
  if (job.story) {
    Object.assign(S, { busy:true, cancel:false }); E.tempFiles = []; await document.fonts.load('700 16px Inter');
    const { exportStory } = await import('./story-export.js');
    try {
      const result = await exportStory(job.story, job.output, job.options, { M:await E.loadMB(), job:{ S }, temp:name => E.tempFiles.push(name), progress:p => report(Math.max(0,Math.min(1,p))) }); if (!result || S.cancel) return null;
      job.checking = true; report(1); await verifyExport(result, job.kind, E.loadMB); if (S.cancel) return null;
      job.checking = false; job.saving = true; report(1); await download(result.blob, result.name, job.uid);
      return { ...result, size:result.blob.size, blob:result.blob.size < 32 * 1024 * 1024 ? result.blob : null };
    } finally { await cleanup(E.tempFiles); S.busy = false; }
  }
  E.resetGuideSource();
  Object.assign(S, job.state, { busy:true, dirty:false, cancel:false, ver:S.ver+1 });
  job.state = null;
  E.noMerge = job.noMerge; E.inputs = []; E.tempFiles = [];
  $('#name').value = job.name;
  let videoURL;
  try {
    E.prepEvents(S.rec);
    if (['guide','html','png'].includes(job.kind)) {
      videoURL = URL.createObjectURL(S.rec.blob);
      vid.muted = true;
      await new Promise((resolve,reject) => {
        const done = () => { vid.onloadeddata = vid.onerror = null; clearTimeout(timer); };
        const timer = setTimeout(() => { done(); reject(new Error('The video preview timed out.')); }, 30000);
        vid.onloadeddata = () => { done(); resolve(); };
        vid.onerror = () => { done(); reject(new Error('The recording could not be decoded.')); };
        vid.src = videoURL;
      });
    }
    if (S.cancel) return null;
    await document.fonts.load('700 16px Inter');
    const { exportAs } = await import('./vexport.js');
    E.progress = p => report(Math.max(0,Math.min(1,p)));
    const result = await exportAs(E, job.kind, job.options);
    if (!result || S.cancel) return null;
    job.checking = true; report(1);
    await verifyExport(result, job.kind, E.loadMB);
    if (S.cancel) return null;
    job.checking = false; job.saving = true; report(1);
    await download(result.blob, result.name, job.uid);
    // Keep a small last-export preview for tests and inspection; large disk-backed
    // videos are released immediately, without copying them back through JS memory.
    const size = result.blob.size;
    let blob = null;
    if (size < 32 * 1024 * 1024) {
      // A diagnostic preview failure must never turn a completed download into a failed job.
      try { blob = E.tempFiles.length ? new Blob([await result.blob.arrayBuffer()], {type:result.blob.type}) : result.blob; } catch {}
    }
    return { ...result, size, blob };
  } finally {
    for (const input of E.inputs) input.dispose?.();
    E.inputs.length = 0;
    E.resetGuideSource(); vid.removeAttribute('src'); vid.load();
    if (videoURL) URL.revokeObjectURL(videoURL);
    await cleanup(E.tempFiles);
    S.rec = null; S.busy = false;
  }
}

// An edit of its own for one output: the timeline, drawing functions and cancel flag are shared with nothing else.
async function contextOf(job, E) {
  if (job.story) { const { storyContext } = await import('./story-export.js'), c = await storyContext(job.story, job.output, job.options), own = c.make(); own.S.cancel = !!job.cancelled; own.loadMB = E.loadMB; own.shut = () => { own.release(); c.close(); }; return own; }
  const { createComposer } = await import('./video-compose.js'), S = { ...job.state, busy:true, dirty:false, cancel:!!job.cancelled, playing:false, sel:null, tab:'', ver:1, ci:0 }, C = createComposer(S, { noMerge:() => job.noMerge });
  C.prepEvents(S.rec);
  // `state` is what a drawing worker needs to make the same pictures.
  return { ...C, S, state:{ ...job.state, busy:true, dirty:false, playing:false, sel:null, tab:'', ver:1, ci:0 }, loadMB:E.loadMB, openInput:M => new M.Input({ formats:[M.MP4, M.WEBM, M.MATROSKA], source:new M.BlobSource(S.rec.blob) }) };
}
// The inactive tab owns downloads. It can finish all accepted jobs even if the editor closes.
export function runQueue(E) {
  const params = new URLSearchParams(location.search);
  const key = params.get('render'), retry = params.get('retry');
  if (!key) return;
  const link = channel(key), jobs = [];
  let active = new Set(), draining = false, detached = false, closing = false, retryStatus = '';
  const list = h('div', {style:'margin-top:20px;display:grid;gap:12px'});
  const summary = h('p', {class:'muted',role:'status',style:'margin-top:12px;line-height:1.5'}, retry?'Checking saved job…':'Preparing the renderer…');
  const header = h('div', {style:'display:flex;gap:12px;align-items:center'}, h('img',{src:'/icons/48.png',width:32,height:32,alt:''}),h('h1',{style:'font-size:22px'},'Export queue'));
  const shell = h('main', {style:'max-width:660px;width:100%;padding:36px min(5vw,24px);margin:auto'},header,summary,list);
  $('#app').hidden = true; $('.topbar').hidden = true;
  document.body.style.cssText = 'display:flex;overflow:auto'; document.body.append(shell);
  document.title = 'Export queue · Attention';
  const notify = data => { if (!closing) link.postMessage(data); };
  const leave = () => notify({type:'closed'});
  addEventListener('pagehide',leave,{once:true});
  const boot = retry ? null : setTimeout(() => { detached = true; finish(); }, 30000);
  function finish() {
    if (jobs.length || active.size || !detached || closing) return;
    closing = true; clearTimeout(boot); link.close();
    removeEventListener('pagehide',leave);
    if (retry) {
      summary.textContent = retryStatus || 'Export finished.';
      list.append(h('a', {class:'btn', href:'library.html'}, 'Back to Library'));
      return;
    }
    summary.textContent = 'All jobs finished. This tab can be closed.';
    window.close();
  }
  // Persist every queued job before it starts. The queued snapshots can then
  // survive loss of the renderer even while the first job is still encoding.
  async function prepare(j) {
    try {
      j.release = await claimExport(j.uid);
      if (!j.release) { j.duplicate = true; return; }
      j.saved = await saveExportJob(j);
      if (j.saved) {
        j.recovery.textContent = 'Can be picked up for 24 hours';
        j.recovery.style.color='var(--ok)';
      }
    } catch { j.saved = false; }
    if (!j.saved && !j.cancelled) {
      j.recovery.textContent = 'Restart unavailable';
      j.recovery.style.color='var(--warn-text)';
      notify({type:'volatile',uid:j.uid});
    }
  }
  async function releaseJob(j, forget) {
    await j.prepared;
    try { if (j.saved && forget) await forgetExportJob(j.uid); }
    catch { console.warn('Could not remove export snapshot. It expires automatically.'); }
    finally { j.release?.(); }
  }
  async function cancel(j) {
    if (j.saving || j.cancelled) return;
    j.cancelled = true; j.button.disabled = true; j.msg.textContent = 'Cancelling…';
    if (active.has(j)) { if (j.ctx) j.ctx.S.cancel = true; else E.S.cancel = true; }
    else {
      jobs.splice(jobs.indexOf(j),1); j.row.remove();
      await releaseJob(j,true);
      notify({type:'cancelled', uid:j.uid}); update(); finish();
    }
  }
  function update() {
    summary.textContent = !jobs.length ? 'Finishing exports…' : retry
      ? (jobs[0]?.resume ? 'Carrying on where it stopped. Keep this tab open through download.' : 'Restarting from the beginning. Keep this tab open through download.')
      : 'Keep this tab open through download. You can keep editing in the original tab.';
    document.title = jobs.length ? 'Exports (' + jobs.length + ') · Attention' : 'Export queue · Attention';
  }
  function card(job) {
    const button = job.button = h('button', {class:'btn sm',onclick:()=>cancel(job)}, 'Cancel');
    const bar = job.bar = h('progress', {class:'bar', max:1, 'aria-label':'Progress',style:'grid-column:1/-1;width:100%'});
    const msg = job.msg = h('span',{class:'muted tnum'},'Queued');
    const title = h('b',{style:'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:550'},job.name);
    job.recovery = h('small',{class:'muted',style:'grid-column:1/-1;font-size:12px'},
      retry ? 'Using the original edit snapshot' : 'Saving a restart point…');
    job.row = h('section',{class:'card',style:'padding:16px;display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:12px'},
      h('div',{style:'display:grid;gap:4px;min-width:0'},h('span',{class:'eyebrow'},job.label || names[job.kind]), title),msg,button,bar,job.recovery);
    list.append(job.row);
  }
  const teller = j => {
    let last = 0;
    return p => {
      const now = performance.now();
      if (p > 0 && p < 1 && now - last < 125) return;
      last = now; j.msg.textContent = j.saving ? 'Saving…' : j.checking ? 'Checking file…' : Math.round(p*100) + '%';
      j.bar.value = p;
      if (j.saving) {j.button.disabled = true;j.recovery.textContent='File checked. Waiting for Chrome to finish the download…';}
      notify({uid:j.uid,type:'progress',p,saving:!!j.saving,checking:!!j.checking});
    };
  };
  async function settle(j, result, error) {
    let outcome;
    if (error) {
      retryStatus = error.message || String(error);
      const cancelled = j.cancelled || error.message === 'Save cancelled.';
      if (j.saved && !cancelled && !retry) retryStatus += ' Try again from Pending exports in the Library.';
      outcome = cancelled ? {type:'cancelled'} : {type:'failed',error:retryStatus,saved:!!j.saved};
    } else {
      outcome = result ? {type:'complete',...result} : {type:'cancelled'};
      retryStatus = result ? 'Exported ' + result.name + ' · ' + bytes(result.size) : 'Export cancelled.';
    }
    await releaseJob(j, outcome.type !== 'failed');
    if (outcome.type === 'complete' && j.print) await chrome.storage.local.set({['made_' + j.project.branch + '_' + j.output]:{print:j.print,at:Date.now(),revision:j.project.revision}}).catch(() => {}); // see madeKey
    notify({uid:j.uid,...outcome});
    const at = jobs.indexOf(j); if (at >= 0) jobs.splice(at,1); j.row.remove(); active.delete(j); j.ctx?.shut?.(); j.ctx = null; update();
  }
  // Videos that share media, cuts and frame rate are drawn from one pass over the recording, as many as this device can hold.
  async function videos(first) {
    const M = await E.loadMB(); await document.fonts.load('700 16px Inter');
    const ready = async j => { await j.prepared; if (j.duplicate) throw new Error('This export is already running.'); j.ctx ||= await contextOf(j,E); j.temp ||= []; return j; };
    const batch = [], px = [], timing = timingOf((await ready(first)).ctx);
    for (const j of jobs) {
      if (j !== first && (first.alone || j.alone || !VIDEOS.has(j.kind) || j.cancelled)) continue;
      try { await ready(j); } catch (e) { if (j === first) throw e; continue; }
      if (timingOf(j.ctx) !== timing) continue;
      const L = j.ctx.layout(sizeOf(j),16,viewOf(j)); batch.push(j); px.push(L.W*L.H); if (together(px) < px.length) { batch.pop(); px.pop(); break; }
    }
    for (const j of batch) { active.add(j); j.tell = teller(j); j.tell(0); if (j.saved) j.source = await jobSource(j).catch(() => null); }
    await renderSet(M, batch.map(j => ({ E:j.ctx, kind:j.kind === 'vertical' ? 'mp4' : j.kind, maxSide:sizeOf(j), view:viewOf(j), report:j.tell,
      temp:name => j.temp.push(name), ...j.saved && j.source && { uid:j.uid, source:j.source, resume:!!j.resume },
      stored:p => { j.recovery.textContent = Math.round(p*100) + '% can be picked up later'; },
      done:async r => {
        try {
          if (!r.ok) {
            // One encoder giving up says little about the others, or about this one with the device to itself.
            if ((r.shared || r.error.restart) && !j.alone && !j.cancelled) { j.alone = true; if (r.error.restart) { j.resume = false; await forgetParts(j.uid); } j.ctx = null; active.delete(j); j.msg.textContent = 'Trying again on its own…'; return; }
            throw r.error;
          }
          if (!r.value || j.cancelled) return settle(j,null);
          const label = viewOf(j) !== 'o' && j.kind !== 'vertical' && E.formatLabel?.(viewOf(j)), name = j.kind === 'vertical' ? j.name + ' vertical.mp4' : j.name + (label ? ' ' + label : '') + '.' + j.kind, {blob,stats} = r.value;
          j.checking = true; j.tell(1); await verifyExport(r.value,j.kind,E.loadMB); if (j.cancelled) return settle(j,null);
          j.checking = false; j.saving = true; j.tell(1); await download(blob,name,j.uid);
          let copy = null; if (blob.size < 32*1024*1024) try { copy = new Blob([await blob.arrayBuffer()],{type:blob.type}); } catch {}
          await settle(j,{stats,name,size:blob.size,blob:copy});
        } catch (e) { await settle(j,null,e); } finally { await cleanup(j.temp.splice(0)); }
      } })));
  }
  async function drain() {
    if (draining || !jobs.length) return;
    draining = true;
    while (jobs.length) {
      const j = jobs[0];
      try {
        if (VIDEOS.has(j.kind)) await videos(j);
        else {
          active.add(j); await j.prepared; if (j.duplicate) throw new Error('This export is already running.');
          const tell = teller(j); tell(0); await settle(j, j.cancelled ? null : await render(E,j,tell));
        }
      } catch (error) { await settle(j,null,error); }
    }
    draining = false; finish();
  }
  function admit(list, release) {
    clearTimeout(boot);
    for (const data of list) {
      jobs.push(data); card(data);
      if (release) { data.release=release; data.saved=true; }
      else data.prepared=prepare(data);
    }
    update(); drain();
  }
  async function restart() {
    let release;
    detached=true;
    try {
      release = await claimExport(retry);
      if (!release) throw Error('This export is already running in another tab.');
      const saved = await readExportJob(retry);
      if (!saved.head || !Object.hasOwn(names,saved.head.kind)) throw Error('This export is no longer available.');
      if (saved.body?.story) {
        if (!(saved.head.expires > Date.now())) throw Error('This export is no longer available.');
        const { thickStory } = await import('./story-export.js'), job = { ...saved.body, type:'job', state:{}, story:await thickStory(saved.body.story), resume:params.get('fresh') !== '1' && VIDEOS.has(saved.body.kind) };
        if (!job.resume) await forgetParts(retry).catch(() => {});
        admit([job],release); return;
      }
      const { REC } = await import('./db.js');
      const rec = await REC.get(saved.head.recording);
      const track = saved.body?.state?.music?.source;
      const sound = track ? (await (await import('./project-store.js')).getSound(track))?.blob : null;
      const job = restoreExport(saved,rec,Date.now(),sound); job.resume = params.get('fresh') !== '1' && VIDEOS.has(job.kind);
      if (!job.resume) await forgetParts(retry).catch(() => {});
      admit([job],release);
    } catch (error) {
      release?.();
      retryStatus = error.message || 'Could not restart this export.';
      finish();
    }
  }
  recoverTempFiles();
  if (retry) { restart(); return; }
  link.onmessage = ({data}) => {
    if (data.type === 'jobs') {
      const list = data.jobs.filter(j => Object.hasOwn(names,j.kind)); if (list.length) admit(list);
    } else if (data.type === 'cancel') {
      const j = jobs.find(x => x.uid === data.uid); if (j) cancel(j);
    } else if (data.type === 'detach') { detached = true; finish(); }
  };
  notify({type:'ready'});
}
