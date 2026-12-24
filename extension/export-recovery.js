import {h,clock,dialog,toast} from './ui.js';
import {claimExport,forgetExportJob,listExportJobs} from './export-journal.js';

export async function openExportRecovery() {
  const list = h('div', {style:'display:grid;gap:12px;max-height:55vh;overflow-y:auto;padding:3px'});
  const status = h('small',{role:'status',class:'muted'});
  async function refresh() {
    const jobs = await listExportJobs({inspect:true});
    list.replaceChildren(...jobs.map(row));
    status.textContent = jobs.length ? '' : 'No pending exports.';
  }
  function row(job) {
    const can = !job.active && job.source === 'same', some = can && job.finished > 0, buttons = [];
    const sub = job.kind.toUpperCase() + ' · ' + Math.max(1,Math.ceil((job.expires-Date.now())/3600000)) + ' h remaining' +
      (some ? ' · ' + clock(job.finished) + ' of ' + clock(job.length) + ' is finished' : '') +
      (job.source === 'missing' ? ' · The recording is no longer here' : job.source === 'changed' ? ' · The recording has changed since' : '');
    const run = async fresh => {
      for (const b of [...buttons,discard]) b.disabled = true;
      try {
        const url = chrome.runtime.getURL('editor.html?render=' + crypto.randomUUID() + '&retry=' + encodeURIComponent(job.uid) + (fresh ? '&fresh=1' : ''));
        await chrome.tabs.create({url,active:true});
        list.closest('dialog')?.close();
      } catch { for (const b of [...buttons,discard]) b.disabled = false; status.textContent='Couldn’t open the renderer. Please try again.'; }
    };
    const button = (label,cls,onclick) => buttons.push(h('button',{class:'btn sm '+cls,disabled:job.active,onclick},label));
    if (job.active) button('Exporting…','primary',null);
    else if (some) { button('Resume','primary',()=>run(false)); button('Restart','ghost',()=>run(true)); }
    else if (can) button('Restart','primary',()=>run(true));
    else if (job.source === 'changed') button('Review source','primary',async()=>{ await chrome.tabs.create({url:job.story ? chrome.runtime.getURL('story.html#?project='+encodeURIComponent(job.story.project)+'&branch='+encodeURIComponent(job.story.branch)) : chrome.runtime.getURL('editor.html#'+job.recording),active:true}); list.closest('dialog')?.close(); });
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
        h('small',{class:'muted'},sub)),discard,...buttons);
  }
  const onFocus=()=>{ if(list.isConnected) refresh().catch(()=>{status.textContent='Reopen Pending exports to refresh the list.';}); };
  try {
    await refresh();
    window.addEventListener('focus',onFocus);
    await dialog({title:'Pending exports',wide:true,
      text:'Jobs stay here for 24 hours and use the recording and edits as they were when you queued them. Resume keeps the part that was already made. Restart begins again. Dismiss removes only the saved job.',
      body:h('div',{},list,status),actions:[{label:'Close',value:false}]});
  } catch { toast('Could not read pending exports.',{tone:'err'}); }
  finally { window.removeEventListener('focus',onFocus); }
}
