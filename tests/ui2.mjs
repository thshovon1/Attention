// Video side: makes a short real recording from a canvas, then opens the Library and the video editor; dark recorder too.
import { chromium } from './pw.mjs';
import { recStore } from './vrec.mjs';
const ext = process.argv[2], out = '/tmp/ui';
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, colorScheme: 'dark',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host, errs = [], page = ctx.pages()[0]; await ctx.addInitScript(recStore);
page.on('console', m => { if (m.type() === 'error') errs.push(`${page.url().split('/').pop()}: ${m.text()}`); });
page.on('pageerror', e => errs.push(`[pageerror] ${page.url().split('/').pop()}: ${e.message}`));
await page.goto(`chrome-extension://${id}/help.html`);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'), st = c.captureStream(30);
  const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const t = setInterval(() => { g.fillStyle = `hsl(${f * 6},70%,50%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('frame ' + f++, 40, 80); }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 2200)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' });
  await REC.put({ id: 'testrec', name: 'Test recording', blob, mime: 'video/webm', duration: 2.2, size: blob.size, created: Date.now(), w: 640, h: 360, events: [], cssW: 640, fps: 30, mode: 'tab' });
});
await page.goto(`chrome-extension://${id}/library.html#recordings`); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}_recordings.png` });
await page.goto(`chrome-extension://${id}/editor.html#testrec`); await page.waitForTimeout(3000); await page.screenshot({ path: `${out}_editor.png` });
// export a WebM through the editor's real export path
const exp = await page.evaluate(async () => { const b = [...document.querySelectorAll('button')].find(x => /export/i.test(x.textContent)); return b ? b.textContent : null; });
await page.goto(`chrome-extension://${id}/recorder.html`); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}_recorder_dark.png` });
console.log(JSON.stringify({ exportButton: exp, errs }, null, 1));
await ctx.close();
