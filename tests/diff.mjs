// Before/after: captures two versions of a page, compares them in Studio, checks every change is marked and nothing else is.
// Usage: node tests/diff.mjs <extension-dir> [shots-dir]   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1000,700'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(`${page.url().split('/').pop()}: ${e.message} @ ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
const rects = {};
for (const v of [1, 2]) {
  await page.goto(`http://127.0.0.1:8765/diff.html?v=${v}`); await page.bringToFront(); await page.waitForTimeout(300);
  rects[v] = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.b')].map(e => { const r = e.getBoundingClientRect(); return [e.id, [r.left, r.top + scrollY, r.right, r.bottom + scrollY]]; })));
  const n0 = await sw.evaluate(async () => (await DB.all()).length); await sw.evaluate(() => { go('full'); });
  for (let i = 0; i < 100 && (await sw.evaluate(async () => (await DB.all()).length)) <= n0; i++) await page.waitForTimeout(200); await page.waitForTimeout(1500);
}
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForFunction(() => window.S?.cur && window.V?.id); await page.waitForTimeout(300);
// the newest shot (version 2) is current; the palette offers to compare it with the other one
await page.keyboard.press('Control+k'); await page.waitForSelector('dialog.cmdk[open]'); await page.keyboard.type('compare with');
R.paletteOffers = await page.evaluate(() => document.querySelector('.cmdk-it[aria-selected=true] b')?.textContent.startsWith('Compare with'));
const t0 = Date.now(); await page.keyboard.press('Enter');
await page.waitForFunction(() => S.cur?.diff, null, { timeout: 30000 }); R.ms = Date.now() - t0;
const res = await page.evaluate(() => ({ diff: S.cur.diff, k: S.cur.w / 1000, boxes: S.cur.annotations.filter(a => a.t === 'rect').map(a => [a.x1, a.y1, a.x2, a.y2]), frames: S.frames.length, toast: [...document.querySelectorAll('.toast:not(.out) > span')].at(-1)?.textContent }));
const k = res.k, inside = (r, b) => b.some(q => q[0] <= r[0] * k + 2 && q[1] <= r[1] * k + 2 && q[2] >= r[2] * k - 2 && q[3] >= r[3] * k - 2);
const overlaps = (r, q) => !(q[2] < r[0] * k || q[0] > r[2] * k || q[3] < r[1] * k || q[1] > r[3] * k);
R.toast = res.toast; R.regions = res.diff.regions; R.grown = res.diff.grown;
R.headingMarked = res.boxes.some(q => overlaps(rects[2].h, q));
R.buttonMarked = inside(rects[2].btn, res.boxes);
R.textMarked = res.boxes.some(q => overlaps(rects[2].p, q));
R.newSectionMarked = inside(rects[2].more, res.boxes);
R.unchangedNotMarked = !res.boxes.some(q => overlaps([rects[2].same[0] + 10, rects[2].same[1] + 10, rects[2].same[2] - 10, rects[2].same[3] - 10], q));
if (shots) await page.screenshot({ path: `${shots}/diff.png` });
// identical pictures: nothing to mark, no new frame
const same = await page.evaluate(async () => { const a = S.frames.find(f => !f.diff), dup = { ...a, id: 'dup' + Date.now() }; S.frames.push(dup); S.cur = a;
  const before = S.frames.length; let err = null; try { await compareWith(dup); } catch (e) { err = String(e); } return { added: S.frames.length - before, toast: [...document.querySelectorAll('.toast:not(.out) > span')].at(-1)?.textContent, err, a: !!a, cur: S.cur === a }; });
R.identical = same.toast === 'No differences found' && same.added === 0; R.same = same;
await ctx.close();
const ok = R.paletteOffers && R.headingMarked && R.buttonMarked && R.textMarked && R.newSectionMarked && R.unchangedNotMarked && R.grown && R.identical && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
