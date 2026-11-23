// Studio Colours: picks exact pixels, the loupe follows, contrast is right, formats copy, picks persist.
// Usage: node tests/colors.mjs <extension-dir> [shots-dir]   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1300,820'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
await page.goto('http://127.0.0.1:8765/element.html'); await page.bringToFront(); await page.waitForTimeout(300);
await sw.evaluate(() => { go('visible'); }); await page.waitForTimeout(2500);
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForFunction(() => window.S?.cur && window.V?.id); await page.waitForTimeout(300);
await page.click('#rail button:has-text("Colours")'); await page.waitForTimeout(500);
// where a picture pixel is on screen
const at = (x, y) => page.evaluate(([x, y]) => { const L = document.querySelector('#cv')._L, r = document.querySelector('#stage').getBoundingClientRect();
  return [r.left + (L.ix + (x - L.cr.x) * L.k - V.x) * V.z, r.top + (L.iy + (y - L.cr.y) * L.k - V.y) * V.z]; }, [x, y]);
const card = await at(260, 290), dark = await at(800, 600);
await page.mouse.move(...card); await page.waitForTimeout(150);
R.loupe = await page.evaluate(() => !document.querySelector('#loupe').hidden && document.querySelector('#loupe b').textContent);
if (shots) await page.screenshot({ path: `${shots}/colors_loupe.png` });
await page.mouse.click(...card); await page.waitForTimeout(150); await page.mouse.click(...dark); await page.waitForTimeout(300);
R.ratio = await page.$eval('#cratio', e => e.textContent);
R.passes = await page.$$eval('.wc', w => w.map(x => x.className.includes('ok')));
R.swatches = await page.evaluate(() => [...document.querySelectorAll('.swrow .fmts button:first-child')].map(b => b.textContent));
if (shots) await page.screenshot({ path: `${shots}/colors_panel.png` });
await page.click('.swrow >> nth=0 >> .fmts button >> nth=3'); await page.waitForTimeout(200);
R.copied = await page.evaluate(() => navigator.clipboard.readText());
await page.reload(); await page.waitForFunction(() => window.S?.cur); await page.click('#rail button:has-text("Colours")'); await page.waitForTimeout(500);
R.persisted = (await page.$$eval('.swrow', r => r.length)) === 2;
await page.click('.cswap'); await page.waitForTimeout(150);
R.swap = await page.$eval('.cprev', e => e.getAttribute('style'));
await ctx.close();
const ok = R.loupe === '#ffffff' && R.ratio === '18.88 : 1' && R.passes.length === 5 && R.passes.every(Boolean) && R.swatches[0].includes('#111111') && R.swatches[1].includes('#ffffff')
  && /^oklch\(17\.\d+% 0\.000 0\)$/.test(R.copied) && R.persisted && /^color: rgb\(255, 255, 255\)/.test(R.swap) && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
