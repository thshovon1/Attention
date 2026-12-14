// Screenshots every extension page and the main states, in dark and light, for design review (not a pass/fail test).
// Usage: node tests/shots.mjs <extension-dir> <out-dir>   (needs tests/server.py on :8765). PAGES=popup,studio limits the set.
import { chromium } from './pw.mjs';
import fs from 'fs';
const [, , ext, out = '/tmp/shots'] = process.argv; fs.mkdirSync(out, { recursive: true });
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1440,900', '--force-device-scale-factor=1',
    '--use-fake-device-for-media-stream', '--auto-select-tab-capture-source-by-title=Element'],
  permissions: ['clipboard-read', 'clipboard-write', 'camera', 'microphone'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], base = `chrome-extension://${id}/`, log = [];
const page = ctx.pages()[0] || await ctx.newPage();
page.on('console', m => { if (m.type() === 'error') log.push(`${page.url().split('/').pop()}: ${m.text()}`); });
page.on('pageerror', e => log.push(`[pageerror] ${page.url().split('/').pop()}: ${e.message}`));
const wait = ms => page.waitForTimeout(ms);
const files = fs.readdirSync(ext);

// Content: three screenshots of test pages and one short recording, so the library, Studio and the editor have something to show.
for (const p of ['long.html?n=10', 'element.html', 'responsive.html']) {
  await page.goto(`http://127.0.0.1:8765/${p}`); await wait(400); await sw.evaluate(() => go('visible')); await wait(2200);
}
await page.goto(base + 'help.html');
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), g = c.getContext('2d'), st = c.captureStream(30);
  const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const t = setInterval(() => {
    g.fillStyle = '#0f1115'; g.fillRect(0, 0, 1280, 720); g.fillStyle = '#1b1f27'; g.fillRect(80, 80, 1120, 560);
    g.fillStyle = '#5fb0f0'; g.fillRect(120 + f * 6, 140, 260, 160); g.fillStyle = '#e8eaee'; g.font = '600 44px sans-serif'; g.fillText('Quarterly review', 120, 420); f++;
  }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 2500)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' });
  const db = await new Promise((res, rej) => { const r = indexedDB.open('snapreel', 3); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res, rej) => {
    const tx = db.transaction('recordings', 'readwrite');
    tx.objectStore('recordings').put({ id: 'shotrec', name: 'Quarterly review walkthrough', blob, mime: 'video/webm', duration: 2.5, size: blob.size, created: Date.now(),
      w: 1280, h: 720, events: [], cssW: 1280, fps: 30, mode: 'tab' });
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
});
const shot = await sw.evaluate(async () => (await DB.all()).sort((a, b) => b.created - a.created)[0]?.id);

const has = f => files.includes(f);
const views = [
  ['popup', 'popup.html', 360, 600],
  ['library', 'library.html', 1440, 900], ['library-recordings', 'library.html#recordings', 1440, 900],
  ['studio', `studio.html#${shot}`, 1440, 900], ['editor', 'editor.html#shotrec', 1440, 900], ['recorder', 'recorder.html', 1440, 900],
  ['options', 'options.html', 1440, 900], ['help', 'help.html', 1440, 900], ['welcome', 'welcome.html', 1440, 900],
].filter(([, url]) => has(url.split('#')[0]));
// Font check: the bundled Inter must be the face the pages use.
await page.goto(base + 'popup.html'); await wait(800);
log.push('fonts: ' + JSON.stringify(await page.evaluate(async () => { let loaded; try { loaded = (await document.fonts.load('600 13px Inter')).length; } catch (e) { loaded = e.message; }
  return { loaded, faces: [...document.fonts].map(f => `${f.family} ${f.status}`), check: document.fonts.check('13px Inter'), body: getComputedStyle(document.body).fontFamily, bodyFont: getComputedStyle(document.body).font, rootVar: getComputedStyle(document.documentElement).getPropertyValue('--font'), bodyVar: getComputedStyle(document.body).getPropertyValue('--font'), tile: document.querySelector('.tile b') && getComputedStyle(document.querySelector('.tile b')).fontFamily, sheets: [...document.styleSheets].map(x => x.href?.split('/').pop() + ':' + (() => { try { return x.cssRules.length; } catch (e) { return e.name; } })()), ua: navigator.userAgent }; })));
