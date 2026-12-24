// The same question as sync5.mjs, asked of a real tab: how far is sound from picture when Chrome captures a page that plays tones and shows its
// own clock? The page writes the audio clock's time into every frame as 20 black and white blocks. Ways: Chrome's recorder alone (plain),
// Attention with the tab's sound (tab), Attention with the tab's sound and the microphone (both; Chrome's synthetic microphone).
// Usage: node tests/tabsync5.mjs dist out.json rounds seconds plain,tab,both page
// From 60 seconds on there is a tone every 10 seconds instead of every second, and two pauses. An hour: tabsync5.mjs dist hour.json 1 3600 both
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { launch, wait } from './browser5.mjs';
const [dist, out, rounds = '3', secs = '4', ways = 'plain,tab,both', from = 'recorder.html'] = process.argv.slice(2);
const long = +secs >= 60, html = `<!doctype html><title>Sync marks</title><style>html,body{margin:0;height:100%;overflow:hidden}canvas{width:100vw;height:100vh;display:block}</style><canvas width=1280 height=720></canvas><script>
const ac = new AudioContext(), c = document.querySelector('canvas'), g = c.getContext('2d'); let t0 = null, next = 0, t = 0; globalThis.at = [];
const beep = t => { const o = ac.createOscillator(), e = ac.createGain(); o.frequency.value = 700; e.gain.setValueAtTime(0, t); e.gain.setValueAtTime(.8, t + .0005); e.gain.setValueAtTime(0, t + .06); o.connect(e); e.connect(ac.destination); o.start(t); o.stop(t + .07); };
setTimeout(() => { t = t0 = ac.currentTime + .5; setInterval(() => { while (t < ac.currentTime + 25) { at.push(t - t0); beep(t); t += ${long ? 10 : 1} + (next++ % 7) * .01; } }, 500); }, 1500);
(function paint() { const ms = t0 == null ? 0 : Math.max(0, Math.round((ac.currentTime - t0) * 1000)); for (let b = 0; b < 20; b++) { g.fillStyle = ms >> b & 1 ? '#fff' : '#000'; g.fillRect(b * 64, 0, 64, 720); } requestAnimationFrame(paint); })();
<\/script>`;
const srv = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
const A = await launch(dist, { width: 1280, height: 720, picker: true, sound: true, args: ['--auto-select-tab-capture-source-by-title=Sync marks', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] }), res = [];
try {
  const marks = await A.ctx.newPage(); await marks.goto(`http://127.0.0.1:${srv.address().port}/`); const page = await A.open(from); page.setDefaultTimeout(0);
  await page.evaluate(() => { const b = document.createElement('button'); b.id = 'go'; b.style.cssText = 'position:fixed;inset:0;z-index:2147483647'; document.body.append(b); b.onclick = () => { window.shared = navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false } }); shared.catch(() => {}); }; });
  await wait(1200);
  for (let n = 0; n < +rounds; n++) for (const way of ways.split(',')) {
    await page.click('#go'); await page.evaluate(() => shared.then(() => 1)); await marks.bringToFront(); await wait(300 + n * 37 % 90);
    const raw = await page.evaluate(async ([way, secs, long]) => {
      const { Engine } = await import('./engine.js'), { REC } = await import('./db.js'), M = await import('./mb.min.js'), sleep = ms => new Promise(r => setTimeout(r, ms)), st = await shared, v = st.getVideoTracks()[0], tab = st.getAudioTracks()[0]; if (!tab) return { error: 'no tab sound' }; let blob;
      if (way === 'plain') { const mr = new MediaRecorder(st, { mimeType: 'video/mp4;codecs=avc1.640028,opus' }), parts = []; mr.ondataavailable = e => parts.push(e.data); mr.start(1000); await sleep(secs * 1000); await new Promise(r => { mr.onstop = r; mr.stop(); }); blob = new Blob(parts); }
      else { const mic = way === 'both' ? await navigator.mediaDevices.getUserMedia({ audio: true }) : null; let end; const done = new Promise(r => { end = r; }); await Engine.start({ video: v, tabAudio: tab, mic, quality: 'light', onError() {}, onDone: end }); if (long) for (const at of [15, 36]) setTimeout(() => { Engine.toggle(); setTimeout(() => Engine.toggle(), 1700); }, at * 1000); await sleep(secs * 1000); await Engine.stop(); blob = (await REC.get(await done)).blob; mic?.getTracks().forEach(t => t.stop()); }
      st.getTracks().forEach(t => t.stop());
      const open = b => new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(b) }), input = open(blob), plainSink = new M.AudioBufferSink(await input.getPrimaryAudioTrack()), beeps = []; let last = -9, peak = 0; const { soundSources } = await import('./export-audio.js'), own = soundSources ? (await soundSources(M, { blob }, input)).sources[0] : null, shift = own?.start || 0, s = own?.sink || plainSink; // as it is played; 4.0's copy of the library read it that way by itself
     
      for await (const { buffer, timestamp } of s.buffers()) { const d = buffer.getChannelData(0); for (let k = 0; k < d.length; k++) if (peak = Math.max(peak, Math.abs(d[k])), Math.abs(d[k]) > .15) { const x = timestamp + shift + k / buffer.sampleRate; if (x - last > .5) beeps.push(x); last = x; } }
      const sink = new M.VideoSampleSink(await open(blob).getPrimaryVideoTrack()), k = new OffscreenCanvas(640, 4), q = k.getContext('2d', { willReadFrequently: true }), frames = [];
      const near = async function* () { if (!long) return yield* sink.samples(); for (const b of beeps) yield* sink.samples(Math.max(0, b - .25), b + .3); }; for await (const f of near()) { q.drawImage(f.toCanvasImageSource(), 0, f.displayHeight / 2, f.displayWidth, 4, 0, 0, 640, 4); const d = q.getImageData(0, 2, 640, 1).data; let v = 0, ok = true; for (let b = 0; b < 20; b++) { const x = d[(b * 32 + 16) * 4 + 1]; if (x > 90 && x < 165) ok = false; if (x > 127) v |= 1 << b; } if (ok) frames.push([f.timestamp, v / 1000]); f.close(); }
      return { beeps, frames, peak };
    }, [way, +secs, long]);
    const at = await marks.evaluate(() => globalThis.at); if (raw.error || raw.beeps.length < 2 || raw.frames.length < 10) { res.push({ way, error: raw.error || `loudest ${raw.peak.toFixed(3)}, ${raw.beeps.length} tones, ${raw.frames.length} frames` }); continue; }
    for (let i = 1, turn = 0; i < raw.frames.length; i++) { const f = raw.frames[i]; f[1] += turn; if (f[1] < raw.frames[i - 1][1] - 500) { turn += 1048.576; f[1] += 1048.576; } } // the clock's 20 bits start over every 17.5 minutes
    const s = raw.beeps, near = raw.frames.reduce((m, x) => Math.abs(x[0] - s[0]) < Math.abs(m[0] - s[0]) ? x : m), k0 = at.reduce((m, x, i) => Math.abs(x - near[1]) < Math.abs(at[m] - near[1]) ? i : m, 0);
    const off0 = raw.frames.map(([ts, cl]) => { let k = 0; while (k + 1 < s.length && s[k + 1] - .5 < ts) k++; return [k, ((ts - s[k]) - (cl - (long ? at.reduce((m, x) => Math.abs(x - cl) < Math.abs(m - cl) ? x : m) : at[k0 + k]))) * 1000]; }), marks10 = long ? s.map((x, k) => { const l = off0.filter(o => o[0] === k).map(o => o[1]).sort((a, b) => a - b); return l.length ? [+x.toFixed(2), +l[l.length >> 1].toFixed(1), +l[0].toFixed(1), +l.at(-1).toFixed(1)] : [+x.toFixed(2), null]; }) : null, off = off0.map(o => o[1]).sort((a, b) => a - b), p = x => +off[Math.min(off.length - 1, off.length * x | 0)].toFixed(1);
    res.push({ way, frames: off.length, median: p(.5), p5: p(.05), p95: p(.95), tones: long ? [] : s.map((x, i) => +((x - s[0] - at[k0 + i] + at[k0]) * 1000).toFixed(1)), ...marks10 && { columns: 'time of the tone in the recording (s), picture after sound (ms, median of the frames around it), smallest, largest', marks: marks10 } });
  }
} finally { await A.close(); srv.close(); }
writeFileSync(out, JSON.stringify(res) + '\n'); for (const x of res) console.log(x.way.padEnd(6), x.error || (x.marks ? `${x.marks.length} marks, picture after sound at the start, in the middle and at the end: ${[0, x.marks.length >> 1, x.marks.length - 1].map(i => x.marks[i][1] + ' ms').join(', ')}, furthest ${Math.max(...x.marks.map(m => Math.abs(m[1])))} ms. ` : '') + `picture ${x.median > 0 ? 'after' : 'before'} sound ${Math.abs(x.median)} ms, frames ${x.p5}..${x.p95}, tones off by ${x.tones.join(' ')}`);
for (const x of res) if (x.marks) { const l = x.marks.map(m => m[1]), far = Math.max(...l.map(Math.abs)), drift = Math.max(...l) - Math.min(...l); if (l.includes(null) || far >= 1000 / 30 || drift >= 1000 / 60) { console.log(`MISSED: furthest ${far} ms, apart by ${drift.toFixed(1)} ms over the recording`); process.exitCode = 1; } else console.log(`PASS 5.0 a real tab stays within a frame: furthest ${far} ms, apart by ${drift.toFixed(1)} ms over the recording`); }
