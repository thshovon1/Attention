let DB, REC, CHUNKS, LIVE, RecStore;
(() => {
  let p;
  // v3 adds 'chunks' (recording pieces saved while recording) and 'live' (unfinished recording info) for crash recovery.
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('snapreel', 3);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const n of ['frames', 'recordings', 'live']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: ['r', 'i'] });
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); p = null; }; res(r.result); };
    r.onerror = () => { p = null; rej(r.error); };
    r.onblocked = () => console.warn('Attention: database upgrade waiting for another page to close');
  }));
  const store = name => {
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction(name, mode), req = fn(t.objectStore(name));
        t.oncomplete = () => res(req && req.result);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('Storage transaction aborted'));
      });
    };
    return { put: f => tx('readwrite', s => s.put(f)), get: id => tx('readonly', s => s.get(id)), all: q => tx('readonly', s => s.getAll(q)),
      del: id => tx('readwrite', s => s.delete(id)), count: () => tx('readonly', s => s.count()), keys: () => tx('readonly', s => s.getAllKeys()) };
  };
  DB = store('frames'); REC = store('recordings'); CHUNKS = store('chunks'); LIVE = store('live');
  const range = r => IDBKeyRange.bound([r, 0], [r, Infinity]);

  // Joins the saved pieces of a recording into one file and files it under Recordings.
  async function assemble(id, meta = {}) {
    const parts = await CHUNKS.all(range(id));
    if (!parts.length) { await LIVE.del(id); return null; }
    const type = (meta.mime || 'video/webm').split(';')[0], blob = new Blob(parts.map(x => x.b), { type });
    const name = meta.name || 'Recording ' + new Date(meta.created || Date.now()).toLocaleString();
    await REC.put({ id, name, blob, mime: type, duration: meta.acc || meta.duration || parts.length, size: blob.size, created: meta.created || Date.now(),
      w: meta.w || 0, h: meta.h || 0, mic: !!meta.mic, cam: !!meta.cam, events: meta.events || [], cssW: meta.cssW || 0, fps: meta.fps || 30,
      mode: meta.mode || '', page: meta.page || null, recovered: !!meta.recovered,
      ...meta.camera && { camera: meta.camera }, ...meta.transcript?.length && { transcript: meta.transcript } });
    await CHUNKS.del(range(id)); await LIVE.del(id);
    return id;
  }
  // Recordings whose recorder stopped sending a heartbeat (crash, closed tab, browser quit) are rebuilt from their saved pieces.
  async function recover(all = false) {
    const out = [];
    for (const l of await LIVE.all()) {
      if (!all && Date.now() - (l.hb || 0) < 90000) continue;
      try { const id = await assemble(l.id, { ...l, recovered: true, name: 'Recovered recording ' + new Date(l.created || Date.now()).toLocaleString() }); if (id) out.push(id); }
      catch (e) { console.warn('Recovery failed', e); }
    }
    return out;
  }
  async function clearAll() { for (const s of [DB, REC, LIVE]) for (const k of await s.keys()) await s.del(k); await CHUNKS.del(IDBKeyRange.lowerBound([''])); }
  RecStore = { assemble, recover, clearAll };
})();
// Small JPEG preview used by the popup and the Studio strip, so full-size screenshots aren't decoded just to show a thumbnail.
async function makeThumb(src) {
  const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
  const W = bmp.width, H = bmp.height, tw = Math.min(320, W), sh = Math.min(H, W * 1.25), th = Math.max(1, Math.round(sh * tw / W));
  const c = new OffscreenCanvas(tw, th), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, W, sh, 0, 0, tw, th);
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

export { DB, REC, CHUNKS, LIVE, RecStore, makeThumb, makeName, pageName };
