// 5.0 preview copies in real Chromium: scrubbing answers from the copy, stopping shows the original's exact frame, and
// nothing finished ever comes from a copy. The copy is replaced by a magenta one here, so any leak is visible.
import assert from 'node:assert/strict';
import { launch, seed, until, readFrameNumber } from './browser5.mjs';
const [dist = 'dist'] = process.argv.slice(2), A = await launch(dist);
try {
  const page = await A.open('library.html');
  await seed(page, [{ id: 'long', kind: 'rec', w: 1280, h: 720, secs: 48, fps: 10, gop: 24, tint: '#2a6f97' }, { id: 'pink', kind: 'rec', w: 1280, h: 720, secs: 48, fps: 10, gop: 24, tint: '#ff00ff', tone: 0 }, { id: 'short', kind: 'rec', secs: 4 }]);
  const plain = await A.open('editor.html#short', '#exp:not([disabled])'); await plain.waitForTimeout(400); assert.equal(await plain.evaluate(() => ATTN.proxy), null, 'short recordings need no copy'); await plain.close();
  const e = await A.open('editor.html#long', '#exp:not([disabled])'); await e.evaluate(f => { window.num = eval(f); }, readFrameNumber);
  const prog = await until(() => e.evaluate(() => ATTN.proxy && ATTN.proxy.have === ATTN.proxy.count && ATTN.proxy.count), { ms: 40000, what: 'preview copy' }); assert(prog >= 6);
  // Every frame number in the copy is right, forwards and backwards, and at uneven places.
  const got = await e.evaluate(async () => { const c = new OffscreenCanvas(640, 360), g = c.getContext('2d', { willReadFrequently: true }), out = [], ms = []; for (const t of [0, .31, 7.95, 8, 8.05, 30.71, 30.2, 12.4, 47.9, .5, 47.3, 23.99, 24.01]) { const a = performance.now(), r = await ATTN.proxy.frame(t); ms.push(performance.now() - a); g.drawImage(r.frame, 0, 0, 640, 360); r.frame.close(); out.push([t, r.t, num(g.getImageData(0, 0, 640, 360).data, 640, 360)]); } return { out, ms }; });
  for (const [t, ts, n] of got.out) { assert.equal(n, Math.round(ts * 10), 'frame ' + [t, ts, n]); assert(t - ts < .101 && ts <= t + 1e-3, 'late ' + [t, ts]); } console.log('answers in', got.ms.map(v => v.toFixed(0)).join(' '), 'ms');
  // Swap in the magenta copy: same times, different picture.
  await e.evaluate(async () => { const { REC } = await import('./db.js'), { proxyKey, openProxy } = await import('./proxy.js'), { cacheParts, cacheAdd } = await import('./cache-store.js'); const pink = await REC.get('pink'), p = openProxy(pink, 48); await new Promise(ok => { const t = setInterval(() => { if (p.count && p.have === p.count) { clearInterval(t); ok(); } }, 50); }); const parts = await cacheParts(proxyKey(pink), [0, 1, 2, 3, 4, 5].map(k => 'r' + k)); await cacheAdd(proxyKey((await REC.get('long'))), [...parts]); p.close(); });
  await e.reload(); await e.waitForSelector('#exp:not([disabled])'); await e.evaluate(f => { window.num = eval(f); window.look = () => { const c = document.querySelector('#cv'), L = c._L, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, at = (Math.round(L.cy + L.ch * .1) * c.width + Math.round(L.cx + L.cw * .8)) * 4; return { pink: d[at] > 200 && d[at + 1] < 60, n: num(d, c.width, c.height, [L.cx / c.width, L.cy / c.height, L.cw / c.width, L.ch / c.height]), exact: ATTN.S.exact }; }; }, readFrameNumber);
  await until(() => e.evaluate(() => ATTN.proxy?.count && ATTN.proxy.have === ATTN.proxy.count), { what: 'kept copy' });
  const ruler = await e.locator('#ruler').boundingBox(), x = t => ruler.x + 8 + t; await e.mouse.move(x(60), ruler.y + 10); await e.mouse.down(); let pink = 0;
  for (let i = 0; i < 14; i++) { await e.mouse.move(x(80 + (i * 137) % 500), ruler.y + 10); await e.waitForTimeout(45); if ((await e.evaluate(() => look())).pink) pink++; }
  assert(pink >= 9, 'only ' + pink + ' of 14 steps were answered by the copy'); await e.mouse.up();
  const rest = await until(() => e.evaluate(() => { const r = look(); return r.exact === true && !r.pink && { ...r, src: ATTN.locate(ATTN.S.t).src }; }), { what: 'exact frame' }); assert(Math.abs(rest.n - rest.src * 10) <= 1, JSON.stringify(rest));
  // A copy that disappears or is damaged mid-use leaves the original.
  await e.evaluate(async () => { const { cacheAdd, cacheForget } = await import('./cache-store.js'), { proxyKey } = await import('./proxy.js'); await cacheAdd(proxyKey(ATTN.S.rec), [['r2', new Blob(['broken'])]]); });
  await e.reload(); await e.waitForSelector('#exp:not([disabled])'); await until(() => e.evaluate(() => ATTN.proxy?.have >= 5)); assert.equal(await e.evaluate(async () => { const r = await ATTN.proxy.frame(18); r?.frame.close(); return r; }), null);
  assert.equal(await e.evaluate(async () => { const { cacheForget } = await import('./cache-store.js'); await cacheForget('long'); await ATTN.seekTl(33.05); return ATTN.S.exact; }), true);
  // Strict seeking says no rather than keeping quiet.
  assert.deepEqual(await e.evaluate(async () => { const { seeked } = await import('./seek.js'), v = document.createElement('video'), out = []; v.src = URL.createObjectURL(ATTN.S.rec.blob); out.push(await seeked(v, 5).then(t => Math.abs(t - 5) < .02)); out.push(await seeked(v, 40, { limit: 0 }).then(() => 'resolved', x => x.kind)); const a = seeked(v, 12).then(() => 'resolved', x => x.kind); v.currentTime = 30; out.push(await a); const b = document.createElement('video'); b.src = URL.createObjectURL(new Blob(['no'])); out.push(await seeked(b, 1).then(() => 'resolved', x => x.kind)); return out; }), [true, 'slow', 'moved', 'error']);
  // Finished files: a still and a video from an edit whose copy is magenta.
  const out = await e.evaluate(async f => { const num = eval(f), X = await import('./vexport.js'), M = await import('./mb.min.js'); ATTN.S.segs = [{ s: 20, e: 21.2, rate: 1 }]; ATTN.commit(); const c = await ATTN.loadMB(), i = ATTN.openInput(c), smp = await X.originalSample(c, await i.getPrimaryVideoTrack(), 20.35, ATTN.S.dur), o = new OffscreenCanvas(1280, 720), g = o.getContext('2d'); smp.draw(g, 0, 0); smp.close(); const d = g.getImageData(0, 0, 1280, 720).data; return { n: num(d, 1280, 720), pink: d[0] > 200 && d[1] < 60 }; }, readFrameNumber); assert.deepEqual(out, { n: 203, pink: false });
  assert.deepEqual(A.errors, []); console.log('PASS 5.0 preview copies: right frame at every step, exact original on release, damaged and missing copies, strict seeking, no copy in finished frames.');
} finally { await A.close(); }
