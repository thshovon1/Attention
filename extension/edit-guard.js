// Launch the browser write at the edit boundary. Keep a short-lived fallback only
// while a write is outstanding on page exit, or when local extension storage is full.
const key = id => 'edit_' + id;
const backup = id => 'attention-unsaved-' + id;
function remember(id, state) {
  try { localStorage.setItem(backup(id), JSON.stringify(state)); return true; } catch { return false; }
}
export function clearDraft(id) { try { localStorage.removeItem(backup(id)); } catch {} }
export function clearDrafts() {
  try { for(const k of Object.keys(localStorage)) if (k.startsWith('attention-unsaved-')) localStorage.removeItem(k); } catch {}
}
export async function readEdit(id) {
  const stored=(await chrome.storage.local.get(key(id)))[key(id)];
  let draft;
  try { draft=JSON.parse(localStorage.getItem(backup(id))); } catch {}
  if (draft?.segs?.length && draft._at > (stored?._at || 0)) return {state:draft,recovered:true};
  if(draft) clearDraft(id);
  return {state:stored,recovered:false};
}
export function editGuard(status, failed) {
  let pending=null, epoch=0, warning=false, stamp=0;
  function checkpoint() {
    if (pending) return remember(pending.id, pending.state);
    return true;
  }
  function save(id, value) {
    const token=++epoch;
    stamp=Math.max(Date.now(),stamp+1);
    const state={...value, _at:stamp};
    pending={id,state};
    status('Saving…');
    const finish=()=>{
      if (token!==epoch) return;
      pending=null; warning=false; clearDraft(id); status('Saved');
    };
    const error=()=>{
      if (token!==epoch) return;
      const hasCopy=checkpoint();
      status(hasCopy?'Retry save':'Save failed');
      if (!warning) {
        warning=true;
        failed(hasCopy,()=>{ warning=false; if(pending) save(pending.id,pending.state); });
      }
    };
    try { return Promise.resolve(chrome.storage.local.set({[key(id)]:state})).then(finish,error); }
    catch { error(); return Promise.resolve(); }
  }
  return {save,checkpoint, get pending(){return !!pending;}, retry(){ if(pending){warning=false;return save(pending.id,pending.state);} }};
}
