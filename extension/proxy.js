// The editor's side of preview copies (proxy.worker.js). frame(t) answers with a small picture and the time it belongs to, or
// null when that part isn't ready. Use it only for what is on screen while moving. Stills, guides and exports read the original.
export const proxyKey = rec => ['proxy', 1, rec.id, rec.blob.size].join(':');
// Worth it when single frames are expensive: large pictures, long recordings, or few places a decoder can start from.
export async function needsProxy(rec, { w, h, dur }, gapOf) { if (dur < 20) return false; if (w * h >= 5e6 || dur >= 600) return true; try { return await gapOf() > 3; } catch { return false; } }
// The longest stretch between full frames in the first minutes.
export async function keyGap(M, input) {
  const track = await input.getPrimaryVideoTrack(), sink = new M.EncodedPacketSink(track); let p = await sink.getFirstPacket({ metadataOnly: true }), last = p?.timestamp ?? 0, gap = 0;
  for (let i = 0; p && i < 12; i++) { p = await sink.getNextKeyPacket(p, { metadataOnly: true }); if (!p) { gap = Math.max(gap, await track.computeDuration() - last); break; } gap = Math.max(gap, p.timestamp - last); last = p.timestamp; if (gap > 3) break; } return gap;
}
export function openProxy(rec, dur, near = 0, changed = () => {}) {
  const w = new Worker(new URL('./proxy.worker.js', import.meta.url), { type: 'module' }), waits = new Map(); let seq = 0;
  const P = { have: 0, count: 0, failed: null, closed: false,
    frame(t) { if (P.closed || !P.have) return Promise.resolve(null); return new Promise(ok => { waits.set(++seq, ok); w.postMessage({ type: 'frame', seq, t }); }); },
    near: t => w.postMessage({ type: 'near', t }), pause: on => w.postMessage({ type: 'pause', on }),
    close() { if (P.closed) return; P.closed = true; w.postMessage({ type: 'close' }); for (const ok of waits.values()) ok(null); waits.clear(); setTimeout(() => w.terminate(), 1500); } };
  w.onmessage = ({ data: m }) => {
    if (m.type === 'frame') { const ok = waits.get(m.seq); waits.delete(m.seq); if (ok) ok(m.frame ? { frame: m.frame, t: m.t } : null); else m.frame?.close(); }
    else if (m.type === 'state') { P.have = m.have; P.count = m.count; changed(P); } else if (m.type === 'failed') { P.failed = m.error; changed(P); }
  };
  w.onerror = e => { e.preventDefault(); P.failed = 'The preview reader stopped'; for (const ok of waits.values()) ok(null); waits.clear(); changed(P); };
  w.postMessage({ type: 'open', key: proxyKey(rec), id: rec.id, blob: rec.blob, dur, near }); return P;
}
