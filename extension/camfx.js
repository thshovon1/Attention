// Camera backgrounds: blur, or a picture behind you. Loaded only when an effect is chosen.
// The segmenter runs in a worker, so neither the page nor the recording ever waits for it: a camera frame that arrives while
// the worker is busy is skipped, and the recording keeps drawing the newest finished one. Until the model is ready (or if it
// cannot run here), the camera passes through unchanged. The result is an ordinary camera track.
// fx: { bg: 'blur' | 'image', wall: wallpaper id, img: data URL of your own picture }
export function camFx(track, fx) {
  const w = new Worker(new URL('./camfx.worker.js', import.meta.url));
  const gen = new MediaStreamTrackGenerator({ kind: 'video' }), out = gen.writable.getWriter();
  const rd = new MediaStreamTrackProcessor({ track }).readable.getReader();
  const put = f => out.write(f).catch(() => f.close());
  let on = false, busy = false, stopped = false, ok;
  const ready = new Promise(r => ok = r);
  w.onmessage = ({ data: m }) => {
    if ('ready' in m) { on = !!m.ready; ok(on); return; }
    busy = false; stopped ? m.frame.close() : put(m.frame);
  };
  w.onerror = () => { on = false; ok(false); };
  const set = async o => {
    const img = o.bg === 'image' && o.img ? await createImageBitmap(await (await fetch(o.img)).blob()).catch(() => null) : null;
    w.postMessage({ fx: { bg: o.bg, wall: o.wall, img } }, img ? [img] : []);
  };
  set(fx);
  (async () => {
    for (;;) {
      const { value: f, done } = await rd.read().catch(() => ({ done: true }));
      if (done || stopped) { f?.close(); break; }
      if (!on) put(f);
      else if (busy) f.close();
      else { busy = true; w.postMessage({ frame: f }, [f]); }
    }
  })();
  return { stream: new MediaStream([gen]), ready, set, stop() { stopped = true; rd.cancel().catch(() => { }); w.terminate(); gen.stop(); } };
}
