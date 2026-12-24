// Builds and serves picture tiles from the private cache. Runs in a worker for Studio, or directly where workers aren't available.
import { cacheItem, cacheParts, cacheAdd, cacheStart, cacheUpdate, cacheTrim, cacheDrop } from './cache-store.js';
import { readPng, Unsupported } from './png-read.js';
import { TILE, pyramid, levelsOf, tileName } from './tile-pyramid.js';
const VERSION = 1, BROWSER_LIMIT = 120e6, WRITES = 6;
// A replaced picture gets a new revision, and with it new tiles. Its size is part of the key as a second guard.
export const tileKey = (id, rev, bytes) => ['tiles', VERSION, id, rev || 0, bytes].join(':');
const encode = async (data, w, h) => { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0); const blob = await c.convertToBlob({ type: 'image/png' }); c.width = c.height = 1; return blob; };
// Hands rows to `add` from any picture the browser can open. The whole picture is decoded once here, so this path has a limit.
async function browserRows(blob, w, h, add, stopped) {
  if (w * h > BROWSER_LIMIT) throw new RangeError('This picture is too large to open at full size');
  const bmp = await createImageBitmap(blob), rows = Math.max(1, Math.min(512, Math.floor(4e6 / w))), c = new OffscreenCanvas(w, rows), g = c.getContext('2d', { willReadFrequently: true });
  try { if (bmp.width !== w || bmp.height !== h) throw Error('This picture’s size doesn’t match its record'); for (let y = 0; y < h; y += rows) { if (stopped()) throw new DOMException('Stopped', 'AbortError'); const n = Math.min(rows, h - y); g.clearRect(0, 0, w, rows); g.drawImage(bmp, 0, y, w, n, 0, 0, w, n); await add(g.getImageData(0, 0, w, n).data, n); } }
  finally { bmp.close(); c.width = c.height = 1; }
}
export async function buildTiles({ key, id, blob, w, h }, { stopped = () => false, seen = () => {}, came = () => {} } = {}) {
  const levels = levelsOf(w, h), last = levels.length - 1, pending = new Set(); let size = 0, failed = null, how = 'strips';
  await cacheTrim({ keep: [key], need: blob.size * 1.4 }).catch(() => {});
  const make = async source => {
    await cacheStart({ key, id, kind: 'tiles', meta: { w, h, version: VERSION } }); size = 0;
    const p = pyramid(w, h, async (l, x, y, data, tw, th) => {
      if (l === last) seen(l, x, y, data, tw, th); if (failed) throw failed;
      const job = encode(data, tw, th).then(b => { size += b.size; return cacheAdd(key, [[tileName(l, x, y), b]]); }).then(() => came(tileName(l, x, y))).catch(e => { failed = e; }).finally(() => pending.delete(job)); pending.add(job);
      if (pending.size >= WRITES) await Promise.race(pending); // backpressure: decoding waits for the disk
    });
    await source(p); await p.end(); await Promise.all(pending); if (failed) throw failed;
  };
  try {
    try { await make(p => readPng(blob, (data, y, n) => p.add(data, n), { stopped })); }
    catch (e) { if (!(e instanceof Unsupported)) throw e; how = 'browser'; await Promise.all(pending); failed = null; await make(p => browserRows(blob, w, h, p.add, stopped)); }
    await cacheUpdate(key, { done: true, size }); return { levels, how };
  } catch (e) { await Promise.allSettled(pending); await cacheDrop([key]).catch(() => {}); throw e; }
}
// Just these tiles, straight from the file and kept nowhere. Rows go by once, so this takes a fraction of building all of them.
async function pick({ blob, w, h }, names, stopped) {
  const want = new Set(names), out = [], p = pyramid(w, h, async (l, x, y, data, tw, th) => { const n = tileName(l, x, y); if (want.has(n)) out.push(createImageBitmap(new ImageData(data, tw, th)).then(bmp => [n, bmp])); });
  await readPng(blob, (data, y, n) => p.add(data, n), { stopped }); await p.end(); return Promise.all(out);
}
// What a first look needs: the whole overview, and the top of the page at every level.
function firstLook(w, h) {
  const levels = levelsOf(w, h), last = levels.length - 1, out = [];
  levels.forEach((l, i) => { for (let y = 0; y * TILE < l.h && (i === last || y < 2); y++) for (let x = 0; x * TILE < l.w && (i === last || x < 4); x++) out.push(tileName(i, x, y)); }); return out;
}
export function tileEngine(post) {
  const open = new Map(); // token → { stop, m, building, direct, waits: tile name → those waiting for it }
  const locked = (key, run) => navigator.locks ? navigator.locks.request('attention-' + key, run) : run();
  const give = (token, name, bmp) => post({ type: 'tile', token, name, bmp }, bmp ? [bmp] : []);
  return async m => {
    if (m.type === 'open') {
      const job = { stop: false, m, building: true, waits: new Map() }; open.set(m.token, job); let shown = false; const stopped = () => job.stop, came = name => { for (const f of job.waits.get(name) || []) f(); job.waits.delete(name); };
      try {
        const known = await cacheItem(m.key); if (!known?.done) { // seen for the first time: the picture is shown before its tiles have been packed away
          try { for (const [name, bmp] of await pick(m, firstLook(m.w, m.h), stopped)) give(m.token, name, bmp); shown = true; post({ type: 'ready', token: m.token, how: 'strips' }); } catch (e) { if (!(e instanceof Unsupported)) throw e; } }
        const how = await locked(m.key, async () => { if (job.stop) return null; const item = await cacheItem(m.key); if (item?.done) { cacheUpdate(m.key, {}).catch(() => {}); return 'cache'; } return (await buildTiles(m, { stopped, came })).how; });
        if (!shown) post({ type: 'ready', token: m.token, how }); post({ type: 'built', token: m.token });
      } catch (e) { if (shown && !job.stop) { job.direct = true; console.warn('Tiles can’t be kept, reading them from the picture', e); } else post({ type: 'failed', token: m.token, error: e.message, limit: e instanceof RangeError }); }
      finally { job.building = false; for (const n of [...job.waits.keys()]) came(n); }
    } else if (m.type === 'want') {
      const job = open.get(m.token), names = new Set(m.names), read = async list => { const blobs = await cacheParts(m.key, list).catch(() => new Map()); await Promise.all(list.map(async name => { const b = blobs.get(name), bmp = b ? await createImageBitmap(b).catch(() => null) : null; if (bmp || !job?.building && !job?.direct) { names.delete(name); give(m.token, name, bmp); } })); };
      await read(m.names); if (!names.size || !job) return;
      // Not packed yet: each part is handed over the moment it has been.
      if (job.building) await Promise.all([...names].map(n => new Promise(ok => { if (!job.building) return ok(); if (!job.waits.has(n)) job.waits.set(n, []); job.waits.get(n).push(ok); }).then(() => job.direct ? null : read([n]))));
      if (names.size && job.direct) { try { for (const [n, bmp] of await pick(job.m, names, () => job.stop)) { names.delete(n); give(m.token, n, bmp); } } catch { } } for (const n of names) give(m.token, n, null);
    } else if (m.type === 'close') { const job = open.get(m.token); if (job) job.stop = true; open.delete(m.token); }
  };
}
