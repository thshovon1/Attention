// Opens every extension page, records console errors and screenshots them.
import { chromium } from './pw.mjs';
const ext = process.argv[2], out = process.argv[3] || '/tmp/ui';
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host, errs = [];
const page = ctx.pages()[0];
// Chrome itself warns when its on-device model service isn't running (headless CI); the pages handle that state.
const benign = /Unable to create a text session because the service is not running/;
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !benign.test(m.text())) errs.push(`[${m.type()}] ${page.url().split('/').pop()}: ${m.text()}`); });
page.on('pageerror', e => errs.push(`[pageerror] ${page.url().split('/').pop()}: ${e.message}`));
// a sample screenshot so Studio and the popup have content
await page.goto('http://127.0.0.1:8765/sticky.html'); await page.bringToFront(); await page.waitForTimeout(300);
await sw.evaluate(() => go('visible')); await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}_card.png`, clip: { x: 900, y: 600, width: 500, height: 300 } });
const shots = [['popup.html', 344, 640], ['options.html', 1400, 900], ['studio.html', 1400, 900], ['help.html', 1400, 900], ['library.html', 1400, 900], ['recorder.html', 1400, 900]];
for (const [p, w, h] of shots) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`chrome-extension://${id}/${p}`); await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}_${p.replace('.html', '')}.png`, fullPage: p === 'popup.html' || p === 'options.html' });
}
// Studio: exercise the Looks panel, a preset and back to plain
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForTimeout(800);
const plainAtOpen = await page.evaluate(() => LOOK.isPlain(S.cur.settings, S.cur.annotations));
await page.getByRole('button', { name: 'Gradient' }).first().click(); await page.waitForTimeout(300);
await page.screenshot({ path: `${out}_studio_gradient.png` });
const styled = await page.evaluate(() => !LOOK.isPlain(S.cur.settings, S.cur.annotations));
// a new capture must still open plain after styling another one
await page.goto('http://127.0.0.1:8765/long.html?n=4'); await page.waitForTimeout(300);
await sw.evaluate(() => go('visible')); await page.waitForTimeout(2000);
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForTimeout(800);
const newPlain = await page.evaluate(() => LOOK.isPlain(S.cur.settings, S.cur.annotations) && S.frames.length === 2);
console.log(JSON.stringify({ plainAtOpen, styled, newPlain, errs }, null, 1));
await ctx.close();