const only = process.env.PAGES?.split(',');
for (const theme of ['dark', 'light']) {
  await sw.evaluate(u => chrome.storage.local.set({ appearance: u }), { theme });
  for (const [name, url, w, h] of views) {
    if (only && !only.includes(name.split('-')[0])) continue;
    try {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(base + url); await wait(name === 'editor' ? 2500 : 1200);
      await page.screenshot({ path: `${out}/${name}_${theme}.png` });
      if (name === 'popup' || name === 'studio') { // the command palette over a page
        await page.keyboard.press('Control+K'); await wait(500);
        await page.screenshot({ path: `${out}/${name}-palette_${theme}.png` }); await page.keyboard.press('Escape');
      }
      if (name === 'studio') { // Studio's panels, with a look and a few marks (nothing here is saved)
        await page.evaluate(() => {
          const w = S.cur.w, h = S.cur.h, red = '#ff453a';
          S.cur.settings = LOOK.preset('wall');
          S.cur.annotations = [{ id: 's1', t: 'rect', x1: w * .06, y1: h * .2, x2: w * .4, y2: h * .38, color: red, w: 4 }, { id: 's2', t: 'arrow', x1: w * .72, y1: h * .72, x2: w * .5, y2: h * .45, color: red, w: 4 },
            { id: 's3', t: 'step', x1: w * .06, y1: h * .2, x2: w * .06, y2: h * .2, n: 1, size: 26, color: red }, { id: 's4', t: 'callout', x1: w * .55, y1: h * .08, x2: w * .55, y2: h * .08, tx: w * .45, ty: h * .2, text: 'New layout', size: 22, color: '#0a84ff', font: 'sans' }];
          globalThis.buildPanel?.(); draw();
        });
        await wait(900); await page.screenshot({ path: `${out}/studio-style_${theme}.png` });
        await page.evaluate(() => selectMark(S.cur.annotations[0])); await wait(600); await page.screenshot({ path: `${out}/studio-annotate_${theme}.png` });
        for (const tab of ['layers', 'colors', 'text', 'crop']) { await page.evaluate(t => showTab(t), tab); await wait(700); await page.screenshot({ path: `${out}/studio-${tab}_${theme}.png` }); }
        await page.evaluate(() => { S.cur = null; return select(null); }); await wait(500); await page.screenshot({ path: `${out}/studio-empty_${theme}.png` });
      }
    } catch (e) { log.push(`${name}: ${e.message.split('\n')[0]}`); }
  }
  // the recorder with the camera on: ready, the countdown, and recording a tab (picked through Chrome's tab picker)
  if (!only || only.includes('recorder')) {
    try {
      const site = await ctx.newPage(); await site.goto('http://127.0.0.1:8765/element.html'); await page.bringToFront();
      await sw.evaluate(async () => chrome.storage.local.set({ rs: { ...(await chrome.storage.local.get('rs')).rs, mic: true, cam: true } }));
      await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(base + 'recorder.html'); await wait(1500);
      if (!(await page.$('#frame.live'))) { await page.click('#note .btn'); await page.waitForSelector('#frame.live', { timeout: 6000 }); }
      await wait(800); await page.screenshot({ path: `${out}/recorder-ready_${theme}.png` });
      await page.click('#rec'); await wait(1300); await page.screenshot({ path: `${out}/recorder-countdown_${theme}.png` });
      await page.keyboard.press('Space'); await page.waitForSelector('#pill:not([hidden])'); await page.bringToFront(); await wait(1800);
      await page.screenshot({ path: `${out}/recorder-live_${theme}.png` });
      await page.click('#st'); await page.waitForURL(/editor\.html/, { timeout: 15000 }); await site.close();
    } catch (e) { log.push(`recorder states: ${e.message.split('\n')[0]}`); }
  }
  // the Library as a list, with two items selected
  if (!only || only.includes('library')) {
    try {
      await page.goto(base + 'library.html'); await wait(600);
      await page.evaluate(() => localStorage.setItem('attn-library', JSON.stringify({ layout: 'list' }))); await page.reload(); await wait(800);
      for (const c of (await page.$$('#grid .ck')).slice(0, 2)) await c.click();
      await wait(300); await page.screenshot({ path: `${out}/library-list_${theme}.png` });
      await page.evaluate(() => localStorage.removeItem('attn-library'));
    } catch (e) { log.push(`library-list: ${e.message.split('\n')[0]}`); }
  }
  // the capture card on a web page
  if (!only || only.includes('card')) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('http://127.0.0.1:8765/long.html?n=10'); await wait(400); await sw.evaluate(() => go('visible')); await wait(1600);
    await page.screenshot({ path: `${out}/card_${theme}.png` });
  }
}
fs.writeFileSync(`${out}/console.txt`, log.join('\n') || 'no console errors');
console.log(`${fs.readdirSync(out).length} files in ${out}; ${log.length} console errors`);
await ctx.close();
