import { toast } from './ui.js';
document.querySelector('#recover-exports')?.addEventListener('click',async()=>{
  try {await (await import('./export-recovery.js')).openExportRecovery();}
  catch {toast('Couldn’t load export recovery. Check storage and try again.',{tone:'err'});}
});
