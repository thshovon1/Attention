// Library, Help and install: views and counts, sites, search inside screenshot text and transcripts, hash filters, selection,
// pin, delete with undo, the list layout and sort (both remembered), a ZIP of several items; Help's filter and "What's new";
// the update hook that leaves `whatsNew`.
// Usage: node tests/library.mjs <extension-dir> [screenshot-dir]
import { chromium } from './pw.mjs';
import { readFile } from 'node:fs/promises';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, acceptDownloads: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1440,900'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
const base = `chrome-extension://${id}/`;
const visible = () => page.$$eval('#grid .item', l => l.map(e => e.querySelector('.name').textContent));

// Content: two screenshots (one from yesterday, with page text) and a recording with a transcript.
await page.goto(base + 'library.html'); await page.waitForTimeout(300);
await page.evaluate(async () => {
  const png = async (w, h, fill) => { const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, w, h); return c.convertToBlob(); };
  const now = Date.now();
  await DB.put({ id: 'shot-a', name: 'Revenue dashboard', src: await png(1280, 800, '#3b6cf6'), w: 1280, h: 800, dpr: 1, title: 'Revenue · Northwind', url: 'https://app.northwind.test/revenue',
    created: now - 60e3, pinned: false, text: [{ s: 'Invoice total 4,200 due Friday', x: 10, y: 10, w: 200, h: 16 }] });
  await DB.put({ id: 'shot-b', name: 'Checkout redesign', src: await png(1280, 800, '#14915f'), w: 1280, h: 800, dpr: 1, title: 'Checkout', url: 'https://www.figma.test/file/1',
    created: new Date().setHours(0, 0, 0, 0) - 432e5, pinned: false });
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }), g = c.getContext('2d');
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const t = setInterval(() => { g.fillStyle = `hsl(${f++ * 9},60%,50%)`; g.fillRect(0, 0, 320, 180); }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 1200)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' });
  await REC.put({ id: 'rec-a', name: 'Sprint walkthrough', blob, mime: 'video/webm', duration: 1.2, size: blob.size, created: now - 120e3, w: 320, h: 180, events: [], cssW: 320, fps: 30,
    mode: 'tab', page: { url: 'https://linear.test/board', title: 'Board' }, transcript: [{ t0: 0.2, t1: 1, text: 'here is the quarterly budget review for the team' }] });
});
await page.reload(); await page.waitForSelector('#grid .item'); await page.waitForTimeout(400);
R.all = (await visible()).join(',');
R.groups = await page.$$eval('.grp', g => g.map(x => x.firstChild.textContent).join(','));
R.counts = await page.$$eval('#shows .it', b => b.map(x => x.dataset.show + ':' + x.querySelector('.n').textContent).join(','));
R.sites = await page.$$eval('#sites .it .lbl', l => l.map(x => x.textContent).sort().join(','));
R.expiry = await page.$eval('[data-id=shot-a] .exp', e => !e.hidden && /\d+ h/.test(e.textContent));
if (shots) await page.screenshot({ path: `${shots}/library_grid.png` });

// Search: the screenshot's page text and the recording's transcript, with the words marked.
await page.fill('#q', 'invoice'); await page.waitForTimeout(150);
R.textSearch = (await visible()).join(',') + ' / ' + await page.$eval('.item .hit mark', m => m.textContent);
await page.fill('#q', 'budget review'); await page.waitForTimeout(150);
R.transcriptSearch = (await visible()).join(',') + ' / ' + await page.$eval('.item .hit .at', m => m.textContent);
await page.fill('#q', 'zzzz'); await page.waitForTimeout(150);
R.noMatch = await page.$eval('.empty h3', h => h.textContent);
await page.fill('#q', ''); await page.keyboard.press('Escape');

