// Every frame carries the audio clock's time at which it was painted, as 20 black and white blocks. That gives the exact offset for each frame.
// Short recordings, each with a start of its own: with Chrome's recorder alone (plain), one sound source (tab), or tab and microphone (both).
// The offset is fixed when a recording starts, so many starts say more than one long recording. For both versions, 4.0 too.
// Usage: node tests/sync5.mjs dist out.json rounds seconds plain,tab,both
import { writeFileSync } from 'node:fs';
import { launch } from './browser5.mjs';
const [dist, out, rounds = '4', secs = '4', ways = 'plain,tab,both'] = process.argv.slice(2), A = await launch(dist, { args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] }), page = await A.open('library.html'); page.setDefaultTimeout(0);
const r = await page.evaluate(async ([rounds, secs, ways]) => {
  const { Engine } = await import('./engine.js'), { REC } = await import('./db.js'), M = await import('./mb.min.js'), sleep = ms => new Promise(r => setTimeout(r, ms));
  const ac = new AudioContext(), T = ac.createMediaStreamDestination(), V = ac.createMediaStreamDestination(), c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'); await ac.resume(); const t0 = ac.currentTime + .5;
  const beep = (d, hz, t) => { const o = ac.createOscillator(), e = ac.createGain(); o.frequency.value = hz; e.gain.setValueAtTime(0, t); e.gain.setValueAtTime(.8, t + .0005); e.gain.setValueAtTime(0, t + .06); o.connect(e); e.connect(d); o.start(t); o.stop(t + .07); };
  // the gap before beep k is 1 s + (k mod 7) * 10 ms, so that a beep can be told from its neighbours
  const at = []; let t = t0; for (let k = 0; k < 400; k++) { at.push(t); beep(T, 700, t); beep(V, 1900, t); t += 1 + (k % 7) * .01; }
  (function paint() { const ms = Math.max(0, Math.round((ac.currentTime - t0) * 1000)); for (let b = 0; b < 20; b++) { g.fillStyle = ms >> b & 1 ? '#fff' : '#000'; g.fillRect(b * 32, 0, 32, 360); } requestAnimationFrame(paint); })();
  const open = b => new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(b) });
  const { soundSources } = await import('./export-audio.js'); // sound is read as it is played; 4.0's copy of the library did that by itself
  const sound = async blob => { const input = open(blob), s = new M.AudioBufferSink(await input.getPrimaryAudioTrack()), l = [], shift = soundSources ? (await soundSources(M, { blob }, input)).sources[0].start : 0; let last = -9; for await (const { buffer, timestamp } of s.buffers()) { const d = buffer.getChannelData(0); for (let k = 0; k < d.length; k++) if (Math.abs(d[k]) > .15) { const x = timestamp + shift + k / buffer.sampleRate; if (x - last > .5) l.push(x); last = x; } } return l; };
  const frames = async blob => { const sink = new M.VideoSampleSink(await open(blob).getPrimaryVideoTrack()), k = new OffscreenCanvas(640, 8), q = k.getContext('2d', { willReadFrequently: true }), l = []; for await (const s of sink.samples()) { s.draw(q, 0, 0, 640, 8); const d = q.getImageData(0, 4, 640, 1).data; let v = 0, ok = true; for (let b = 0; b < 20; b++) { const x = d[(b * 32 + 16) * 4]; if (x > 90 && x < 165) ok = false; if (x > 127) v |= 1 << b; } if (ok) l.push([s.timestamp, v / 1000]); s.close(); } return l; };
  const med = l => [...l].sort((a, b) => a - b)[l.length >> 1], out = [];
  await sleep(1500); for (let n = 0; n < rounds; n++) for (const way of ways) {
    const v = c.captureStream(30).getVideoTracks()[0], tab = T.stream.getAudioTracks()[0].clone(); await sleep(n * 37 % 90); let blob, mic;
    if (way === 'plain') { const mr = new MediaRecorder(new MediaStream([v, tab]), { mimeType: 'video/mp4;codecs=avc1.640028,opus' }), parts = []; mr.ondataavailable = e => parts.push(e.data); mr.start(1000); await sleep(secs * 1000); await new Promise(r => { mr.onstop = r; mr.stop(); }); blob = new Blob(parts); }
    else { let end; const done = new Promise(r => { end = r; }); await Engine.start({ video: v, tabAudio: tab, mic: way === 'both' ? new MediaStream([V.stream.getAudioTracks()[0].clone()]) : null, quality: 'light', onError() {}, onDone: end }); await sleep(secs * 1000); await Engine.stop(); const rec = await REC.get(await done); blob = rec.blob; mic = rec.micBlob; }
    const s = await sound(blob), f = await frames(blob); if (s.length < 2 || !f.length) { out.push({ way, error: 'too little' }); continue; }
    // which beep is the first one: the frame shown nearest to it says roughly what time it was
    const near = f.reduce((m, x) => Math.abs(x[0] - s[0]) < Math.abs(m[0] - s[0]) ? x : m), k0 = at.reduce((m, x, i) => Math.abs(x - t0 - near[1]) < Math.abs(at[m] - t0 - near[1]) ? i : m, 0);
    const off = f.map(([ts, cl]) => { let k = 0; while (k + 1 < s.length && s[k + 1] < ts) k++; return ((ts - s[k]) - (cl - (at[k0 + k] - t0))) * 1000; }), so = [...off].sort((a, b) => a - b);
    out.push({ way, frames: f.length, median: +med(off).toFixed(1), p5: +so[off.length * .05 | 0].toFixed(1), p95: +so[off.length * .95 | 0].toFixed(1), first: +med(off.slice(0, 15)).toFixed(1), last: +med(off.slice(-15)).toFixed(1), beeps: s.map((x, i) => +((x - s[0] - at[k0 + i] + at[k0]) * 1000).toFixed(1)).join(' ') }); v.stop(); tab.stop();
  }
  return out;
}, [+rounds, +secs, ways.split(',')]);
writeFileSync(out, JSON.stringify(r) + '\n'); for (const x of r) console.log(x.way.padEnd(6), x.error || `median ${x.median} ms, frames ${x.p5}..${x.p95}, first ${x.first}, last ${x.last}, beeps ${x.beeps}`); await A.close();
