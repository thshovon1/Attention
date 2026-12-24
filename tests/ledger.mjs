// Permission log: a full-page capture and a recording are logged with site and reason; Settings shows them; off and clear work.
// Usage: node tests/ledger.mjs <extension-dir>   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1200,800'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(`${page.url().split('/').pop()}: ${e.message} @ ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
const ledger = () => sw.evaluate(async () => (await chrome.storage.local.get('ledger')).ledger || []);
await page.goto('http://127.0.0.1:8765/long.html?n=4'); await page.bringToFront(); await page.waitForTimeout(300);
await sw.evaluate(() => { go('full'); });
for (let i = 0; i < 60 && !(await ledger()).length; i++) await page.waitForTimeout(250);
let L = await ledger(); R.capture = L[0]; R.captureLogged = L[0]?.what === 'Debugger' && L[0]?.why === 'Full-page screenshot' && L[0]?.host === '127.0.0.1:8765';
await page.waitForTimeout(1500);
// a recording, started the way the recorder does
await page.goto(`chrome-extension://${id}/recorder.html`); await page.waitForTimeout(600);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }), g = c.getContext('2d'); let f = 0; const iv = setInterval(() => { g.fillStyle = `hsl(${f++ * 9},60%,50%)`; g.fillRect(0, 0, 320, 180); }, 33);
  let fin; const done = new Promise(r => fin = r);
  await Engine.start({ video: c.captureStream(30).getVideoTracks()[0], quality: 'light', name: 'Ledger test', mode: 'tab', page: { url: 'https://docs.example.org/guide', title: 'Guide' }, onDone: fin });
  await new Promise(r => setTimeout(r, 1200)); Engine.stop(); await done; clearInterval(iv);
});
for (let i = 0; i < 20 && (await ledger()).length < 2; i++) await page.waitForTimeout(200);
L = await ledger(); R.recording = L[0]; R.recordingLogged = L[0]?.what === 'Tab recording' && L[0]?.host === 'docs.example.org' && /picture/.test(L[0]?.why);
// Settings shows both, newest first
await page.goto(`chrome-extension://${id}/options.html`); await page.waitForTimeout(600);
R.rows = await page.$$eval('#ledger tr', t => t.map(r => r.textContent));
R.settingsShows = R.rows.length === 2 && /Tab recording/.test(R.rows[0]) && /Full-page screenshot/.test(R.rows[1]);
// off: nothing is added; clear empties it
await page.click('#ledgerOn'); await page.waitForTimeout(200);
await sw.evaluate(() => logUse('Debugger', 'should not be kept', 'https://x.test/')); await page.waitForTimeout(300);
R.offRespected = (await ledger()).length === 2;
await page.click('#ledgerClr'); await page.waitForTimeout(300);
R.cleared = (await ledger()).length === 0 && (await page.$$eval('#ledger tr', t => t.length)) === 1;
await ctx.close();
const ok = R.captureLogged && R.recordingLogged && R.settingsShows && R.offRespected && R.cleared && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