// Views from the address and from the sidebar; a site filter.
await page.goto(base + 'library.html#recordings'); await page.waitForSelector('#grid .item');
R.hashRecordings = (await visible()).join(',') + ' / ' + await page.textContent('#title');
await page.click('#shows [data-show=shots]'); await page.waitForTimeout(150);
R.sidebarShots = (await visible()).join(',') + ' / ' + await page.evaluate(() => location.hash);
await page.click('#sites .it:has-text("figma.test")'); await page.waitForTimeout(150);
R.siteFilter = (await visible()).join(',') + ' / ' + await page.textContent('#title');
await page.click('#shows [data-show=all]'); await page.waitForTimeout(150);
R.pinnedEmpty = await page.evaluate(async () => { location.hash = 'pinned'; await new Promise(r => setTimeout(r, 200)); return document.querySelector('.empty h3')?.textContent; });
await page.click('#shows [data-show=all]'); await page.waitForTimeout(150);

// Keyboard: into the grid, pin, select all, clear.
await page.focus('#q'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('p'); await page.waitForTimeout(300);
R.pinned = await page.evaluate(async () => (await DB.get('shot-a')).pinned === true && document.querySelector('#shows [data-show=pinned] .n').textContent === '1'
  && document.querySelector('[data-id=shot-a] .exp').hidden);
await page.keyboard.press('Control+a'); await page.waitForTimeout(150);
R.selectAll = await page.textContent('#selbar .n');
await page.keyboard.press('Escape'); await page.waitForTimeout(150);
R.cleared = await page.$eval('#selbar', b => b.hidden);

// Selection with the circles, then a ZIP of two screenshots.
await page.click('[data-id=shot-a] .ck'); await page.click('[data-id=shot-b] .ck'); await page.waitForTimeout(150);
R.selbar = await page.$$eval('#selbar button', b => b.map(x => x.textContent).filter(Boolean).join(','));
if (shots) await page.screenshot({ path: `${shots}/library_selected.png` });
await page.click('#selbar button:has-text("Download ZIP")');
let zip; // Playwright keeps downloads under a generated name, so the file itself is read: a ZIP that names both pictures.
for (let i = 0; i < 40 && zip?.state !== 'complete'; i++) { await page.waitForTimeout(250); zip = await sw.evaluate(() => new Promise(r => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }, ([d]) => r(d)))); }
const zipText = zip?.state === 'complete' ? (await readFile(zip.filename)).toString('latin1') : '';
R.zip = [zipText.slice(0, 2), ...['Revenue dashboard', 'Checkout redesign'].map(n => zipText.includes(n))].join();
await page.keyboard.press('Escape');

// Delete, then Undo.
await page.click('[data-id=shot-b]', { button: 'right' }); await page.click('.menu .mi.danger'); await page.waitForTimeout(300);
R.deleted = (await visible()).length === 2 && !(await page.evaluate(() => DB.get('shot-b')));
await page.click('.toast .btn'); await page.waitForTimeout(500);
R.undone = (await visible()).length === 3 && !!(await page.evaluate(() => DB.get('shot-b')));

// List layout and sort by name, both remembered after a reload.
await page.click('#layout [data-layout=list]'); await page.click('#sort'); await page.click('.menu .mi:has-text("Name")'); await page.waitForTimeout(200);
if (shots) await page.screenshot({ path: `${shots}/library_list.png` });
await page.reload(); await page.waitForSelector('#grid .item'); await page.waitForTimeout(300);
R.remembered = await page.evaluate(() => document.querySelector('#grid').classList.contains('list') && !document.querySelector('.grp')
  && document.querySelector('#sort span').textContent === 'Name');
R.byName = (await visible()).join(',');
await page.click('#layout [data-layout=grid]'); await page.click('#sort'); await page.click('.menu .mi:has-text("Newest")');

