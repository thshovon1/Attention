import {h,dialog,toast} from './ui.js';
import {claimExport,forgetExportJob,listExportJobs} from './export-journal.js';

export async function openExportRecovery() {
  const list = h('div', {style:'display:grid;gap:12px;max-height:55vh;overflow-y:auto;padding:3px'});
  const status = h('small',{role:'status',class:'muted'});
  async function refresh() {
    const jobs = await listExportJobs();
    list.replaceChildren(...jobs.map(row));
    status.textContent = jobs.length ? '' : 'No pending exports.';
  }
  function row(job) {
    const sub = job.kind.toUpperCase() + ' · ' + Math.max(1,Math.ceil((job.expires-Date.now())/3600000)) + ' h remaining';
    const restart = h('button',{class:'btn primary sm',disabled:job.active,onclick:async() => {
      restart.disabled = discard.disabled = true;
      try {
        const url = chrome.runtime.getURL('editor.html?render=' + crypto.randomUUID() + '&retry=' + encodeURIComponent(job.uid));
        await chrome.tabs.create({url,active:true});
        list.closest('dialog')?.close();
      } catch { restart.disabled = discard.disabled = false; status.textContent='Couldn’t open the renderer. Please try again.'; }
    }}, job.active ? 'Exporting…' : 'Restart');
    const discard = h('button',{class:'btn ghost sm',disabled:job.active,onclick:async() => {
      let release;
      try {
        release = await claimExport(job.uid);
        if (!release) { status.textContent='This export is already running.'; return; }
        await forgetExportJob(job.uid); await refresh();
      }
      catch { status.textContent='Couldn’t clear the export.'; }
      finally { release?.(); }
    }},'Dismiss');
    return h('section',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap'},
      h('div',{style:'flex:1 1 170px;min-width:0'},h('b',{style:'display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden'},job.name),
        h('small',{class:'muted'},sub)),discard,restart);
  }
  const onFocus=()=>{ if(list.isConnected) refresh().catch(()=>{status.textContent='Reopen Pending exports to refresh the list.';}); };
  try {
    await refresh();
    window.addEventListener('focus',onFocus);
    await dialog({title:'Pending exports',wide:true,
      text:'Jobs stay here for 24 hours. Restart uses the original recording and the edits saved when you queued it. Rendering starts again from the beginning. Dismiss removes only the saved job.',
      body:h('div',{},list,status),actions:[{label:'Close',value:false}]});
  } catch { toast('Could not read pending exports.',{tone:'err'}); }
  finally { window.removeEventListener('focus',onFocus); }
}
