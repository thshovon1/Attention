// Recorder: camera background (MediaPipe loads only when chosen), live captions from a stubbed on-device SpeechRecognition,
// camera layouts switched while recording, and the composited recording keeping its frame rate with the effect on.
// Then the page flow on a real tab: countdown (skippable), the control pill, pause, the layout key, stop and the recording's name.
// Usage: node tests/rec.mjs <extension-dir>   (needs tests/server.py on :8765). Uses Chromium's fake camera and microphone.
import { chromium } from './pw.mjs';
const [, , ext] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, permissions: ['camera', 'microphone'],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1440,900', '--use-fake-device-for-media-stream',
    '--auto-select-tab-capture-source-by-title=Element'] }); // Chrome's own tab picker answers with the “Element” tab
// On-device speech recognition stand-in: says a numbered phrase every 0.6 s while started, and records how it was asked to run.
await ctx.addInitScript(() => {
  if (!location.protocol.startsWith('chrome-extension')) return;
  const log = globalThis.__sr = { starts: 0, local: true, track: true };
  class SR {
    static available = async o => o?.processLocally ? 'available' : 'unavailable';
    static install = async () => true;
    start(track) {
      log.starts++; log.local &&= this.processLocally === true; log.track &&= track instanceof MediaStreamTrack;
      const results = []; let n = 0;
      this.iv = setInterval(() => {
        const alt = { transcript: `phrase ${log.starts}.${++n}` }, res = Object.assign([alt], { isFinal: false });
        results.push(res); this.onresult?.({ resultIndex: results.length - 1, results });
        setTimeout(() => { res.isFinal = true; this.onresult?.({ resultIndex: results.length - 1, results }); }, 300);
      }, 600);
    }
    stop() { clearInterval(this.iv); setTimeout(() => this.onend?.(), 20); }
  }
  SR.prototype.processLocally = false;
  globalThis.SpeechRecognition = SR;
  // counts frames the recorder's compositor hands to the recording
  const rf = CanvasCaptureMediaStreamTrack.prototype.requestFrame;
  globalThis.__frames = 0; CanvasCaptureMediaStreamTrack.prototype.requestFrame = function () { globalThis.__frames++; return rf.call(this); };
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], base = `chrome-extension://${id}/`, page = ctx.pages()[0], errs = [], R = {};
page.on('pageerror', e => /recorder\.html/.test(page.url()) && errs.push(e.message));
page.on('console', m => m.type() !== 'log' && /recorder\.html/.test(page.url()) && errs.push(`${m.type()}: ${m.text()}`)); // the editor it opens at the end is tested elsewhere
const wait = ms => page.waitForTimeout(ms);
const until = async (fn, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t; await wait(100)) if (await page.evaluate(fn)) return true; return false; };
const fx = () => { const t = document.querySelector('#cv').srcObject?.getVideoTracks()[0]; return !!t && !t.getSettings().deviceId; }; // the effect's own track, not the camera's

/* ---------- setup on the recorder page ---------- */
await page.goto(base + 'recorder.html'); await wait(900);
R.captionsOffered = await page.isVisible('#capRow');
await page.click('#micSec .toggle'); R.micOn = await until(() => document.querySelector('#micSec').classList.contains('on') && !!document.querySelector('#micDev').options.length);
await page.click('#camSec .toggle'); R.camOn = await until(() => document.querySelector('#camSec').classList.contains('on') && document.querySelector('#ct').videoWidth > 0);
R.plainBefore = !(await page.evaluate(fx));
await page.click('#layout [data-v=side]');
await page.click('#bg [data-v=blur]');
R.effectOn = await until(fx);
R.fxInfo = await page.evaluate(() => { const t = document.querySelector('#cv').srcObject?.getVideoTracks()[0];
  return { kind: t?.constructor.name, label: t?.label, settings: t?.getSettings(), msg: document.querySelector('#camMsg').textContent, bg: document.querySelector('#bg [aria-pressed=true]')?.dataset.v }; });
R.effectReady = R.effectOn && await until(() => document.querySelector('.thumb .spin').hidden && document.querySelector('#camMsg').hidden, 20000); // MediaPipe loaded and running

