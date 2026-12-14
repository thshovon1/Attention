// Video editor: captions from (stubbed) on-device speech recognition — generating, editing, burning in, cutting a phrase, SRT and
// VTT — every export preset with its file checked, cancelling an export, the transport keys, the vertical preview, and the
// designed empty states. Usage: node tests/editor3.mjs <extension-dir> [shots-dir]
import { chromium } from './pw.mjs';
import { recStore } from './vrec.mjs';
const [, , ext, shots] = process.argv;
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,900', '--autoplay-policy=no-user-gesture-required'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], page = ctx.pages()[0], errs = [], R = {};
const watch = p => { p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); };
watch(page);

// Chrome's SpeechRecognition, replaced before any page script runs: on-device recognition is 'available' (or what localStorage
// 'srStub' says), and it "hears" two phrases at fixed moments after the first start, as interim then final results.
await ctx.addInitScript(() => {
  if (location.protocol !== 'chrome-extension:') return;
  const PHRASES = [[.5, 'Hello and welcome'], [2.2, 'This is the second phrase']];
  class SR {
    static available(o) { return Promise.resolve(o?.processLocally ? localStorage.getItem('srStub') || 'available' : 'unavailable'); }
    static install() { return Promise.resolve(true); }
    start(track) {
      if (!(track instanceof MediaStreamTrack) || track.kind !== 'audio') throw new Error('start() needs an audio track');
      if (!this.processLocally) throw new Error('recognition must be on-device');
      globalThis.__sr0 ??= performance.now(); const results = [];
      this.timer = setInterval(() => {
        const t = (performance.now() - globalThis.__sr0) / 1000;
        PHRASES.forEach(([at, text], k) => {
          const stage = t >= at + .8 ? 2 : t >= at ? 1 : 0;
          if (!stage || results[k]?.isFinal || (results[k] && stage === 1)) return;
          results[k] = { isFinal: stage === 2, length: 1, 0: { transcript: text } };
          this.onresult?.({ resultIndex: k, results });
        });
      }, 50);
    }
    stop() { clearInterval(this.timer); setTimeout(() => this.onend?.(), 20); }
  }
  SR.prototype.processLocally = false;
  globalThis.SpeechRecognition = SR;
});
await ctx.addInitScript(recStore);

