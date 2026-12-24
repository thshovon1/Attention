// Renders one or several videos of the same recording and cuts in a single pass. The recording is decoded once; every output
// draws each moment on a surface of its own, with its own size, framing, captions, masks and encoder, so nothing about one can
// change another. An output that is cancelled or whose encoder fails leaves the group and the rest carry on.
import { mixedAudio, soundSources } from './export-audio.js';
import { sampleReader } from './export-reader.js';
import { PART_SECONDS, partWriter, readParts } from './export-parts.js';
import { cacheTrim } from './cache-store.js';
import { clamp } from './num.js';
import { openDrawer, sideBySide } from './compose-pool.js';
export const VIDEO = { mp4: { mime: 'video/mp4', v: ['avc', 'hevc', 'vp9'], a: ['aac', 'opus'] }, webm: { mime: 'video/webm', v: ['vp9', 'vp8'], a: ['opus', 'vorbis'] } };
const FORMATS = M => [M.MP4, M.WEBM, M.MATROSKA], AUDIO_BITS = 160000, IN_MEMORY = 300e6;
export const rateOf = E => clamp(Math.round(E.S.fps), 24, 60);
const useCamera = E => !!(E.S.camera?.show && E.S.rec.camBlob?.size);
// What two outputs must have in common to be drawn from one decode: the same media, cuts, speeds, cards and frame rate.
export const timingOf = E => E.timing?.() ?? JSON.stringify([E.S.rec.id, E.S.rec.created, E.S.rec.blob?.size, E.S.rec.camBlob?.size || 0, useCamera(E), rateOf(E), E.S.segs.map(g => g.card ? ['card', g.dur] : [g.s, g.e, g.rate || 1])]);
// What two outputs must have in common to share one sound mix.
const soundKey = (E, sr, ch) => E.soundKey?.() ?? JSON.stringify([sr, ch, E.S.segs.map(g => [g.card ? 0 : g.vol ?? 1]), E.S.mix, E.S.music, E.S.privacy?.mutes || null]);
// How many outputs to draw at once: bounded by the processor, memory and the number of pixels held at a time.
export function together(sizes, { cores = navigator.hardwareConcurrency || 4, memory = navigator.deviceMemory || 4 } = {}) {
  const most = memory < 4 || cores < 4 ? 2 : cores < 8 ? 3 : 4; let n = 0, px = 0; for (const s of sizes) { if (n && (n >= most || px + s > 9e6)) break; n++; px += s; } return Math.max(1, n);
}
// Roughly how much room an export needs, and whether it is there. Caches make way first; they can always be made again.
export async function makeRoom(bytes) {
  const free = async () => { const { quota, usage = 0 } = await navigator.storage?.estimate?.().catch(() => ({})) || {}; return quota ? quota - usage : Infinity; };
  let left = await free(); if (left > bytes * 1.2 + 5e7) return true; await cacheTrim({ cap: 0, need: bytes }).catch(() => {}); left = await free(); return left > bytes * 1.05 + 2e7;
}
const videoBits = (w, h, fps) => Math.max(1e6, w * h * fps * .1);
async function decodeMusic(E, sr) {
  if (!E.S.music) return null; const file = E.S.musicFile || E.S.rec?.music; if (!file) throw new Error('Music is unavailable. Relink or remove the music track and try again.');
  try { return await new OfflineAudioContext(2, 1, sr).decodeAudioData(await file.arrayBuffer()); } catch { throw new Error('Music could not be decoded. Replace or remove the music track and try again.'); }
}
export async function cameraTrack(input) { const track = await input.getPrimaryVideoTrack(); if (!track) throw new Error('The camera track could not be read. Try hiding the camera.'); return track; }
export const cameraInput = (M, E) => new M.Input({ formats: FORMATS(M), source: new M.BlobSource(E.S.rec.camBlob) });

