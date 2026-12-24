// VideoSampleSink.samples(t) asks the bundled decoder for a verified key packet
// preceding t, then emits the sample covering t. Fall back to sequential decoding
// on a bad index, a late first frame or a decoder rejecting a range request.
export function sampleReader(M, track) {
  let it = null, current = null, next = null, last = -Infinity, seekable = true, count = 0;
  const take = async () => { const r = await it.next(); if (r.done) return null; count++; return r.value; };
  async function close() {
    current?.close(); next?.close(); current = next = null;
    if (it) await it.return().catch(() => { });
    it = null;
  }
  async function start(t) {
    await close();
    const sink = new M.VideoSampleSink(track);
    it = t == null ? sink.samples() : sink.samples(t);
    current = await take();
    if (!current) throw new Error('A video track could not be decoded.');
    if (t != null && current.timestamp > t + .001) throw new Error('The requested frame is missing.');
    next = await take();
  }
  async function at(t, state) {
    const backward = t + 1e-5 < last;
    if (!it || backward || (seekable && t - last > 4)) {
      if (seekable && t >= 1) {
        try { await start(t); }
        catch { seekable = false; await start(); }
      } else await start();
    }
    last = t;
    while (next && next.timestamp <= t + 1e-3 && !state?.cancel) {
      current.close(); current = next; next = null; next = await take();
    }
    return current;
  }
  return { at, close, get count() { return count; } }; // count: how many pictures were decoded
}
export async function* framesAt(M, vt, times) {
  const reader = sampleReader(M, vt);
  try { for (const t of times) yield await reader.at(t); } finally { await reader.close(); }
}

