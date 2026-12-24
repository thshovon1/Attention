// Recordings made with both the page's sound and a microphone keep them apart: the screen file has the page's sound and the
// microphone has a file of its own. These helpers put them back together where a recording is simply played or saved.
import { mixedAudio, soundSources } from './export-audio.js';
export const hasMic = rec => !!rec?.micBlob?.size;
// Keeps a sound element in step with a video element. start: how much later the sound's first sample is.
// Small differences are taken up by a slightly different speed, larger ones by a jump.
export function follow(el, video, { start = 0, at = video.currentTime, playing = !video.paused && !video.ended && video.readyState > 2 } = {}) {
  const want = at - start, there = want >= 0 && !(Number.isFinite(el.duration) && want > el.duration);
  if (!playing || !there) { if (!el.paused) el.pause(); if (there && !el.seeking && Math.abs(el.currentTime - want) > .01) el.currentTime = want; return; }
  const off = el.currentTime - want; if (el.paused) { if (!el.seeking && Math.abs(off) > .02) el.currentTime = want; el.play().catch(() => {}); } else if (!el.seeking && Math.abs(off) > .12) el.currentTime = want;
  const rate = video.playbackRate * (Math.abs(off) > .012 && Math.abs(off) <= .12 ? 1 - Math.max(-.04, Math.min(.04, off * 1.5)) : 1); if (Math.abs(el.playbackRate - rate) > .002) el.playbackRate = rate;
}
// Lets a plain video element play the microphone with the picture. Returns a function that takes it away.
export function attachMic(video, rec) {
  if (!hasMic(rec)) return () => {};
  const el = new Audio(URL.createObjectURL(rec.micBlob)), start = rec.tracks?.mic?.start || 0; el.preload = 'auto'; let timer = 0;
  const sync = () => { el.muted = video.muted; el.volume = video.volume; follow(el, video, { start }); }, on = () => { sync(); clearInterval(timer); if (!video.paused) timer = setInterval(() => video.isConnected ? sync() : off(), 200); };
  const names = ['play', 'playing', 'pause', 'seeking', 'seeked', 'ratechange', 'volumechange', 'ended', 'waiting']; for (const n of names) video.addEventListener(n, on);
  const off = () => { clearInterval(timer); for (const n of names) video.removeEventListener(n, on); el.pause(); URL.revokeObjectURL(el.src); el.removeAttribute('src'); }; on(); return off;
}
// One ordinary file with the original picture, untouched, and both sounds mixed as they were recorded.
export async function wholeRecording(rec, { progress = () => {}, signal } = {}) {
  if (!hasMic(rec)) return rec.blob;
  const M = await import('./mb.min.js'), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(rec.blob) });
  let sound = null, handle = null, writable = null, out = null;
  try {
    const track = await input.getPrimaryVideoTrack(), dur = Math.max(await input.computeDuration(), rec.duration || 0); if (!track) throw new Error('The recording has no picture.');
    const mp4 = /mp4/.test(rec.mime || rec.blob.type) || ['avc', 'hevc'].includes(track.codec) /* Chrome also writes these into WebM, where they don't belong */, type = mp4 ? 'video/mp4' : 'video/webm'; sound = await soundSources(M, rec, input); if (!sound.sources.length) return rec.blob;
    const channels = Math.min(2, Math.max(...sound.sources.map(s => s.channels))), sr = 48000, acodec = await M.getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { numberOfChannels: channels, sampleRate: sr }); if (!acodec) throw new Error('This browser can’t save the sound of this recording.');
    let target; try { handle = await (await navigator.storage.getDirectory()).getFileHandle(`export-${Date.now()}-${crypto.randomUUID()}.${mp4 ? 'mp4' : 'webm'}`, { create: true }); writable = await handle.createWritable(); target = new M.StreamTarget(writable, { chunked: true }); } catch { handle = null; target = new M.BufferTarget(); }
    out = new M.Output({ format: mp4 ? new M.Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }) : new M.WebMOutputFormat(), target }); const vs = new M.EncodedVideoPacketSource(track.codec), as = new M.AudioBufferSource({ codec: acodec, bitrate: 160000 }); out.addVideoTrack(vs, { rotation: track.rotation }); out.addAudioTrack(as); await out.start();
    const stop = () => signal?.throwIfAborted(), video = async () => { const decoderConfig = await track.getDecoderConfig(); let first = true, n = 0; for await (const p of new M.EncodedPacketSink(track).packets()) { stop(); await vs.add(p, first ? { decoderConfig } : undefined); first = false; if (++n % 60 === 0) progress(Math.min(.99, p.timestamp / dur)); } vs.close(); };
    const E = { S: { segs: [{ s: 0, e: dur, rate: 1 }], mix: null, cancel: false }, segLen: g => g.e - g.s }, audio = async () => { for await (const b of mixedAudio(E, sound.sources, sr, channels)) { stop(); await as.add(b); } as.close(); };
    await Promise.all([video(), audio()]); await out.finalize(); progress(1); return new Blob([handle ? await handle.getFile() : target.buffer], { type });
  } catch (e) { await out?.cancel().catch(() => {}); if (writable && !writable.locked) await writable.abort().catch(() => {}); throw e; } finally { sound?.close(); input.dispose(); }
}
