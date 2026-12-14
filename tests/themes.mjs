// Screenshots every page in light and dark (and one alternate accent) and reports console errors.
// Usage: node tests/themes.mjs <extension-dir> <out-dir>
import { chromium } from './pw.mjs';
import fs from 'fs';
const [, , ext, out = '/tmp/themes'] = process.argv; fs.mkdirSync(out, { recursive: true });
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900', '--force-device-scale-factor=1'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], errs = [];
const page = ctx.pages()[0] || await ctx.newPage();
page.on('console', m => { if (m.type() === 'error') errs.push(`${page.url().split('/').pop()}: ${m.text()}`); });
page.on('pageerror', e => errs.push(`[pageerror] ${page.url().split('/').pop()}: ${e.message}`));
// a screenshot for Studio and a recording for the editor
await page.goto('http://127.0.0.1:8765/long.html?n=10'); await sw.evaluate(() => go('visible')); await page.waitForTimeout(2500);
await page.goto(`chrome-extension://${id}/recordings.html`);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'), st = c.captureStream(30);
  const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const t = setInterval(() => { g.fillStyle = `hsl(${f * 6},70%,50%)`; g.fillRect(0, 0, 640, 360); f++; }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 1500)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' });
  await REC.put({ id: 'testrec', name: 'Test recording', blob, mime: 'video/webm', duration: 1.5, size: blob.size, created: Date.now(), w: 640, h: 360, events: [], cssW: 640, fps: 30, mode: 'tab' });
});
const pages = [['popup', 'popup.html', 360, 640], ['options', 'options.html'], ['studio', 'studio.html'], ['editor', 'editor.html#testrec'], ['recorder', 'recorder.html'], ['recordings', 'recordings.html'], ['help', 'help.html']];
const only = process.env.PAGES ? process.env.PAGES.split(',') : null;
for (const [theme, accent] of [['dark', 228], ['light', 228], ['light', 35], ['dark', 160]]) {
  await sw.evaluate(u => chrome.storage.local.set({ appearance: u }), { theme, accent });
  for (const [name, url, w = 1400, h = 900] of pages) {
    if (only && !only.includes(name)) continue;
    if ((accent !== 228) && !['popup', 'studio', 'options'].includes(name)) continue;
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`chrome-extension://${id}/${url}`); await page.waitForTimeout(name === 'editor' ? 2500 : 900);
    await page.screenshot({ path: `${out}/${name}_${theme}_${accent}.png` });
  }
}
console.log(JSON.stringify({ errs: errs.filter(e => !/No tab to record/.test(e)) }, null, 1));
await ctx.close();
