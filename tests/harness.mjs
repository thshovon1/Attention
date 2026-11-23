// E2E harness: loads the extension into Chromium, opens a test page, runs a capture and saves the result.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'fs';
const [,, ext, url, mode = 'full', out = '/tmp/out.png', vw = '1280', vh = '800', dpr = '1', preScroll = '0'] = process.argv;
const ctx = await chromium.launchPersistentContext('', {
  headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, `--window-size=${vw},${vh}`, `--force-device-scale-factor=${dpr}`],
  permissions: ['clipboard-read', 'clipboard-write'],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const page = ctx.pages()[0] || await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('page: ' + e.message));
await page.goto(url, { waitUntil: 'load' });
await page.bringToFront();
if (+preScroll) await page.evaluate(y => scrollTo(0, y), +preScroll);
await page.waitForTimeout(300);
const before = await page.evaluate(() => scrollY);
const t0 = Date.now();
const n0 = await sw.evaluate(async () => (await DB.all()).length);
if (process.env.STUB_DEBUGGER) await sw.evaluate(() => { chrome.debugger.attach = () => Promise.reject(new Error('Another debugger is already attached')); });
await sw.evaluate(m => { go(m); }, mode);
if (mode === 'region') { // drag from (100,100), roll the wheel while holding, release
  await page.waitForTimeout(600);
  await page.mouse.move(100, 100); await page.mouse.down(); await page.mouse.move(600, 400, { steps: 5 });
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(80); }
  await page.mouse.move(600, 500, { steps: 3 }); await page.mouse.up();
}
let res = null;
for (let i = 0; i < 240; i++) {
  await page.waitForTimeout(250);
  res = await sw.evaluate(async n0 => { const a = await DB.all(); if (a.length <= n0) return null; a.sort((x, y) => y.created - x.created); const f = a[0];
    const b = new Uint8Array(await f.src.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
    return { w: f.w, h: f.h, scaled: !!f.scaled, b64: btoa(s), settings: f.settings }; }, n0);
  if (res) break;
}
const ms = Date.now() - t0;
await page.waitForTimeout(1500); // let the card finish copying
const after = await page.evaluate(() => scrollY);
const card = await page.evaluate(() => !!document.querySelector('[data-attn-card]'));
let clip = null;
try { clip = await page.evaluate(async () => { const items = await navigator.clipboard.read(); for (const it of items) if (it.types.includes('image/png')) { const b = await it.getType('image/png'); const bm = await createImageBitmap(b); return { w: bm.width, h: bm.height }; } return 'no-image'; }); } catch (e) { clip = 'err: ' + e.message; }
const leftovers = await page.evaluate(() => document.querySelectorAll('[data-attn-prog]').length);
if (res) fs.writeFileSync(out, Buffer.from(res.b64, 'base64'));
console.log(JSON.stringify({ ok: !!res, w: res?.w, h: res?.h, scaled: res?.scaled, ms, scrollBefore: before, scrollAfter: after, card, clip, leftovers, errors }));
await ctx.close();
