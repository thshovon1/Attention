// Frame merging must not change the picture. Records a mostly still screen scene, edits it (cursor, clicks, a key badge, a zoom,
// a text and a box), exports MP4 with and without merging, then compares both videos frame by frame at 60 moments.
// Usage: node tests/merge.mjs <extension-dir>
import { chromium } from './pw.mjs';

const ext = process.argv[2];
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: { width: 1400, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0] || await ctx.newPage(), errs = [];
page.on('pageerror', e => errs.push(e.message));

await page.goto(`chrome-extension://${id}/recorder.html`); await page.waitForTimeout(600);
const recId = await page.evaluate(async () => {
  const W = 1280, H = 720, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
  document.body.append(c); c.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;opacity:.01';
  let run = true, y = 0, last = -1; const t0 = performance.now();
  const draw = now => { // scrolls during 1–2 s and 4–4.6 s, a clock ticks every second, otherwise still
    if (!run) return; const t = (now - t0) / 1000, moving = (t > 1 && t < 2) || (t > 4 && t < 4.6);
    if (moving || Math.floor(t) !== last) {
      last = Math.floor(t); if (moving) y += 12;
      g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, W, H); g.fillStyle = '#222'; g.font = '20px sans-serif';
      for (let i = 0; i < 26; i++) g.fillText(`Line ${i + Math.floor(y / 28)}: some text that scrolls`, 40, 40 + i * 28 - (y % 28));
      g.fillStyle = '#06c'; g.fillRect(W - 140, 10, 130, 40); g.fillStyle = '#fff'; g.fillText(last + ' s', W - 110, 37);
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  let fin; const done = new Promise(r => fin = r);
  await Engine.start({ video: c.captureStream(30).getVideoTracks()[0], quality: 'balanced', fps: 30, name: 'Merge test', mode: 'tab', onDone: fin });
  await new Promise(r => setTimeout(r, 6000)); Engine.stop(); const id = await done; run = false;
  // pointer and keyboard activity, in recording time: moves 0.5–1.5 s and 3–3.5 s, clicks at 1.2 and 3.3 s, a shortcut at 2.4 s
  const ev = [];
  for (let t = .5; t <= 1.5; t += .05) ev.push({ k: 'move', t: +t.toFixed(2), x: .2 + t * .3, y: .3 + t * .1 });
  for (let t = 3; t <= 3.5; t += .05) ev.push({ k: 'move', t: +t.toFixed(2), x: .7 - (t - 3), y: .6 });
  ev.push({ k: 'click', t: 1.2, x: .56, y: .42 }, { k: 'click', t: 3.3, x: .4, y: .6 }, { k: 'key', t: 2.4, s: 'Ctrl+S' });
  const db = await new Promise(r => { const q = indexedDB.open('snapreel'); q.onsuccess = () => r(q.result); });
  const rec = await new Promise(r => { const q = db.transaction('recordings').objectStore('recordings').get(id); q.onsuccess = () => r(q.result); });
  rec.events = ev.sort((a, b) => a.t - b.t); rec.cssW = 1280;
  await new Promise(r => { const t = db.transaction('recordings', 'readwrite'); t.objectStore('recordings').put(rec); t.oncomplete = r; });
  return id;
});

await page.goto(`chrome-extension://${id}/editor.html#${recId}`);
await page.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 });
await page.evaluate(() => {
  const S = ATTN.S;
  S.zooms = [{ t0: 2.6, t1: 4.8, scale: 1.8, fx: .4, fy: .5 }];
  S.texts = [{ text: 'Merged frames', t0: .3, t1: 2.2, x: .5, y: .85, size: 5, color: '#ffffff', bg: true }];
  S.marks = [{ type: 'box', t0: 3.6, t1: 5.5, x1: .1, y1: .1, x2: .4, y2: .3, color: '#ff3b5c', w: 4 }];
  S.fx.cursor = true; S.fx.clicks = true; S.fx.keys = true; ATTN.commit(); ATTN.renderAll();
});
const exportMp4 = async () => {
  await page.selectOption('#fmt', 'mp4'); await page.click('#exp');
  await page.waitForFunction(() => /^Ready|failed/i.test(document.querySelector('#bar .t')?.textContent || ''), null, { timeout: 180000, polling: 300 });
  return page.evaluate(() => { const e = ATTN.lastExport; (window.__out = window.__out || []).push(e.blob); return { drawn: e.drawn, frames: e.frames }; });
};
const merged = await exportMp4();
await page.evaluate(() => { ATTN.noMerge = true; });
const plain = await exportMp4();

