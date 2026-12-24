// Disposable derived media: picture tiles (P1) and preview copies of recordings (P2). Everything here can be deleted at any
// time and is made again from the originals, which live elsewhere. Kept private to the extension, capped and swept.
//   items  { key, id, kind, size, used, done, meta }      parts  { key, name, blob, bytes }
const NAME = 'attention-cache', CAP = 1.2e9;
let opening = null;
const open = () => opening ||= new Promise((ok, no) => {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('items', { keyPath: 'key' }).createIndex('id', 'id'); d.createObjectStore('parts', { keyPath: ['key', 'name'] }); };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; ok(r.result); }; r.onerror = () => { opening = null; no(r.error); }; r.onblocked = () => {};
});
async function tx(names, mode, run) {
  const d = await open();
  return new Promise((ok, no) => { const t = d.transaction(names, mode, mode === 'readwrite' ? { durability: 'relaxed' } : undefined); let out; t.oncomplete = () => ok(out?.result); t.onabort = () => no(t.error || Error('Cache write stopped')); try { out = run(t); } catch (e) { try { t.abort(); } catch { } no(e); } });
}
const range = key => IDBKeyRange.bound([key], [key, []]);
export const cacheItem = key => tx('items', 'readonly', t => t.objectStore('items').get(key));
export const cachePart = (key, name) => tx('parts', 'readonly', t => t.objectStore('parts').get([key, name])).then(r => r?.blob || null);
export async function cacheParts(key, names) {
  const out = new Map(); await tx('parts', 'readonly', t => { for (const n of names) { const r = t.objectStore('parts').get([key, n]); r.onsuccess = () => { if (r.result) out.set(n, r.result.blob); }; } }); return out;
}
// Parts are written first and the item is marked done afterwards, so an interrupted build is never mistaken for a whole one.
export const cacheAdd = (key, parts) => tx('parts', 'readwrite', t => { for (const [name, blob] of parts) t.objectStore('parts').put({ key, name, blob, bytes: blob.size }); });
export const cacheStart = item => tx(['items', 'parts'], 'readwrite', t => { t.objectStore('parts').delete(range(item.key)); t.objectStore('items').put({ size: 0, done: false, used: Date.now(), ...item }); });
export const cacheUpdate = (key, patch) => tx('items', 'readwrite', t => { const s = t.objectStore('items'), r = s.get(key); r.onsuccess = () => { if (r.result) s.put({ ...r.result, used: Date.now(), ...patch }); }; });
export const cacheDrop = keys => keys.length ? tx(['items', 'parts'], 'readwrite', t => { for (const k of keys) { t.objectStore('items').delete(k); t.objectStore('parts').delete(range(k)); } }) : Promise.resolve();
const all = () => tx('items', 'readonly', t => t.objectStore('items').getAll());
export async function cacheForget(ids) { const want = new Set([ids].flat()); await cacheDrop((await all()).filter(r => want.has(r.id)).map(r => r.key)); }
export async function cacheUsage() { return (await all()).reduce((n, r) => n + (r.size || 0), 0); }
export const cacheClear = async () => cacheDrop((await all()).map(r => r.key));
// Oldest first, never what the caller is using. The cap also follows free space, so a cache can't crowd out a recording.
export async function cacheTrim({ keep = [], cap = CAP, need = 0 } = {}) {
  const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.().catch(() => ({})) || {}, rows = (await all()).sort((a, b) => a.used - b.used), held = new Set(keep), gone = [];
  let total = rows.reduce((n, r) => n + (r.size || 0), 0) + need, free = quota - usage;
  for (const r of rows) { if (total <= cap && free > 5e8) break; if (held.has(r.key)) continue; gone.push(r.key); total -= r.size || 0; free += r.size || 0; }
  await cacheDrop(gone); return gone;
}
// Startup: drop what belongs to media that is gone or was replaced. `valid(row)` decides.
export const cacheSweep = async valid => { const gone = (await all()).filter(r => !valid(r)).map(r => r.key); await cacheDrop(gone); return gone.length; };
