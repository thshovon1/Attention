// Video editor exports, loaded the first time something is exported: MP4, WebM and the vertical 9:16 cut (decoded and encoded with
// WebCodecs, usually several times faster than real time, in a background tab too), GIF, the interactive page, the step-by-step
// guide, a PNG still and subtitle files. `E` is the editor (window.ATTN in editor.js). Every export reports progress through
// E.progress(0…1), stops when E.S.cancel is set (resolving null) and otherwise resolves { blob, name, stats }.
import { makeZip } from './zip.js';
import { GIFEncoder, quantize, applyPalette } from './gifenc.esm.js';

const VIDEO = { mp4: { mime: 'video/mp4', v: ['avc', 'hevc', 'vp9'], a: ['aac', 'opus'] }, webm: { mime: 'video/webm', v: ['vp9', 'vp8'], a: ['opus', 'vorbis'] } };
const GIF_FPS = 10, GIF_MAX = 900; // a GIF holds at most 90 seconds
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const b64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const breathe = () => new Promise(r => setTimeout(r));

// Frames for a list of moments, decoded in order. Chrome's recordings have no seek index, which makes jump-to-time lookups unreliable,
// so this reads straight through (restarting only if the list goes backwards). A yielded frame stays valid until the next is requested.
export async function* framesAt(M, vt, times) {
  let it = null, cur = null, nxt = null;
  const take = async () => { const r = await it.next(); return r.done ? null : r.value; };
  const open = async () => { if (it) await it.return(); cur?.close(); nxt?.close(); it = new M.VideoSampleSink(vt).samples(); cur = await take(); nxt = cur && await take(); };
  try {
    await open();
    for (const t of times) {
      if (cur && t < cur.timestamp - .05) await open();
      while (nxt && nxt.timestamp <= t + 1e-3) { cur.close(); cur = nxt; nxt = await take(); }
      yield cur;
    }
  } finally { cur?.close(); nxt?.close(); if (it) await it.return().catch(() => { }); }
}
// The edited video's frames at fps: a recording frame where there is one, none on title cards (drawFrame paints the card).
async function* planFrames(E, M, vt, n, fps) {
  const plan = Array.from({ length: n }, (_, i) => E.locate(i / fps)), it = framesAt(M, vt, plan.filter(l => !l.card).map(l => l.src));
  try { for (const l of plan) { if (l.card) { yield { l, smp: null }; continue; } const r = await it.next(); yield { l, smp: r.done ? null : r.value }; } }
  finally { await it.return(); }
}

