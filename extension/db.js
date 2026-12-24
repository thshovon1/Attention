import { safeLines, needsMask } from './library-privacy.js';
import { clearExportJobs, deleteExportJobs } from './export-journal.js';
import { clearDraft, clearDrafts } from './edit-guard.js';
let ensureSafeIndex;
let DB, REC, CHUNKS, LIVE, RecStore;
(() => {
  let p;
  const media = ['frames', 'recordings'];
  const tables = n => [n, n + '-index', n + '-search'];
  // Lists never retain source files, versions, event logs or line-box geometry. Text
  // has its own store so the first search pays for reading it, not every popup.
  const summary = f => {
    const { id, name, title, url, w, h, created, updated, thumb, pinned, keep, named, aiNamed, mode, duration, page } = f;
    const masked = needsMask(f);
    const links = [...new Set((f.board?.items || []).map(item => item.id).filter(id => id && id !== f.id))];
    return { id, name, title, url, w, h, created: created || 0, updated, thumb:masked?null:thumb, masked, links, visibleV4:true, pinned, keep, named, aiNamed, mode, duration, page,
      size: f.blob?.size ?? f.src?.size ?? f.size ?? 0, camSize: f.camBlob?.size || 0, versions: f.versions?.length || 0,
      live: !!f.live, hasTranscript: !!f.transcript?.length, changed: Date.now() };
  };
  function catalogue(t, n, f) {
    t.objectStore(n + '-index').put(summary(f));
    const text = t.objectStore(n + '-search');
    if (n === 'recordings' && f.transcript?.length) text.put({ id: f.id, transcript: f.transcript.map(({ t0, text }) => ({ t0, text })) });
    else if (n === 'frames' && f.text?.length) text.put({ id: f.id, visibleV4:true, words: safeLines(f).map(l => l.s).join('\n') });
    else text.delete(f.id);
  }
  // v4 adds rebuildable indices to the existing v3 database. Upgrading leaves
  // originals untouched. An interrupted migration rolls back as one transaction.
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('snapreel', 4);
    r.onupgradeneeded = () => {
      const d = r.result, t = r.transaction;
      for (const n of [...media, 'live']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: ['r', 'i'] });
      for (const n of media) {
        const s = d.createObjectStore(n + '-index', { keyPath: 'id' });
        for (const key of ['created', 'changed']) s.createIndex(key, key);
        d.createObjectStore(n + '-search', { keyPath: 'id' });
        const next = t.objectStore(n).openCursor();
        next.onsuccess = () => {
          const c = next.result;
          if (c) { catalogue(t, n, c.value); c.continue(); }
        };
      }
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); p = null; }; res(r.result); };
    r.onerror = () => { p = null; rej(r.error); };
    r.onblocked = () => console.warn('Attention: database upgrade waiting for another page to close');
  }));
  const transaction = async (names, mode, run) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(names, mode);
      t.onabort = () => rej(t.error || new Error('Storage transaction aborted'));
      try {
        const result = run(t);
        t.oncomplete = () => res(result?.result);
      } catch (e) { t.abort(); rej(e); }
    });
  };
  const put = (t, n, f) => {
    const req = t.objectStore(n).put(f);
    if (media.includes(n)) catalogue(t, n, f);
    return req;
  };
  const visible = (n, f) => n === 'frames' && !f.visibleV4 ? {...f, thumb: null, masked:true} : f;
  // Existing 3.0 profiles already have schema v4. Reindex from originals in
  // bounded transactions. Each read happens in the same transaction as the
  // index writes so a concurrent edit or delete cannot resurrect stale text.
  let checking;
  ensureSafeIndex = () => checking ||= (async () => {
    const upgrade=async()=>{
      if ((await chrome.storage.local.get('safeIndex4')).safeIndex4) return;
      const rows = await transaction('frames-index','readonly', t => t.objectStore('frames-index').getAll());
      const ids=rows.filter(row => !row.visibleV4).map(row => row.id);
      for (let i=0; i<ids.length; i+=24) {
        await transaction(tables('frames'),'readwrite', t => {
          for (const id of ids.slice(i,i+24)) {
            const req=t.objectStore('frames').get(id);
            req.onsuccess=()=>{if(req.result) catalogue(t,'frames',req.result);};
          }
        });
      }
      await chrome.storage.local.set({safeIndex4:true}).catch(()=>{});
    };
    if (navigator.locks) await navigator.locks.request('attention-safe-index',upgrade);
    else await upgrade();
  })().catch(e=>{checking=null; throw e;});
  const store = n => {
    const all = media.includes(n) ? tables(n) : [n];
    const read = (fn, name = n) => transaction(name, 'readonly', t => fn(t.objectStore(name)));
    return {
      put: async f => {
        const result = await transaction(all, 'readwrite', t => put(t,n,f));
        if (n==='frames' && globalThis.location?.pathname?.endsWith('/studio.html')) {
          // Only the ID crosses tabs. Each preview rereads the committed visibility flags.
          try {
            const channel = new BroadcastChannel('attention-library-v4');
            channel.postMessage({id:f.id}); channel.close();
          } catch { /* Other tabs also refresh on visibilitychange. */ }
        }
        return result;
      },
      get: id => read(s => s.get(id)), all: q => read(s => s.getAll(q)),
      del: async id => {
        await transaction(all, 'readwrite', t => { for (const name of all) t.objectStore(name).delete(id); });
        if(n==='recordings') {clearDraft(id); await deleteExportJobs(id).catch(e=>console.warn('Export cleanup',e));}
      },
      count: () => read(s => s.count()), keys: () => read(s => s.getAllKeys()),
      ...(media.includes(n) && {
        summary,
        summaries: since => read(s => since ? s.index('changed').getAll(IDBKeyRange.lowerBound(since)) : s.getAll(), n + '-index').then(rows => rows.map(f => visible(n,f))),
        searchText: () => read(s => s.getAll(), n + '-search').then(rows => n==='frames' ? rows.filter(f=>f.visibleV4) : rows),
        recent: async limit => {
          if (!(limit > 0)) return [];
          const items = [];
          await read(s => {
            const r = s.index('created').openCursor(null, 'prev');
            r.onsuccess = () => {
              const c = r.result;
              if (c) { items.push(visible(n,c.value)); if (items.length < limit) c.continue(); }
            };
          }, n + '-index');
          return items;
        },
      }),
    };
  };
  DB = store('frames'); REC = store('recordings'); CHUNKS = store('chunks'); LIVE = store('live');
  const range = r => IDBKeyRange.bound([r, 0], [r, Infinity]);

  // Media chunks are Blob handles. Joining them avoids buffering a whole recording
  // in JS. Commit all tracks, text and cleanup together, including crash recovery.
  async function assemble(id, meta = {}) {
    const keys = [id, id + '-cam', id + '-ev'];
    const [parts, cam, log] = await Promise.all(keys.map(k => CHUNKS.all(range(k))));
    let file;
    if (parts.length) {
      const type = (meta.mime || 'video/webm').split(';')[0], blob = new Blob(parts.map(x => x.b), { type });
      const camBlob = cam.length ? new Blob(cam.map(x => x.b), { type: (meta.camera?.mime || 'video/webm').split(';')[0] }) : null;
      const events = log.length ? log.flatMap(x => x.events || []) : meta.events || [];
      const transcript = log.length ? log.flatMap(x => x.transcript || []) : meta.transcript || [];
      const name = meta.name || 'Recording ' + new Date(meta.created || Date.now()).toLocaleString();
      file = { id, name, blob, mime: type, duration: meta.acc || meta.duration || parts.length, size: blob.size, created: meta.created || Date.now(),
        w: meta.w || 0, h: meta.h || 0, mic: !!meta.mic, cam: !!meta.cam, events, cssW: meta.cssW || 0, fps: meta.fps || 30,
        mode: meta.mode || '', page: meta.page || null, recovered: !!meta.recovered, ...camBlob && { camBlob },
        ...meta.camera && { camera: meta.camera }, ...transcript.length && { transcript } };
    }
    await transaction([...tables('recordings'), 'chunks', 'live'], 'readwrite', t => {
      if (file) put(t, 'recordings', file);
      for (const k of keys) t.objectStore('chunks').delete(range(k));
      t.objectStore('live').delete(id);
    });
    return file ? id : null;
  }
  async function recover(all = false) {
    const out = [];
    for (const l of await LIVE.all()) {
      if (!all && Date.now() - (l.hb || 0) < 90000) continue;
      try { const id = await assemble(l.id, { ...l, recovered: true, name: 'Recovered recording ' + new Date(l.created || Date.now()).toLocaleString() }); if (id) out.push(id); }
      catch (e) { console.warn('Recovery failed', e); }
    }
    return out;
  }
  async function clearAll() {
    const names = [...media.flatMap(tables), 'chunks', 'live'];
    await transaction(names, 'readwrite', t => { for (const n of names) t.objectStore(n).clear(); });
    await chrome.storage.local.remove(['projectFolders','projects4','projectLast4']);
    clearDrafts();
    await clearExportJobs();
  }
  // No replacement is allowed on archive restore, even if an ID collides.
  const importAssets = assets => transaction(media.flatMap(tables),'readwrite', t => {
    for (const f of assets) {
      const n = f.src ? 'frames' : 'recordings';
      t.objectStore(n).add(f); catalogue(t,n,f);
    }
  });
  RecStore = { assemble, recover, clearAll, importAssets };
})();
// Small JPEG preview used by the popup and the Studio strip, so full-size screenshots aren't decoded just to show a thumbnail.
async function makeThumb(src) {
  const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
  const W = bmp.width, H = bmp.height, tw = Math.min(320, W), sh = Math.min(H, W * 1.25), th = Math.max(1, Math.round(sh * tw / W));
  const c = new OffscreenCanvas(tw, th), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, W, sh, 0, 0, tw, th);
  if (src instanceof Blob) bmp.close();
  return c.convertToBlob({ type: 'image/jpeg', quality: .82 });
}
// File names from a pattern: {site} {title} {date} {time} {kind}
function makeName(pattern, o = {}) {
  const d = new Date(o.when || Date.now()), p = n => String(n).padStart(2, '0');
  let site = ''; try { site = new URL(o.url).hostname.replace(/^www\./, ''); } catch { }
  const v = { site: site || (o.kind === 'Recording' ? 'Screen' : 'page'), title: String(o.title || '').slice(0, 60), date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`, kind: o.kind || 'Screenshot' };
  const s = String(pattern || '{site} {date} {time}').replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  return s || v.kind;
}

// A readable default name from the page: its title without the site suffix ("Dashboard — Northwind" → "Dashboard").
// A page with no real title (Chrome then reports its URL) is named after its site, or, on a bare IP, localhost or file, its last path segment.
function pageName(title = '', url = '') {
  let u = null; try { u = new URL(url); } catch { }
  const host = u?.hostname.replace(/^www\./, '') || '', bare = s => s.replace(/^[a-z][\w+.-]*:\/+/i, '').replace(/^www\./, '').replace(/\/$/, '');
  const t = String(title).trim();
  if (!t || (u && (bare(t) === bare(url) || (!/\s/.test(t) && bare(t).startsWith(bare(u.host || u.pathname)))))) {
    const named = host.includes('.') && !/^[\d.]+$|^\[/.test(host);
    let seg = ''; try { seg = decodeURIComponent(u?.pathname.split('/').filter(Boolean).pop() || ''); } catch { }
    seg = seg.replace(/\.\w{1,5}$/, '').replace(/[-_+]+/g, ' ').trim();
    return ((named ? host : seg && seg[0].toUpperCase() + seg.slice(1)) || host || 'Untitled').slice(0, 80);
  }
  const parts = t.split(/\s+[|·•–—-]\s+/).map(s => s.trim()).filter(Boolean);
  const site = host.split('.').slice(-2, -1)[0] || '';
  const best = parts.find(p => p.toLowerCase().replace(/\s/g, '') !== site.toLowerCase()) || parts[0];
  return (best || host || 'Untitled').slice(0, 80);
}

export { ensureSafeIndex, DB, REC, CHUNKS, LIVE, RecStore, makeThumb, makeName, pageName };
