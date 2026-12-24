// Video editor exports, loaded the first time something is exported: MP4, WebM and the vertical 9:16 cut (decoded and encoded with
// WebCodecs, usually several times faster than real time, in a background tab too), GIF, the interactive page, the step-by-step
// guide, a PNG still and subtitle files. `E` is the editor (window.ATTN in editor.js). Every export reports progress through
// E.progress(0…1), stops when E.S.cancel is set (resolving null) and otherwise resolves { blob, name, stats }.
import { renderSet, cameraInput, cameraTrack } from './export-set.js';
import { sampleReader } from './export-reader.js';
export { framesAt } from './export-reader.js';
import { verifyVideo } from './export-verify.js';
import { makeZip } from './zip.js';
import { clamp } from './ui.js';
import { GIFEncoder, quantize, applyPalette } from './gifenc.esm.js';

const GIF_FPS = 10, GIF_MAX = 900; // a GIF holds at most 90 seconds
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const b64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const breathe = () => globalThis.scheduler?.yield?.() || new Promise(r => setTimeout(r));

const useCamera = E => E.S.camera?.show && E.S.rec.camBlob?.size;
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
// One frame decoded from the original, never from a preview copy or whatever a video element happens to show.
export async function originalSample(M, track, t, dur = Infinity) {
  const at = Math.min(Math.max(0, t), Math.max(0, dur - 1e-3)), sink = new M.VideoSampleSink(track), smp = await sink.getSample(at + 1e-4) || await sink.getSample(await track.getFirstTimestamp());
  if (!smp) throw new Error('This frame could not be read from the recording.');
  if (smp.timestamp > at + .05 && smp.timestamp > await track.getFirstTimestamp() + 1e-3) { smp.close(); throw new Error('The requested frame is missing.'); } return smp;
}
async function drawStill(E, cv, t, size, view) {
  const loc = E.locate(t);
  let source = null, cam = null, input = null, smp = null;
  try {
    if (!loc.card) {
      const M = await E.loadMB(); input = E.openInput(M);
      const track = await input.getPrimaryVideoTrack();
      if (track && await track.canDecode()) smp = await originalSample(M, track, loc.src, E.S.dur); else await E.seeked(E.vid, loc.src);
      if (useCamera(E)) {
        source = cameraInput(M, E);
        cam = await new M.VideoSampleSink(await cameraTrack(source)).getSample(loc.src + .001);
      }
    }
    E.drawFrame(cv, t, size, false, 2, smp ? smp.toCanvasImageSource() : E.vid, loc.src, view, cam?.toCanvasImageSource() || null);
  } finally { smp?.close(); input?.dispose(); cam?.close(); source?.dispose(); }
}

