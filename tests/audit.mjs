// Workflow audit: card buttons, all-tabs, privacy, Studio copy/download, video export, GIF, migration of old settings.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'fs';
const ext = process.argv[2], dl = '/tmp/attn-dl'; fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl);
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, acceptDownloads: true, downloadsPath: dl,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,800'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host, R = {}, errs = [];
ctx.on('page', p => { p.on('pageerror', e => errs.push(`[pageerror] ${p.url()}: ${e.message}`)); });
const page = ctx.pages()[0]; page.on('pageerror', e => errs.push(`[pageerror] ${page.url()}: ${e.message}`));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await page.waitForTimeout(200); } return null; };
// downloads land in the browser's download dir; ask chrome.downloads for results
const downloads = () => sw.evaluate(() => new Promise(r => chrome.downloads.search({}, x => r(x.map(d => ({ f: d.filename.split('/').pop(), s: d.state, b: d.fileSize }))))));

// 1. migration of a 0.5 profile: remembered look, Drive config, "open Studio after capture"
await sw.evaluate(async () => { await chrome.storage.local.set({ look: { pad: [64, 64, 64, 64] }, drv: { clientId: 'x', connected: true }, tok: { t: 'y' }, up_abc: { s: 'done' }, shot: { after: 'studio', copy: false } }); await migrate(); });
R.migration = await sw.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter(k => /^(look|drv|tok|up_|shot)/.test(k)));

// 2. card: capture, Download and Pin and Open in Editor
await page.goto('http://127.0.0.1:8765/long.html?n=6'); await page.bringToFront(); await page.waitForTimeout(300);
await sw.evaluate(() => go('visible'));
const card = await until(() => page.evaluate(() => !!document.querySelector('[data-attn-card]')));
R.cardShown = !!card;
// the card is in a closed shadow root: click by coordinates (buttons row at the bottom-right)
const box = await page.locator('[data-attn-card]').boundingBox();
const btn = async label => { const pos = { 'Open in Editor': 0.30, Download: 0.70, Pin: 0.92 }[label]; await page.mouse.click(box.x + box.width * pos, box.y + box.height - 22); };
await btn('Download'); await page.waitForTimeout(1500);
R.cardDownload = (await downloads()).filter(d => d.s === 'complete').map(d => d.f);
await btn('Pin'); await page.waitForTimeout(500);
R.cardPin = await sw.evaluate(async () => (await DB.all()).some(f => f.pinned));
const studioP = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
await btn('Open in Editor'); const studio = await studioP;
R.openInEditor = studio ? (await studio.waitForLoadState(), studio.url().includes('studio.html')) : false;
R.cardClosedAfterEdit = !(await page.evaluate(() => !!document.querySelector('[data-attn-card]')));
R.lastShotCopied = (await sw.evaluate(() => chrome.storage.session.get('lastShot'))).lastShot?.copied;

// 3. Studio: copy and download the styled picture
if (studio) {
  await studio.bringToFront();
  await studio.getByRole('button', { name: 'Clean' }).click(); await studio.waitForTimeout(300);
  await studio.click('#copy'); await studio.waitForTimeout(800);
  R.studioToast = await studio.evaluate(() => document.querySelector('#toast').textContent);
  R.studioClipboard = await studio.evaluate(async () => { const [it] = await navigator.clipboard.read(); const b = await createImageBitmap(await it.getType('image/png')); return [b.width, b.height]; });
  await studio.click('#dl'); await studio.waitForTimeout(1500);
  R.studioDownloads = (await downloads()).filter(d => d.s === 'complete').length;
  await studio.close();
}
// 4. All tabs: three tabs, the card on the starting tab, the starting tab's shot on the clipboard
const p2 = await ctx.newPage(); await p2.goto('http://127.0.0.1:8765/sticky.html'); const p3 = await ctx.newPage(); await p3.goto('http://127.0.0.1:8765/images.html');
await page.bringToFront(); await page.waitForTimeout(300);
const before = await sw.evaluate(async () => (await DB.all()).length);
await sw.evaluate(() => go('tabs'));
R.tabsCaptured = await until(async () => { const n = await sw.evaluate(async () => (await DB.all()).length); return n - before >= 3 ? n - before : 0; }, 20000);
await page.waitForTimeout(1500);
R.tabsCard = await page.evaluate(() => !!document.querySelector('[data-attn-card]'));
// 5. privacy: an email address on the page is covered in the capture
await page.goto('data:text/html,<body style="margin:0;font:40px sans-serif;background:#fff"><p id=e style="margin:40px">someone@example.com</p></body>');
await page.waitForTimeout(200);
await sw.evaluate(() => chrome.storage.local.set({ privacy: true }));
const n0 = await sw.evaluate(async () => (await DB.all()).length);
await sw.evaluate(() => go('visible'));
await until(async () => (await sw.evaluate(async () => (await DB.all()).length)) > n0);
await sw.evaluate(() => chrome.storage.local.set({ privacy: false }));
R.privacyLeftovers = await page.evaluate(() => document.querySelectorAll('[data-attn]:not([data-attn-card])').length);
// (data: URLs are not capturable by extensions; that path must fail cleanly without a card)
R.dataUrlHandled = await page.evaluate(() => !document.querySelector('[data-attn-prog]'));

// 6. video: export WebM from the editor and make a GIF on Recordings
await page.goto(`chrome-extension://${id}/recordings.html`);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'), st = c.captureStream(30);
  const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const t = setInterval(() => { g.fillStyle = `hsl(${f * 6},70%,50%)`; g.fillRect(0, 0, 640, 360); f++; }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 1500)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' });
  await REC.put({ id: 'testrec', name: 'Test recording', blob, mime: 'video/webm', duration: 1.5, size: blob.size, created: Date.now(), w: 640, h: 360, events: [], cssW: 640, fps: 30, mode: 'tab' });
});
await page.reload(); await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Make GIF' }).click();
R.gif = await until(() => page.evaluate(() => /GIF ready|GIF failed/.exec(document.querySelector('.st').textContent)?.[0]), 60000);
await page.goto(`chrome-extension://${id}/editor.html#testrec`); await page.waitForTimeout(2500);
const sel = await page.$('header select'); if (sel) await sel.selectOption({ index: 1 }).catch(() => { });
R.exportFormat = await page.evaluate(() => document.querySelector('header select')?.value);
await page.getByRole('button', { name: 'Export', exact: true }).click();
R.videoExport = await until(() => page.evaluate(() => { const t = document.querySelector('#bar .t'); return t && /^Ready|failed|isn’t/i.test(t.textContent) ? t.textContent : null; }), 90000);
console.log(JSON.stringify({ ...R, errs }, null, 1));
await ctx.close();
