import { safeLines, needsMask } from './library-privacy.js';
import { cacheForget, cacheClear } from './cache-store.js';
import { clearExportJobs, deleteExportJobs } from './export-journal.js';
import { clearDraft, clearDrafts } from './edit-guard.js';
let ensureSafeIndex;
let DB, REC, CHUNKS, LIVE, RecStore, CORE;
// Names one immutable set of source bytes. A recapture makes a new one; a recording never changes.
const sourceId = f => f.id + '@' + (f.srcRev || 0);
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
      size: f.blob?.size ?? f.src?.size ?? f.size ?? 0, camSize: f.camBlob?.size || 0, micSize: f.micBlob?.size || 0, versions: f.versions?.length || 0,
      live: !!f.live, hasTranscript: !!f.transcript?.length, changed: Date.now() };
  };
  function catalogue(t, n, f) {
    t.objectStore(n + '-index').put(summary(f));
    const text = t.objectStore(n + '-search');
    if (n === 'recordings' && f.transcript?.length) text.put({ id: f.id, transcript: f.transcript.map(({ t0, text }) => ({ t0, text })) });
    else if (n === 'frames' && f.text?.length) text.put({ id: f.id, visibleV4:true, words: safeLines(f).map(l => l.s).join('\n') });
    else text.delete(f.id);
  }
  // Schema history: v3 originals, v4 rebuildable indices, v5 projects, revisions, a change log and
  // staged work. Every step is guarded by the version it starts from, so a fresh profile, a 3.0/4.0
  // profile and a repeated start all take only the steps they need. Upgrading never rewrites
  // originals. An interrupted migration rolls back as one transaction.
  const PROJECT_STORES = [['projects', 'id'], ['branches', 'id', ['project']], ['revisions', 'id', ['project', 'branch']], ['edits', 'id', ['project']],
    ['members', ['project', 'asset'], ['asset']], ['sources', 'id', ['asset']], ['intents', 'id'], ['candidates', 'id'], ['meta', 'k']];
  function upgrade(d, t, from) {
    const has = n => d.objectStoreNames.contains(n);
    for (const n of [...media, 'live']) if (!has(n)) d.createObjectStore(n, { keyPath: 'id' });
    if (!has('chunks')) d.createObjectStore('chunks', { keyPath: ['r', 'i'] });
    for (const n of media) {
      if (has(n + '-index')) continue;
      const s = d.createObjectStore(n + '-index', { keyPath: 'id' });
      for (const key of ['created', 'changed']) s.createIndex(key, key);
      d.createObjectStore(n + '-search', { keyPath: 'id' });
      const next = t.objectStore(n).openCursor();
      next.onsuccess = () => {
        const c = next.result;
        if (c) { catalogue(t, n, c.value); c.continue(); }
      };
    }
    if (from < 5) {
      // A stable newest-first order: two items made in the same millisecond keep their places.
      for (const n of media) { const s = t.objectStore(n + '-index'); if (!s.indexNames.contains('page')) s.createIndex('page', ['created', 'id']); }
      if (!has('changes')) d.createObjectStore('changes', { keyPath: 'n', autoIncrement: true });
      for (const [n, keyPath, idx = []] of PROJECT_STORES) if (!has(n)) { const s = d.createObjectStore(n, { keyPath }); for (const k of idx) s.createIndex(k, k); }
    }
  }
  let blocked = null;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('snapreel', 5);
    r.onupgradeneeded = e => upgrade(r.result, r.transaction, e.oldVersion);
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); p = null; }; blocked = null; res(r.result); };
    r.onerror = () => { p = null; rej(r.error); };
    r.onblocked = () => {
      blocked = Date.now(); console.warn('Attention: database upgrade waiting for another page to close');
      try { globalThis.dispatchEvent?.(new CustomEvent('attention-db-blocked')); } catch { /* a worker without events */ }
    };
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
  // Every catalogue change leaves one numbered record in the same transaction. Pages that already hold a
  // list read what happened since the number they last saw, instead of comparing every key.
  const LOG_KEEP = 5000;
  function logChange(t, n, id, op) {
    const s = t.objectStore('changes'), r = s.add({ store: n, id, op, at: Date.now() });
    r.onsuccess = () => { if (r.result % 256 === 0 && r.result > LOG_KEEP) s.delete(IDBKeyRange.upperBound(r.result - LOG_KEEP)); };
  }
  let hint = null;
  function announce(store, ids) {
    try { hint ||= new BroadcastChannel('attention-changes-v5'); hint.postMessage({ store, ids }); hint.unref?.(); } catch { /* pages also check the log when they become visible */ }
  }
  const put = (t, n, f) => {
    const req = t.objectStore(n).put(f);
    if (media.includes(n)) { catalogue(t, n, f); logChange(t, n, f.id, 'put'); }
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
    const all = media.includes(n) ? [...tables(n), 'changes'] : [n];
    const read = (fn, name = n) => transaction(name, 'readonly', t => fn(t.objectStore(name)));
    return {
      put: async f => {
        const result = await transaction(all, 'readwrite', t => put(t,n,f));
        if (media.includes(n)) announce(n, [f.id]);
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
        const own = media.includes(n);
        await transaction(own ? [...all, 'candidates'] : all, 'readwrite', t => {
          for (const name of own ? tables(n) : all) t.objectStore(name).delete(id);
          if (own) { t.objectStore('candidates').delete(id); logChange(t, n, id, 'del'); }
        });
        if (own) { announce(n, [id]); cacheForget(id).catch(() => {}); }
        if(n==='recordings') {clearDraft(id); await deleteExportJobs(id).catch(e=>console.warn('Export cleanup',e));}
      },
      count: () => read(s => s.count()), keys: () => read(s => s.getAllKeys()),
      ...(media.includes(n) && {
        summary,
        summaries: since => read(s => since ? s.index('changed').getAll(IDBKeyRange.lowerBound(since)) : s.getAll(), n + '-index').then(rows => rows.map(f => visible(n,f))),
        // One bounded page of summaries, newest first. Pass the previous page's `next` to continue.
        page: async ({ after = null, limit = 60, only = null } = {}) => {
          const items = []; let next = null;
          await read(s => {
            const r = s.index('page').openCursor(after ? IDBKeyRange.upperBound(after, true) : null, 'prev');
            r.onsuccess = () => {
              const c = r.result; if (!c) { next = null; return; }
              const row = visible(n, c.value); next = c.key;
              if (!only || only(row)) items.push(row);
              if (items.length < limit) c.continue();
            };
          }, n + '-index');
          return { items, next: items.length < limit ? null : next };
        },
        // Summaries for known IDs only, in the order asked. Missing items are left out.
        summariesOf: async ids => {
          const out = new Map();
          await read(s => { for (const id of new Set(ids)) { const r = s.get(id); r.onsuccess = () => { if (r.result) out.set(id, visible(n, r.result)); }; } }, n + '-index');
          return ids.filter(id => out.has(id)).map(id => out.get(id));
        },
        textOf: async ids => {
          const out = new Map();
          await read(s => { for (const id of new Set(ids)) { const r = s.get(id); r.onsuccess = () => { if (r.result && (n !== 'frames' || r.result.visibleV4)) out.set(id, r.result); }; } }, n + '-search');
          return out;
        },
        // A newer capture waiting for its review. It has a store of its own, which no list, search or export reads.
        stage: c => transaction('candidates', 'readwrite', t => t.objectStore('candidates').put(c)),
        staged: id => transaction('candidates', 'readonly', t => t.objectStore('candidates').get(id)),
        unstage: (id, before = 0) => transaction('candidates', 'readwrite', t => { const s = t.objectStore('candidates'); if (id) return s.delete(id); const c = s.openCursor(); c.onsuccess = () => { if (c.result) { if (!(c.result.value.at >= before)) c.result.delete(); c.result.continue(); } }; return c; }),
        // Replaces the picture itself. The bytes being replaced stay available to every project version that pinned them.
        // `expect` sees what is stored now, in the same transaction: anything it doesn't recognise stops the change.
        replaceSource: async (f, { expect = null } = {}) => {
          let stale = false, next = 0;
          await transaction([...all, 'sources', 'candidates'], 'readwrite', t => {
            const old = t.objectStore(n).get(f.id);
            old.onsuccess = () => {
              const was = old.result, rev = was?.srcRev || 0;
              if (expect && !(was && expect(was))) { stale = true; t.abort(); return; }
              if (was) t.objectStore('sources').put(sourceOf(was));
              put(t, n, { ...f, srcRev: rev + 1 }); t.objectStore('candidates').delete(f.id); next = rev + 1;
            };
          }).catch(e => { throw stale ? Object.assign(new Error('This screenshot was changed somewhere else.'), { name: 'StaleHead' }) : e; });
          f.srcRev = next;
          announce(n, [f.id]);
        },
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
  const sourceOf = f => ({ id: sourceId(f), asset: f.id, rev: f.srcRev || 0, kind: 'image', blob: f.src, w: f.w, h: f.h, dpr: f.dpr || 1, thumb: needsMask(f) ? null : f.thumb,
    ...(f.text && { text: f.text }), ...(f.anchors && { anchors: f.anchors }), at: f.updated || f.created || Date.now() });
  // What changed after number `n`. `gap` means the log no longer reaches back that far, so the caller must read its pages again.
  async function changesSince(n = 0) {
    let rows = [], first = null, last = 0;
    await transaction('changes', 'readonly', t => {
      const s = t.objectStore('changes');
      const a = s.openCursor(); a.onsuccess = () => { first = a.result?.key ?? null; };
      const z = s.openCursor(null, 'prev'); z.onsuccess = () => { last = z.result?.key ?? 0; };
      const r = s.getAll(IDBKeyRange.lowerBound(n, true)); r.onsuccess = () => { rows = r.result; };
    });
    return { rows, last, gap: n > 0 && (last < n || (first != null && first > n + 1)) };
  }
  const lastChange = async () => { let n = 0; await transaction('changes', 'readonly', t => { const z = t.objectStore('changes').openCursor(null, 'prev'); z.onsuccess = () => { n = z.result?.key ?? 0; }; }); return n; };
  CORE = { open, lastChange, transaction, putMedia: put, logChange, announce, sourceOf, tables, media, changesSince, get blocked() { return blocked; } };
  DB = store('frames'); REC = store('recordings'); CHUNKS = store('chunks'); LIVE = store('live');
  const range = r => IDBKeyRange.bound([r, 0], [r, Infinity]);

  // How far into Chrome's MP4 sound its player starts (see runIn in export-audio.js). Read from the file's head without loading the media library.
  async function runIn(blob) {
    if (!blob || !/mp4/.test(blob.type)) return 0; const b = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    for (let i = 4; i < b.length - 8; i++) if (b[i] === 0x64 && b[i + 1] === 0x4f && b[i + 2] === 0x70 && b[i + 3] === 0x73) return (b[i + 6] << 8 | b[i + 7]) / 48000; // 'dOps'
    return 0;
  }
  // Where the microphone's file starts on the clock of the recording, as the player tells it. Both recorders were given the same first piece of
  // sound, so the first packets belong together. In MP4 they start at zero. In WebM the screen's sound may start later than its picture.
  // A microphone that was still waking up has a shorter file, whose times start at zero all the same. How late its first sound came was noted
  // while recording (`late`, see engine.js). Without that, or if it can't be right, the ends are compared, as both stopped together. That is
  // only as exact as a packet of sound.
  async function micStart(blob, mic, length, noted) {
    const skipped = await runIn(mic) - await runIn(blob), inputs = [];
    try {
      const M = await import('./mb.min.js'), sound = async b => { const input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(b) }); inputs.push(input); const t = await input.getPrimaryAudioTrack(); return t && new M.EncodedPacketSink(t); }, end = async s => { const p = await s.getPacket(Infinity, { metadataOnly: true }); return p ? p.timestamp : 0; };
      const own = await sound(mic); if (!own) return skipped; const main = await sound(blob), last = await end(own);
      const first = async s => (await s?.getFirstPacket())?.timestamp || 0, base = /mp4/.test(blob.type) ? skipped : skipped + await first(main) - await first(own);
      const ends = length && main ? skipped + await end(main) - last : null; if (noted > .03 && (ends == null || Math.abs(ends - base - noted) < .15)) return base + noted;
      return ends != null && length - last > .25 && ends - skipped > .15 ? ends : base;
    } catch { return skipped; } // a recording is saved whatever happens here
    finally { inputs.forEach(i => i.dispose()); }
  }
  // Media chunks are Blob handles. Joining them avoids buffering a whole recording
  // in JS. Commit all tracks, text and cleanup together, including crash recovery.
  async function assemble(id, meta = {}) {
    const keys = [id, id + '-cam', id + '-ev', id + '-mic'];
    const [parts, cam, log, mic] = await Promise.all(keys.map(k => CHUNKS.all(range(k))));
    let file;
    if (parts.length) {
      const type = (meta.mime || 'video/webm').split(';')[0], blob = new Blob(parts.map(x => x.b), { type });
      const camBlob = cam.length ? new Blob(cam.map(x => x.b), { type: (meta.camera?.mime || 'video/webm').split(';')[0] }) : null;
      // The microphone stays a track of its own, with where it starts against the screen track.
      const micBlob = mic.length ? new Blob(mic.map(x => x.b), { type: (meta.tracks?.mic?.mime || 'audio/webm').split(';')[0] }) : null;
      if (micBlob && meta.tracks?.mic) meta = { ...meta, tracks: { ...meta.tracks, mic: { ...meta.tracks.mic, start: Math.round(await micStart(blob, micBlob, !meta.recovered && !meta.tracks.mic.ended && meta.acc, meta.tracks.mic.late) * 1e6) / 1e6 } } };
      const events = log.length ? log.flatMap(x => x.events || []) : meta.events || [];
      const transcript = log.length ? log.flatMap(x => x.transcript || []) : meta.transcript || [];
      const name = meta.name || 'Recording ' + new Date(meta.created || Date.now()).toLocaleString();
      file = { id, name, blob, mime: type, duration: meta.acc || meta.duration || parts.length, size: blob.size, created: meta.created || Date.now(),
        w: meta.w || 0, h: meta.h || 0, mic: !!meta.mic, cam: !!meta.cam, events, cssW: meta.cssW || 0, fps: meta.fps || 30,
        mode: meta.mode || '', page: meta.page || null, recovered: !!meta.recovered, ...camBlob && { camBlob }, ...micBlob && { micBlob },
        ...meta.tracks && { tracks: { ...meta.tracks, ...!micBlob && meta.tracks.mic && { mic: null, lost: true } } },
        ...meta.camera && { camera: meta.camera }, ...transcript.length && { transcript } };
    }
    await transaction([...tables('recordings'), 'chunks', 'live', 'changes'], 'readwrite', t => {
      if (file) put(t, 'recordings', file);
      for (const k of keys) t.objectStore('chunks').delete(range(k));
      t.objectStore('live').delete(id);
    });
    if (file) announce('recordings', [id]);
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
    const names = [...media.flatMap(tables), 'chunks', 'live', 'changes', ...PROJECT_STORES.map(r => r[0])];
    await transaction(names, 'readwrite', t => { for (const n of names) t.objectStore(n).clear(); });
    await chrome.storage.local.remove(['projectFolders','projects4','projectLast4']);
    // The search index and the picture cache are derived from what was just removed.
    try { indexedDB.deleteDatabase('attention-index'); } catch { /* rebuilt or emptied on next use */ } await cacheClear().catch(() => {});
    announce('frames', []);
    clearDrafts();
    await clearExportJobs();
  }
  // No replacement is allowed on archive restore, even if an ID collides.
  const importAssets = assets => transaction([...media.flatMap(tables),'changes'],'readwrite', t => {
    for (const f of assets) {
      const n = f.src ? 'frames' : 'recordings';
      t.objectStore(n).add(f); catalogue(t,n,f); logChange(t,n,f.id,'put');
    }
  }).then(r => { announce('frames', assets.map(f => f.id)); return r; });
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

export { CORE, sourceId, ensureSafeIndex, DB, REC, CHUNKS, LIVE, RecStore, makeThumb, makeName, pageName };
