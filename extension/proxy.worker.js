// Preview copies for recordings that are slow to seek in. Small, video only, with a full frame twice a second, cut into
// 8-second ranges that can each be decoded alone. Every frame keeps the time it has in the original, so uneven frame
// intervals need no extra map. Ranges are made near the playhead first. Finished pictures never come from here.
import { cacheItem, cachePart, cacheAdd, cacheStart, cacheUpdate, cacheTrim, cacheDrop } from './cache-store.js';
import { quiet } from './busy.js';
const RANGE = 8, KEY = .5, FPS = 15, SIDE = 854, RATE = 1.1e6, HELD = 8;
let M = null, job = null, input = null, track = null, item = null, have = new Set(), empty = new Set(), near = 0, lastAsk = 0, paused = false, stopped = false, bytes = 0;
const ranges = new Map(), say = (m, move = []) => self.postMessage(m, move), sleep = ms => new Promise(r => setTimeout(r, ms));
const count = () => Math.max(1, Math.ceil(job.dur / RANGE));
/* ---------- serving ---------- */
async function range(k) {
  if (ranges.has(k)) { const r = ranges.get(k); ranges.delete(k); ranges.set(k, r); return r; }
  if (!have.has(k)) return null;
  const blob = await cachePart(job.key, 'r' + k); if (!blob) { have.delete(k); return null; }
  let r = null;
  try { const buf = await blob.arrayBuffer(), v = new DataView(buf), n = v.getUint32(0), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))); if (!head.frames?.length || head.k !== k) throw 0; let at = 4 + n; r = { head, frames: head.frames.map(([t, size, key]) => { const f = { t, key, data: new Uint8Array(buf, at, size) }; at += size; return f; }) }; if (at !== buf.byteLength) throw 0; }
  catch { have.delete(k); return null; } // damaged: made again when its turn comes
  ranges.set(k, r); while (ranges.size > HELD) ranges.delete(ranges.keys().next().value); return r;
}
let decoder = null, wantT = null, got = null, conf = '';
function ready(head) {
  const c = head.codec + head.w + head.h; if (decoder?.state === 'configured' && conf === c) return decoder; try { decoder?.close(); } catch { } conf = c;
  decoder = new VideoDecoder({ output: f => { if (Math.abs(f.timestamp / 1e6 - wantT) < 1e-4) { got?.close(); got = f; } else f.close(); }, error: () => { decoder = null; } }); decoder.configure({ codec: head.codec, codedWidth: head.w, codedHeight: head.h, optimizeForLatency: true }); return decoder;
}
async function frameAt(t) {
  let n = Math.min(count() - 1, Math.floor(t / RANGE)); while (n > 0 && empty.has(n)) n--; const r = await range(n); if (!r) return null;
  let a = 0, b = r.frames.length - 1; if (r.frames[0].t > t + 1e-4) b = 0; while (a < b) { const m = (a + b + 1) >> 1; r.frames[m].t <= t + 1e-4 ? a = m : b = m - 1; }
  let k = a; while (k > 0 && !r.frames[k].key) k--; if (!r.frames[k].key) return null; const d = ready(r.head); wantT = r.frames[a].t;
  for (let i = k; i <= a; i++) d.decode(new EncodedVideoChunk({ type: r.frames[i].key ? 'key' : 'delta', timestamp: Math.round(r.frames[i].t * 1e6), data: r.frames[i].data })); await d.flush(); const f = got; got = null; return f && { f, t: r.frames[a].t };
}
let ask = null, serving = false;
async function serve() {
  if (serving) return; serving = true;
  while (ask) { const { seq, t } = ask; ask = null; let out = null; try { out = await frameAt(t); } catch { conf = ''; decoder = null; } if (ask) { out?.f.close(); say({ type: 'frame', seq, frame: null, late: true }); continue; } say({ type: 'frame', seq, frame: out?.f || null, t: out?.t }, out ? [out.f] : []); }
  serving = false;
}
/* ---------- building ---------- */
const nextRange = () => { let best = -1, d = Infinity; const c = near / RANGE; for (let k = 0; k < count(); k++) if (!have.has(k)) { const x = k + .5 - c, v = Math.abs(x) + (x < -.5 ? 1.5 : 0); if (v < d) { d = v; best = k; } } return best; };
const calm = async () => { while (!stopped && (paused || performance.now() - lastAsk < 250)) await sleep(60); await quiet({ stopped: () => stopped }); };
let feed = null; // { it, next, held }: the decoder stays open while ranges follow each other
async function samplesFor(k) { if (feed?.next === k) return feed; await feed?.it.return().catch(() => {}); feed?.held?.close(); feed = { it: new M.VideoSampleSink(track).samples(k * RANGE), next: k, held: null, ended: false }; return feed; }
const note = () => cacheUpdate(job.key, { size: bytes, meta: { ...item.meta, have: [...have], empty: [...empty] } });
async function build(k) {
  const s = await samplesFor(k), end = (k + 1) * RANGE, frames = []; let error = null, enc = null, c = null, g = null, lastT = -1, lastKey = -1;
  try {
    for (;;) {
      const smp = s.held || (await s.it.next()).value; s.held = null; if (!smp) { s.ended = true; break; } if (stopped) { smp.close(); return false; } if (smp.timestamp >= end - 1e-6) { s.held = smp; break; }
      const t = Math.max(0, smp.timestamp); if (lastT >= 0 && t - lastT < 1 / FPS - .004) { smp.close(); continue; }
      if (!enc) {
        const q = Math.min(1, SIDE / Math.max(smp.displayWidth, smp.displayHeight)), w = Math.max(2, Math.round(smp.displayWidth * q / 2) * 2), h = Math.max(2, Math.round(smp.displayHeight * q / 2) * 2); c = new OffscreenCanvas(w, h); g = c.getContext('2d', { alpha: false }); g.imageSmoothingQuality = 'medium';
        enc = new VideoEncoder({ output: p => { const d = new Uint8Array(p.byteLength); p.copyTo(d); frames.push({ t: p.timestamp / 1e6, key: p.type === 'key', d }); }, error: e => { error = e; } }); enc.configure({ codec: 'vp8', width: w, height: h, bitrate: RATE, framerate: FPS, latencyMode: 'realtime' });
      }
      smp.draw(g, 0, 0, c.width, c.height); smp.close(); const f = new VideoFrame(c, { timestamp: Math.round(t * 1e6) }), key = lastKey < 0 || t - lastKey >= KEY - .001; enc.encode(f, { keyFrame: key }); f.close(); if (key) lastKey = t; lastT = t; if (error) throw error;
      if (enc.encodeQueueSize > 6) while (enc.encodeQueueSize > 2) await sleep(2); if (paused || performance.now() - lastAsk < 250) await calm();
    }
    if (enc) await enc.flush(); if (error) throw error; s.next = k + 1;
    if (!frames.length) { have.add(k); empty.add(k); await note(); return true; } // no new frame was recorded here: the range before it answers
    const head = new TextEncoder().encode(JSON.stringify({ k, codec: 'vp8', w: c.width, h: c.height, frames: frames.map(f => [f.t, f.d.length, f.key ? 1 : 0]) })), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, head.length), await 0; const blob = new Blob([n, head, ...frames.map(f => f.d)]);
    await cacheAdd(job.key, [['r' + k, blob]]); bytes += blob.size; have.add(k); await note(); return true;
  } finally { try { enc?.close(); } catch { } if (c) c.width = c.height = 1; }
}
async function run() {
  M = await import('./mb.min.js'); input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(job.blob) }); track = await input.getPrimaryVideoTrack(); if (!track || !await track.canDecode()) throw Error('No decodable picture');
  if (!(await VideoEncoder.isConfigSupported({ codec: 'vp8', width: 640, height: 360 })).supported) throw Error('No preview encoder');
  item = await cacheItem(job.key); if (!item) { item = { key: job.key, id: job.id, kind: 'proxy', meta: { have: [], version: 1 } }; await cacheStart(item); }
  have = new Set(item.meta.have); empty = new Set(item.meta.empty || []); bytes = item.size || 0; say({ type: 'state', have: have.size, count: count() }); let misses = 0;
  for (let k; !stopped && (k = nextRange()) >= 0;) {
    await calm(); if (stopped) break; const { quota = Infinity, usage = 0 } = await navigator.storage.estimate().catch(() => ({})); if (quota - usage < 6e8) { await cacheTrim({ keep: [job.key] }); say({ type: 'full' }); break; }
    try { if (await build(k)) say({ type: 'state', have: have.size, count: count() }); } catch (e) { feed = null; if (e?.name === 'QuotaExceededError' || ++misses > 3) throw e; await sleep(400); }
  }
  if (!stopped && nextRange() < 0) await cacheUpdate(job.key, { done: true });
}
self.onmessage = async ({ data: m }) => {
  if (m.type === 'open') { job = m; near = m.near || 0; try { await navigator.locks.request('attention-' + m.key, run); } catch (e) { say({ type: 'failed', error: e.message }); } finally { await feed?.it.return().catch(() => {}); feed?.held?.close(); feed = null; input?.dispose?.(); } }
  else if (m.type === 'frame') { if (ask) say({ type: 'frame', seq: ask.seq, frame: null, late: true }); ask = m; near = m.t; lastAsk = performance.now(); serve(); }
  else if (m.type === 'near') near = m.t; else if (m.type === 'pause') paused = m.on;
  else if (m.type === 'close') { stopped = true; decoder?.state === 'configured' && decoder.close(); say({ type: 'closed' }); }
};
