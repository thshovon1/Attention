// Looks at the quiet parts of a recording for Suggest first cut: how much of the picture changed between two moments. Only small
// grey copies exist here, and only two numbers per pair of moments leave.
import { quiet } from './busy.js';
const W = 160, H = 90, STEP = 10; // a part of the picture counts as changed from ten levels of grey: less is noise from the video file
self.onmessage = async ({ data: { blob, times, pairs } }) => {
  let input = null;
  try {
    const M = await import('./mb.min.js'); input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(blob) }); const track = await input.getPrimaryVideoTrack(); if (!track || !await track.canDecode()) throw Error('No decoder');
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true }), kept = new Map(), out = []; g.imageSmoothingQuality = 'medium'; let k = 0, i = 0, said = 0;
    for await (const s of new M.VideoSampleSink(track).samplesAtTimestamps(times)) {
      const t = times[i++]; if (s) { s.draw(g, 0, 0, W, H); s.close(); const d = g.getImageData(0, 0, W, H).data, p = new Uint8Array(W * H); for (let j = 0; j < p.length; j++) p[j] = d[j * 4] * .3 + d[j * 4 + 1] * .59 + d[j * 4 + 2] * .11; kept.set(t, p); }
      for (; k < pairs.length && pairs[k][1] <= t; k++) { const a = kept.get(pairs[k][0]), b = kept.get(pairs[k][1]); if (!a || !b) continue; let n = 0; for (let j = 0; j < a.length; j++) if (Math.abs(a[j] - b[j]) >= STEP) n++; out.push({ from: pairs[k][0], to: pairs[k][1], cells: n, share: n / a.length }); }
      for (const old of kept.keys()) if (old < t - 2.5) kept.delete(old); const now = performance.now(); if (now - said > 120) { said = now; self.postMessage({ p: i / times.length }); await quiet(); }
    }
    self.postMessage({ looks: out });
  } catch (e) { self.postMessage({ error: e?.message || 'This recording could not be read.' }); } finally { input?.dispose(); self.close(); }
};
