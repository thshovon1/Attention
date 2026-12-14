// Floating toolbar for the selected mark: appears by the mark, changes colour and thickness, duplicates, reorders, deletes.
// Usage: node tests/selbar.mjs <extension-dir> [shots-dir]
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
await page.goto('http://127.0.0.1:8765/privacy.html'); await sw.evaluate(() => go('visible')); await page.waitForTimeout(2500);
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForFunction(() => window.S?.cur && window.V?.id); await page.waitForTimeout(300);
await page.keyboard.press('a'); // Arrow tool
const sb = await page.$eval('#stage', s => { const r = s.getBoundingClientRect(); return [r.left, r.top]; });
await page.mouse.move(sb[0] + 300, sb[1] + 300); await page.mouse.down(); await page.mouse.move(sb[0] + 600, sb[1] + 420, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(200);
const bar = () => page.evaluate(() => { const b = document.querySelector('#selbar'); if (b.hidden) return null; const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
let b = await bar(); R.appears = !!b && b.bottom <= sb[1] + 300 && b.left < sb[0] + 600 && b.right > sb[0] + 300;
if (shots) await page.screenshot({ path: `${shots}/selbar.png` });
const sel = () => page.evaluate(() => ({ color: S.sel?.color, w: S.sel?.w, n: S.cur.annotations.length, idx: S.cur.annotations.indexOf(S.sel), panelColor: document.querySelector('#inspector input[type=color]')?.value }));
await page.click('#selbar [data-c="#0a84ff"]'); R.colour = (await sel()).color === '#0a84ff';
R.panelInSync = (await sel()).panelColor === '#0a84ff';
await page.click('#selbar [data-w="8"]'); R.thick = (await sel()).w === 8;
await page.click('#selbar [data-a=dup]'); let s = await sel(); R.duplicate = s.n === 2 && s.idx === 1 && s.color === '#0a84ff';
await page.keyboard.press('Control+d'); R.ctrlD = (await sel()).n === 3;
await page.click('#selbar [data-a=back]'); R.sendBack = (await sel()).idx === 0;
await page.click('#selbar [data-a=front]'); R.bringFront = (await sel()).idx === 2;
await page.click('#selbar [data-a=del]'); s = await sel(); R.deletes = s.n === 2 && s.idx === -1 && !(await bar());
await page.keyboard.press('Control+z'); R.undoBack = (await sel()).n === 3;
await ctx.close();
const ok = Object.values(R).every(Boolean) && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
