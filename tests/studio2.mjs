// Studio: looks with live previews, my capture style, the new tools, layers (hide, lock, reorder), text, the sidebar and combine.
// Usage: node tests/studio2.mjs <extension-dir> [shots-dir]   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1440,900', '--force-device-scale-factor=1'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
await page.goto('http://127.0.0.1:8765/element.html'); await page.bringToFront(); await page.waitForTimeout(300);
for (let i = 0; i < 2; i++) { await sw.evaluate(() => { go('visible'); }); await page.waitForTimeout(2500); }
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForFunction(() => window.S?.cur && window.V?.id); await page.waitForTimeout(600);
const wait = ms => page.waitForTimeout(ms);
// where a picture pixel is on screen
const at = (x, y) => page.evaluate(([x, y]) => { const L = document.querySelector('#cv')._L, r = document.querySelector('#stage').getBoundingClientRect();
  return [r.left + (L.ix + (x - L.cr.x) * L.k - V.x) * V.z, r.top + (L.iy + (y - L.cr.y) * L.k - V.y) * V.z]; }, [x, y]);
const drag = async (a, b) => { await page.mouse.move(...await at(...a)); await page.mouse.down(); await page.mouse.move(...await at(...b), { steps: 6 }); await page.mouse.up(); await wait(150); };
const lastToast = () => page.evaluate(() => [...document.querySelectorAll('.toast:not(.out) > span')].at(-1)?.textContent);

// looks: every tile is a live preview of this picture; a press applies the look
R.previews = await page.$$eval('.look .pv canvas', cs => cs.length >= 6 && cs.every(c => c.width > 1));
await page.click('[data-look=wall]'); await wait(200);
R.lookApplied = await page.evaluate(() => S.cur.settings.bg.type === 'wall' && document.querySelector('[data-look=wall]').getAttribute('aria-pressed') === 'true');

// my capture style: saved without the crop, applied again on request
await page.evaluate(() => { S.cur.settings.radius = 12; S.cur.settings.pad = [0, 0, 0, 0]; S.cur.settings.crop = { x: 10, y: 10, w: 400, h: 300 }; S.cur.annotations.push({ id: 'm0', t: 'rect', x1: 5, y1: 5, x2: 50, y2: 50, color: '#ff453a', w: 3 }); draw(); });
await page.click('[data-act=capstyle-save]'); await wait(300);
const cap = await page.evaluate(() => chrome.storage.local.get('capStyle').then(o => o.capStyle));
R.capSaved = cap?.radius === 12 && cap.pad.join() === '0,0,0,0' && cap.bg.type === 'wall' && !('crop' in cap) && !('annotations' in cap) && !('mockTitle' in cap);
R.capToast = await lastToast() === 'New captures will use this style';
await page.click('.foot >> text=Reset'); await wait(200);
R.resetPlain = await page.evaluate(() => S.cur.settings.bg.type === 'none' && S.cur.settings.radius === 0);
await page.click('[data-act=capstyle-apply]'); await wait(200);
R.capApplied = await page.evaluate(() => S.cur.settings.bg.type === 'wall' && S.cur.settings.radius === 12 && S.cur.settings.crop?.w === 400 && S.cur.annotations.length === 1);
await page.evaluate(() => { S.cur.settings = LOOK.preset('plain'); S.cur.annotations = []; S.cur.text = []; draw(); }); // no page text: the highlight below stays where it is drawn

// new tools and their keys
for (const [k, t] of [['o', 'callout'], ['x', 'pixelate'], ['e', 'emoji']]) { await page.keyboard.press(k); R['key_' + t] = await page.evaluate(t => S.tool === t, t); }
await page.mouse.click(...await at(600, 500)); await wait(150);
R.emoji = await page.evaluate(() => S.cur.annotations.at(-1)?.t === 'emoji');
await page.keyboard.press('x'); await drag([520, 380], [620, 430]);
R.pixelate = await page.evaluate(() => S.cur.annotations.at(-1)?.t === 'pixelate');
await page.keyboard.press('h'); await drag([250, 200], [450, 260]);
const hl = await page.evaluate(() => S.cur.annotations.findIndex(a => a.t === 'hl'));
R.highlight = hl >= 0;

