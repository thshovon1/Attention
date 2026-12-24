// 5.0 resumable exports: which stored parts are trusted, without a browser. A write that dies leaves nothing half done.
import assert from 'node:assert/strict';
import './idb.mjs';
const P = await import('../extension/export-parts.js'), fps = 30, span = P.PART_SECONDS * fps, want = { source: 'abc', codec: 'avc', w: 640, h: 360 };
const packet = (frame, type, size = 40) => ({ timestamp: frame / fps, duration: 1 / fps, type, byteLength: size, data: Uint8Array.from({ length: size }, (_, i) => (frame + i) & 255) }), meta = { decoderConfig: { codec: 'avc1.64001f', codedWidth: 640, codedHeight: 360, description: Uint8Array.from([1, 2, 3]) } };
const write = async (uid, frames, more = {}) => { const w = P.partWriter(uid, { ...want, fps, sampleRate: 48000, ...more }); for (let f = (more.next || 0) * span; f < frames; f++) w.add(packet(f, f % 60 === 0 ? 'key' : 'delta'), f % span ? undefined : meta); return w; };
const edit = async (uid, i, change) => { const db = await new Promise(ok => { const r = indexedDB.open('attention-export-parts'); r.onsuccess = () => ok(r.result); }), s = db.transaction('parts', 'readwrite').objectStore('parts'), row = await new Promise(ok => { const r = s.get([uid, i]); r.onsuccess = () => ok(r.result); }), next = await change(row), t = db.transaction('parts', 'readwrite'); if (next) t.objectStore('parts').put(next); else t.objectStore('parts').delete([uid, i]); await new Promise(ok => { t.oncomplete = ok; }); db.close(); };
// Only whole stretches count. What was still open when the tab died was never written.
{ const w = await write('a', span * 2 + 77); await w.settled(); const got = await P.readParts('a', want); assert.deepEqual(got.map(p => [p.i, p.from, p.to, p.sample]), [[0, 0, span, 480000], [1, span, 2 * span, 960000]]); assert.equal(got[0].packets.length, span); assert.deepEqual([...got[0].config.description], [1, 2, 3]); assert.equal(await P.partProgress('a'), 20); }
// Another source, size, codec or renderer shares nothing.
for (const other of [{ source: 'abd' }, { w: 642 }, { codec: 'vp9' }]) assert.equal((await P.readParts('a', { ...want, ...other })).length, 0, JSON.stringify(other));
{ const w = await write('b', span * 4); await w.end(span * 4); assert.equal((await P.readParts('b', want)).length, 4);
  for (const [i, change, left, why] of [[3, r => ({ ...r, renderer: 'attention-5.0.0/0' }), 3, 'older renderer'], [2, async r => { const d = new Uint8Array(await r.blob.arrayBuffer()); d[9] ^= 1; return { ...r, blob: new Blob([d]) }; }, 2, 'one changed bit'], [1, () => null, 1, 'missing'], [0, r => ({ ...r, blob: r.blob.slice(0, 100) }), 0, 'cut short']]) { await edit('b', i, change); assert.equal((await P.readParts('b', want)).length, left, why); } }
// Carrying on writes the parts that follow, under the same name.
{ let w = await write('c', span + 10); await w.settled(); w = await write('c', span * 3, { next: 1 }); await w.end(span * 3); assert.deepEqual((await P.readParts('c', want)).map(p => p.i), [0, 1, 2]); }
// A stretch that does not begin with a key frame is refused, and so is everything after it.
{ const w = P.partWriter('d', { ...want, fps, sampleRate: 48000 }); w.add(packet(1, 'delta'), meta); w.add(packet(2, 'key')); await w.end(span); assert(w.broken); assert.equal((await P.readParts('d', want)).length, 0); }
// Cleaning keeps what is still listed and removes the rest.
await P.setState('gone', { download: 4 }); await P.sweepParts(['c']); assert.equal(await P.partCount('a'), 0); assert.equal(await P.partCount('c'), 3); assert.equal(await P.getState('gone'), undefined); await P.clearParts(); assert.equal(await P.partCount('c'), 0);
console.log('PASS 5.0 export parts: whole stretches only, damage, gaps, other sources and renderers, carrying on and cleaning up.');