// One output: its file, encoder and drawing surface.
const AHEAD = 3; // how many pictures an output may be behind the recording. Decoders have few pictures to lend.
async function openOutput(M, job, { fps, n, T, sr, channels, sounding, aside }) {
  const { E, kind, maxSide, view = 'o' } = job, { S } = E, spec = VIDEO[kind], L = E.layout(maxSide, 16, view), report = job.report || (() => {}), seconds = n / fps;
  const vcodec = await M.getFirstEncodableVideoCodec(spec.v, { width: L.W, height: L.H }); if (!vcodec) throw new Error(`this browser can’t encode ${kind.toUpperCase()} video`);
  const acodec = sounding ? await M.getFirstEncodableAudioCodec(spec.a, { numberOfChannels: channels, sampleRate: sr }) : null; if (sounding && !acodec) throw new Error('No supported audio encoder. Try another video format.');
  const expected = (videoBits(L.W, L.H, fps) + (sounding ? AUDIO_BITS : 0)) / 8 * seconds, keep = job.uid && seconds > PART_SECONDS * 1.5;
  // Parts of an earlier attempt at exactly this output.
  const want = { source: job.source || null, codec: vcodec, w: L.W, h: L.H }, saved = keep && job.resume ? await readParts(job.uid, want).catch(() => []) : [], config = saved[0]?.config || null, first = saved.at(-1)?.to || 0;
  if (!await makeRoom(expected * (keep ? 2 : 1))) throw new Error('There isn’t enough free space for this export. Free up some space or choose a smaller size.');
  let target, handle = null, writable = null;
  try { handle = await (await navigator.storage.getDirectory()).getFileHandle(`export-${Date.now()}-${crypto.randomUUID()}.${kind}`, { create: true }); job.temp?.(handle.name); writable = await handle.createWritable(); target = new M.StreamTarget(writable, { chunked: true }); }
  catch { await writable?.abort().catch(() => {}); handle = null; if (expected > IN_MEMORY) throw new Error('This browser can’t store a video this large while it is being made. Choose a smaller size.'); target = new M.BufferTarget(); }
  const out = new M.Output({ format: kind === 'mp4' ? new M.Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }) : new M.WebMOutputFormat(), target });
  // With a worker of its own the output is drawn beside the others; without one, or if it can't start, on this page.
  const drawer = aside && E.state ? await openDrawer({ state: E.state, maxSide, view }).catch(() => null) : null;
  // The same kind of canvas as the worker's, because the browser smooths the rim of a rounded picture differently on one that belongs to the page.
  const canvas = new OffscreenCanvas(1, 1); if (!drawer) E.drawFrame(canvas, 0, maxSide, false, 16, null, null, view); const pictures = o => drawer ? new M.VideoSampleSource(o) : new M.CanvasSource(canvas, o);
  const writer = keep ? partWriter(job.uid, { ...want, fps, sampleRate: sr, next: saved.length, onStored: f => job.stored?.(f / n) }) : null, base = { codec: vcodec, quality: M.QUALITY_HIGH, keyFrameInterval: 2 };
  // Normally the encoder writes straight into the file. When carrying on, the saved packets go in first and the encoder's new
  // ones follow them, so the finished file is one ordinary stream.
  let source, packets = null, side = null, chain = Promise.resolve(), clash = null;
  if (saved.length && first < n) {
    packets = new M.EncodedVideoPacketSource(vcodec); const same = d => { const a = config.description, b = d.description && (ArrayBuffer.isView(d.description) ? new Uint8Array(d.description.buffer, d.description.byteOffset, d.description.byteLength) : new Uint8Array(d.description)); return config.codec === d.codec && (a?.length || 0) === (b?.length || 0) && (!a || a.every((v, i) => v === b[i])); };
    source = pictures({ ...base, onEncodedPacket: (p, meta) => { if (meta?.decoderConfig && !same(meta.decoderConfig)) clash ||= Object.assign(new Error('The encoder changed since this export was interrupted.'), { restart: true }); writer?.add(p, meta); chain = chain.then(() => clash || packets.add(p)).catch(e => { clash ||= e; }); } });
    side = new M.Output({ format: kind === 'mp4' ? new M.Mp4OutputFormat({ fastStart: false }) : new M.WebMOutputFormat(), target: new M.NullTarget() }); side.addVideoTrack(source, { frameRate: fps }); out.addVideoTrack(packets, { frameRate: fps }); await side.start();
  } else if (saved.length) { packets = new M.EncodedVideoPacketSource(vcodec); out.addVideoTrack(packets, { frameRate: fps }); }
  else { source = pictures({ ...base, ...writer && { onEncodedPacket: (p, meta) => writer.add(p, meta) } }); out.addVideoTrack(source, { frameRate: fps }); }
  const as = acodec && new M.AudioBufferSource({ codec: acodec, bitrate: AUDIO_BITS }); if (as) out.addAudioTrack(as); await out.start();
  const ready = (async () => { for (const p of saved) { const data = new Uint8Array(await p.blob.arrayBuffer()); let at = 0, i = 0; for (const [ts, dur, key, size] of p.packets) { await packets.add(new M.EncodedPacket(data.subarray(at, at + size), key ? 'key' : 'delta', ts, dur), p === saved[0] && !i++ ? { decoderConfig: config } : undefined); at += size; } } })();
  let held = null, heldKey = null, heldOpts, drawn = 0, last = -1; const span = PART_SECONDS * fps;
  // A worker's picture is `shot`. It goes to the encoder when it is ready, in order, while the next ones are already being drawn.
  let shot = null, line = Promise.resolve(); const behind = [], letGo = s => { if (s && !--s.uses) s.frame.then(f => f.close(), () => {}); };
  const send = async (s, at, until, opts) => { const f = await s.frame, sample = new M.VideoSample(f.clone(), { timestamp: at / fps, duration: (until - at) / fps }); try { await source.add(sample, opts); } finally { sample.close(); letGo(s); } if (packets) await chain; if (clash) throw clash; };
  const flush = async until => {
    if (held === null) return;
    if (!drawer) { await source.add(held / fps, (until - held) / fps, heldOpts); if (packets) await chain; if (clash) throw clash; return; }
    const s = shot, at = held, opts = heldOpts; s.uses++; line = line.then(() => send(s, at, until, opts)); line.catch(() => {}); behind.push(line); if (behind.length > AHEAD) await behind.shift();
  };
  return { job, first, canvas, ended: false, report,
    // `held` is the frame on the canvas that hasn't gone to the encoder yet; it is sent once we know how long it lasts.
    async frame(i, l, smp, cam) {
      if (i < first) return; if (i === first) await ready; if (i % 15 === 0 || i - last > 15) { last = i; report(i / n); }
      const t = i / fps, cut = !!writer && i % span === 0, key = E.frameKey(t, smp ? smp.timestamp : -1, view) + (cam ? '|cam' + cam.timestamp : ''); if (!cut && key === heldKey && (i - held) / fps < E.HOLD_MAX - 1e-6) return;
      await flush(i); if (cut || key !== heldKey) { const img = smp ? smp.toCanvasImageSource() : null, face = cam?.toCanvasImageSource() || null; if (drawer) { letGo(shot); shot = { uses: 1, frame: drawer.draw(t, l.src, img, face) }; shot.frame.catch(() => {}); } else E.drawFrame(canvas, t, maxSide, false, 16, img, l.src, view, face); drawn++; } held = i; heldKey = key; heldOpts = cut || i === first ? { keyFrame: true } : undefined;
    },
    sound: b => as?.add(b),
    async finish() {
      await ready; await flush(n); held = null; await line; letGo(shot); shot = null; drawer?.close(); if (side) { await side.finalize(); await chain; if (clash) throw clash; } await writer?.end(n); if (S.cancel) return null; await out.finalize();
      const blob = new Blob([handle ? await handle.getFile() : target.buffer], { type: spec.mime }); return { blob, stats: { drawn, frames: n, aside: !!drawer, width: L.W, height: L.H, duration: seconds, audio: !!as, resumedAt: first / fps } };
    },
    async drop() { this.ended = true; drawer?.close(); await line.catch(() => {}); letGo(shot); shot = null; await side?.cancel().catch(() => {}); await out.cancel().catch(() => {}); await writer?.settled(); if (writable && !writable.locked) await writable.abort().catch(() => {}); canvas.width = 0; }
  };
}

