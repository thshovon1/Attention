// Studio zoom and pan: tall pages open filling the width, zoom keeps the point under the pointer, annotations land on the right
// picture pixels at any zoom, the minimap moves the view, keys switch fit/width/actual. Usage: node tests/viewport.mjs <ext> [shots-dir]
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0] || await ctx.newPage(), errs = [], R = {};
page.on('pageerror', e => errs.push(`${page.url().split('/').pop()}: ${e.message} @ ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`)); page.on('console', m => m.type() === 'error' && !/404/.test(m.text()) && errs.push(m.text()));
const cap = async (url, mode) => { await page.goto(url); await page.bringToFront(); await page.waitForTimeout(300); const n0 = await sw.evaluate(async () => (await DB.all()).length);
  await sw.evaluate(m => go(m), mode); for (let i = 0; i < 200 && (await sw.evaluate(async () => (await DB.all()).length)) <= n0; i++) await page.waitForTimeout(200); await page.waitForTimeout(1200); };
await cap('http://127.0.0.1:8765/long.html?n=10', 'visible');
await cap('http://127.0.0.1:8765/long.html?n=40', 'full');
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForFunction(() => window.S?.cur && window.V?.id, null, { timeout: 30000 }); await page.waitForTimeout(400);
const st = () => page.evaluate(() => { const s = document.querySelector('#stage').getBoundingClientRect(); return { mode: V.mode, z: V.z, x: V.x, y: V.y, W: V.W, H: V.H, sw: s.width, sh: s.height, sl: s.left, stp: s.top,
  mini: !document.querySelector('#mini').hidden, pct: document.querySelector('#zpct').textContent, L: [cv_L().W, cv_L().H] }; function cv_L() { return document.querySelector('#cv')._L; } });
let v = await st();
R.tallOpensWidth = v.mode === 'width' && Math.abs(v.W * v.z - (v.sw - 56)) < 2 && v.y <= 0;
R.sizeMatchesRender = v.L[0] === v.W && v.L[1] === v.H;
R.minimapOnTall = v.mini;
if (shots) await page.screenshot({ path: `${shots}/vp_tall_width.png` });
// wheel scrolls down
await page.mouse.move(v.sl + v.sw / 2, v.stp + v.sh / 2); await page.mouse.wheel(0, 1200); await page.waitForTimeout(150);
R.wheelScrolls = (await st()).y > v.y + 500;
// pinch zoom (Ctrl+wheel) keeps the picture point under the pointer
v = await st(); const cx = v.sl + 300, cy = v.stp + 200, before = [v.x + 300 / v.z, v.y + 200 / v.z];
await page.mouse.move(cx, cy); await page.keyboard.down('Control'); await page.mouse.wheel(0, -300); await page.keyboard.up('Control'); await page.waitForTimeout(150);
v = await st(); const after = [v.x + 300 / v.z, v.y + 200 / v.z];
R.zoomKeepsPoint = v.mode === 'free' && Math.hypot(after[0] - before[0], after[1] - before[1]) < 1;
R.zoomedPct = v.pct;
// draw an arrow while zoomed: its ends must be exactly the picture points under the pointer
await page.evaluate(() => { S.tab = 'annotate'; S.tool = 'arrow'; draw(); });
const a = [v.sl + 200, v.stp + 150], b = [v.sl + 520, v.stp + 330];
await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(100);
const arrow = await page.evaluate(() => { const x = S.cur.annotations.at(-1); const L = document.querySelector('#cv')._L; return { x1: x.x1, y1: x.y1, x2: x.x2, y2: x.y2, ix: L.ix, iy: L.iy, k: L.k, cr: L.cr }; });
const want = p => [((v.x + (p[0] - v.sl) / v.z) - arrow.ix) / arrow.k + arrow.cr.x, ((v.y + (p[1] - v.stp) / v.z) - arrow.iy) / arrow.k + arrow.cr.y];
const wa = want(a), wb = want(b);
R.arrowExact = Math.hypot(arrow.x1 - wa[0], arrow.y1 - wa[1]) < .51 && Math.hypot(arrow.x2 - wb[0], arrow.y2 - wb[1]) < .51;
if (shots) await page.screenshot({ path: `${shots}/vp_zoomed_arrow.png` });
// minimap: a click near its bottom moves the view to the end of the page
const mb = await page.$eval('#mini', m => { const r = m.getBoundingClientRect(); return [r.left + r.width / 2, r.bottom - 3]; });
await page.mouse.click(...mb); await page.waitForTimeout(150); v = await st();
R.minimapMoves = v.y + v.sh / v.z > v.H - 50;
// keys: Ctrl+0 fits everything, Ctrl+1 is actual pixels, Ctrl+2 fills the width
await page.evaluate(() => setTool('select'));
await page.keyboard.press('Control+0'); await page.waitForTimeout(400); v = await st();
R.fitAll = v.mode === 'fit' && v.H * v.z <= v.sh - 50 && !v.mini;
await page.keyboard.press('Control+1'); await page.waitForTimeout(400); R.actual = (await st()).pct === '100%';
await page.keyboard.press('Control+2'); await page.waitForTimeout(400); R.widthKey = (await st()).mode === 'width';
// with the Select tool, dragging an empty part of the picture pans
v = await st(); await page.mouse.move(v.sl + 400, v.stp + 500); await page.mouse.down(); await page.mouse.move(v.sl + 400, v.stp + 200, { steps: 4 }); await page.mouse.up();
R.dragPans = Math.abs((await st()).y - v.y - 300 / v.z) < 2;
// a normal screenshot opens fitted, no minimap
await page.click('#shots .shot:not([aria-selected=true])'); await page.waitForTimeout(500); v = await st();
R.normalFits = v.mode === 'fit' && !v.mini;
if (shots) await page.screenshot({ path: `${shots}/vp_normal.png` });
await ctx.close();
const ok = Object.values(R).every(x => x === true || typeof x === 'string') && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