/* ---------- sound ---------- */
// The edited soundtrack: cut to the kept clips, each at its own volume, sped up or slowed down without changing pitch, silent on title
// cards and gaps.
async function* editedAudio(E, sink, sr, chN) {
  const mk = (chs, gain = 1) => {
    const b = new AudioBuffer({ length: Math.max(1, chs[0].length), numberOfChannels: chN, sampleRate: sr });
    chs.forEach((d, i) => b.copyToChannel(gain === 1 ? d : Float32Array.from(d, v => clamp(v * gain, -1, 1)), i)); return b;
  };
  const silence = len => Array.from({ length: chN }, () => new Float32Array(len));
  for (const g of E.S.segs) {
    const want = Math.round(E.segLen(g) * sr), gain = g.card ? 0 : (g.vol ?? 1); let made = 0;
    if (!g.card && sink && gain > 0) {
      const parts = []; let pos = g.s;
      for await (const wb of sink.buffers(g.s, g.e)) {
        const b = wb.buffer, ts = wb.timestamp, len = b.length;
        if (ts > pos + 2 / sr) { parts.push(silence(Math.round((ts - pos) * sr))); pos = ts; }
        const a = clamp(Math.round((pos - ts) * sr), 0, len), z = clamp(Math.round((g.e - ts) * sr), 0, len); if (z <= a) continue;
        parts.push(Array.from({ length: chN }, (_, ch) => b.getChannelData(Math.min(ch, b.numberOfChannels - 1)).slice(a, z))); pos = ts + z / sr;
        if (g.rate === 1) for (const p of parts.splice(0)) { const k = Math.min(p[0].length, want - made); if (k > 0) { yield mk(p.map(d => d.subarray(0, k)), gain); made += k; } }
      }
      if (g.rate !== 1 && parts.length) {
        const len = parts.reduce((s, p) => s + p[0].length, 0);
        const joined = Array.from({ length: chN }, (_, ch) => { const o = new Float32Array(len); let off = 0; for (const p of parts) { o.set(p[ch], off); off += p[0].length; } return o; });
        const st = stretch(joined, g.rate, sr);
        for (let off = 0; off < st[0].length && made < want; off += sr) { const k = Math.min(sr, st[0].length - off, want - made); yield mk(st.map(d => d.subarray(off, off + k)), gain); made += k; }
      }
    }
    while (made < want) { const k = Math.min(sr, want - made); yield mk(silence(k)); made += k; }
  }
}
// Mixes the background music in: looped, at its volume, faded out over the last 1.5 seconds.
async function* withMusic(gen, sr, chN, mb, vol, totalN) {
  const ml = mb.length, m0 = mb.getChannelData(0), m1 = mb.getChannelData(Math.min(1, mb.numberOfChannels - 1)), fadeN = Math.round(1.5 * sr); let pos = 0;
  for await (const b of gen) {
    for (let ch = 0; ch < chN; ch++) {
      const d = b.getChannelData(ch), m = chN === 1 ? null : ch ? m1 : m0;
      for (let i = 0; i < d.length; i++) {
        const p = pos + i, f = Math.min(1, (totalN - p) / fadeN); if (f <= 0) continue;
        const k = p % ml; d[i] = clamp(d[i] + (m ? m[k] : (m0[k] + m1[k]) / 2) * vol * f, -1, 1);
      }
    }
    pos += b.length; yield b;
  }
}
// WSOLA time-stretch: changes speed while keeping voices at their normal pitch.
function stretch(chs, rate, sr) {
  const n = chs[0].length, outLen = Math.round(n / rate), N = sr > 32000 ? 2048 : 1024, Hs = N / 2, Ha = Hs * rate, tol = Math.round(sr * .012);
  if (n < N * 2) return chs.map(c => { const o = new Float32Array(outLen); for (let i = 0; i < outLen; i++) o[i] = c[Math.min(n - 1, Math.floor(i * rate))] || 0; return o; });
  const win = new Float32Array(N); for (let j = 0; j < N; j++) win[j] = .5 - .5 * Math.cos(2 * Math.PI * j / N);
  let mono = chs[0]; if (chs.length > 1) { mono = new Float32Array(n); for (const c of chs) for (let i = 0; i < n; i++) mono[i] += c[i] / chs.length; }
  const out = chs.map(() => new Float32Array(outLen + N)); let prev = 0;
  for (let k = 0, op = 0; op < outLen; k++, op += Hs) {
    const ideal = Math.min(Math.round(k * Ha), n - N); let best = Math.max(0, ideal);
    if (k > 0) {
      const nat = prev + Hs; let bc = -Infinity;
      if (nat + N <= n) for (let d = -tol; d <= tol; d += 2) { const s = ideal + d; if (s < 0 || s + N > n) continue; let cc = 0; for (let j = 0; j < N; j += 4) cc += mono[s + j] * mono[nat + j]; if (cc > bc) { bc = cc; best = s; } }
    }
    for (let ch = 0; ch < chs.length; ch++) { const src = chs[ch], o = out[ch]; for (let j = 0; j < N; j++) o[op + j] += src[best + j] * win[j]; }
    prev = best;
  }
  return out.map(o => o.subarray(0, outLen));
}
async function decodeMusic(E, sr) {
  if (!E.S.music || !E.S.rec.music) return null;
  try { return await new OfflineAudioContext(2, 1, sr).decodeAudioData(await E.S.rec.music.arrayBuffer()); } catch (e) { console.warn('Music could not be read', e); return null; }
}

