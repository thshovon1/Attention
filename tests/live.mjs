// Live screenshots: Update re-captures the same element / view from its page, keeps the old picture as a version, can compare.
// Usage: node tests/live.mjs <extension-dir>   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1200,800'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
const count = () => sw.evaluate(async () => (await DB.all()).length), waitNew = async n0 => { for (let i = 0; i < 100 && (await count()) <= n0; i++) await page.waitForTimeout(150); await page.waitForTimeout(1200); };
const U = 'http://127.0.0.1:8765/live.html';
// Studio's toasts (ui.js): clear the old ones before an action, then wait for one that matches and return its text.
const clearToasts = pg => pg.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
const toastLike = (pg, re) => pg.waitForFunction(re => [...document.querySelectorAll('.toast:not(.out) > span')].map(s => s.textContent).find(t => new RegExp(re).test(t)), re, { timeout: 30000 }).then(h => h.jsonValue());
const DONE = '^Updated|isn’t|Couldn’t|doesn’t';
await page.goto(U); await page.evaluate(() => localStorage.v = 'one'); await page.reload(); await page.bringToFront(); await page.waitForTimeout(300);
let n0 = await count(); await sw.evaluate(() => { go('element'); }); await page.waitForTimeout(500);
await page.mouse.move(200, 200); await page.waitForTimeout(100); await page.mouse.click(200, 200); await waitNew(n0);
n0 = await count(); await sw.evaluate(() => { go('visible'); }); await waitNew(n0);
const shots = await sw.evaluate(async () => (await DB.all()).sort((a, b) => a.created - b.created).map(f => ({ id: f.id, live: f.live })));
R.liveStored = shots[0].live?.mode === 'element' && shots[0].live?.sel === '#card' && shots[1].live?.mode === 'visible';
// the page changes while it stays open (you typed something into it, too)
await page.evaluate(() => localStorage.v = 'two'); await page.reload(); await page.fill('#typed', 'keep me'); const loadedAt = await page.evaluate(() => window.loadedAt);
const studio = await ctx.newPage(); studio.on('pageerror', e => errs.push('studio: ' + e.message));
await studio.goto(`chrome-extension://${id}/studio.html#${shots[0].id}`); await studio.waitForFunction(id => window.S?.cur?.id === id, shots[0].id); await studio.waitForTimeout(300);
await studio.evaluate(() => { S.cur.annotations.push({ id: 'a1', t: 'rect', x1: 10, y1: 10, x2: 100, y2: 60, color: '#ff3b5c', w: 3 }); draw(); });
const px = () => studio.evaluate(async () => { const b = await createImageBitmap(S.cur.src), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0); return [...g.getImageData(20, b.height / 2, 1, 1).data]; });
const before = await px();
await clearToasts(studio); await studio.click('#upd'); R.toast = await toastLike(studio, DONE); const after = await px();
R.pixelsChanged = before.join() !== after.join() && after[2] < 200; // the card is yellow now
R.version = await studio.evaluate(() => S.cur.versions?.length === 1 && !!S.cur.updated);
R.marksKept = await studio.evaluate(() => S.cur.annotations.some(a => a.id === 'a1'));
R.tabNotReloaded = (await page.evaluate(() => [window.loadedAt, document.querySelector('#typed').value])).join() === [loadedAt, 'keep me'].join();
R.studioBackInFront = await studio.evaluate(() => document.visibilityState === 'visible');
// compare with the previous version
await studio.evaluate(() => compareVersion(0)); await studio.waitForFunction(() => S.cur?.diff || [...document.querySelectorAll('.toast > span')].some(s => /No differences/.test(s.textContent)), null, { timeout: 20000 });
R.compare = await studio.evaluate(() => S.cur.diff?.regions > 0);
// the visible shot, with its page closed: opens a tab for the capture and closes it again
await page.close(); const tabsBefore = ctx.pages().length;
await studio.evaluate(async id => { await select(S.frames.find(f => f.id === id)); }, shots[1].id);
await studio.waitForFunction(id => S.cur?.id === id, shots[1].id, { timeout: 10000 });
await clearToasts(studio); await studio.evaluate(() => updateFromPage());
R.closedPage = await toastLike(studio, DONE) === 'Updated from the page' && ctx.pages().length === tabsBefore;
// the element is gone: a clear message, nothing changes
const p2 = await ctx.newPage(); await p2.goto(U); await p2.evaluate(() => localStorage.v = 'gone'); await p2.close();
await studio.evaluate(async id => { await select(S.frames.find(f => f.id === id)); }, shots[0].id); await studio.waitForTimeout(200);
await clearToasts(studio); await studio.evaluate(() => updateFromPage()); R.goneMessage = await toastLike(studio, DONE);
R.goneUnchanged = await studio.evaluate(() => S.cur.versions?.length === 1);
R.ledger = await sw.evaluate(async () => ((await chrome.storage.local.get('ledger')).ledger || []).map(e => e.why).slice(0, 3));
await ctx.close();
const ok = R.liveStored && R.toast === 'Updated from the page' && R.pixelsChanged && R.version && R.marksKept && R.tabNotReloaded && R.compare && R.closedPage
  && R.goneMessage === 'That element isn’t on the page any more.' && R.goneUnchanged && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
