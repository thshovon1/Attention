// Capture style: every capture is finished with the remembered style (rounded corners, no padding by default) on the clipboard, the
// card and a saved file; Studio opens the shot with it; Settings changes it; it survives a restart of the extension.
// Usage: node tests/capstyle.mjs <extension-dir>   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
import fs from 'fs';
const [, , ext] = process.argv, dl = '/tmp/attn-capstyle-dl'; fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl);
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, acceptDownloads: true, downloadsPath: dl,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,800', '--force-device-scale-factor=1'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
const wait = ms => page.waitForTimeout(ms);
// Size and a few pixels' alpha of a PNG: [width, height, top-left corner, centre, 2 px in from the left edge halfway down]
const probe = async blob => { const b = await createImageBitmap(blob), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
  const a = (x, y) => g.getImageData(x, y, 1, 1).data[3]; return { w: b.width, h: b.height, corner: a(0, 0), centre: a(b.width >> 1, b.height >> 1), edge: a(2, b.height >> 1) }; };
const setStyle = s => sw.evaluate(s => s ? chrome.storage.local.set({ capStyle: s }) : chrome.storage.local.remove('capStyle'), s);

process.on('uncaughtException', e => { console.log(JSON.stringify({ ...R, errs, failed: String(e.message).split('\n')[0] }, null, 1)); process.exit(1); });
process.on('unhandledRejection', e => { console.log(JSON.stringify({ ...R, errs, failed: String(e?.message).split('\n')[0] }, null, 1)); process.exit(1); });
await page.goto('http://127.0.0.1:8765/long.html?n=10'); await page.bringToFront(); await wait(300);
// Captures the visible area; returns the stored frame and what reached the clipboard.
async function capture() {
  const n0 = await sw.evaluate(async () => (await DB.all()).length);
  await sw.evaluate(() => { go('visible'); });
  let f = null;
  for (let i = 0; i < 80 && !f; i++) { await wait(200); f = await sw.evaluate(async n0 => { const a = await DB.all(); if (a.length <= n0) return null; const f = a.sort((x, y) => y.created - x.created)[0]; return { id: f.id, w: f.w, h: f.h, settings: f.settings }; }, n0); }
  for (let i = 0; i < 40; i++) { const l = (await sw.evaluate(() => chrome.storage.session.get('lastShot'))).lastShot; if (l?.id === f?.id) break; await wait(200); }
  await wait(300);
  const clip = await page.evaluate(`(async () => { const probe = ${probe}; const [it] = await navigator.clipboard.read(); return probe(await it.getType('image/png')); })()`);
  return { f, clip };
}

// 1. no style saved yet: rounded corners, same size, transparent corners, opaque inside
await setStyle(null);
let { f, clip } = await capture();
R.default = { settings: { radius: f.settings?.radius, pad: f.settings?.pad }, frame: [f.w, f.h], clip };
R.defaultOk = f.settings?.radius === 12 && f.settings.pad.every(p => p === 0) && clip.w === f.w && clip.h === f.h && clip.corner === 0 && clip.centre === 255 && clip.edge === 255;
// the card shows it and says it was copied
R.card = await page.evaluate(() => !!document.querySelector('[data-attn-card]'));

// 2. Studio opens that shot with the style, ready to change for this shot alone
const studio = await ctx.newPage(); await studio.goto(`chrome-extension://${id}/studio.html#${f.id}`); await studio.waitForTimeout(1500);
R.studio = await studio.evaluate(() => typeof S === 'undefined' ? null : { radius: S.cur?.settings?.radius, pad: S.cur?.settings?.pad });
R.studioOk = R.studio?.radius === 12 && R.studio.pad.every(p => p === 0);

