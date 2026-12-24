// One extension renderer per active editor. Both endpoints use structured clone, so
// media is handed off as immutable Blob references and never base64-encoded for IPC.
import { $, h, icon, toast } from './ui.js';
import { saveUrl } from './save.js';
import { saveExportJob, readExportJob, forgetExportJob, restoreExport, claimExport } from './export-journal.js';
import { verifyExport } from './export-verify.js';

const names = { mp4:'MP4', webm:'WebM', gif:'GIF', vertical:'Vertical', html:'Interactive page', guide:'Guide', png:'PNG', captions:'Captions' };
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
    const j = [...waiting.values()].find(x => !x.cancelled);
    if (!j || j.saving) return;
    j.cancelled = true;
    if (ready) link.postMessage({ type:'cancel', uid:j.uid });
    else { j.resolve(); waiting.delete(j.uid); }
    toast('Export cancelled');
    paint();
    if (!waiting.size) stop();
  }}, 'Cancel');
  const row = h('div', { style:'display:flex;align-items:center;gap:10px;max-width:100%;flex-wrap:wrap' },title,bar,status,cancel,more);
  // Captions and tracking use this HUD for foreground tasks. Give it back immediately.
  function paint() {
    if (E.S.busy || closed) return;
    const jobs = [...waiting.values()].filter(x => !x.cancelled), j = jobs[0];
    if (!j) {
      if (row.isConnected) { hud.hidden = true; row.remove(); }
      return;
    }
    if (!row.isConnected) hud.replaceChildren(row);
    if (hud.hidden) hud.hidden = false;
    title.textContent = names[j.kind];
    if (j.p > 0) bar.value = j.p; else bar.removeAttribute('value');
    cancel.disabled = !!j.saving;
    const left = j.p > .03 && j.started ? Math.ceil((Date.now() - j.started) / 1000 * (1 - j.p) / j.p) : null;
    status.textContent = j.saving ? 'Saving…' : j.checking ? 'Checking file…' : j.p ? Math.round(j.p * 100) + '%' +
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
  function send(j) {
    try { link.postMessage(j.payload); j.payload = null; }
    catch (e) { waiting.delete(j.uid); j.reject(e); }
  }
  link.onmessageerror = () => stop('The export tab could not return its result.');
  link.onmessage = ({ data }) => {
    if (data.type === 'closed') return stop('Export tab closed. Check Pending exports in the Library to restart saved jobs.');
    if (data.type === 'ready') {
      if (ready) return;
      clearTimeout(bootTimer); ready = true;
      for (const job of waiting.values()) send(job);
    } else {
      const j = waiting.get(data.uid);
      if (!j) return;
      if (data.type === 'volatile') {
        toast('Keep the export tab open. Storage is unavailable for restarting this job.', {tone:'err'});
        return;
      }
      if (data.type === 'progress') {
        j.started ||= Date.now(); j.p = data.p; j.saving = data.saving; j.checking = data.checking;
      } else {
        waiting.delete(j.uid);
        if (data.type === 'complete') {
          E.lastExport = { ...data.stats, kind:j.kind, blob:data.blob, size:data.size, name:data.name };
          toast('Exported ' + data.name + ' · ' + bytes(data.size), {tone:'ok', ms:5000});
        } else if (data.type === 'failed') { j.reject(new Error(data.error)); }
        else if (!j.cancelled) toast('Export cancelled');
        j.resolve();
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
  return { add(payload) {
    return new Promise((resolve,reject) => {
      const j = { uid:payload.uid, kind:payload.kind, p:0, payload, resolve, reject };
      waiting.set(j.uid,j); if (ready) send(j);
      paint(); if (!waiting.size) stop();
    });
  }};
}

export function enqueue(E, kind, options, edit) {
  // Clone before starting the renderer, including playhead, track visibility, user
  // edits and music. A later edit, rename or deletion cannot change this job.
  const { rec, dur, vw, vh, fps, t, view } = E.S;
  const job = structuredClone({ type:'job', uid:crypto.randomUUID(), kind, options, name:E.docName(), noMerge:!!E.noMerge,
    state:{ ...edit, rec, dur, vw, vh, fps, t, view } });
  client ||= editorQueue(E);
  return client.add(job);
}

async function download(blob, name) {
  const url = URL.createObjectURL(blob);
  try {
    const id = await saveUrl(url,name);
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
    await download(result.blob, result.name);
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

// The inactive tab owns downloads. It can finish all accepted jobs even if the editor closes.
export function runQueue(E) {
  const params = new URLSearchParams(location.search);
  const key = params.get('render'), retry = params.get('retry');
  if (!key) return;
  const link = channel(key), jobs = [];
  let active = null, detached = false, closing = false, retryStatus = '';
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
    if (jobs.length || active || !detached || closing) return;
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
        j.recovery.textContent = 'Restart available for 24 hours';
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
    if (active === j) E.S.cancel = true;
    else {
      jobs.splice(jobs.indexOf(j),1); j.row.remove();
      await releaseJob(j,true);
      notify({type:'cancelled', uid:j.uid}); update(); finish();
    }
  }
  function update() {
    summary.textContent = !jobs.length ? 'Finishing exports…' : retry
      ? 'Restarting from the beginning. Keep this tab open through download.'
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
      h('div',{style:'display:grid;gap:4px;min-width:0'},h('span',{class:'eyebrow'},names[job.kind]), title),msg,button,bar,job.recovery);
    list.append(job.row);
  }
  async function drain() {
    if (active || !jobs.length) return;
    const j = active = jobs[0], send = data => notify({uid:j.uid,...data});
    let last = 0;
    const progress = p => {
      const now = performance.now();
      if (p > 0 && p < 1 && now - last < 125) return;
      last = now; j.msg.textContent = j.saving ? 'Saving…' : j.checking ? 'Checking file…' : Math.round(p*100) + '%';
      j.bar.value = p;
      if (j.saving) {j.button.disabled = true;j.recovery.textContent='File checked. Waiting for Chrome to finish the download…';}
      send({type:'progress',p,saving:!!j.saving,checking:!!j.checking});
    };
    let outcome;
    try {
      await j.prepared;
      if (j.duplicate) throw new Error('This export is already running.');
      progress(0);
      const result = j.cancelled ? null : await render(E,j,progress);
      outcome = result ? {type:'complete',...result} : {type:'cancelled'};
      retryStatus = result ? 'Exported ' + result.name + ' · ' + bytes(result.size) : 'Export cancelled.';
    } catch (error) {
      retryStatus = error.message || String(error);
      const cancelled = j.cancelled || error.message === 'Save cancelled.';
      if (j.saved && !cancelled && !retry) retryStatus += ' Restart from Pending exports in the Library.';
      outcome = cancelled ? {type:'cancelled'} : {type:'failed',error:retryStatus};
    } finally {
      await releaseJob(j, outcome?.type !== 'failed');
      send(outcome);
      jobs.shift(); j.row.remove(); active = null;
      update(); if (jobs.length) drain(); else finish();
    }
  }
  function admit(data, release) {
    clearTimeout(boot);
    jobs.push(data); card(data); update();
    if (release) { data.release=release; data.saved=true; }
    else data.prepared=prepare(data);
    drain();
  }
  async function restart() {
    let release;
    detached=true;
    try {
      release = await claimExport(retry);
      if (!release) throw Error('This export is already running in another tab.');
      const saved = await readExportJob(retry);
      if (!saved.head || !Object.hasOwn(names,saved.head.kind)) throw Error('This export is no longer available.');
      const { REC } = await import('./db.js');
      const rec = await REC.get(saved.head.recording);
      admit(restoreExport(saved,rec),release);
    } catch (error) {
      release?.();
      retryStatus = error.message || 'Could not restart this export.';
      finish();
    }
  }
  recoverTempFiles();
  if (retry) { restart(); return; }
  link.onmessage = ({data}) => {
    if (data.type === 'job' && Object.hasOwn(names,data.kind)) {
      admit(data);
    } else if (data.type === 'cancel') {
      const j = jobs.find(x => x.uid === data.uid); if (j) cancel(j);
    } else if (data.type === 'detach') { detached = true; finish(); }
  };
  notify({type:'ready'});
}