// Default names: a real title loses its site suffix; a page with no title (Chrome reports its URL) is named after its site or file.
R.names = await sw.evaluate(() =>
  [['Revenue · Northwind', 'https://app.northwind.test/r'], ['127.0.0.1:8765/long.html?n=10', 'http://127.0.0.1:8765/long.html?n=10'],
    ['www.example.com/docs/intro', 'https://www.example.com/docs/intro'], ['', 'https://news.example.org/'], ['localhost:3000/release-notes', 'http://localhost:3000/release-notes']]
    .map(([t, u]) => pageName(t, u)).join('|'));

// Install hooks: an update to a newer release leaves `whatsNew`; reloading the same version doesn't.
R.whatsNewSet = await sw.evaluate(async () => {
  await chrome.storage.local.remove('whatsNew'); await installed({ reason: 'update', previousVersion: chrome.runtime.getManifest().version });
  const same = (await chrome.storage.local.get('whatsNew')).whatsNew;
  await installed({ reason: 'update', previousVersion: '0.9.0' });
  return !same && (await chrome.storage.local.get('whatsNew')).whatsNew === chrome.runtime.getManifest().version;
});

// Help: "What's new" clears the flag; the filter hides what doesn't match and highlights what does.
await page.goto(base + 'help.html#whats-new'); await page.waitForTimeout(500);
R.whatsNewCleared = await sw.evaluate(async () => !(await chrome.storage.local.get('whatsNew')).whatsNew);
R.release = await page.$eval('#whats-new h2', h => h.textContent);
await page.fill('#filter', 'captions'); await page.waitForTimeout(150);
R.helpFilter = await page.evaluate(() => [...document.querySelectorAll('main>section:not([hidden])')].map(s => s.id).join(',') + ' / ' + (CSS.highlights.get('find')?.size > 0));
await page.fill('#filter', 'qqqqq'); await page.waitForTimeout(150);
R.helpEmpty = await page.$eval('#none', n => !n.hidden);
if (shots) { await page.fill('#filter', ''); await page.screenshot({ path: `${shots}/help.png` }); }

// Welcome: the real shortcut and the accent picker.
await page.goto(base + 'welcome.html'); await page.waitForTimeout(500);
await page.click('#accents [aria-label=Mint]'); await page.waitForTimeout(200);
R.welcome = await page.evaluate(async () => (await chrome.storage.local.get('appearance')).appearance.accent === 168 && document.querySelector('#keys dd kbd') !== null);

await ctx.close();
const want = {
  all: 'Revenue dashboard,Sprint walkthrough,Checkout redesign', groups: 'Today,Yesterday', counts: 'all:3,shots:2,recordings:1,pinned:', sites: 'app.northwind.test,figma.test,linear.test',
  expiry: true, textSearch: 'Revenue dashboard / Invoice', transcriptSearch: 'Sprint walkthrough / 0:00', noMatch: 'No matches for “zzzz”',
  hashRecordings: 'Sprint walkthrough / Recordings', sidebarShots: 'Revenue dashboard,Checkout redesign / #shots', siteFilter: 'Checkout redesign / figma.test',
  pinnedEmpty: 'Nothing pinned', pinned: true, selectAll: '3 selected', cleared: true, selbar: 'Download ZIP,Pin,Delete', deleted: true, undone: true,
  remembered: true, byName: 'Checkout redesign,Revenue dashboard,Sprint walkthrough', whatsNewSet: true, whatsNewCleared: true, release: 'What’s new in Attention 2.0',
  helpFilter: 'whats-new,rec,editor / true', helpEmpty: true, welcome: true,
  names: 'Revenue|Long|example.com|news.example.org|Release notes',
};
const bad = Object.entries(want).filter(([k, v]) => R[k] !== v).map(([k, v]) => `${k}: wanted ${JSON.stringify(v)}, got ${JSON.stringify(R[k])}`);
if (R.zip !== 'PK,true,true') bad.push('zip: ' + R.zip);
console.log(JSON.stringify({ ...R, bad, errs }, null, 1));
process.exit(bad.length || errs.length ? 1 : 0);