/* ---------- video files ---------- */
// Encodes the edited video as MP4 or WebM at maxSide pixels on the longer side, in the original composition or the vertical reframe.
// Runs of identical frames (equal frameKey) are encoded once as a longer frame, up to HOLD_MAX seconds.
async function encode(E, kind, maxSide, view, report = E.progress) {
  const { S } = E, spec = VIDEO[kind], M = await E.loadMB(), t0 = performance.now(), input = E.openInput(M);
  const vtrack = await input.getPrimaryVideoTrack(); if (!vtrack) throw new Error('the recording has no picture');
  const atrack = await input.getPrimaryAudioTrack();
  const L = E.layout(maxSide, 16, view), fps = clamp(Math.round(S.fps), 24, 60), T = E.total(), n = Math.max(1, Math.round(T * fps));
  const sr = atrack ? atrack.sampleRate : 48000, chN = atrack ? Math.min(2, atrack.numberOfChannels) : 2, music = await decodeMusic(E, sr);
  const vcodec = await M.getFirstEncodableVideoCodec(spec.v, { width: L.W, height: L.H }); if (!vcodec) throw new Error(`this browser can’t encode ${kind.toUpperCase()} video`);
  const acodec = atrack || music ? await M.getFirstEncodableAudioCodec(spec.a, { numberOfChannels: chN, sampleRate: sr }) : null;
  let target, handle = null;
  try { handle = await (await navigator.storage.getDirectory()).getFileHandle(`export-${Date.now()}.${kind}`, { create: true }); target = new M.StreamTarget(await handle.createWritable(), { chunked: true }); } // to disk, not memory
  catch { handle = null; target = new M.BufferTarget(); }
  const out = new M.Output({ format: kind === 'mp4' ? new M.Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }) : new M.WebMOutputFormat(), target });
  const c = document.createElement('canvas'); E.drawFrame(c, 0, maxSide, false, 16, null, null, view);
  const vs = new M.CanvasSource(c, { codec: vcodec, quality: M.QUALITY_HIGH, keyFrameInterval: 2 }); out.addVideoTrack(vs, { frameRate: fps });
  const as = acodec && new M.AudioBufferSource({ codec: acodec, bitrate: 160000 }); if (as) out.addAudioTrack(as);
  await out.start();
  let drawn = 0;
  const video = async () => {
    // `held` is the moment of the frame on the canvas that hasn't gone to the encoder yet; it is sent once we know how long it lasts.
    let i = 0, held = null, heldKey = null;
    for await (const { l, smp } of planFrames(E, M, vtrack, n, fps)) {
      if (S.cancel) break;
      const t = i / fps, key = E.frameKey(t, smp ? smp.timestamp : -1, view);
      if (i++ % 15 === 0) report(i / n);
      if (key === heldKey && t - held < E.HOLD_MAX - 1e-6) continue;
      if (held !== null) await vs.add(held, t - held);
      if (key !== heldKey) { E.drawFrame(c, t, maxSide, false, 16, smp ? smp.toCanvasImageSource() : null, l.src, view); drawn++; }
      held = t; heldKey = key;
    }
    if (held !== null && !S.cancel) await vs.add(held, n / fps - held);
  };
  const sound = async () => {
    if (!as) return;
    let gen = editedAudio(E, atrack ? new M.AudioBufferSink(atrack) : null, sr, chN);
    if (music) gen = withMusic(gen, sr, chN, music, S.music.vol, Math.round(T * sr));
    for await (const b of gen) { if (S.cancel) break; await as.add(b); }
  };
  try { await Promise.all([video(), sound()]); } catch (e) { await out.cancel().catch(() => { }); throw e; }
  if (S.cancel) { await out.cancel().catch(() => { }); return null; }
  await out.finalize();
  const blob = handle ? new Blob([await handle.getFile()], { type: spec.mime }) : new Blob([target.buffer], { type: spec.mime }), secs = (performance.now() - t0) / 1000;
  return { blob, stats: { drawn, frames: n, seconds: secs, xRealtime: T / secs } };
}