// a 4 s recording with a steady tone, two pages and two clicks
await page.goto(`chrome-extension://${id}/help.html`);
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'), vs = c.captureStream(30);
  const ac = new AudioContext(), dest = ac.createMediaStreamDestination(), osc = ac.createOscillator(), gain = ac.createGain(); osc.frequency.value = 330; gain.gain.value = .3; osc.connect(gain).connect(dest); osc.start();
  const rec = new MediaRecorder(new MediaStream([vs.getVideoTracks()[0], dest.stream.getAudioTracks()[0]]), { mimeType: 'video/webm;codecs=vp8,opus' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const iv = setInterval(() => { g.fillStyle = `hsl(${f * 5},60%,50%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText((f++ / 30).toFixed(1) + ' s', 40, 80); }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 4100)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(iv); ac.close();
  const blob = new Blob(parts, { type: 'video/webm' });
  const events = [{ k: 'nav', t: 0, url: 'https://example.com/', title: 'Home' }, { k: 'click', t: 1, x: .3, y: .4, l: 'Sign in' },
    { k: 'nav', t: 2, url: 'https://example.com/account', title: 'Account' }, { k: 'click', t: 3, x: .6, y: .5, l: 'Save' }];
  for (const id of ['e3', 'e3b']) await REC.put({ id, name: 'Captions test', blob, mime: 'video/webm', duration: 4, size: blob.size, created: Date.now(), w: 640, h: 360, events, cssW: 640, fps: 30, mode: 'tab' });
});
await page.goto(`chrome-extension://${id}/editor.html#e3`); await page.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 });

/* ---------- captions ---------- */
await page.click('#rail [aria-label=Captions]');
await page.getByRole('button', { name: 'Generate captions' }).click();
await page.waitForFunction(() => ATTN.S.tr.length === 2 && !ATTN.S.busy, null, { timeout: 30000 });
R.tr = await page.evaluate(() => ATTN.S.tr.map(p => [+p.t0.toFixed(2), +p.t1.toFixed(2), p.text]));
R.timed = R.tr[0][0] <= .6 && R.tr[0][1] > R.tr[0][0] && R.tr[1][0] > 1.2 && R.tr[1][0] < 2.6 && R.tr[1][1] <= 4.2 && R.tr[1][2] === 'This is the second phrase';
R.listed = await page.$$eval('.ph', l => l.length) === 2;
if (shots) await page.screenshot({ path: `${shots}/editor_captions.png` });
// edit the first phrase
const hi0 = await page.evaluate(() => ATTN.S.hi);
await page.fill('.ph >> nth=0 >> textarea', 'Hello, edited'); await page.keyboard.press('Tab');
R.edited = await page.evaluate(h => ATTN.S.tr[0].text === 'Hello, edited' && ATTN.S.hi > h, hi0);
// burn in: the caption is drawn on the picture and is part of the frame key
await page.click('.inspector .row:has-text("Burn into video")');
R.burn = await page.evaluate(() => {
  const { S, drawFrame, frameKey, tlOf } = ATTN, t = tlOf((S.tr[0].t0 + S.tr[0].t1) / 2), px = () => { const c = document.createElement('canvas'); drawFrame(c, t, 640, false, 2, null, null, 'o'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
  const on = px(), kOn = frameKey(t, 1); S.cap.burn = false; const off = px(), kOff = frameKey(t, 1); S.cap.burn = true;
  let d = 0; for (let i = 0; i < on.length; i++) d += Math.abs(on[i] - off[i]);
  return { burned: S.cap.burn, differs: d > 1000, keyed: kOn !== kOff };
});
// subtitle files
const sub = async kind => page.evaluate(async k => { await ATTN.runExport('captions', { sub: k }); return ATTN.lastExport.blob.text(); }, kind);
const srt = await sub('srt'), vtt = await sub('vtt');
R.srt = /^1\n00:00:00,\d{3} --> 00:00:0\d,\d{3}\nHello, edited\n\n2\n00:00:0\d,\d{3} --> /.test(srt);
R.vtt = /^WEBVTT\n\n00:00:00\.\d{3} --> 00:00:0\d\.\d{3}\nHello, edited\n/.test(vtt);
// cutting a phrase cuts its stretch from the video; undo brings it back
const T0 = await page.evaluate(() => ATTN.total());
await page.click('.ph >> nth=1 >> button[aria-label="Cut this phrase from the video"]');
const cut = await page.evaluate(() => ({ T: ATTN.total(), len: ATTN.S.tr[1].t1 - ATTN.S.tr[1].t0, listed: ATTN.capList().length }));
R.cut = Math.abs(T0 - cut.T - cut.len) < .1 && cut.listed === 1;
await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Control+z'); await page.waitForTimeout(200);
R.undoCut = await page.evaluate(T => Math.abs(ATTN.total() - T) < .01 && ATTN.capList().length === 2, T0);

/* ---------- transport keys ---------- */
await page.evaluate(() => ATTN.seekTl(1));
await page.keyboard.press('.'); await page.waitForTimeout(100);
R.frameStep = await page.evaluate(() => Math.abs(ATTN.S.t - (1 + 1 / ATTN.S.fps)) < 1e-3);
await page.keyboard.press('l'); await page.waitForTimeout(150); await page.keyboard.press('l'); await page.waitForTimeout(150);
const shuttle = await page.evaluate(() => [ATTN.S.playing, ATTN.S.shuttle]);
await page.keyboard.press('k'); await page.waitForTimeout(100);
R.shuttle = shuttle[0] && shuttle[1] === 2 && await page.evaluate(() => !ATTN.S.playing);

/* ---------- every export preset ---------- */
const probe = kind => page.evaluate(async k => {
  const e = ATTN.lastExport, b = e.blob, head = new Uint8Array(await b.slice(0, 32).arrayBuffer()), out = { kind: e.kind, size: b.size, type: b.type };
  if (k === 'video') {
    const M = await ATTN.loadMB(), t = await new M.Input({ formats: [M.MP4, M.WEBM], source: new M.BlobSource(b) }).getPrimaryVideoTrack();
    Object.assign(out, { w: t.displayWidth, h: t.displayHeight, dur: +(await t.computeDuration()).toFixed(2) });
  } else if (k === 'png') Object.assign(out, { png: head[1] === 80 && head[2] === 78, w: new DataView(head.buffer).getUint32(16), h: new DataView(head.buffer).getUint32(20) });
  else if (k === 'zip') out.zip = head[0] === 80 && head[1] === 75;
  else { const s = await b.text(); Object.assign(out, { gif: s.startsWith('GIF89a'), video: s.includes('<video'), steps: (s.match(/<li>/g) || []).length, len: s.length }); }
  return out;
}, kind);
const T = await page.evaluate(() => ATTN.total()), stepCount = await page.evaluate(() => ATTN.steps().filter(s => !s.off).length);
// MP4 through the export sheet, as a person would
await page.click('#exp'); await page.click('.xc[data-id=mp4]');
R.sheetTitle = await page.$eval('dialog[open] footer .btn.primary', b => b.textContent);
if (shots) await page.screenshot({ path: `${shots}/editor_export.png` });
await page.click('dialog[open] footer .btn.primary');
await page.waitForFunction(() => ATTN.lastExport?.kind === 'mp4' && !ATTN.S.busy, null, { timeout: 120000 });
R.toast = await page.$eval('.toasts', t => t.textContent);
const X = R.exports = { mp4: await probe('video') };
const run = (id, o) => page.evaluate(([i, opt]) => { ATTN.lastExport = null; return ATTN.runExport(i, opt); }, [id, o]);
await run('webm', { size: 1280 }); X.webm = await probe('video');
await run('vertical'); X.vertical = await probe('video');
await run('gif', { gif: 480 }); X.gif = await probe('text');
await run('html'); X.html = await probe('text');
await run('guide', { guide: 'html' }); X.guide = await probe('text');
await run('guide', { guide: 'md' }); X.guideMd = await probe('zip');
await page.evaluate(() => ATTN.seekTl(1.5)); await run('png'); X.png = await probe('png');
const near = d => Math.abs(d - T) < .25;
R.exportsOk = {
  mp4: X.mp4.type === 'video/mp4' && near(X.mp4.dur) && R.sheetTitle === 'Export MP4' && /Exported/.test(R.toast),
  webm: X.webm.type === 'video/webm' && Math.max(X.webm.w, X.webm.h) <= 1280 && near(X.webm.dur),
  vertical: X.vertical.w === 1080 && X.vertical.h === 1920 && near(X.vertical.dur),
  gif: X.gif.gif && X.gif.size > 1000, html: X.html.video && X.html.len > 10000, guide: stepCount > 1 && X.guide.steps === stepCount, guideMd: X.guideMd.zip, png: X.png.png && X.png.w > 640,
};
// cancelling stops the export: no file, and the editor is free again
await page.evaluate(() => { ATTN.lastExport = null; ATTN.runExport('gif', { gif: 800 }); });
await page.click('#hud:not([hidden]) .btn', { timeout: 10000 });
await page.waitForFunction(() => !ATTN.S.busy, null, { timeout: 30000 });
R.cancelled = await page.evaluate(() => ATTN.lastExport === null && /cancelled/.test(document.querySelector('.toasts').textContent));

/* ---------- vertical preview ---------- */
await page.click('#views [data-v=v]'); await page.waitForTimeout(200);
R.verticalPreview = await page.evaluate(() => Math.abs(document.querySelector('#cv').width / document.querySelector('#cv').height - 9 / 16) < .01);
if (shots) await page.screenshot({ path: `${shots}/editor_vertical.png` });
await page.click('#views [data-v=o]');

/* ---------- empty states ---------- */
const p2 = await ctx.newPage(); watch(p2);
await p2.goto(`chrome-extension://${id}/help.html`); await p2.evaluate(() => localStorage.setItem('srStub', 'unavailable'));
await p2.goto(`chrome-extension://${id}/editor.html#e3b`); await p2.waitForFunction(() => document.querySelector('#load')?.hidden === true, null, { timeout: 30000 });
await p2.click('#rail [aria-label=Captions]');
await p2.waitForFunction(() => document.querySelector('.inspector .empty p'), null, { timeout: 10000 });
R.unavailable = await p2.evaluate(() => /isn’t available/.test(document.querySelector('.inspector .empty p').textContent) && ![...document.querySelectorAll('.inspector .btn')].some(b => /Generate|Download/.test(b.textContent)));
await p2.goto(`chrome-extension://${id}/editor.html#no-such-recording`); await p2.waitForTimeout(800);
R.missing = await p2.evaluate(() => !document.querySelector('#empty').hidden && document.querySelector('#app').hidden && !!document.querySelector('#empty a[href^="library.html"]'));
if (shots) await p2.screenshot({ path: `${shots}/editor_missing.png` });

await ctx.close();
const ok = R.timed && R.listed && R.edited && R.burn.burned && R.burn.differs && R.burn.keyed && R.srt && R.vtt && R.cut && R.undoCut && R.frameStep && R.shuttle
  && Object.values(R.exportsOk).every(Boolean) && R.cancelled && R.verticalPreview && R.unavailable && R.missing && !errs.length;
console.log(JSON.stringify({ ...R, srt, vtt, errs, ok }, null, 1)); process.exit(ok ? 0 : 1);