// Where pictures and sound come from: one recording here, or every capture of a story (story-compose.js).
async function recordingFeed(M, E) {
  const inputs = [], input = E.openInput(M); inputs.push(input); let reader = null, camera = null, recorded = null;
  try {
    const track = await input.getPrimaryVideoTrack(); if (!track) throw new Error('the recording has no picture');
    recorded = await soundSources(M, E.S.rec, input); const { sources } = recorded; reader = sampleReader(M, track); if (useCamera(E)) { const c = cameraInput(M, E); inputs.push(c); camera = sampleReader(M, await cameraTrack(c)); }
    return {
      has: sources.length > 0, rate: sources.length ? sources[0].rate : 48000, channels: sources.length ? Math.min(2, Math.max(...sources.map(x => x.channels))) : 2, get count() { return reader.count; },
      async at(t, state) { const l = E.locate(t); if (l.card) return { l, smp: null, cam: null, asked: 0 }; return { l, smp: await reader.at(l.src, state), cam: camera && await camera.at(l.src, state), asked: 1 }; },
      sound: (own, S, sr, channels, opt) => mixedAudio({ S, segLen: own.segLen }, sources, sr, channels, opt),
      async close() { await reader?.close(); await camera?.close(); recorded?.close(); for (const i of inputs) i.dispose?.(); }
    };
  } catch (e) { await reader?.close(); await camera?.close(); recorded?.close(); for (const i of inputs) i.dispose?.(); throw e; }
}