/* ---------- video files ---------- */
// Encodes the edited video as MP4 or WebM at maxSide pixels on the longer side, in the original composition or a reframe. Several
// outputs at once, and carrying on after an interruption, are in export-set.js; this is the single case.
async function encode(E, kind, maxSide, view, report = E.progress) {
  const [r] = await renderSet(await E.loadMB(), [{ E, kind, maxSide, view, report, temp: name => E.tempFiles?.push(name), ...E.job }]); if (!r.ok) throw r.error; return r.value;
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
  const blob = await webPage({ title, duration: T, chapters: chs, steps }, r.blob, { stop: () => E.S.cancel, progress: p => E.progress(.92 + .08 * p) });
  return blob && { blob, name: title + '.html', stats: { ...r.stats, chapters: chs.length, steps: steps.length } };
}
// One page around a finished video. Addresses of the recorded pages are private and stay out of it. chapters: [{ t, title, pic }], steps: [{ t, text }], times in seconds.
export async function webPage({ title, duration, chapters, steps }, video, { stop = () => false, progress = () => {} } = {}) {
  const { appearance: ui = {} } = await chrome.storage.local.get('appearance');
  const data = { title, duration, chapters: chapters.map(c => ({ t: +c.t.toFixed(2), title: c.title, pic: c.pic })), steps: steps.map(s => ({ t: +s.t.toFixed(2), text: s.text })) };
  const { interactiveHtml } = await import('./interactive.js');
  // Use independent script blocks to bound the size of both the encoded and decoded strings.
  const marker = crypto.randomUUID(), [start, end] = interactiveHtml(data, video.type, marker, Number.isFinite(ui.accent) ? ui.accent : 238).split(marker);
  const parts = [start], block = 768 * 1024;
  for (let off = 0; off < video.size; off += block) {
    if (stop()) return null;
    if (off) parts.push('</script><script type="text/plain" class="media-part">');
    parts.push(new Blob([await b64(video.slice(off, off + block))]));
    progress(Math.min(1, (off + block) / video.size));
  }
  parts.push(end); return new Blob(parts, { type: 'text/html' });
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
  const steps = list.map((x, i) => ({ text: x.text, blob: imgs[i] }));
  return kind === 'md' ? { blob: await guideZip(title, steps), name: title + ' guide.zip', stats: { steps: list.length } } : { blob: await guidePage(title, steps), name: title + '.html', stats: { steps: list.length } };
}
// steps: [{ text, alt?, blob }]. Markdown keeps what people typed as text: nothing in a step can become a link, a picture or a heading.
const mdText = t => String(t).replace(/([\\`*_{}\[\]<>()#+\-!|~])/g, '\\$1').replace(/\s*\n\s*/g, '  \n   ');
export async function guideZip(title, steps) {
  const files = []; let md = `# ${mdText(title)}\n\n`;
  for (const [i, s] of steps.entries()) { const n = String(i + 1).padStart(2, '0'); md += `${i + 1}. ${mdText(s.text)}\n\n   ![${mdText(s.alt || 'Step ' + (i + 1))}](images/step-${n}.jpg)\n\n`; files.push({ name: `images/step-${n}.jpg`, data: new Uint8Array(await s.blob.arrayBuffer()) }); }
  files.unshift({ name: 'guide.md', data: new TextEncoder().encode(md) }); return makeZip(files);
}
export async function guidePage(title, steps) {
  let body = '';
  for (const [i, s] of steps.entries()) body += `<li><p>${esc(s.text)}</p><img alt="${esc(s.alt || 'Step ' + (i + 1))}" src="data:image/jpeg;base64,${await b64(s.blob)}"></li>\n`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="Attention"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:light-dark(#f7f7f8,#0e0f11);--card:light-dark(#fff,#17181b);--line:light-dark(#0000000f,#ffffff12);--text:light-dark(#18191c,#f2f2f3);--mute:light-dark(#6b6d75,#9a9ca3);--ink:light-dark(#18191c,#f2f2f3);--on-ink:light-dark(#fff,#111214)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:880px;margin:0 auto;padding:56px 24px 80px}h1{margin:0;font-size:30px;font-weight:650;letter-spacing:-.02em}.m{color:var(--mute);margin:6px 0 32px;font-size:14px}
ol{list-style:none;counter-reset:s;padding:0;margin:0;display:grid;gap:20px}
li{counter-increment:s;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;box-shadow:0 1px 2px #0000000a,0 12px 32px -20px #00000040}
li p{margin:0 0 14px;font-weight:600;font-size:17px;display:flex;gap:12px;align-items:flex-start}
li p::before{content:counter(s);flex:none;width:28px;height:28px;border-radius:50%;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-size:13px;font-weight:650;font-variant-numeric:tabular-nums}
img{width:100%;border-radius:10px;display:block;box-shadow:0 0 0 1px var(--line)}@media print{li{break-inside:avoid;box-shadow:none}body{background:#fff}}
</style></head><body><main><h1>${esc(title)}</h1><p class="m">${steps.length} step${steps.length === 1 ? '' : 's'} · made with Attention</p><ol>
${body}</ol></main></body></html>`;
  return new Blob([html], { type: 'text/html' });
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
  const cues = (E.outCaptions ? E.outCaptions() : E.capList()).flatMap(p => p.at.map(([a, b]) => [a, b, p.text.trim()])).filter(c => c[2]).sort((x, y) => x[0] - y[0]);
  if (!cues.length) throw new Error('there are no captions');
  return { blob: subtitleText(cues, kind), name: `${E.docName()}.${kind}`, stats: { cues: cues.length } };
}
// cues: [[from, to, text]] in seconds.
export function subtitleText(cues, kind) {
  const sep = kind === 'vtt' ? '.' : ',', body = cues.map(([a, b, text], i) => `${kind === 'vtt' ? '' : i + 1 + '\n'}${cueTime(a, sep)} --> ${cueTime(b, sep)}\n${kind === 'vtt' ? text.replace(/&/g, '&amp;').replace(/</g, '&lt;') : text}`).join('\n\n');
  return new Blob([(kind === 'vtt' ? 'WEBVTT\n\n' : '') + body + '\n'], { type: kind === 'vtt' ? 'text/vtt' : 'application/x-subrip' });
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
