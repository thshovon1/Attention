// Several shapes of one recording used to be drawn one after the other on the page's own thread, which kept one core busy and left the
// others waiting. Here every output gets a worker that draws for it alone. Frames come back in the order they were asked for.
const FONTS = [['Inter', '/fonts/inter.woff2', { weight: '100 900' }]];
// A frame that can be handed over while the page keeps its own.
const own = x => !x ? null : x instanceof VideoFrame ? x.clone() : new VideoFrame(x, { timestamp: 0 });
export const sideBySide = (cores = navigator.hardwareConcurrency || 1) => cores >= 4 && typeof Worker === 'function' && typeof VideoFrame === 'function';
export async function openDrawer({ state, maxSide, view }) {
  const w = new Worker(new URL('./compose.worker.js', import.meta.url), { type: 'module' }), waits = []; let over = null;
  const end = e => { if (over) return; over = e; w.terminate(); for (const x of waits.splice(0)) x.no(e); };
  w.onmessage = ({ data: m }) => { const x = waits.shift(); if (!x) m.frame?.close(); else if (m.error) x.no(new Error(m.error)); else x.ok(m.frame || m.ready); };
  w.onerror = e => { e.preventDefault(); end(new Error('The picture could not be drawn.')); };
  const ask = (m, move = []) => over ? Promise.reject(over) : new Promise((ok, no) => { waits.push({ ok, no }); w.postMessage(m, move); });
  try { const [width, height] = await ask({ open: { state, maxSide, view, fonts: FONTS } }); return { width, height, draw(t, src, img, cam) { const a = own(img), b = own(cam); return ask({ t, src, img: a, cam: b }, [a, b].filter(Boolean)); }, close: () => end(new Error('closed')) }; }
  catch (e) { end(e); throw e; }
}