// jobs: [{ E, kind: 'mp4' | 'webm', maxSide, view, report, uid, resume, source, temp, stored, done }]. E is the output's own edit state and
// drawing functions. Resolves to one { ok, value } or { ok: false, error, shared } for each, in order; `done` is called as each one finishes.
export async function renderSet(M, jobs) {
  const E0 = jobs[0].E, t0 = performance.now(), fps = rateOf(E0), T = E0.total(), n = Math.max(1, Math.round(T * fps)), results = jobs.map(() => null);
  if (jobs.length > 1 && jobs.some(j => timingOf(j.E) !== timingOf(E0))) throw new Error('These outputs can’t be rendered together.');
  let feed = null, live = [];
  const settle = async (o, r) => { const k = jobs.indexOf(o.job); if (results[k]) return; results[k] = r; o.ended = true; live = live.filter(x => x !== o); await o.job.done?.(r); };
  const fail = async (o, error) => { if (o.ended) return; o.ended = true; await o.drop(); await settle(o, { ok: false, error, shared: jobs.length > 1 }); };
  const cancelled = async o => { if (o.ended) return; o.ended = true; await o.drop(); await settle(o, { ok: true, value: null }); };
  const each = async run => { await Promise.all(live.map(async o => { if (o.ended) return; if (o.job.E.S.cancel) return cancelled(o); try { await run(o); } catch (e) { await (o.job.E.S.cancel ? cancelled(o) : fail(o, e)); } })); };
  try {
    feed = await (E0.feed ? E0.feed(M) : recordingFeed(M, E0)); const { has, rate: sr, channels } = feed, mixes = new Map();
    for (const job of jobs) {
      try { const sounding = has || !!job.E.S.music, o = await openOutput(M, job, { fps, n, T, sr, channels, sounding, aside: jobs.length > 1 && sideBySide() }); live.push(o); if (sounding) { const k = soundKey(job.E, sr, channels), m = mixes.get(k) || { E: job.E, outs: [] }; m.outs.push(o); mixes.set(k, m); } }
      catch (error) { results[jobs.indexOf(job)] = { ok: false, error, shared: jobs.length > 1 }; await job.done?.(results[jobs.indexOf(job)]); }
    }
    let decoded = 0; const state = { get cancel() { return live.every(o => o.job.E.S.cancel); } };
    const video = async () => { for (let i = Math.min(...live.map(o => o.first)); i < n && live.length; i++) { const { l, smp, cam, asked } = await feed.at(i / fps, state); decoded += asked; await each(o => o.frame(i, l, smp, cam)); } };
    const sound = async ({ E, outs }) => {
      const music = await decodeMusic(E, sr), S = { ...E.S, get cancel() { return outs.every(o => o.ended || o.job.E.S.cancel); } };
      for await (const b of feed.sound(E, S, sr, channels, { music, count: Math.round(T * sr) })) { await Promise.all(outs.map(async o => { if (!o.ended && !o.job.E.S.cancel) try { await o.sound(b); } catch (e) { await fail(o, e); } })); if (outs.every(o => o.ended)) break; }
    };
    await Promise.all([video(), ...[...mixes.values()].map(m => sound(m).catch(async e => { for (const o of m.outs) await fail(o, e); }))]);
    const outputs = live.length; await each(async o => { const r = await o.finish(); if (!r) return cancelled(o); const seconds = (performance.now() - t0) / 1000; o.canvas.width = 0; await settle(o, { ok: true, value: { ...r, stats: { ...r.stats, seconds, xRealtime: T / seconds, outputs, decodes: feed.count, asked: decoded } } }); });
  } catch (error) { for (const o of [...live]) await fail(o, error); for (const [k, j] of jobs.entries()) if (!results[k]) await j.done?.(results[k] = { ok: false, error, shared: jobs.length > 1 }); }
  finally { await feed?.close(); }
  return results;
}