// Compare: draw the same moment of both files at 640 px and find the worst 8×8 block (catches a missing cursor, not just averages).
const cmp = await page.evaluate(async () => {
  // frames decoded exactly with the editor's own decoder (a <video> element can show a stale frame right after seeking)
  const M = await ATTN.loadMB(), tracks = await Promise.all(window.__out.map(b => new M.Input({ formats: [M.MP4], source: new M.BlobSource(b) }).getPrimaryVideoTrack()));
  const sinks = tracks.map(t => new M.VideoSampleSink(t)), dur = await Promise.all(tracks.map(t => t.computeDuration()));
  const W = 640, H = Math.round(640 * tracks[0].displayHeight / tracks[0].displayWidth), a = 0, b = 1;
  const grab = async (i, t) => { const smp = await sinks[i].getSample(t); const c = new OffscreenCanvas(W, H), g = c.getContext('2d'); g.drawImage(smp.toCanvasImageSource(), 0, 0, W, H); smp.close(); return g.getImageData(0, 0, W, H).data; };
  const worst = (p, q) => { let m = 0; for (let by = 0; by < H - 8; by += 8) for (let bx = 0; bx < W - 8; bx += 8) { let s = 0;
    for (let y = by; y < by + 8; y++) for (let x = bx; x < bx + 8; x++) { const i = (y * W + x) * 4; s += Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]); }
    m = Math.max(m, s / 192); } return m; };
  const T = Math.min(...dur), diffs = [];
  for (let k = 0; k < 60; k++) { const t = (k + .5) / 60 * T; diffs.push([+t.toFixed(2), +worst(await grab(a, t), await grab(b, t)).toFixed(1)]); }
// For scale: how different two neighbouring frames are while the cursor moves (what a frozen frame would look like).
  const motion = worst(await grab(b, 1.0), await grab(b, 1.1));
  return { over4: diffs.filter(d => d[1] > 4), worst: Math.max(...diffs.map(d => d[1])), at: diffs.reduce((x, y) => y[1] > x[1] ? y : x), motion: +motion.toFixed(1), duration: dur };
});
// The exact check, with no encoder in the way: render every output frame losslessly and confirm that frames sharing a key
// are pixel-identical. If the key ever missed something that moves (cursor, ripple, fade), this finds it.
const inv = await page.evaluate(async () => {
  const { S, locate, drawFrame, frameKey } = ATTN; ATTN.noMerge = false;
  const fps = 30, n = Math.round(ATTN.total() * fps), c = document.createElement('canvas'), seen = new Map(); let same = 0, bad = [];
  // source frames decoded exactly as the exporter does (a <video> element can lag behind a seek)
  const M = await ATTN.loadMB(), sink = new M.VideoSampleSink(await new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(S.rec.blob) }).getPrimaryVideoTrack());
  let smp = null;
  for (let i = 0; i < n; i++) {
    const t = i / fps, l = locate(t);
    if (!l.card) { smp?.close(); smp = await sink.getSample(l.src + 1e-3); }
    const key = frameKey(t, smp ? smp.timestamp : -1); drawFrame(c, t, 640, false, 2, smp ? smp.toCanvasImageSource() : null, l.src);
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, prev = seen.get(key);
    if (!prev) { seen.set(key, px); continue; }
    same++; let m = 0; for (let j = 0; j < px.length; j++) { const d = Math.abs(px[j] - prev[j]); if (d > m) m = d; }
    if (m > 3) bad.push([+t.toFixed(2), m]);
  }
  return { frames: n, keys: seen.size, sameKeyFrames: same, mismatches: bad.slice(0, 10), mismatchCount: bad.length };
});
await ctx.close();
const ok = inv.mismatchCount === 0 && inv.sameKeyFrames > 0 && cmp.worst < Math.max(6, cmp.motion / 4) && merged.drawn < plain.drawn && Math.abs(cmp.duration[0] - cmp.duration[1]) < .1;
console.log(JSON.stringify({ merged, plain, invariant: inv, encoded: cmp, errs, ok }, null, 1));
process.exit(ok && !errs.length ? 0 : 1);
