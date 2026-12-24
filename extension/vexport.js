// Video editor exports, loaded the first time something is exported: MP4, WebM and the vertical 9:16 cut (decoded and encoded with
// WebCodecs, usually several times faster than real time, in a background tab too), GIF, the interactive page, the step-by-step
// guide, a PNG still and subtitle files. `E` is the editor (window.ATTN in editor.js). Every export reports progress through
// E.progress(0…1), stops when E.S.cancel is set (resolving null) and otherwise resolves { blob, name, stats }.
import { editedAudio, mixMusic } from './export-audio.js';
import { sampleReader } from './export-reader.js';
export { framesAt } from './export-reader.js';
import { verifyVideo } from './export-verify.js';
import { makeZip } from './zip.js';
import { clamp } from './ui.js';
import { GIFEncoder, quantize, applyPalette } from './gifenc.esm.js';

const VIDEO = { mp4: { mime: 'video/mp4', v: ['avc', 'hevc', 'vp9'], a: ['aac', 'opus'] }, webm: { mime: 'video/webm', v: ['vp9', 'vp8'], a: ['opus', 'vorbis'] } };
const GIF_FPS = 10, GIF_MAX = 900; // a GIF holds at most 90 seconds
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const b64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const breathe = () => globalThis.scheduler?.yield?.() || new Promise(r => setTimeout(r));

const useCamera = E => E.S.camera?.show && E.S.rec.camBlob?.size;
const cameraInput = (M, E) => new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(E.S.rec.camBlob) });
async function cameraTrack(input) {
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('The camera track could not be read. Try hiding the camera.');
  return track;
}
// Do not build a duration-sized frame plan. Both tracks follow the same cuts, speeds and title cards.
async function* planFrames(E, M, vt, n, fps) {
  const reader = sampleReader(M, vt), source = useCamera(E) ? cameraInput(M, E) : null;
  let camera = null;
  try {
    if (source) camera = sampleReader(M, await cameraTrack(source));
    for (let i = 0; i < n && !E.S.cancel; i++) {
      const l = E.locate(i / fps);
      if (l.card) { yield { l, smp: null, cam: null }; continue; }
      const smp = await reader.at(l.src, E.S), cam = camera && await camera.at(l.src, E.S);
      yield { l, smp, cam };
    }
  } finally {
    await reader.close(); await camera?.close(); source?.dispose();
  }
}
async function drawStill(E, cv, t, size, view) {
  const loc = E.locate(t);
  let source = null, cam = null;
  try {
    if (!loc.card) {
      await E.seeked(E.vid, loc.src);
      if (useCamera(E)) {
        const M = await E.loadMB(); source = cameraInput(M, E);
        cam = await new M.VideoSampleSink(await cameraTrack(source)).getSample(loc.src + .001);
      }
    }
    E.drawFrame(cv, t, size, false, 2, E.vid, loc.src, view, cam?.toCanvasImageSource() || null);
  } finally { cam?.close(); source?.dispose(); }
}

/* ---------- sound ---------- */
async function decodeMusic(E, sr) {
  if (!E.S.music) return null;
  if (!E.S.rec.music) throw new Error('Music is unavailable. Relink or remove the music track and try again.');
  try { return await new OfflineAudioContext(2, 1, sr).decodeAudioData(await E.S.rec.music.arrayBuffer()); } catch { throw new Error('Music could not be decoded. Replace or remove the music track and try again.'); }
}

