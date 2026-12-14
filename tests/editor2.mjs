// Video editor: chapters from page changes, removing pauses, and the interactive HTML page.
// Usage: node tests/editor2.mjs <extension-dir> [shots-dir]
import { chromium } from './pw.mjs';
import fs from 'fs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900', '--autoplay-policy=no-user-gesture-required'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => errs.push(e.message));

// A 7 s recording with sound: tone 0–1.5, quiet 1.5–3.5, tone 3.5–5, quiet 5–6.2, tone 6.2–7. Pages: Home at 0, Pricing at 3,
// a redirect to "Pricing — Plans" at 3.4. Clicks at 1 s and 4 s.
await page.goto(`chrome-extension://${id}/recordings.html`);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'), vs = c.captureStream(30);
  const ac = new AudioContext(), dest = ac.createMediaStreamDestination(), osc = ac.createOscillator(), gain = ac.createGain(); osc.frequency.value = 330; osc.connect(gain).connect(dest); gain.gain.value = 0; osc.start();
  const st = new MediaStream([vs.getVideoTracks()[0], dest.stream.getAudioTracks()[0]]);
  const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8,opus' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const iv = setInterval(() => { g.fillStyle = `hsl(${f * 4},60%,50%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText((f / 30).toFixed(1) + ' s', 40, 80); f++; }, 33);
  const t0 = ac.currentTime + .05; for (const [a, b] of [[0, 1.5], [3.5, 5], [6.2, 7]]) { gain.gain.setValueAtTime(.5, t0 + a); gain.gain.setValueAtTime(0, t0 + b); }
  await new Promise(r => setTimeout(r, 50)); rec.start(200); await new Promise(r => setTimeout(r, 7100)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(iv); ac.close();
  const blob = new Blob(parts, { type: 'video/webm' });
  const events = [{ k: 'nav', t: 0, url: 'https://example.com/', title: 'Home' }, { k: 'pick', t: 1, x: .3, y: .4, l: 'Sign in' }, { k: 'click', t: 1, x: .3, y: .4, l: 'Sign in' },
    { k: 'nav', t: 3, url: 'https://example.com/pricing', title: 'Pricing' }, { k: 'nav', t: 3.4, url: 'https://example.com/pricing/plans', title: 'Pricing — Plans' },
    { k: 'pick', t: 4, x: .6, y: .5, l: 'Plans' }, { k: 'click', t: 4, x: .6, y: .5, l: 'Plans' }];
  await REC.put({ id: 'ed2', name: 'Editor test', blob, mime: 'video/webm', duration: 7, size: blob.size, created: Date.now(), w: 640, h: 360, events, cssW: 640, fps: 30, mode: 'tab' });
});
await page.goto(`chrome-extension://${id}/editor.html#ed2`); await page.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 });
await page.evaluate(() => { const S = ATTN.S; S.texts = [{ text: 'Caption', t0: 4, t1: 5, x: .5, y: .85, size: 5, color: '#ffffff', bg: true }]; ATTN.commit(); ATTN.renderAll(); });

// chapters
const ch = await page.evaluate(() => ATTN.chapters().map(c => [c.t, c.title]));
R.chapters = ch; R.redirectMerged = ch.length === 2 && ch[0][0] === 0 && ch[0][1] === 'Home' && Math.abs(ch[1][0] - 3) < .1 && ch[1][1] === 'Pricing — Plans';
R.rulerFlags = await page.evaluate(() => document.querySelectorAll('#ruler .chap').length) === 2;

// pauses
const before = await page.evaluate(() => ({ T: ATTN.total(), hi: ATTN.S.hi }));
await page.evaluate(() => ATTN.removePauses());
await page.waitForFunction(() => ATTN.lastPauses || /no sound|No pauses/.test(document.querySelector('#bar .t')?.textContent || ''), null, { timeout: 30000 });
const after = await page.evaluate(() => ({ T: ATTN.total(), p: ATTN.lastPauses, text: ATTN.S.texts[0] && [ATTN.S.texts[0].t0, ATTN.S.texts[0].t1], segs: ATTN.S.segs.map(g => [+g.s.toFixed(2), +g.e.toFixed(2)]), ch: ATTN.chapters().map(c => +c.t.toFixed(2)) }));
R.pauses = after;
R.twoPausesRemoved = after.p?.count === 2 && Math.abs(after.p.removed - 2.4) < .35 && Math.abs(after.T - (before.T - after.p.removed)) < .05;
R.textShifted = after.text && Math.abs(after.text[0] - (4 - (2 - .4))) < .35 && Math.abs((after.text[1] - after.text[0]) - 1) < .05;
R.chapterKept = after.ch.length === 2;
if (shots) await page.screenshot({ path: `${shots}/editor_pauses.png` });
await page.keyboard.press('Control+z'); await page.waitForTimeout(200);
R.undo = await page.evaluate(b => Math.abs(ATTN.total() - b) < .01, before.T);
await page.keyboard.press('Control+y'); await page.waitForTimeout(200);

// interactive page
R.editorSteps = await page.evaluate(() => ATTN.steps().filter(s => !s.off).map(s => ({ t: ATTN.tlOf(s.t), text: s.text })).filter(s => s.t != null));
await page.selectOption('#fmt', 'html'); await page.click('#exp');
await page.waitForFunction(() => /^Ready|failed/i.test(document.querySelector('#bar .t')?.textContent || ''), null, { timeout: 180000, polling: 300 });
R.exportText = await page.$eval('#bar .t', e => e.textContent);
const html = await page.evaluate(async () => await ATTN.lastExport.blob.text());
R.htmlMB = +(html.length / 1048576).toFixed(2);
const out = '/tmp/attn-interactive.html'; fs.writeFileSync(out, html);
const p2 = await ctx.newPage(); p2.on('pageerror', e => errs.push('page: ' + e.message));
await p2.goto('file://' + out + '#t=1.5'); await p2.waitForFunction(() => document.querySelector('video').readyState >= 1, null, { timeout: 20000 }); await p2.waitForTimeout(500);
const info = await p2.evaluate(() => ({ dur: document.querySelector('video').duration, at: document.querySelector('video').currentTime, ch: document.querySelectorAll('.ch').length, steps: document.querySelectorAll('.st .row').length, title: document.querySelector('h1').textContent }));
R.page = info;
R.pageOk = Math.abs(info.dur - after.T) < .3 && info.ch === 2 && info.steps === R.editorSteps.length && Math.abs(info.at - 1.5) < .2;
await p2.click('.st .row >> nth=1'); await p2.waitForTimeout(400);
R.stepSeeks = await p2.evaluate(() => { const v = document.querySelector('video'); v.pause(); return { t: v.currentTime, on: document.querySelector('.st .row.on')?.textContent }; });
R.stepClickOk = R.stepSeeks.on?.includes(R.editorSteps[1].text) && Math.abs(R.stepSeeks.t - R.editorSteps[1].t) < .5;
await p2.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; }); await p2.waitForTimeout(300);
await p2.keyboard.press('ArrowRight'); await p2.waitForTimeout(400);
R.arrowNext = await p2.evaluate(first => { const v = document.querySelector('video'); v.pause(); return document.querySelector('.st .row.on')?.textContent.includes(first) && v.currentTime > .1; }, R.editorSteps[0].text);
if (shots) await p2.screenshot({ path: `${shots}/interactive.png` });
await ctx.close();
const ok = R.redirectMerged && R.rulerFlags && R.twoPausesRemoved && R.textShifted && R.chapterKept && R.undo && R.pageOk && R.stepClickOk && R.arrowNext && !errs.length;
console.log(JSON.stringify({ ...R, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