// layers: hide (not exported), lock (not moved), reorder by dragging
const pixel = () => page.evaluate(() => { const c = document.createElement('canvas'); LOOK.render(S.cur, c, S.bmp[S.cur.id], null, {}); return [...c.getContext('2d').getImageData(300, 230, 1, 1).data].join(); });
const shown = await pixel();
await page.evaluate(() => showTab('layers')); await wait(500);
R.layerRows = await page.evaluate(() => document.querySelectorAll('.layer').length === S.cur.annotations.length);
if (shots) await page.screenshot({ path: `${shots}/studio2_layers.png` });
const rowOf = i => `.layer[data-id="${i}"]`, hlId = await page.evaluate(i => S.cur.annotations[i].id, hl);
await page.click(`${rowOf(hlId)} [aria-label=Hide]`); await wait(150);
R.hidden = await page.evaluate(i => S.cur.annotations[i].hidden === true, hl) && shown !== '255,255,255,255' && await pixel() === '255,255,255,255';
await page.click(`${rowOf(hlId)} [aria-label=Show]`); await page.click(`${rowOf(hlId)} [aria-label=Lock]`); await wait(150);
await page.evaluate(() => setTool('select'));
const g0 = await page.evaluate(i => S.cur.annotations[i].x1, hl); await drag([350, 230], [350, 600]);
R.locked = await page.evaluate(([i, g]) => S.cur.annotations[i].locked && S.cur.annotations[i].x1 === g, [hl, g0]);
const order0 = await page.evaluate(() => S.cur.annotations.map(a => a.id).join());
await page.evaluate(() => showTab('layers')); await wait(400);
console.log('R ' + JSON.stringify(R));
R._dbg = await page.evaluate(async () => { const a = document.querySelector('.layer'), r1 = a?.getBoundingClientRect(); await new Promise(r => setTimeout(r, 200)); const b = document.querySelector('.layer'), r2 = b?.getBoundingClientRect();
  return { same: a === b, conn: a?.isConnected, r1: r1 && [r1.x, r1.y, r1.width, r1.height], r2: r2 && [r2.x, r2.y, r2.width, r2.height], tab: S.tab, drag: !!S.drag, vt: !!document.querySelector(':root')?.matches(':active-view-transition'), n: document.querySelectorAll('.layer').length }; }); console.log('DBG ' + JSON.stringify(R._dbg)); delete R._dbg;
await page.dragAndDrop('.layer >> nth=0', '.layer >> nth=2', { targetPosition: { x: 40, y: 28 }, timeout: 8000 }); await wait(200);
R.reordered = await page.evaluate(o => { const now = S.cur.annotations.map(a => a.id); return now.join() !== o && now.length === o.split(',').length; }, order0);

// text: copy all, select lines on the picture and copy them
await page.evaluate(() => { S.cur.text = [{ s: 'Card', x: 320, y: 215, w: 60, h: 30 }, { s: 'White title', x: 200, y: 410, w: 230, h: 46 }]; showTab('text'); }); await wait(500);
await page.click('text=Copy all text'); await wait(150);
R.copyAll = await page.evaluate(() => navigator.clipboard.readText()) === 'Card\nWhite title';
await drag([190, 400], [500, 470]); await page.keyboard.press('Control+c'); await wait(150);
R.selectCopy = await page.evaluate(() => navigator.clipboard.readText()) === 'White title';

// the sidebar folds away with Ctrl+\
await page.keyboard.press('Control+\\'); R.sideHides = await page.evaluate(() => document.body.classList.contains('noside'));
await page.keyboard.press('Control+\\'); R.sideShows = await page.evaluate(() => !document.body.classList.contains('noside'));

// combine two screenshots into a new one
const n0 = await page.evaluate(() => S.frames.length);
await page.click('#shots .shot:not([aria-selected=true])', { modifiers: ['Control'] }); await wait(200);
await page.click('#combine .btn.primary'); await page.waitForSelector('dialog.dialog[open] .combine-view canvas'); await wait(300);
if (shots) await page.screenshot({ path: `${shots}/studio2_combine.png` });
await page.click('dialog.dialog[open] .btn.primary'); await page.waitForFunction(n => S.frames.length === n + 1, n0, { timeout: 10000 });
R.combined = await page.evaluate(() => S.cur.w > 0 && S.cur.name.includes('and 1 more'));
await wait(600);
await ctx.close();
const ok = Object.values(R).every(Boolean) && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
