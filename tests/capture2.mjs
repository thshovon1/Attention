// Element and responsive capture. Usage: node tests/capture2.mjs <extension-dir> [shots-dir]   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,800'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
const count = () => sw.evaluate(async () => (await DB.all()).length);
const newest = (n = 1) => sw.evaluate(async n => { const a = (await DB.all()).sort((x, y) => y.created - x.created).slice(0, n);
  return Promise.all(a.map(async f => { const b = await createImageBitmap(f.src), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
    const px = (x, y) => [...g.getImageData(Math.round(x), Math.round(y), 1, 1).data];
    return { w: f.w, h: f.h, element: f.element, device: f.device, corner: px(1, 1), centre: px(b.width / 2, b.height / 2), low: px(b.width / 2, b.height * .7) }; })); }, n);
const waitNew = async n0 => { for (let i = 0; i < 100 && (await count()) <= n0; i++) await page.waitForTimeout(150); await page.waitForTimeout(400); };
const clean = () => page.evaluate(() => ({ pick: !!document.querySelector('[data-attn-pick]'), iso: !!document.getElementById('attn-isolate'), overlay: document.querySelectorAll('[data-attn]:not([data-attn-card])').length }));

await page.goto('http://127.0.0.1:8765/element.html'); await page.bringToFront(); await page.waitForTimeout(300);
// 1. pick the card: hover its text, go up to the card with ↑, click
let n0 = await count(); await sw.evaluate(() => { go('element'); }); await page.waitForTimeout(500);
await page.mouse.move(350, 230); await page.waitForTimeout(100);
R.pickerShown = await page.evaluate(() => [...document.querySelectorAll('[data-attn]')].some(e => /Click an element/.test(e.textContent)));
if (shots) await page.screenshot({ path: `${shots}/pick.png` });
await page.keyboard.press('ArrowUp'); await page.waitForTimeout(100); await page.keyboard.press('Enter');
await waitNew(n0); let [f] = await newest();
R.card = f; R.cardSize2x = f.w === 600 && f.h === 320 && f.element === 'div#card';
R.cornerTransparent = f.corner[3] === 0; R.centreWhite = f.low[3] === 255 && f.low[0] > 240 && f.low[1] > 240; // below the text
Object.assign(R, { cleanAfter: await clean() });
// 2. a heading without its own background borrows the page's dark colour
await page.mouse.move(100, 100); n0 = await count(); await sw.evaluate(() => { go('element'); }); await page.waitForTimeout(500);
await page.mouse.move(260, 430); await page.waitForTimeout(100); await page.mouse.click(260, 430);
await waitNew(n0); [f] = await newest();
R.titleBorrowsBg = f.element === 'h2#title' && f.corner[3] === 255 && f.corner[0] < 30;
// 3. Esc cancels
n0 = await count(); await sw.evaluate(() => { go('element'); }); await page.waitForTimeout(500); await page.keyboard.press('Escape'); await page.waitForTimeout(800);
R.escCancels = (await count()) === n0 && (await clean()).overlay === 0;

// 4. responsive
await page.goto('http://127.0.0.1:8765/responsive.html'); await page.bringToFront(); await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(300);
const before = await page.evaluate(() => [innerWidth, scrollY]);
n0 = await count(); await sw.evaluate(() => { go('responsive'); });
for (let i = 0; i < 120 && (await count()) < n0 + 4; i++) await page.waitForTimeout(250); await page.waitForTimeout(600);
const all = await newest(4), comp = all.find(x => x.device === 'Phone, tablet and desktop'), dev = n => all.find(x => x.device?.startsWith(n + ' '));
const col = (p, rgb) => rgb.every((v, i) => Math.abs(p[i] - v) < 20);
R.devices = all.map(x => `${x.device}: ${x.w}×${x.h} low ${x.low}`);
R.phone = dev('Phone')?.w === 1170 && dev('Phone')?.h === 2532 && col(dev('Phone').low, [220, 0, 0]);
R.tablet = dev('Tablet')?.w === 1640 && dev('Tablet')?.h === 2360 && col(dev('Tablet').low, [0, 160, 0]);
R.desktop = dev('Desktop')?.w === 1440 && dev('Desktop')?.h === 900 && col(dev('Desktop').low, [0, 0, 255]);
R.composite = !!comp && comp.w > 5000 && comp.corner[3] === 0;
R.restored = JSON.stringify(await page.evaluate(() => [innerWidth, scrollY])) === JSON.stringify(before);
R.cardNote = await page.evaluate(() => !!document.querySelector('[data-attn-card]'));
if (shots) { const b = await sw.evaluate(async () => { const f = (await DB.all()).find(x => x.device === 'Phone, tablet and desktop'); const u = new Uint8Array(await f.src.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); });
  (await import('fs')).writeFileSync(`${shots}/responsive.png`, Buffer.from(b, 'base64')); }
await ctx.close();
const ok = R.pickerShown && R.cardSize2x && R.cornerTransparent && R.centreWhite && !R.cleanAfter.pick && !R.cleanAfter.iso && R.cleanAfter.overlay === 0 && R.titleBorrowsBg && R.escCancels
  && R.phone && R.tablet && R.desktop && R.composite && R.restored && R.cardNote && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