/* ---------- video files ---------- */
// Encodes the edited video as MP4 or WebM at maxSide pixels on the longer side, in the original composition or the vertical reframe.
// Runs of identical frames (equal frameKey) are encoded once as a longer frame, up to HOLD_MAX seconds.
async function encode(E, kind, maxSide, view, report = E.progress) {
  const { S } = E, spec = VIDEO[kind], M = await E.loadMB(), t0 = performance.now(), input = E.openInput(M);
  E.inputs?.push(input);
  const vtrack = await input.getPrimaryVideoTrack(); if (!vtrack) throw new Error('the recording has no picture');
  const atrack = await input.getPrimaryAudioTrack();
  const L = E.layout(maxSide, 16, view), fps = clamp(Math.round(S.fps), 24, 60), T = E.total(), n = Math.max(1, Math.round(T * fps));
  const sr = atrack ? atrack.sampleRate : 48000, chN = atrack ? Math.min(2, atrack.numberOfChannels) : 2, music = await decodeMusic(E, sr);
  const vcodec = await M.getFirstEncodableVideoCodec(spec.v, { width: L.W, height: L.H }); if (!vcodec) throw new Error(`this browser can’t encode ${kind.toUpperCase()} video`);
  const acodec = atrack || music ? await M.getFirstEncodableAudioCodec(spec.a, { numberOfChannels: chN, sampleRate: sr }) : null;
  if ((atrack || music) && !acodec) throw new Error('No supported audio encoder. Try another video format.');
  let target, handle = null, writable = null;
  try { handle = await (await navigator.storage.getDirectory()).getFileHandle(`export-${Date.now()}-${crypto.randomUUID()}.${kind}`, { create: true }); E.tempFiles?.push(handle.name); writable = await handle.createWritable(); target = new M.StreamTarget(writable, { chunked: true }); } // to disk, not memory
  catch { await writable?.abort().catch(() => {}); handle = null; target = new M.BufferTarget(); }
  const out = new M.Output({ format: kind === 'mp4' ? new M.Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }) : new M.WebMOutputFormat(), target });
  const c = document.createElement('canvas'); E.drawFrame(c, 0, maxSide, false, 16, null, null, view);
  const vs = new M.CanvasSource(c, { codec: vcodec, quality: M.QUALITY_HIGH, keyFrameInterval: 2 }); out.addVideoTrack(vs, { frameRate: fps });
  const as = acodec && new M.AudioBufferSource({ codec: acodec, bitrate: 160000 }); if (as) out.addAudioTrack(as);
  let drawn = 0;
  const video = async () => {
    // `held` is the moment of the frame on the canvas that hasn't gone to the encoder yet; it is sent once we know how long it lasts.
    let i = 0, held = null, heldKey = null;
    for await (const { l, smp, cam } of planFrames(E, M, vtrack, n, fps)) {
      if (S.cancel) break;
      const t = i / fps, key = E.frameKey(t, smp ? smp.timestamp : -1, view) + (cam ? '|cam' + cam.timestamp : '');
      if (i++ % 15 === 0) report(i / n);
      if (key === heldKey && t - held < E.HOLD_MAX - 1e-6) continue;
      if (held !== null) await vs.add(held, t - held);
      if (key !== heldKey) { E.drawFrame(c, t, maxSide, false, 16, smp ? smp.toCanvasImageSource() : null, l.src, view, cam?.toCanvasImageSource() || null); drawn++; }
      held = t; heldKey = key;
    }
    if (held !== null && !S.cancel) await vs.add(held, n / fps - held);
  };
  const sound = async () => {
    if (!as) return;
    let gen = editedAudio(E, atrack ? new M.AudioBufferSink(atrack) : null, sr, chN);
    if (music) gen = mixMusic(gen, sr, chN, music, S.music.vol, Math.round(T * sr), S.music.duck);
    for await (const b of gen) { if (S.cancel) break; await as.add(b); }
  };
  try {
    await out.start();
    await Promise.all([video(), sound()]);
    if (S.cancel) { await out.cancel().catch(() => { }); return null; }
    await out.finalize();
  } catch (e) {
    await out.cancel().catch(() => { });
    if (writable && !writable.locked) await writable.abort().catch(() => {});
    throw e;
  }
  const blob = handle ? new Blob([await handle.getFile()], { type: spec.mime }) : new Blob([target.buffer], { type: spec.mime }), secs = (performance.now() - t0) / 1000;
  return { blob, stats: { drawn, frames: n, seconds: secs, xRealtime: T / secs, width:L.W, height:L.H, duration:n / fps, audio:!!as } };
}

