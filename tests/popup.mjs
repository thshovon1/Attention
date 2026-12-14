// Popup: 360 px wide, never taller than 600 px and never scrolling, in every state (Capture with recent captures, Record, the
// recording banner, the "couldn't copy" note, Same area again, What's new); number keys and Same area again start captures.
// Usage: node tests/popup.mjs <extension-dir> [shots-dir]   (needs tests/server.py on :8765)
import { chromium } from './pw.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,800'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], web = ctx.pages()[0], errs = [], R = {};
// a few captures so the Recent strip is full
await web.goto('http://127.0.0.1:8765/long.html?n=4'); await web.bringToFront();
for (let i = 0; i < 4; i++) { await sw.evaluate(() => { go('visible'); }); await web.waitForTimeout(1500); }

const pop = await ctx.newPage();
pop.on('pageerror', e => errs.push(e.message)); pop.on('console', m => m.type() === 'error' && errs.push(m.text()));
await pop.setViewportSize({ width: 360, height: 600 });
// does everything fit: no scrolling anywhere, the footer inside 600 px, nothing clipped inside main
const fits = async (name, setup = async () => { }) => {
  await setup(); await pop.goto(`chrome-extension://${id}/popup.html`); await pop.waitForTimeout(700);
  const m = await pop.evaluate(() => { const main = document.querySelector('main'), foot = document.querySelector('.foot').getBoundingClientRect();
    return { w: document.body.offsetWidth, body: document.body.scrollHeight, foot: Math.round(foot.bottom), mainOver: main.scrollHeight - main.clientHeight, docScroll: document.documentElement.scrollHeight }; });
  if (shots) await pop.screenshot({ path: `${shots}/popup-${name}.png` });
  R[name] = { ...m, ok: m.w === 360 && m.body <= 600 && m.foot <= 600 && m.mainOver <= 1 && m.docScroll <= 600 };
};
const session = o => sw.evaluate(o => chrome.storage.session.set(o), o), local = o => sw.evaluate(o => chrome.storage.local.set(o), o);

await fits('capture');
R.recentShown = await pop.evaluate(() => document.querySelectorAll('#recent .fig').length);
const tabId = await pop.evaluate(async () => (await chrome.tabs.getCurrent()).id); // Same area again is per tab: the popup page's own here
await fits('record', () => local({ ui: { tab: 'rec' } }));
await fits('live', () => session({ recState: { s: 'recording', t0: Date.now(), acc: 3, tabId: 1 } }));
await fits('liveCapture', () => local({ ui: { tab: 'shot' } }));
await sw.evaluate(() => chrome.storage.session.remove('recState'));
await fits('note', () => session({ lastShot: { id: 'x', copied: false, at: Date.now() } }));
await fits('noteAgain', () => session({ areas: { [tabId]: { x: 10, y: 20, w: 400, h: 300 } } }));
await fits('everything', () => Promise.all([session({ recState: { s: 'paused', t0: Date.now(), acc: 65, tabId: 1 } }), local({ whatsNew: '2.0.0' })]));
R.againShown = await pop.evaluate(() => !document.querySelector('#again').hidden && document.querySelector('#againSize').textContent);
R.whatsNewShown = await pop.evaluate(() => !document.querySelector('#new').hidden);
await sw.evaluate(() => chrome.storage.session.remove(['recState', 'lastShot', 'areas']));

// key 1 takes a visible-area capture (the popup sends the request and closes)
const n0 = await sw.evaluate(async () => (await DB.all()).length);
await pop.goto(`chrome-extension://${id}/popup.html`); await pop.waitForTimeout(500);
await web.bringToFront(); // the capture is of the active tab, so the web page must be in front while the popup page sends the request
await pop.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))).catch(() => { });
let n = n0; for (let i = 0; i < 40 && n <= n0; i++) { await web.waitForTimeout(250); n = await sw.evaluate(async () => (await DB.all()).length); }
R.key1 = n > n0;
await ctx.close();
const ok = ['capture', 'record', 'live', 'liveCapture', 'note', 'noteAgain', 'everything'].every(k => R[k]?.ok) && R.recentShown === 4 && R.againShown && R.whatsNewShown && R.key1 && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
