// A mark that follows content: a blur placed on a "secret" stays on it while the page scrolls.
// Usage: node tests/track.mjs <extension-dir> [shots-dir]
import { chromium } from './pw.mjs';
import { recStore } from './vrec.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message)); await ctx.addInitScript(recStore);
await page.goto(`chrome-extension://${id}/help.html`);
// 5 s: a page of text with a dark box holding an email; everything scrolls up 180 px between 1.5 s and 3 s
await page.evaluate(async () => {
  const W = 640, H = 360, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 4e6 }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  const t0 = performance.now(); let run = true;
  const draw = () => { if (!run) return; const t = (performance.now() - t0) / 1000, y = -180 * Math.min(1, Math.max(0, (t - 1.5) / 1.5));
    g.fillStyle = '#f7f7f2'; g.fillRect(0, 0, W, H); g.fillStyle = '#333'; g.font = '16px sans-serif';
    for (let i = 0; i < 30; i++) g.fillText(`Line ${i}: ordinary words on a page, nothing secret here at all`, 30, 30 + i * 24 + y);
    g.fillStyle = '#7a1020'; g.fillRect(200, 260 + y, 220, 40); g.fillStyle = '#fff'; g.font = 'bold 18px sans-serif'; g.fillText('jane@example.com', 216, 287 + y);
    requestAnimationFrame(draw); };
  draw(); rec.start(200); await new Promise(r => setTimeout(r, 5000)); rec.stop(); await new Promise(r => rec.onstop = r); run = false;
  const blob = new Blob(parts, { type: 'video/webm' });
  await REC.put({ id: 'trk', name: 'Track test', blob, mime: 'video/webm', duration: 5, size: blob.size, created: Date.now(), w: W, h: H, events: [], cssW: W, fps: 30, mode: 'tab' });
});
await page.goto(`chrome-extension://${id}/editor.html#trk`); await page.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 });
const r = await page.evaluate(async () => {
  const S = ATTN.S; S.marks = [{ type: 'blur', t0: .2, t1: 4.6, x1: 200 / 640, y1: 260 / 360, x2: 420 / 640, y2: 300 / 360, color: '#ff3b5c', w: 6 }]; ATTN.commit();
  await ATTN.seekTl(.5); const m = S.marks[0], t0 = performance.now(); await ATTN.trackMark(m); const ms = performance.now() - t0;
  const at = t => ATTN.trackAt(m, t).map(v => +v.toFixed(4));
  const k = (t, s) => ATTN.frameKey(t, s);
  return { ms: Math.round(ms), a05: at(.5), a225: at(2.25), a40: at(4.0), keyMoves: k(2.0, 1) !== k(2.1, 1), keyStill: k(4.0, 1) === k(4.1, 1) };
});
Object.assign(R, r);
R.before = Math.abs(r.a05[0]) < .01 && Math.abs(r.a05[1]) < .01;
R.middle = Math.abs(r.a225[1] + .25) < .06;
R.after = Math.abs(r.a40[1] + .5) < .02 && Math.abs(r.a40[0]) < .015;
// what is drawn at 4 s: the blur sits on the box (dark red, pixelated), not where the box used to be
R.covered = await page.evaluate(async () => {
  await ATTN.seekTl(4.0); const S = ATTN.S, marks = S.marks;
  const render = () => { const c = document.createElement('canvas'); ATTN.drawFrame(c, 4.0, 640, false, 2, ATTN.vid, null); return c; };
  const withBlur = render(); S.marks = []; const without = render(); S.marks = marks;
  const L = withBlur._L, diff = (x0, y0, x1, y1) => { const r = [L.cx + x0 / 640 * L.cw, L.cy + y0 / 360 * L.ch, (x1 - x0) / 640 * L.cw, (y1 - y0) / 360 * L.ch].map(Math.round);
    const a = withBlur.getContext('2d').getImageData(...r).data, b = without.getContext('2d').getImageData(...r).data; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return +(s / a.length).toFixed(2); };
  const onBox = diff(206, 86, 414, 114), wasBox = diff(206, 266, 414, 294); // inside the box now, and where it used to be
  return { onBox, wasBox, ok: onBox > 8 && wasBox < .5 };
});
if (shots) { await page.evaluate(() => { ATTN.S.sel = { k: 'mark', i: 0 }; ATTN.S.tab = 'marks'; ATTN.renderAll(); }); await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/track.png` }); }
// moving the mark afterwards: the old tracking no longer applies
R.staleAfterMove = await page.evaluate(() => { const m = ATTN.S.marks[0]; m.x1 += .05; m.x2 += .05; return ATTN.trackAt(m, 4.0).join() === '0,0'; });
await ctx.close();
const ok = R.before && R.middle && R.after && R.keyMoves && R.keyStill && R.covered.ok && R.staleAfterMove && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