// A looping GIF, `width` pixels wide, 10 frames a second. Identical frames become one frame shown longer.
async function gif(E, width) {
  const { S } = E, M = await E.loadMB(), input = E.openInput(M); E.inputs?.push(input);
  const vt = await input.getPrimaryVideoTrack(); if (!vt) throw new Error('the recording has no picture');
  const full = E.layout(1e5, 2, 'o'), maxSide = width * Math.max(full.W, full.H) / full.W, n = Math.max(1, Math.min(Math.floor(E.total() * GIF_FPS), GIF_MAX));
  const enc = GIFEncoder(), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  let held = null, drawn = 0, i = 0;
  const flush = () => { if (held) enc.writeFrame(held.px, held.w, held.h, { palette: held.pal, delay: held.delay }); held = null; };
  for await (const { l, smp, cam } of planFrames(E, M, vt, n, GIF_FPS)) {
    if (S.cancel) return null;
    const t = i / GIF_FPS, key = E.frameKey(t, smp ? smp.timestamp : -1, 'o') + (cam ? '|cam' + cam.timestamp : '');
    if (held && key === held.key && held.delay < E.HOLD_MAX * 1000) held.delay += 1000 / GIF_FPS;
    else {
      flush(); E.drawFrame(c, t, maxSide, false, 2, smp ? smp.toCanvasImageSource() : null, l.src, 'o', cam?.toCanvasImageSource() || null); drawn++;
      const d = g.getImageData(0, 0, c.width, c.height).data, pal = quantize(d, 256);
      held = { px: applyPalette(d, pal), pal, w: c.width, h: c.height, delay: 1000 / GIF_FPS, key };
    }
    if (++i % 4 === 0) { E.progress(i / n); await breathe(); }
  }
  if (S.cancel) return null;
  flush(); enc.finish();
  return { blob: new Blob([enc.bytes()], { type: 'image/gif' }), stats: { drawn, frames: n } };
}

/* ---------- pages and pictures ---------- */
// One HTML file to share: the edited video, a contents list (a chapter per page visited, the guide's steps under each) that follows
// playback, deep links (#t=42), keyboard control, light and dark. Everything is inside the file, the video included.
async function interactive(E) {
  const part = p => E.progress(p * .92);
  let r = null; try { r = await encode(E, 'mp4', 1920, 'o', part); } catch (e) { if (E.S.cancel) return null; console.warn('MP4 failed, using WebM', e); r = await encode(E, 'webm', 1920, 'o', part); }
  if (!r) return null;
  await verifyVideo(r.blob, r.stats, await E.loadMB());
  const T = E.total(), title = E.docName(), chs = E.chapters();
  if (!chs.length) chs.push({ t: 0, title });
  for (const c of chs) { // a picture for each chapter, from just after it starts
    const t = Math.max(0, Math.min(T - .05, c.t + .6)), cv = document.createElement('canvas');
    if (E.S.cancel) return null;
    await drawStill(E, cv, t, 360, 'o'); c.pic = cv.toDataURL('image/jpeg', .8);
  }
  const steps = E.steps().filter(s => !s.off).map(s => ({ t: E.tlOf(s.t), text: s.text })).filter(s => s.t != null);
  const { appearance: ui = {} } = await chrome.storage.local.get('appearance');
  const data = { title, duration: T, chapters: chs.map(c => ({ t: +c.t.toFixed(2), title: c.title, url: c.url || '', pic: c.pic })), steps: steps.map(s => ({ t: +s.t.toFixed(2), text: s.text })) };
  const { interactiveHtml } = await import('./interactive.js');
  // Use independent script blocks to bound the size of both the encoded and decoded strings.
  const marker = crypto.randomUUID(), [start, end] = interactiveHtml(data, r.blob.type, marker, Number.isFinite(ui.accent) ? ui.accent : 238).split(marker);
  const parts = [start], block = 768 * 1024;
  for (let off = 0; off < r.blob.size; off += block) {
    if (E.S.cancel) return null;
    if (off) parts.push('</script><script type="text/plain" class="media-part">');
    parts.push(new Blob([await b64(r.blob.slice(off, off + block))]));
    E.progress(.92 + .08 * Math.min(1, (off + block) / r.blob.size));
  }
  parts.push(end);
  return { blob: new Blob(parts, { type: 'text/html' }), name: title + '.html', stats: { ...r.stats, chapters: chs.length, steps: steps.length } };
}

