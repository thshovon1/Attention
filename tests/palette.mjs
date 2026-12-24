// Command palette end to end: opens with Ctrl+K on several pages, searches, runs commands with the keyboard.
// Usage: node tests/palette.mjs <extension-dir> [screenshot-dir]
import { chromium } from './pw.mjs';
import { recStore } from './vrec.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], R = {}, errs = [];
const page = ctx.pages()[0] || await ctx.newPage();
page.on('console', m => { if (m.type() === 'error') errs.push(`${page.url().split('/').pop()}: ${m.text()}`); });
page.on('pageerror', e => errs.push(`[pageerror] ${page.url().split('/').pop()}: ${e.message}`));
const open = async () => { await page.keyboard.press('Control+k'); await page.waitForSelector('dialog.cmdk[open]'); await page.waitForTimeout(250); };
const results = () => page.$$eval('.cmdk-it .cmdk-t b', b => b.map(x => x.textContent));
const selected = () => page.evaluate(() => document.querySelector('.cmdk-it[aria-selected=true] .cmdk-t b')?.textContent ?? ('NONE: ' + document.querySelector('.cmdk input')?.value + ' / ' + document.querySelector('.cmdk-list')?.textContent.slice(0, 120)));

await sw.evaluate(() => chrome.storage.local.set({ appearance: { theme: 'dark', accent: 238 } }));
await page.goto('http://127.0.0.1:8765/long.html?n=10'); await sw.evaluate(() => go('visible')); await page.waitForTimeout(2500);

// Popup page: capture commands, fuzzy ranking, Escape
await page.goto(`chrome-extension://${id}/popup.html`); await page.setViewportSize({ width: 360, height: 620 });
R.lazy = await page.evaluate(async () => !/cmdk/.test(await (await fetch(location.href)).text())); // the palette UI is not part of the page's initial download (it loads when idle)
await open(); R.popupOpened = true;
await page.keyboard.type('full pg'); await page.waitForTimeout(100); R.fuzzyTop = await selected();
await page.keyboard.press('Control+a');
await page.keyboard.type('scrn'); R.typoTop = await selected();
if (shots) await page.screenshot({ path: `${shots}/palette_popup.png` });
await page.keyboard.press('Escape'); await page.waitForTimeout(300); R.escCloses = await page.evaluate(() => !document.querySelector('dialog.cmdk').open);
await page.setViewportSize({ width: 1400, height: 900 });

// Studio: run a tool command with the keyboard
await page.goto(`chrome-extension://${id}/studio.html`); await page.waitForTimeout(1200);
await open(); if (shots) await page.screenshot({ path: `${shots}/palette_studio_empty.png` });
await page.keyboard.type('arrow'); R.studioTop = await selected(); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
R.toolSet = await page.evaluate(() => S.tool === 'arrow' && S.tab === 'annotate');
await open(); await page.keyboard.type('look dark'); R.lookTop = await selected();
await page.keyboard.press('Escape');
// trigger button
await page.click('.cmdk-trigger'); await page.waitForSelector('dialog.cmdk[open]'); R.trigger = true; await page.keyboard.press('Escape'); await page.waitForTimeout(250);

// Appearance: theme + accent stay in effect across pages; palette stays open for "keep" commands
await open(); await page.keyboard.type('switch to light'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
R.themeLight = await page.evaluate(() => document.documentElement.dataset.theme);
R.staysOpen = await page.evaluate(() => document.querySelector('dialog.cmdk').open);
await page.keyboard.press('Control+a'); await page.keyboard.type('accent orchid'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
if (shots) await page.screenshot({ path: `${shots}/palette_studio_light.png` });
await page.keyboard.press('Escape');
await page.goto(`chrome-extension://${id}/welcome.html`); await page.waitForTimeout(600);
R.persisted = await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.documentElement).getPropertyValue('--h').trim()]);
R.pressedAccent = await page.$eval('#accents [aria-pressed=true]', b => b.getAttribute('aria-label'));
await page.goto(`chrome-extension://${id}/help.html`); await page.waitForTimeout(600);
await open(); R.recentFirst = (await page.$eval('.cmdk-g', g => g.textContent)) + ': ' + (await results())[0];
R.noSelfLink = !(await results()).includes('Open Help');
await page.keyboard.press('Escape');

// Editor commands exist (the editor offers them once a recording is open)
await ctx.addInitScript(recStore);
await page.goto(`chrome-extension://${id}/help.html`);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }), g = c.getContext('2d'), rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }), parts = [];
  rec.ondataavailable = e => parts.push(e.data); let f = 0; const t = setInterval(() => { g.fillStyle = `hsl(${f++ * 9},60%,50%)`; g.fillRect(0, 0, 320, 180); }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 1000)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' });
  await REC.put({ id: 'pal', name: 'Palette test', blob, mime: 'video/webm', duration: 1, size: blob.size, created: Date.now(), w: 320, h: 180, events: [], cssW: 320, fps: 30, mode: 'tab' });
});
await page.goto(`chrome-extension://${id}/editor.html#pal`); await page.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 });
await open(); await page.keyboard.type('split'); R.editorTop = await selected(); await page.keyboard.press('Escape');
await sw.evaluate(() => chrome.storage.local.set({ appearance: { theme: 'dark', accent: 238 } }));
const want = { lazy: true, escCloses: true, fuzzyTop: 'Capture full page', typoTop: 'Record the screen or a window', studioTop: 'Arrow tool', toolSet: true,
  lookTop: 'Look: Dark window', trigger: true, themeLight: 'light', staysOpen: true, pressedAccent: 'Orchid', recentFirst: 'Recent: Accent: Orchid', noSelfLink: true, editorTop: 'Split at playhead' };
const bad = Object.entries(want).filter(([k, v]) => R[k] !== v).map(([k, v]) => `${k}: wanted ${JSON.stringify(v)}, got ${JSON.stringify(R[k])}`);
if (R.persisted?.join() !== 'light,312') bad.push('persisted: ' + R.persisted);
console.log(JSON.stringify({ ...R, bad, errs }, null, 1));
await ctx.close();
process.exit(bad.length ? 1 : 0);