// 3. the file saved from the card has the style too
const saved = await studio.evaluate(id => chrome.runtime.sendMessage({ type: 'card', act: 'save', id }), f.id);
let file = null;
for (let i = 0; i < 40 && !file; i++) { await wait(250); file = await sw.evaluate(d => new Promise(r => chrome.downloads.search({ id: d }, x => r(x[0]?.state === 'complete' ? x[0].filename : null))), saved); }
R.savedFile = file && await studio.evaluate(`(async () => { const probe = ${probe}; const b = await (await fetch('data:image/png;base64,${file ? fs.readFileSync(file).toString('base64') : ''}')).blob(); return probe(b); })()`);
R.savedOk = !!R.savedFile && R.savedFile.w === f.w && R.savedFile.h === f.h && R.savedFile.corner === 0 && R.savedFile.centre === 255;
await studio.close(); await page.bringToFront();

// 4. square corners: the exact capture, opaque to the corner
await setStyle({ radius: 0 });
({ f, clip } = await capture());
R.square = clip; R.squareOk = clip.w === f.w && clip.h === f.h && clip.corner === 255;

// 5. padding 40 on every side: 80 px larger, transparent padding (no background chosen)
await setStyle({ radius: 12, pad: [40, 40, 40, 40] });
({ f, clip } = await capture());
R.padded = clip; R.paddedOk = clip.w === f.w + 80 && clip.h === f.h + 80 && clip.corner === 0 && clip.edge === 0 && clip.centre === 255;

// 6. Settings: the controls change the stored style at once
await setStyle(null);
const opt = await ctx.newPage(); await opt.goto(`chrome-extension://${id}/options.html#capture-style`); await opt.waitForTimeout(800);
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('capStyle')).capStyle);
const slide = (sel, v) => opt.evaluate(([sel, v]) => { const r = document.querySelector(sel); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, v]);
R.bgHiddenAtZero = await opt.evaluate(() => document.querySelector('#capBgRow').hidden);
await slide('#capRadius', 20); await opt.waitForTimeout(300); R.afterRadius = (await stored())?.radius;
await slide('#capPad', 24); await opt.waitForTimeout(300); R.afterPad = (await stored())?.pad;
R.bgShownWithPad = await opt.evaluate(() => !document.querySelector('#capBgRow').hidden);
await opt.click('#capBgRow [data-bg="white"]'); await opt.waitForTimeout(300); R.afterBg = (await stored())?.bg?.type;
await opt.click('label:has(#capOriginal) .toggle'); await opt.waitForTimeout(300); const o = await stored();
R.original = o && { radius: o.radius, pad: o.pad, bg: o.bg.type };
R.settingsOk = R.bgHiddenAtZero && R.afterRadius === 20 && R.afterPad?.join() === '24,24,24,24' && R.bgShownWithPad && R.afterBg === 'solid'
  && R.original?.radius === 0 && R.original.pad.every(p => p === 0) && R.original.bg === 'none';
await opt.click('label:has(#capOriginal) .toggle'); await opt.waitForTimeout(300); R.backOn = (await stored())?.radius > 0;

// 7. the style survives a restart of the extension (its service worker and every page) and is used afterwards
await setStyle({ radius: 8, pad: [40, 40, 40, 40] });
// Stop the extension's service worker (as Chrome does when it goes idle), then wake it with a message from one of its pages.
const old = sw, gone = new Promise(r => old.once('close', r));
const cdp = await ctx.newCDPSession(opt); await cdp.send('ServiceWorker.enable'); await cdp.send('ServiceWorker.stopAllWorkers');
R.stopped = await Promise.race([gone.then(() => true), wait(5000).then(() => false)]);
await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'ping' }).catch(() => { }));
for (let i = 0; i < 40 && sw === old; i++) { await wait(250); sw = ctx.serviceWorkers().find(w => w !== old && w.url().includes(id)) || old; }
R.restarted = sw !== old; await wait(800);
R.afterRestart = (await stored())?.pad?.[0];
await page.goto('http://127.0.0.1:8765/long.html?n=10'); await page.bringToFront(); await wait(300);
({ f, clip } = await capture());
R.restartOk = R.stopped && R.restarted && R.afterRestart === 40 && f.settings?.radius === 8 && clip.w === f.w + 80;

await ctx.close();
const ok = R.defaultOk && R.card && R.studioOk && R.savedOk && R.squareOk && R.paddedOk && R.settingsOk && R.backOn && R.restartOk && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
