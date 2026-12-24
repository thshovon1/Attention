// A real recording in real time with page sound, microphone and picture all marked by one clock: a flash with a beep in both
// tracks every 10 seconds. Reports how far apart they are at the start, middle and end. Usage: long5.mjs dist minutes out.json
// A flash alone can only appear with the next frame, so by itself it blurs the result by up to two frames. That is why every frame also
// carries the clock's time at which it was painted, as 24 black and white blocks: the offset is then known exactly for each frame.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { launch } from './browser5.mjs';
const [dist = 'dist', minutes = '1', out = ''] = process.argv.slice(2), secs = +minutes * 60, A = await launch(dist, { args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] }), page = await A.open('library.html'); page.setDefaultTimeout(0);
try {
  await page.evaluate(async secs => {
    const { Engine } = await import('./engine.js'), ac = new AudioContext(), T = ac.createMediaStreamDestination(), V = ac.createMediaStreamDestination(), c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'); await ac.resume(); await new Promise(r => setTimeout(r, 1500)); /* its clock runs unevenly at first */ for (const d of [T, V]) { const k = ac.createConstantSource(); k.offset.value = 0; k.connect(d); k.start(); } /* tabs and microphones deliver silence too */ const t0 = ac.currentTime + 1;
    const beep = (d, hz, t) => { const o = ac.createOscillator(), e = ac.createGain(); o.frequency.value = hz; e.gain.setValueAtTime(0, t); e.gain.setValueAtTime(.8, t + .0005); e.gain.setValueAtTime(0, t + .06); o.connect(e); e.connect(d); o.start(t); o.stop(t + .07); o.onended = () => { o.disconnect(); e.disconnect(); }; };
    let next = 0; const feed = setInterval(() => { while (t0 + next * 10 < ac.currentTime + 25) { beep(T, 700, t0 + next * 10); beep(V, 1900, t0 + next * 10); next++; } }, 1000);
    // Both the canvas and the sound are drawn against the audio clock's own estimate of now.
    let on = true; (function paint() { const now = ac.currentTime - t0, lit = now >= 0 && now % 10 < .3; g.fillStyle = lit ? '#fff' : `rgb(${20 + now % 40},30,60)`; g.fillRect(0, 0, 640, 360); const ms = Math.max(0, Math.round((now + 5) * 1000)); /* the blocks can't show a time before zero, and recording starts a second before it */ for (let b = 0; b < 24; b++) { g.fillStyle = ms >> b & 1 ? '#fff' : '#000'; g.fillRect(8 + b * 26, 200, 26, 160); } on && requestAnimationFrame(paint); })();
    window.run = { state: 'recording', t0 }; await Engine.start({ video: c.captureStream(30).getVideoTracks()[0], tabAudio: T.stream.getAudioTracks()[0], mic: V.stream, quality: 'light', onError: e => { run.error = e.message; }, onDone: (id, e) => { clearInterval(feed); on = false; run.id = id; run.error ||= e?.message; run.state = 'done'; } });
    for (const at of [20, 41]) if (secs > 60) setTimeout(() => { Engine.toggle(); setTimeout(() => Engine.toggle(), 1700); }, at * 1000);
    window.stopRec = () => Engine.stop();
  }, secs);
  await new Promise(r => setTimeout(r, secs * 1000)); await page.evaluate(() => stopRec()); await page.waitForFunction(() => run.state === 'done');
  const res = await page.evaluate(async () => {
    const { REC } = await import('./db.js'), M = await import('./mb.min.js'), r = await REC.get(run.id), open = b => new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(b) }), { soundSources } = await import('./export-audio.js'), input = open(r.blob), heard = await soundSources(M, r, input) /* as it is played */, beeps = async ({ sink: s, start: shift }) => { const out = []; let last = -9; for await (const { buffer, timestamp } of s.buffers()) { const d = buffer.getChannelData(0); for (let k = 0; k < d.length; k++) if (Math.abs(d[k]) > .15) { const t = timestamp + k / buffer.sampleRate + shift; if (t - last > 1) out.push(t); last = t; } } return out; };
    const tab = await beeps(heard.sources.find(s => s.role === 'tab')), mic = await beeps(heard.sources.find(s => s.role === 'mic')), sink = new M.VideoSampleSink(await open(r.blob).getPrimaryVideoTrack()), c = new OffscreenCanvas(640, 4), g = c.getContext('2d', { willReadFrequently: true }), rows = [], med = l => l.sort((a, b) => a - b)[l.length >> 1];
    const read = (s, sy) => { g.drawImage(s.toCanvasImageSource(), 0, sy * s.displayHeight / 360, s.displayWidth, 4, 0, 0, 640, 4); return g.getImageData(0, 2, 640, 1).data; };
    for (const [i, t] of tab.entries()) {
      let flash = null, unread = 0; const off = []; // beeps were made at whole tens of seconds of the clock. A pause can swallow one, so the frames say which it was
      for await (const s of sink.samples(Math.max(0, t - .25), t + .3)) {
        if (flash == null && read(s, 90)[320 * 4 + 1] > 180) flash = s.timestamp;
        const d = read(s, 280); let v = 0, ok = true; for (let b = 0; b < 24; b++) { const x = d[(21 + b * 26) * 4 + 1]; if (x > 90 && x < 165) ok = false; if (x > 127) v |= 1 << b; } if (ok) off.push((s.timestamp - t - (v / 1000 - 5 - Math.round((v / 1000 - 5) / 10) * 10)) * 1000); else unread++; s.close();
      }
      rows.push([+t.toFixed(4), +((mic[i] - t) * 1000).toFixed(2), off.length ? +med(off).toFixed(1) : null, flash == null ? null : +((flash - t) * 1000).toFixed(1), off.length ? [+off[0].toFixed(1), +off.at(-1).toFixed(1)] : null, unread]);
    }
    return { error: run.error || null, duration: r.duration, bytes: [r.blob.size, r.micBlob.size], start: r.tracks.mic.start, count: [tab.length, mic.length], rows };
  });
  const off = res.rows.map(r => Math.abs(r[1])), pic = res.rows.map(r => r[2]).filter(v => v != null), pick = [0, res.rows.length >> 1, res.rows.length - 1].map(i => res.rows[i]), sum = { minutes: +minutes, ...res, rows: undefined, micOffsetMsMax: Math.max(...off), pictureOffsetMs: { min: Math.min(...pic), max: Math.max(...pic) }, flashOffsetMs: (l => ({ min: Math.min(...l), max: Math.max(...l) }))(res.rows.map(r => r[3]).filter(v => v != null)), columns: 'time of the beep in the file (s), microphone after tab (ms), picture after sound (ms, median of the frames around the beep), first frame with the flash after the beep (ms), smallest and largest of those frames, frames without a readable clock', early_middle_late: pick, all: res.rows };
  if (out) writeFileSync(out, JSON.stringify(sum) + '\n'); console.log(JSON.stringify({ ...sum, all: undefined }));
  assert.equal(res.error, null); assert.equal(res.count[0], res.count[1]); assert(res.rows.length >= secs / 10 - 2); assert(sum.micOffsetMsMax < 5, 'the microphone drifted'); assert.equal(pic.length, res.rows.length, 'a marker without a readable frame'); assert(sum.pictureOffsetMs.max - sum.pictureOffsetMs.min < 1000 / 60, 'the picture drifted');
  // How far the picture is away altogether is a question for a real tab: tabsync5.mjs. Sound made inside the recording page arrives in bursts.
  assert.deepEqual(A.errors, []); console.log('PASS 5.0 long recording: ' + minutes + ' minutes in step.');
} finally { await A.close(); }
