// Finished stretches of a video export, kept until the file is saved, so an interrupted export carries on where it stopped.
// A part is ten seconds of encoded pictures that starts with a key frame and needs nothing before it. It is written together
// with its description and checksum in one durable transaction: either all of it is there or none of it. Sound is quick to make
// and is always rendered again from the start in one run, so filters, fades and encoder delay come out as if nothing had happened.
//   parts { uid, i, from, to, start, end, sample, codec, config, w, h, renderer, source, packets: [[ts, dur, key, size]], blob, sum }
//   states { uid, download, name }   what happened to a file that was finished
export const RENDERER = 'attention-5.0.0/1', PART_SECONDS = 10;
const NAME = 'attention-export-parts';
let opening = null;
const open = () => opening ||= new Promise((ok, no) => {
  const r = indexedDB.open(NAME, 1); r.onupgradeneeded = () => { r.result.createObjectStore('parts', { keyPath: ['uid', 'i'] }); r.result.createObjectStore('states', { keyPath: 'uid' }); };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; ok(r.result); }; r.onerror = () => { opening = null; no(r.error); };
});
async function tx(names, mode, run) {
  const d = await open(); return new Promise((ok, no) => { const t = d.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); let out; t.oncomplete = () => ok(out?.result); t.onabort = () => no(t.error || new Error('This part could not be stored.')); try { out = run(t); } catch (e) { t.abort(); no(e); } });
}
const range = uid => IDBKeyRange.bound([uid, 0], [uid, Infinity]), hex = b => [...new Uint8Array(b)].map(v => v.toString(16).padStart(2, '0')).join('');
const digest = async data => hex(await crypto.subtle.digest('SHA-256', data));
export const forgetParts = uid => globalThis.indexedDB ? tx(['parts', 'states'], 'readwrite', t => { t.objectStore('parts').delete(range(uid)); t.objectStore('states').delete(uid); }) : Promise.resolve();
export const setState = (uid, patch) => tx('states', 'readwrite', t => t.objectStore('states').put({ uid, ...patch }));
export const getState = uid => globalThis.indexedDB ? tx('states', 'readonly', t => t.objectStore('states').get(uid)) : Promise.resolve(null);
// Removes parts of exports that are no longer listed anywhere.
export async function sweepParts(keep) {
  if (!globalThis.indexedDB) return; const want = new Set(keep), all = await tx('parts', 'readonly', t => t.objectStore('parts').getAllKeys()), states = await tx('states', 'readonly', t => t.objectStore('states').getAllKeys());
  for (const uid of new Set([...all.map(k => k[0]), ...states])) if (!want.has(uid)) await forgetParts(uid);
}
export const clearParts = () => globalThis.indexedDB ? tx(['parts', 'states'], 'readwrite', t => { t.objectStore('parts').clear(); t.objectStore('states').clear(); }) : Promise.resolve();

// Collects packets as they leave the encoder and stores a part whenever the next one begins.
export function partWriter(uid, { fps, sampleRate, source, w, h, codec, next = 0, onStored = () => {} }) {
  const span = PART_SECONDS * fps; let i = next, cur = null, config = null, chain = Promise.resolve(), broken = null;
  const keep = (p, to) => { chain = chain.then(async () => {
    if (broken) return;
    try {
      const data = new Uint8Array(p.packets.reduce((n, k) => n + k[3], 0)); let at = 0; for (const d of p.data) { data.set(d, at); at += d.byteLength; } p.data = null;
      const row = { uid, i: p.i, from: p.from, to, start: p.from / fps, end: to / fps, sample: Math.round(to / fps * sampleRate), codec, config, w, h, renderer: RENDERER, source, packets: p.packets, sum: await digest(data), blob: new Blob([data]) };
      await tx('parts', 'readwrite', t => t.objectStore('parts').put(row)); onStored(to);
    } catch (e) { broken = e; } // out of room: the export itself goes on, it just can't be picked up later
  }); };
  return {
    get broken() { return broken; },
    add(packet, meta) {
      if (meta?.decoderConfig) { const c = meta.decoderConfig, d = c.description; config = { ...c, ...d && { description: ArrayBuffer.isView(d) ? new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) : new Uint8Array(d.slice(0)) } }; }
      const frame = Math.round(packet.timestamp * fps), key = packet.type === 'key';
      if (cur && key && frame >= (cur.i + 1) * span) { keep(cur, (cur.i + 1) * span); i = cur.i + 1; cur = null; }
      if (!cur) { if (!key || frame !== i * span) { broken ||= new Error('A part did not begin with a key frame.'); return; } cur = { i, from: i * span, packets: [], data: [] }; }
      cur.packets.push([packet.timestamp, packet.duration, key ? 1 : 0, packet.byteLength]); cur.data.push(packet.data);
    },
    // The last stretch, however short.
    async end(total) { if (cur) { keep(cur, total); cur = null; } await chain; },
    settled: () => chain
  };
}
// The parts that can be trusted, in order from the first: right renderer, source and size, unbroken, undamaged.
// Everything after the first doubtful one is dropped.
export async function readParts(uid, want) {
  const rows = (await tx('parts', 'readonly', t => t.objectStore('parts').getAll(range(uid))) || []).sort((a, b) => a.i - b.i), good = []; let at = 0;
  for (const p of rows) {
    const same = p.i === good.length && p.from === at && p.to > p.from && p.renderer === RENDERER && Object.keys(want).every(k => JSON.stringify(p[k]) === JSON.stringify(want[k])) && p.packets[0]?.[2] === 1 && p.packets.reduce((n, k) => n + k[3], 0) === p.blob?.size; if (!same) break;
    const data = new Uint8Array(await p.blob.arrayBuffer().catch(() => new ArrayBuffer(0))); if (data.byteLength !== p.blob.size || await digest(data) !== p.sum) break;
    good.push(p); at = p.to;
  }
  return good;
}
export const partCount = uid => globalThis.indexedDB ? tx('parts', 'readonly', t => t.objectStore('parts').count(range(uid))) : Promise.resolve(0);
export async function partProgress(uid) { const n = await partCount(uid); if (!n) return 0; const last = await tx('parts', 'readonly', t => t.objectStore('parts').get([uid, n - 1])); return last?.end || 0; }
