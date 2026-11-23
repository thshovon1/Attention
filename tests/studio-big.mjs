// Studio on very tall screenshots: open time, redraw time, a simulated arrow drag, and how big the preview canvas is.
// Usage: node tests/studio-big.mjs <extension-dir> [--json out.json]    (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
import fs from 'fs';
const [, , ext] = process.argv, out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const R = {};
for (const [name, n, dpr] of [['tall 1x (10k px)', 12, 1], ['very tall 2x', 60, 2], ['endless page 1x', 200, 1]]) {
  const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900', `--force-device-scale-factor=${dpr}`] });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2], page = ctx.pages()[0] || await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`http://127.0.0.1:8765/long.html?n=${n}`); await page.bringToFront(); await page.waitForTimeout(300);
  await sw.evaluate(() => go('full'));
  for (let i = 0; i < 240 && !(await sw.evaluate(async () => (await DB.all()).length)); i++) await page.waitForTimeout(250);
  await page.waitForTimeout(1500);
  const t0 = Date.now(); await page.goto(`chrome-extension://${id}/studio.html`);
  await page.waitForFunction(() => window.S?.cur && document.querySelector('#cv').width > 0, null, { timeout: 60000 }); const openMs = Date.now() - t0;
  await page.waitForTimeout(500);
  const r = await page.evaluate(async () => {
    const cv = document.querySelector('#cv'), f = S.cur, times = [];
    for (let i = 0; i < 8; i++) { const t = performance.now(); draw(); cv.getContext('2d').getImageData(0, 0, 1, 1); times.push(performance.now() - t); }
    times.sort((a, b) => a - b);
    // drag an arrow across the picture: pointer events go through Studio's own handlers
    S.tab = 'annotate'; S.tool = 'arrow'; draw();
    const b = cv.getBoundingClientRect(), ev = (el, type, x, y) => el.dispatchEvent(new MouseEvent(type, { clientX: b.left + x, clientY: b.top + y, bubbles: true, button: 0, buttons: type === 'mouseup' ? 0 : 1 }));
    const moves = []; ev(cv, 'mousedown', b.width * .2, b.height * .2);
    // each step = the move handler (old builds draw here) + the work in the next frame (new builds draw there); main-thread time
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (let i = 1; i <= 30; i++) {
      await frame(); const t = performance.now(); ev(window, 'mousemove', b.width * (.2 + i * .02), b.height * (.2 + i * .015)); cv.getContext('2d').getImageData(0, 0, 1, 1); const h = performance.now() - t;
      moves.push(h + await new Promise(r => requestAnimationFrame(ts => { cv.getContext('2d').getImageData(0, 0, 1, 1); r(Math.max(0, performance.now() - ts)); })));
    }
    ev(window, 'mouseup', b.width * .8, b.height * .65); moves.sort((a, b) => a - b);
    return { image: `${f.w}×${f.h}`, canvas: `${cv.width}×${cv.height}`, canvasMP: Math.round(cv.width * cv.height / 1e5) / 10, shown: `${Math.round(b.width)}×${Math.round(b.height)} css px`,
      redrawMs: Math.round(times[4] * 10) / 10, dragMoveMs: Math.round(moves[15] * 10) / 10, dragMoveP90Ms: Math.round(moves[27] * 10) / 10, arrows: f.annotations?.length ?? null };
  });
  R[name] = { openMs, ...r, errs };
  await ctx.close();
}
console.log(JSON.stringify(R, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(R, null, 1));
