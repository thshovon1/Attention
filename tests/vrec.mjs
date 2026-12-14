// Shared by the video editor tests: gives extension pages a REC.put(record) that files a recording in the extension's database
// (IndexedDB 'snapreel', store 'recordings'), as the recorder does. Install with: await ctx.addInitScript(recStore)
export function recStore() {
  if (location.protocol !== 'chrome-extension:' || globalThis.REC) return;
  const open = () => new Promise((res, rej) => { const r = indexedDB.open('snapreel', 3); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    r.onupgradeneeded = () => { const d = r.result; for (const n of ['frames', 'recordings', 'live']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: ['r', 'i'] }); }; });
  globalThis.REC = { put: async rec => { const db = await open(); await new Promise((res, rej) => { const t = db.transaction('recordings', 'readwrite'); t.objectStore('recordings').put(rec); t.oncomplete = res; t.onerror = () => rej(t.error); }); db.close(); } };
}