// A looping GIF, `width` pixels wide, 10 frames a second. Identical frames become one frame shown longer.
async function gif(E, width) {
  const { S } = E, M = await E.loadMB(), vt = await E.openInput(M).getPrimaryVideoTrack(); if (!vt) throw new Error('the recording has no picture');
  const full = E.layout(1e5, 2, 'o'), maxSide = width * Math.max(full.W, full.H) / full.W, n = Math.max(1, Math.min(Math.floor(E.total() * GIF_FPS), GIF_MAX));
  const enc = GIFEncoder(), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  let held = null, drawn = 0, i = 0;
  const flush = () => { if (held) enc.writeFrame(held.px, held.w, held.h, { palette: held.pal, delay: held.delay }); held = null; };
  for await (const { l, smp } of planFrames(E, M, vt, n, GIF_FPS)) {
    if (S.cancel) return null;
    const t = i / GIF_FPS, key = E.frameKey(t, smp ? smp.timestamp : -1, 'o');
    if (held && key === held.key && held.delay < E.HOLD_MAX * 1000) held.delay += 1000 / GIF_FPS;
    else {
      flush(); E.drawFrame(c, t, maxSide, false, 2, smp ? smp.toCanvasImageSource() : null, l.src, 'o'); drawn++;
      const d = g.getImageData(0, 0, c.width, c.height).data, pal = quantize(d, 256);
      held = { px: applyPalette(d, pal), pal, w: c.width, h: c.height, delay: 1000 / GIF_FPS, key };
    }
    if (++i % 4 === 0) { E.progress(i / n); await breathe(); }
  }
  flush(); enc.finish();
  return { blob: new Blob([enc.bytes()], { type: 'image/gif' }), stats: { drawn, frames: n } };
}

/* ---------- pages and pictures ---------- */
// One HTML file to share: the edited video, a contents list (a chapter per page visited, the guide's steps under each) that follows
// playback, deep links (#t=42), keyboard control, light and dark. Everything is inside the file, the video included.
async function interactive(E) {
  const part = p => E.progress(p * .92);
  let r = null; try { r = await encode(E, 'mp4', 1920, 'o', part); } catch (e) { console.warn('MP4 failed, using WebM', e); r = await encode(E, 'webm', 1920, 'o', part); }
  if (!r) return null;
  const T = E.total(), title = E.docName(), chs = E.chapters();
  if (!chs.length) chs.push({ t: 0, title });
  for (const c of chs) { // a picture for each chapter, from just after it starts
    const t = Math.min(T - .05, c.t + .6), l = E.locate(t), cv = document.createElement('canvas');
    if (!l.card) await E.seeked(E.vid, l.src);
    E.drawFrame(cv, t, 360, false, 2, E.vid, l.src, 'o'); c.pic = cv.toDataURL('image/jpeg', .8);
  }
  const steps = E.steps().filter(s => !s.off).map(s => ({ t: E.tlOf(s.t), text: s.text })).filter(s => s.t != null);
  const { appearance: ui = {} } = await chrome.storage.local.get('appearance');
  const data = { title, duration: T, chapters: chs.map(c => ({ t: +c.t.toFixed(2), title: c.title, url: c.url || '', pic: c.pic })), steps: steps.map(s => ({ t: +s.t.toFixed(2), text: s.text })) };
  const { interactiveHtml } = await import('./interactive.js');
  const html = interactiveHtml(data, r.blob.type, await b64(r.blob), Number.isFinite(ui.accent) ? ui.accent : 238);
  return { blob: new Blob([html], { type: 'text/html' }), name: title + '.html', stats: { ...r.stats, chapters: chs.length, steps: steps.length } };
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
  const c = document.createElement('canvas'), { S } = E, l = E.locate(S.t);
  if (!l.card) await E.seeked(E.vid, l.src);
  E.drawFrame(c, S.t, 1e5, false, 2, E.vid, l.src, S.view);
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
    case 'mp4': case 'webm': return named(await encode(E, id, o.size, 'o'), `${name}.${id}`);
    case 'vertical': return named(await encode(E, 'mp4', 1920, 'v'), `${name} vertical.mp4`);
    case 'gif': return named(await gif(E, o.gif), `${name}.gif`);
    case 'html': return interactive(E);
    case 'guide': return guide(E, o.guide);
    case 'png': return still(E);
    case 'captions': return subtitles(E, o.sub);
  }
  throw new Error('unknown format ' + id);
}