// The step-by-step guide: one HTML page with the pictures inside, or Markdown with a folder of pictures (zipped).
async function guide(E, kind) {
  const list = E.steps().filter(s => !s.off); if (!list.length) throw new Error('there are no steps to export');
  const title = E.S.guide.title || E.docName(), imgs = [];
  for (const st of list) {
    if (E.S.cancel) return null;
    const c = await E.stepCanvas(st); if (!c) throw new Error('a step picture couldn’t be made');
    imgs.push(await E.toBlob(c)); E.progress(imgs.length / list.length);
  }
  if (kind === 'md') {
    const enc = new TextEncoder(), files = [];
    let md = `# ${title}\n\n`;
    for (let i = 0; i < list.length; i++) {
      const n = String(i + 1).padStart(2, '0'); md += `${i + 1}. ${list[i].text}\n\n   ![Step ${i + 1}](images/step-${n}.jpg)\n\n`;
      files.push({ name: `images/step-${n}.jpg`, data: new Uint8Array(await imgs[i].arrayBuffer()) });
    }
    files.unshift({ name: 'guide.md', data: enc.encode(md) });
    return { blob: makeZip(files), name: title + ' guide.zip', stats: { steps: list.length } };
  }
  let body = '';
  for (let i = 0; i < list.length; i++) body += `<li><p>${esc(list[i].text)}</p><img alt="Step ${i + 1}" src="data:image/jpeg;base64,${await b64(imgs[i])}"></li>\n`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="Attention"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:light-dark(#f7f7f8,#0e0f11);--card:light-dark(#fff,#17181b);--line:light-dark(#0000000f,#ffffff12);--text:light-dark(#18191c,#f2f2f3);--mute:light-dark(#6b6d75,#9a9ca3);--ink:light-dark(#18191c,#f2f2f3);--on-ink:light-dark(#fff,#111214)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:880px;margin:0 auto;padding:56px 24px 80px}h1{margin:0;font-size:30px;font-weight:650;letter-spacing:-.02em}.m{color:var(--mute);margin:6px 0 32px;font-size:14px}
ol{list-style:none;counter-reset:s;padding:0;margin:0;display:grid;gap:20px}
li{counter-increment:s;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;box-shadow:0 1px 2px #0000000a,0 12px 32px -20px #00000040}
li p{margin:0 0 14px;font-weight:600;font-size:17px;display:flex;gap:12px;align-items:flex-start}
li p::before{content:counter(s);flex:none;width:28px;height:28px;border-radius:50%;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-size:13px;font-weight:650;font-variant-numeric:tabular-nums}
img{width:100%;border-radius:10px;display:block;box-shadow:0 0 0 1px var(--line)}@media print{li{break-inside:avoid;box-shadow:none}body{background:#fff}}
</style></head><body><main><h1>${esc(title)}</h1><p class="m">${list.length} steps · made with Attention</p><ol>
${body}</ol></main></body></html>`;
  return { blob: new Blob([html], { type: 'text/html' }), name: title + '.html', stats: { steps: list.length } };
}

// The picture under the playhead, at full size, in the view being previewed.
async function still(E) {
  const c = document.createElement('canvas'), { S } = E;
  await drawStill(E, c, S.t, 1e5, S.view);
  return { blob: await E.toBlob(c, 'image/png'), name: `${E.docName()} ${E.fmtT(S.t).replace(':', '.')}.png`, stats: { w: c.width, h: c.height } };
}

// Subtitle files from the captions, timed on the edited timeline: a phrase split by a cut becomes one cue per piece.
const cueTime = (s, sep) => { const ms = Math.round(s * 1000), p = (v, n = 2) => String(v).padStart(n, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`; };
function subtitles(E, kind) {
  const cues = E.capList().flatMap(p => p.at.map(([a, b]) => [a, b, p.text.trim()])).filter(c => c[2]).sort((x, y) => x[0] - y[0]);
  if (!cues.length) throw new Error('there are no captions');
  const sep = kind === 'vtt' ? '.' : ',', body = cues.map(([a, b, text], i) => `${kind === 'vtt' ? '' : i + 1 + '\n'}${cueTime(a, sep)} --> ${cueTime(b, sep)}\n${text}`).join('\n\n');
  return { blob: new Blob([(kind === 'vtt' ? 'WEBVTT\n\n' : '') + body + '\n'], { type: kind === 'vtt' ? 'text/vtt' : 'application/x-subrip' }), name: `${E.docName()}.${kind}`, stats: { cues: cues.length } };
}

// o: { size: longer side for MP4 and WebM, gif: GIF width, guide: 'html' | 'md', sub: 'srt' | 'vtt' }
export async function exportAs(E, id, o) {
  const name = E.docName(), named = (r, file) => r && { ...r, name: file };
  switch (id) {
    case 'mp4': case 'webm': {
      const label = o.view && o.view !== 'o' && E.formatLabel?.(o.view);
      return named(await encode(E, id, o.size, o.view || 'o'), `${name}${label ? ' ' + label : ''}.${id}`);
    }
    case 'vertical': return named(await encode(E, 'mp4', 1920, 'v'), `${name} vertical.mp4`);
    case 'gif': return named(await gif(E, o.gif), `${name}.gif`);
    case 'html': return interactive(E);
    case 'guide': return guide(E, o.guide);
    case 'png': return still(E);
    case 'captions': return subtitles(E, o.sub);
  }
  throw new Error('unknown format ' + id);
}
