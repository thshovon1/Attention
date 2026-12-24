// Launch the browser write at the edit boundary. Keep a short-lived fallback only
// while a write is outstanding on page exit, or when local extension storage is full.
const key = id => 'edit_' + id;
const backup = id => 'attention-unsaved-' + id;
function remember(id, state) {
  try { localStorage.setItem(backup(id), JSON.stringify(state)); return true; } catch { return false; }
}
// Kept from the moment of the change until it is saved, because a page that is closing can't finish a database write.
export const keepDraft = (slot, state, at) => remember(slot, { ...state, _at: Math.max(Date.now(), (at.edit?.created || 0) + 1), _base: at.base });
export function clearDraft(id) { try { localStorage.removeItem(backup(id)); } catch {} }
export function clearDrafts() {
  try { for(const k of Object.keys(localStorage)) if (k.startsWith('attention-unsaved-')) localStorage.removeItem(k); } catch {}
}
// In a project the edit belongs to one branch, and so does its recovery copy.
export async function readProjectEdit(ctx, id) {
  const { readAssetEdit } = await import('./project-store.js'), { contextKey } = await import('./context.js');
  const at = await readAssetEdit(ctx, id), slot = contextKey({ project: at.project, branch: at.branch, asset: id });
  let draft; try { draft = JSON.parse(localStorage.getItem(backup(slot))); } catch {}
  if (draft?._at > at.edit.created && draft._base === at.base) { const { _at, _base, ...state } = draft; return { ...at, state, slot, recovered: true }; }
  if (draft) { if (draft._at > at.edit.created) return { ...at, state: at.edit.data, slot, recovered: false, stale: draft }; clearDraft(slot); }
  return { ...at, state: at.edit.data, slot, recovered: false };
}
// Saves one asset of a branch in order, always as the newest state, each write naming the version it follows.
export function projectWriter(at, id, kind) {
  let chain = Promise.resolve(), newest = null;
  return (_, { _at, _base, ...state }) => {
    const mine = newest = {};
    return chain = chain.catch(() => {}).then(async () => {
      if (newest !== mine) return; // a later change is already waiting
      const { saveAssetEdit } = await import('./project-store.js');
      Object.assign(at, await saveAssetEdit(at, id, kind, state, { head: at.head, base: at.base }));
    });
  };
}
export async function readEdit(id) {
  const stored=(await chrome.storage.local.get(key(id)))[key(id)];
  let draft;
  try { draft=JSON.parse(localStorage.getItem(backup(id))); } catch {}
  if (draft?.segs?.length && draft._at > (stored?._at || 0)) return {state:draft,recovered:true};
  if(draft) clearDraft(id);
  return {state:stored,recovered:false};
}
export function editGuard(status, failed, {write=(id,state)=>chrome.storage.local.set({[key(id)]:state}), slot=id=>id, base=()=>undefined, conflict=null}={}) {
  let pending=null, epoch=0, warning=false, stamp=0, hide=null;
  function checkpoint() {
    if (pending) return remember(slot(pending.id), pending.state);
    return true;
  }
  function save(id, value) {
    const token=++epoch;
    stamp=Math.max(Date.now(),stamp+1);
    const state={...value, _at:stamp, ...(base()!==undefined && {_base:base()})};
    pending={id,state};
    status('Saving…');
    const finish=()=>{
      if (token!==epoch) return;
      pending=null; warning=false; hide?.(); hide=null; clearDraft(slot(id)); status('Saved');
    };
    const error=reason=>{
      if (token!==epoch) return;
      const hasCopy=checkpoint();
      if (conflict && reason?.name==='StaleHead') {
        status('Changed elsewhere');
        const {_at,_base,...draft}=pending.state;
        return conflict(draft,()=>{pending=null;clearDraft(slot(id));});
      }
      status('Save failed');
      if (!warning) {
        warning=true;
        hide?.(); hide=failed(hasCopy,()=>{ warning=false; if(pending) save(pending.id,pending.state); });
      }
    };
    try { return Promise.resolve(write(id,state)).then(finish,error); }
    catch(e) { error(e); return Promise.resolve(); }
  }
  return {save,checkpoint, get pending(){return !!pending;}, retry(){ if(pending){warning=false;return save(pending.id,pending.state);} }};
}
