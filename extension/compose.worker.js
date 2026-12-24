// Draws the frames of one output of an export set. It runs the same composer as the page on a copy of the same edit, so its pictures
// are the page's pictures; compose-pool.js talks to it.
import { createComposer } from './video-compose.js';
let C = null, cv = null, how = null;
self.onmessage = async ({ data: m }) => {
  try {
    if (m.open) {
      how = m.open; for (const [family, url, desc] of how.fonts) { const f = new FontFace(family, `url(${url})`, desc); self.fonts.add(await f.load()); }
      C = createComposer(how.state); C.prepEvents(how.state.rec); cv = new OffscreenCanvas(1, 1); C.drawFrame(cv, 0, how.maxSide, false, 16, null, null, how.view);
      return self.postMessage({ ready: [cv.width, cv.height] });
    }
    try { C.drawFrame(cv, m.t, how.maxSide, false, 16, m.img, m.src, how.view, m.cam); } finally { m.img?.close(); m.cam?.close(); }
    const frame = new VideoFrame(cv, { timestamp: 0 }); self.postMessage({ frame }, [frame]);
  } catch (e) { self.postMessage({ error: e?.message || String(e) }); }
};
