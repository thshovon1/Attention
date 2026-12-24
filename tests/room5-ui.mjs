// 5.0 storage while recording: time left follows real use, caches go first, and a full disk still ends in a saved recording.
import assert from 'node:assert/strict';
import { launch } from './browser5.mjs';
const A = await launch(process.argv[2] || 'dist');
try {
  const p = await A.open('library.html');
  const r = await p.evaluate(async () => {
    const { Engine } = await import('./engine.js'), { REC, DB } = await import('./db.js'), { cacheStart, cacheAdd, cacheUpdate, cacheUsage } = await import('./cache-store.js'), sleep = ms => new Promise(r => setTimeout(r, ms));
    // The cache belongs to a real screenshot, or the clean-up after a start would rightly take it.
    await DB.put({ id: 'x', src: await (c => (c.getContext('2d').fillRect(0, 0, 8, 8), c.convertToBlob()))(new OffscreenCanvas(8, 8)), w: 8, h: 8, created: Date.now(), pinned: true, annotations: [], settings: {} });
    await cacheStart({ key: 'tiles:x', id: 'x', kind: 'tiles' }); await cacheAdd('tiles:x', [['a', new Blob([new Uint8Array(5e5)])]]); await cacheUpdate('tiles:x', { done: true, size: 5e5 });
    const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'); let on = true; (function q() { g.fillStyle = `hsl(${performance.now() / 9 % 360} 60% 50%)`; g.fillRect(0, 0, 640, 360); on && requestAnimationFrame(q); })();
    const est = navigator.storage.estimate.bind(navigator.storage); let free = 5e9; navigator.storage.estimate = async () => ({ ...await est(), quota: 1e12, usage: 1e12 - free });
    let full = 0, done; const end = new Promise(r => done = r), left = []; await Engine.start({ video: c.captureStream(20).getVideoTracks()[0], onHealth: h => left.push(h.left), onFull: () => full++, onDone: (id, e) => done([id, e?.message || null]) });
    await sleep(6500); const plenty = left.at(-1), kept = await cacheUsage(); free = 4e7 + 6e5; const [id, err] = await Promise.race([end, sleep(14000).then(() => ['never'])]); on = false; const rec = await REC.get(id); return { plenty, kept, full, err, cache: await cacheUsage(), size: rec?.blob.size, secs: rec?.duration };
  });
  assert(r.plenty > 1000 && r.plenty < 1e6, 'left ' + r.plenty); assert.equal(r.kept, 5e5); assert.equal(r.full, 1); assert.equal(r.err, null); assert.equal(r.cache, 0, 'caches make way first'); assert(r.size > 20000 && r.secs > 6, JSON.stringify(r)); assert.deepEqual(A.errors, []); console.log('PASS 5.0 recording room: time left, caches first, saved before the disk is full.');
} finally { await A.close(); }
