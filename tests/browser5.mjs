// Shared by the 5.0 browser tests: Attention in a throwaway Chromium profile, with synthetic captures made inside it.
import { chromium } from './pw.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
export async function launch(dist, { profile = null, width = 1440, height = 900, scale = 1, native = false, picker = false, sound = false /* let pages play: Playwright mutes them otherwise */, args = [] } = {}) {
  const ext = resolve(dist), dir = profile || mkdtempSync(join(tmpdir(), 'attn5-'));
  const ctx = await chromium.launchPersistentContext(dir, { headless: true, channel: 'chromium', ...sound ? { ignoreDefaultArgs: ['--mute-audio'] } : {}, ...native ? { viewport: null } : { viewport: { width, height }, deviceScaleFactor: scale }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write', ...picker ? ['camera', 'microphone'] : []],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required', ...picker ? [] : ['--use-fake-ui-for-media-stream'], '--use-fake-device-for-media-stream', ...native ? [`--window-size=${width},${height}`, `--force-device-scale-factor=${scale}`] : [], ...args] }); // native: the real window, so what Chrome captures is what the page sees; picker: Chrome's own tab picker, which also says which tab it was
  let [sw] = ctx.serviceWorkers(); sw ||= await ctx.waitForEvent('serviceworker');
  const base = sw.url().split('/').slice(0, 3).join('/') + '/', errors = [];
  const watch = p => { p.on('pageerror', e => console.log('page error:', e.message)); p.on('pageerror', e => errors.push(p.url().replace(base, '') + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(p.url().replace(base, '') + ': ' + m.text()); }); };
  ctx.setDefaultTimeout(12000); ctx.on('page', watch); ctx.pages().forEach(watch); // a click that can't happen fails soon
  return { ctx, sw, base, dir, errors,
    async open(path, wait) { const p = await ctx.newPage(); await p.goto(base + path); if (wait) await p.waitForSelector(wait, { timeout: 30000 }); return p; },
    async close(keep = false) { await ctx.close(); if (!keep && !profile) rmSync(dir, { recursive: true, force: true }); } };
}
export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, { ms = 15000, every = 60, what = 'condition' } = {}) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw Error('Timed out: ' + what); await wait(every); } }
// Makes captures from inside an extension page. Every frame of a recording shows its own number as bars, so a decoded
// frame can be identified exactly.
export async function seed(page, items) {
  return page.evaluate(async items => {
    const { DB, REC, makeThumb } = await import('./db.js'), M = await import('./mb.min.js'), ids = [];
    const paint = (g, w, h, n, tint) => { g.fillStyle = tint; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(w * .1, h * .3, w * .5, h * .4); g.fillStyle = '#123'; g.font = `600 ${h * .08}px sans-serif`; g.fillText('Frame ' + n, w * .12, h * .5);
      for (let b = 0; b < 12; b++) { g.fillStyle = n >> b & 1 ? '#fff' : '#000'; g.fillRect(b * w / 12, h * .9, w / 12, h * .1); } };
    for (const it of items) {
      const { id, kind = 'shot', w = 1280, h = 720, tint = '#2a6f97', name = id, created = Date.now(), ...more } = it;
      if (kind === 'shot') {
        const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); paint(g, w, h, 5, tint); for (let y = 0; y < h; y += 200) { g.fillStyle = '#fff8'; g.fillText('y ' + y, w * .7, y + 60); }
        const src = await c.convertToBlob({ type: 'image/png' }); await DB.put({ id, name, title: name, url: 'https://example.test/' + id, src, thumb: await makeThumb(src), w, h, dpr: 1, created, settings: null, annotations: [], ...more });
      } else {
        const { secs = 4, fps = 30, tone = 440, gop = 1, mic = 0 } = more; for (const k of ['secs', 'fps', 'tone', 'gop', 'mic']) delete more[k];
        const c = new OffscreenCanvas(w, h), g = c.getContext('2d'), track = async (hz, rate = 48000) => { const b = new AudioBuffer({ length: rate * secs, numberOfChannels: 1, sampleRate: rate }), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = .3 * Math.sin(2 * Math.PI * hz * i / rate); return b; };
        const out = new M.Output({ format: new M.WebMOutputFormat(), target: new M.BufferTarget() }), vs = new M.CanvasSource(c, { codec: 'vp8', bitrate: 2e6, keyFrameInterval: gop }); out.addVideoTrack(vs, { frameRate: fps });
        const as = tone ? new M.AudioBufferSource({ codec: 'opus', bitrate: 96000 }) : null; if (as) out.addAudioTrack(as); await out.start();
        const sound = as ? as.add(await track(tone)) : null; for (let i = 0; i < secs * fps; i++) { paint(g, w, h, i, tint); await vs.add(i / fps, 1 / fps); } await sound; await out.finalize();
        const blob = new Blob([out.target.buffer], { type: 'video/webm' }); let micBlob;
        if (mic) { const o = new M.Output({ format: new M.WebMOutputFormat(), target: new M.BufferTarget() }), s = new M.AudioBufferSource({ codec: 'opus', bitrate: 96000 }); o.addAudioTrack(s); await o.start(); await s.add(await track(mic)); await o.finalize(); micBlob = new Blob([o.target.buffer], { type: 'audio/webm' }); }
        await REC.put({ id, name, blob, mime: 'video/webm', w, h, duration: secs, fps, size: blob.size, created, events: [], cssW: w, ...micBlob && { micBlob, tracks: { tab: { role: 'tab', start: 0 }, mic: { role: 'mic', start: 0, rate: 48000 } }, mic: true }, ...more });
      }
      ids.push(id);
    }
    return ids;
  }, items);
}
// The frame number drawn into a picture by `seed`, read from canvas pixels.
export const readFrameNumber = `(data, w, h, box = [0, 0, 1, 1]) => { let n = 0; for (let b = 0; b < 12; b++) { const x = Math.floor((box[0] + box[2] * (b + .5) / 12) * w), y = Math.floor((box[1] + box[3] * .95) * h), i = (y * w + x) * 4; if (data[i] + data[i + 1] + data[i + 2] > 384) n |= 1 << b; } return n; }`;
