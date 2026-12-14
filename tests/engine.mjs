// Engine benchmark: records a realistic 1080p60 screen scene through the real recording engine, then measures the file
// (size, real frame rate, stutter, keyframe spacing, whether players know its length), editor scrubbing and export speed.
// Usage: node tests/engine.mjs <extension-dir> [--scene screen|busy] [--secs 12] [--json out.json] [--keep file.mp4]
// screen: repaints only while scrolling (1 s in every 3) and once a second for a clock, like real tab capture. busy: every frame changes.
import { chromium } from './pw.mjs';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2), ext = path.resolve(args[0]);
const opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; };
const SECS = +opt('--secs', 12), FPS = 60, SCENE = opt('--scene', 'screen'), R = { scene: SCENE };
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[s.length >> 1] * 10) / 10 : null; };

const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: { width: 1400, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0] || await ctx.newPage(), errs = [];
page.on('pageerror', e => errs.push(e.message));

/* ---------- 1. record ---------- */
await page.goto(`chrome-extension://${id}/recorder.html`); await page.waitForTimeout(800);
const rec = await page.evaluate(async ({ SECS, FPS, SCENE }) => {
  // A screen-like scene: a document of text lines that scrolls in bursts, a moving cursor, and a ticking clock.
  const W = 1920, H = 1080, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
  document.body.append(c); c.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;opacity:.01';
  let y = 0, t0 = performance.now(), run = true, painted = 0;
  const words = 'the quick brown fox jumps over a lazy dog while screen recordings capture every pixel of text and motion'.split(' ');
  let lastSec = -1;
  const draw = now => {
    if (!run) return;
    const t = (now - t0) / 1000, burst = (t % 3) < 1;
    if (SCENE === 'screen' && !burst && Math.floor(t) === lastSec) { requestAnimationFrame(draw); return; } // nothing changed: no new frame
    lastSec = Math.floor(t); y += burst ? 18 : SCENE === 'busy' ? 0.6 : 0;
    g.fillStyle = '#fafafa'; g.fillRect(0, 0, W, H); g.fillStyle = '#e8eef3'; g.fillRect(0, 0, 280, H); g.fillStyle = '#1d3557'; g.fillRect(0, 0, W, 64);
    g.font = '22px sans-serif'; g.fillStyle = '#222';
    const first = Math.floor(y / 34);
    for (let i = first; i < first + 34; i++) { let s = ''; for (let k = 0; k < 12; k++) s += words[(i * 7 + k * 3) % words.length] + ' '; g.fillText(i + '. ' + s, 320, 110 + i * 34 - y); }
    g.fillStyle = '#fff'; g.font = '28px monospace'; g.fillText(SCENE === 'busy' ? t.toFixed(2) + ' s' : Math.floor(t) + ' s', W - 200, 44);
    const ct = SCENE === 'busy' || burst ? t : Math.floor(t / 3) * 3 + 1, cx = 900 + Math.sin(ct * 1.7) * 500, cy = 540 + Math.cos(ct * 1.1) * 300; g.fillStyle = '#e63946'; g.beginPath(); g.arc(cx, cy, 10, 0, 7); g.fill();
    painted++; requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  const track = c.captureStream(FPS).getVideoTracks()[0];
  let doneId = null; const done = new Promise(r => { doneId = r; });
  const tStart = performance.now();
  await Engine.start({ video: track, quality: 'high', fps: FPS, name: 'Engine bench', mode: 'tab', onDone: id => doneId(id) });
  await new Promise(r => setTimeout(r, SECS * 1000));
  const tStop = performance.now(); Engine.stop(); const id = await done; run = false; const tSaved = performance.now();
  const db = await new Promise((res, rej) => { const r = indexedDB.open('snapreel'); r.onsuccess = () => res(r.result); r.onerror = rej; });
  const recd = await new Promise((res, rej) => { const q = db.transaction('recordings').objectStore('recordings').get(id); q.onsuccess = () => res(q.result); q.onerror = rej; });
  // What a player sees straight after loading: is the length known, and how long do seeks take?
  const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(recd.blob);
  await new Promise(r => v.onloadedmetadata = r);
  const durationKnown = isFinite(v.duration), seeks = [];
  if (!durationKnown) { v.currentTime = 1e7; await new Promise(r => v.addEventListener('timeupdate', r, { once: true })); }
  for (const f of [.8, .2, .55, .1, .9, .4, .7, .3]) { const s = performance.now(); v.currentTime = f * v.duration; await new Promise(r => v.addEventListener('seeked', r, { once: true })); seeks.push(performance.now() - s); }
  const b = new Uint8Array(await recd.blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
  return { id, mime: recd.mime, size: recd.size, w: recd.w, h: recd.h, wall: (tStop - tStart) / 1000, saveMs: Math.round(tSaved - tStop), scenePainted: painted, durationKnown, seeks, b64: btoa(s) };
}, { SECS, FPS, SCENE });
const file = Buffer.from(rec.b64, 'base64'); delete rec.b64;
if (opt('--keep')) fs.writeFileSync(opt('--keep'), file);

/* ---------- 2. inspect the file ---------- */
const M = await import('mediabunny');
const input = new M.Input({ source: new M.BufferSource(file), formats: M.ALL_FORMATS });
const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
const ts = [], keys = []; let vbytes = 0;
for await (const p of new M.EncodedPacketSink(vt).packets()) { ts.push(p.timestamp); vbytes += p.byteLength; if (p.type === 'key') keys.push(p.timestamp); }
ts.sort((a, b) => a - b);
const gaps = ts.slice(1).map((t, i) => t - ts[i]), dur = await input.computeDuration();
const keyGaps = keys.slice(1).map((t, i) => t - keys[i]);
R.recording = {
  container: (await input.getFormat()).name, codec: vt.codec, size: `${vt.displayWidth}×${vt.displayHeight}`, audio: at ? at.codec : 'none',
  seconds: Math.round(dur * 100) / 100, fileMB: Math.round(file.length / 1048576 * 100) / 100, videoMbps: Math.round(vbytes * 8 / dur / 1e4) / 100,
  frames: ts.length, realFps: Math.round(ts.length / dur * 10) / 10, sceneFps: Math.round(rec.scenePainted / rec.wall * 10) / 10,
  longestGapMs: Math.round(Math.max(...gaps) * 1000), gapsOver50ms: gaps.filter(g => g > .05).length,
  keyframes: keys.length, maxKeyframeGapS: keyGaps.length ? Math.round(Math.max(...keyGaps) * 100) / 100 : Math.round(dur * 100) / 100,
  durationKnownOnLoad: rec.durationKnown, playerSeekMs: med(rec.seeks), saveAfterStopMs: rec.saveMs,
};

/* ---------- 3. editor: open, scrub, export ---------- */
await page.goto(`chrome-extension://${id}/editor.html#${rec.id}`);
const t0 = Date.now(); await page.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 }); R.editorOpenMs = Date.now() - t0;
const scrub = await page.evaluate(async () => { const out = []; const T = ATTN.total(); for (const f of [.75, .15, .5, .9, .3, .6, .05, .85]) { const s = performance.now(); await ATTN.seekTl(f * T); out.push(performance.now() - s); } return out; });
R.editorScrubMs = med(scrub);
const exportRun = async kind => {
  await page.selectOption('#fmt', kind); await page.click('#exp');
  const t = await page.waitForFunction(() => { const t = document.querySelector('#bar .t')?.textContent || ''; return /^Ready|failed/i.test(t) ? t : null; }, null, { timeout: 300000, polling: 500 });
  const text = await t.jsonValue(); await page.click('#bar button:last-child').catch(() => { });
  const m = /made in ([\d.]+) s \(([\d.]+)× real time\)/.exec(text), st = await page.evaluate(() => ATTN.lastExport || null);
  return { ...(m ? { seconds: +m[1], xRealtime: +m[2] } : {}), framesDrawn: st ? `${st.drawn} of ${st.frames}` : 'n/a', file: text.replace(/^Ready: /, '').replace(/ · made.*/, '') };
};
R.exportMp4 = await exportRun('mp4');
R.exportWebm = await exportRun('webm');
{ const t = Date.now(); const r = await exportRun('gif'); R.exportGif = { ...r, seconds: Math.round((Date.now() - t) / 100) / 10 }; }
R.errors = errs;
await ctx.close();

console.log(JSON.stringify(R, null, 1));
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(R, null, 1));