/* ---------- engine: camera with blur, captions, layouts, pause ---------- */
Object.assign(R, await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), g = c.getContext('2d'); let f = 0;
  const iv = setInterval(() => { g.fillStyle = `hsl(${f++ * 7},50%,45%)`; g.fillRect(0, 0, 1280, 720); }, 16);
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true }), cam = document.querySelector('#cv').srcObject;
  let fin; const done = new Promise(r => fin = r), sleep = ms => new Promise(r => setTimeout(r, ms));
  await Engine.start({ video: c.captureStream(60).getVideoTracks()[0], mic, cam, camera: { layout: 'side', bg: 'blur' }, captions: true, quality: 'balanced', fps: 30,
    name: 'Recorder test', mode: 'tab', onDone: fin });
  const f0 = globalThis.__frames, t0 = performance.now();
  await sleep(1500); Engine.setLayout('bubble'); await sleep(1500);
  const rate = (globalThis.__frames - f0) / ((performance.now() - t0) / 1000);
  Engine.toggle(); await sleep(1000); const paused = Engine.state; Engine.toggle();
  await sleep(1200); Engine.setLayout('full'); await sleep(600);
  Engine.stop(); const rid = await done; clearInterval(iv); mic.getTracks().forEach(t => t.stop());
  const db = await new Promise(r => { const q = indexedDB.open('snapreel', 3); q.onsuccess = () => r(q.result); });
  const rec = await new Promise(r => { const q = db.transaction('recordings').objectStore('recordings').get(rid); q.onsuccess = () => r(q.result); });
  return { fps: Math.round(rate * 10) / 10, paused, camera: rec.camera, duration: rec.duration, transcript: rec.transcript || [],
    layouts: rec.events.filter(e => e.k === 'layout').map(e => e.layout), sr: globalThis.__sr };
}));
const tx = R.transcript;
R.framesKept = R.fps >= 27; // 30 fps asked; the segmenter runs beside the recording, never in its way
R.cameraStored = R.camera?.layout === 'side' && R.camera?.bg === 'blur';
R.layoutsLogged = R.layouts.join() === 'bubble,full';
R.captioned = tx.length >= 4 && R.sr.local && R.sr.track && tx.every((p, i) => p.t1 > p.t0 && p.t1 <= R.duration + .6 && (!i || p.t0 >= tx[i - 1].t0)) && /^phrase/.test(tx[0].text);
R.pauseResumes = R.paused === 'paused' && R.sr.starts >= 2; // recognition stops while paused and starts again after

/* ---------- the page flow on a real tab ---------- */
const site = await ctx.newPage(); await site.goto('http://127.0.0.1:8765/element.html'); await site.waitForTimeout(300); // titled “Element”
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1:8765/*' }))[0].id);
await page.bringToFront(); await page.goto('about:blank'); await page.goto(base + `recorder.html#tab=${tabId}`); await wait(1500);
R.tabLive = await until(() => document.querySelector('#frame').classList.contains('live'), 4000);
if (!R.tabLive) { // Chrome hands a tab to an extension page directly only after the extension was invoked on it; otherwise its picker is used
  R.tabNote = await page.textContent('#note h3'); await page.click('#note .btn');
  R.tabLive = await until(() => document.querySelector('#frame').classList.contains('live'), 6000);
}
if (R.tabLive) {
  await page.click('#rec'); R.countdown = await page.isVisible('#count');
  await page.keyboard.press('Space'); // starts now
  R.recording = await until(() => document.querySelector('#frame').classList.contains('rec') && !document.querySelector('#pill').hidden, 6000);
  await page.bringToFront(); await wait(800);
  await page.click('#pz'); R.pausedUi = await until(() => document.querySelector('#frame').classList.contains('paused'), 2000);
  await page.click('#pz'); await wait(400);
  const before = await page.getAttribute('#play [aria-pressed=true]', 'data-v');
  await page.keyboard.press('Alt+Shift+L'); await wait(300);
  R.layoutKey = before !== await page.getAttribute('#play [aria-pressed=true]', 'data-v');
  await page.click('#st');
  R.toEditor = await page.waitForURL(/editor\.html#/, { timeout: 15000 }).then(() => true, () => false);
  if (R.toEditor) {
    R.name = await page.evaluate(async rid => {
      const db = await new Promise(r => { const q = indexedDB.open('snapreel', 3); q.onsuccess = () => r(q.result); });
      return new Promise(r => { const q = db.transaction('recordings').objectStore('recordings').get(rid); q.onsuccess = () => r(q.result?.name); });
    }, page.url().split('#')[1]);
    R.named = R.name === 'Element';
  }
}
await ctx.close();
const need = ['captionsOffered', 'micOn', 'camOn', 'plainBefore', 'effectReady', 'effectOn', 'framesKept', 'cameraStored', 'layoutsLogged', 'captioned', 'pauseResumes',
  ...R.tabLive ? ['countdown', 'recording', 'pausedUi', 'layoutKey', 'toEditor', 'named'] : []];
const failed = need.filter(k => !R[k]), ok = !failed.length && !errs.length;
console.log(JSON.stringify({ ...R, transcript: tx.slice(0, 2), errs, failed, ok }, null, 1)); console.log('effect', JSON.stringify(R.fxInfo)); process.exit(ok ? 0 : 1);
