import { CHUNKS, LIVE, RecStore } from './db.js';
/* Attention recording engine. Used by the recorder page and by the offscreen document (one-click recording).
   Pieces of the video are saved to disk every second, so a crash or a closed tab loses at most a second. */
export const Engine = (() => {
  const QUAL = { light: { fps: 24, bpp: .055, cap: 1280 }, balanced: { fps: 30, bpp: .085, cap: 1920 }, high: { fps: 60, bpp: .11, cap: 2560 } };
  const CORES = navigator.hardwareConcurrency || 4, MEM = navigator.deviceMemory || 4, AUTOQ = (CORES <= 4 || MEM <= 4) ? 'light' : 'balanced';
  const MIMES = ['video/mp4;codecs=avc1,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=avc1,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
  const SZ = { s: .18, m: .25, l: .34 }, LAYOUTS = ['bubble', 'side', 'full'], BUBBLE = { x: .12, y: .8, size: 'm' }, BACK = '#101114';
  const even = n => Math.max(2, Math.round(n / 2) * 2), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), r3 = v => Math.round(v * 1000) / 1000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ticker = ms => new Worker(URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`]))); // not throttled in background tabs
  let E = null;

  const send = m => { try { chrome.runtime.sendMessage(m).catch(() => { }); } catch { } };
  const elapsed = (s = E) => !s ? 0 : s.acc + (s.state === 'recording' ? (Date.now() - s.t0) / 1000 : 0);
  // Where the screen and the camera sit in a W×H frame for a camera layout ('none' while the camera is hidden): [x, y, w, h]
  // boxes and the corner radius, for a screen of aspect ratio a. The recorder's preview uses the same boxes.
  function boxes(layout, W, H, a, b = BUBBLE) {
    if (layout === 'full') return { cam: [0, 0, W, H], r: 0 };
    if (layout === 'side') {
      const p = Math.round(Math.min(W, H) * .045), h = Math.min(H - 2 * p, (W - 3 * p) / (a + .75)), sw = h * a, x = (W - sw - h * .75 - p) / 2, y = (H - h) / 2;
      return { scr: [x, y, sw, h], cam: [x + sw + p, y, h * .75, h], r: Math.round(h * .03) };
    }
    const d = Math.min(W, H) * (SZ[b.size] || SZ.m);
    return { scr: [0, 0, W, H], cam: layout === 'bubble' ? [b.x * W - d / 2, b.y * H - d / 2, d, d] : null, r: d / 2 };
  }
  const shown = s => s.camOn ? s.layout : 'none';
  const live = (s = E) => s && { layout: s.layout, cam: s.camOn, mic: !!s.micT?.enabled, hasCam: !!s.o.cam, hasMic: !!s.micT };

  function emit(s) {
    send({ type: 'rec-state', st: s.state === 'idle' ? null : { s: s.state, t0: s.t0, acc: s.acc, tabId: s.o.tabId || 0, host: s.o.host || '' } });
    s.o.onState && s.o.onState(s.state);
  }

  // Reads frames from a track; the newest frame is handed to onFrame, which owns it.
  function frames(track, onFrame) {
    const rd = new MediaStreamTrackProcessor({ track }).readable.getReader(); let stopped = false, first;
    const firstP = new Promise(r => first = r);
    (async () => {
      try { for (; ;) { const { value, done } = await rd.read(); if (done || stopped) { value && value.close(); break; } if (first) { first(value); first = null; } onFrame(value); } } catch { }
      if (first) first(null);
    })();
    return { first: firstP, stop: () => { stopped = true; rd.cancel().catch(() => { }); } };
  }

  // Crops to an area and/or adds the camera in its layout. Frames are drawn only when the picture changes.
  async function compose(o, q, s) {
    const a = o.area; let scr = null, camF = null, last = 0, W = 0, H = 0, g = null, ct = null;
    const cam = ([x, y, w, h], r, ring) => { // mirrored, cropped to fill its box
      const cw = camF.displayWidth, ch = camF.displayHeight, k = Math.max(w / cw, h / ch), vw = w / k, vh = h / k;
      g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip(); g.translate(x + w, y); g.scale(-1, 1);
      g.drawImage(camF, (cw - vw) / 2, (ch - vh) / 2, vw, vh, 0, 0, w, h); g.restore();
      if (ring) { g.beginPath(); g.arc(x + w / 2, y + h / 2, w / 2, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = w * .035; g.stroke(); }
    };
    const draw = () => {
      if (!scr || !g || s.state !== 'recording') return;
      const iw = scr.displayWidth, k = a ? iw / a.vw : 1, src = a ? [a.x * k, a.y * k, a.w * k, a.h * k] : [0, 0, iw, scr.displayHeight];
      const lay = camF ? shown(s) : 'none', L = boxes(lay, W, H, W / H, o.bubble);
      if (lay === 'side') {
        g.fillStyle = BACK; g.fillRect(0, 0, W, H);
        g.save(); g.beginPath(); g.roundRect(...L.scr, L.r); g.clip(); g.drawImage(scr, ...src, ...L.scr); g.restore();
      } else if (L.scr) g.drawImage(scr, ...src, 0, 0, W, H);
      if (L.cam) cam(L.cam, L.r, lay === 'bubble');
      ct.requestFrame(); last = performance.now();
    };
    const camTrack = o.cam && o.cam.getVideoTracks()[0];
    const S = frames(o.video, f => { scr && scr.close(); scr = f; if (!camTrack) draw(); });
    const C = camTrack ? frames(camTrack, f => { camF && camF.close(); camF = f; }) : null;
    const f0 = await Promise.race([S.first, sleep(5000).then(() => null)]);
    if (!f0) { S.stop(); C && C.stop(); throw new Error('The video source sent no picture.'); }
    const fw = f0.displayWidth, fh = f0.displayHeight, k = a ? fw / a.vw : 1;
    const sw0 = a ? a.w * k : fw, sh0 = a ? a.h * k : fh, sc = Math.min(1, q.cap / Math.max(sw0, sh0));
    W = even(sw0 * sc); H = even(sh0 * sc); const c = document.createElement('canvas'); c.width = W; c.height = H;
    g = c.getContext('2d', { alpha: false, desynchronized: true }); ct = c.captureStream(0).getVideoTracks()[0];
    const w = ticker(camTrack ? Math.round(1000 / q.fps) : 1000);
    // with a camera, frames are paced by the timer; otherwise the timer only keeps a still screen alive
    w.onmessage = () => { if (s.state !== 'recording') return; if (camTrack) draw(); else if (performance.now() - last > 900) ct.requestFrame(); };
    return { track: ct, W, H, draw, stop() { S.stop(); C && C.stop(); w.terminate(); scr && scr.close(); camF && camF.close(); scr = camF = null; ct.stop(); } };
  }

  function meta(s) {
    return { id: s.id, mime: s.mime, w: s.W, h: s.H, created: s.created, acc: elapsed(s), hb: Date.now(), events: s.events, cssW: s.cssW, fps: s.q.fps,
      mode: s.o.mode || '', name: s.o.name || '', mic: !!s.o.mic, cam: !!s.o.cam, page: s.o.page || null, transcript: s.tx,
      camera: s.o.cam ? { layout: s.o.camera?.layout || 'bubble', bg: s.o.camera?.bg || 'none' } : null };
  }

  async function start(o) {
    if (E) throw new Error('Already recording');
    const q = { ...(QUAL[o.quality && o.quality !== 'auto' ? o.quality : AUTOQ] || QUAL.balanced) };
    if (+o.fps) q.fps = +o.fps; // a frame rate you chose wins over the quality preset
    await o.video.applyConstraints({ frameRate: { ideal: q.fps } }).catch(() => { });
    const s = { o, q, id: Date.now().toString(36), created: Date.now(), state: 'starting', t0: 0, acc: 0, seq: 0, size: 0, writes: Promise.resolve(), events: [], tx: [],
      cssW: o.area ? o.area.w : 0, layout: LAYOUTS.includes(o.camera?.layout) ? o.camera.layout : 'bubble', camOn: !!o.cam };
    E = s;
    try {
      let vtrack, W, H;
      if (o.cam || o.area) { s.comp = await compose(o, q, s); vtrack = s.comp.track; W = s.comp.W; H = s.comp.H; }
      else { vtrack = o.video; const st = vtrack.getSettings(); W = st.width || 1280; H = st.height || 720; }
      const at = [], tabA = o.tabAudio || null, micT = s.micT = o.mic ? o.mic.getAudioTracks()[0] : null;
      if (o.monitor && tabA) { s.ac = new AudioContext(); s.ac.createMediaStreamSource(new MediaStream([tabA])).connect(s.ac.destination); }
      if (tabA && micT) {
        s.ac = s.ac || new AudioContext(); const d = s.ac.createMediaStreamDestination();
        s.ac.createMediaStreamSource(new MediaStream([tabA])).connect(d); s.ac.createMediaStreamSource(new MediaStream([micT])).connect(d); at.push(d.stream.getAudioTracks()[0]);
      } else if (tabA || micT) at.push(tabA || micT); // a single source is recorded directly, no mixing needed
      if (s.ac && s.ac.state !== 'running') await s.ac.resume().catch(() => { });
      s.mime = MIMES.find(m => MediaRecorder.isTypeSupported(m)) || ''; s.W = W; s.H = H;
      const rec = s.rec = new MediaRecorder(new MediaStream([vtrack, ...at]), { mimeType: s.mime, videoBitsPerSecond: Math.round(clamp(W * H * q.fps * q.bpp, 1.5e6, 25e6)), audioBitsPerSecond: 128000 });
      rec.ondataavailable = e => {
        if (!e.data.size) return; const i = s.seq++; s.size += e.data.size;
        s.writes = s.writes.then(() => CHUNKS.put({ r: s.id, i, b: e.data })).catch(err => { s.writeErr = err; console.warn('Could not save part of the recording', err); });
      };
      rec.onstop = () => finish(s);
      rec.onerror = e => { console.warn('Recording error', e.error); stop(); };
      o.video.addEventListener('ended', () => stop(), { once: true });
      await LIVE.put(meta(s));
      rec.start(1000); s.t0 = Date.now(); s.state = 'recording'; emit(s); s.comp && s.comp.draw();
      const what = ({ tab: 'Tab recording', area: 'Tab recording (part of the page)', screen: 'Screen recording' })[o.mode] || 'Recording';
      send({ type: 'ledger', what, why: ['picture', tabA ? 'page sound' : '', micT ? 'microphone' : '', o.cam ? 'camera' : ''].filter(Boolean).join(', '), url: o.page?.url || '' });
      if (o.page) s.events.push({ k: 'nav', t: 0, url: o.page.url || '', title: o.page.title || '' });
      s.hb = ticker(3000); s.hb.onmessage = () => { LIVE.put(meta(s)).catch(() => { }); };
      s.tk = ticker(1000); s.tk.onmessage = () => { if (s.state === 'recording') send({ type: 'rec-tick', t: elapsed(s), s: s.state }); };
      if (o.captions && micT) captions(s);
      return s.id;
    } catch (e) { cleanup(s); E = null; throw e; }
  }
  // Phrases from on-device speech recognition, kept with the recording as its transcript.
  async function captions(s) {
    const c = await import('./captions.js').catch(() => null);
    if (!c || E !== s || await c.speechState() !== 'available' || E !== s || s.state === 'stopping') return;
    s.cap = c.listen(s.micT, () => elapsed(s), s.tx);
    if (s.state !== 'recording' || !s.micT.enabled) s.cap.pause();
  }
  function cleanup(s) {
    try { s.hb && s.hb.terminate(); s.tk && s.tk.terminate(); } catch { } try { s.comp && s.comp.stop(); } catch { } try { s.ac && s.ac.close(); } catch { }
  }
  function toggle() {
    const s = E; if (!s) return;
    if (s.state === 'recording') { s.acc = elapsed(s); s.rec.pause(); s.state = 'paused'; s.cap?.pause(); }
    else if (s.state === 'paused') { s.rec.resume(); s.t0 = Date.now(); s.state = 'recording'; s.comp && s.comp.draw(); if (s.micT?.enabled) s.cap?.resume(); } else return;
    emit(s);
  }
  // Live changes while recording. Layout changes are kept on the timeline, so the editor knows where the screen was.
  const relaid = s => { s.events.push({ k: 'layout', t: r3(elapsed(s)), layout: shown(s) }); s.comp?.draw(); emit(s); };
  function setLayout(l) { const s = E; if (s?.o.cam && LAYOUTS.includes(l) && l !== s.layout) { s.layout = l; relaid(s); } }
  function setCam(on) { const s = E; if (s?.o.cam && on !== s.camOn) { s.camOn = on; relaid(s); } }
  function setMic(on) {
    const s = E; if (!s?.micT) return;
    s.micT.enabled = on; if (on && s.state === 'recording') s.cap?.resume(); else s.cap?.pause();
    emit(s);
  }
  function stop() {
    const s = E; if (!s || (s.state !== 'recording' && s.state !== 'paused')) return;
    s.acc = elapsed(s); s.state = 'stopping'; emit(s);
    try { s.rec.stop(); } catch { finish(s); }
  }
  async function finish(s) {
    if (s.done) return; s.done = true; cleanup(s);
    await Promise.all([s.writes, s.cap?.stop()]);
    let id = null;
    try { id = await RecStore.assemble(s.id, { ...meta(s), acc: s.acc }); } catch (e) { console.error('Could not save the recording', e); }
    s.state = 'idle'; if (E === s) E = null; emit(s);
    s.o.onDone && s.o.onDone(id, s.writeErr);
  }

  // Clicks, pointer moves and shortcuts from the recorded page, stored on the recording's timeline (normalised 0..1 coordinates).
  function addEv(m) {
    const s = E; if (!s || s.state !== 'recording') return;
    const e = m.e || {}, a = s.o.area, t = r3(Math.max(0, s.acc + (Math.min(m.at || Date.now(), Date.now()) - s.t0) / 1000));
    if (e.k === 'nav') { s.events.push({ k: 'nav', t, url: e.url || '', title: e.title || '' }); return; }
    // Positions are fractions of the recorded frame: of the area, and of the screen's box when the camera shares the frame.
    // With only the camera in the picture, they are left out.
    const L = s.o.cam ? boxes(shown(s), s.W, s.H, s.W / s.H, s.o.bubble) : null, box = L ? L.scr && L.scr.map((v, i) => v / (i % 2 ? s.H : s.W)) : [0, 0, 1, 1];
    if (!box && e.k === 'move') return;
    const vw = e.vw || 1, vh = e.vh || 1;
    const nx = v => box[0] + box[2] * (a ? (v * a.vw / vw - a.x) / a.w : v / vw), ny = v => box[1] + box[3] * (a ? (v * a.vw / vw - a.y) / a.h : v / vh);
    if (!a) s.cssW = vw;
    const out = { k: e.k, t };
    if (box && e.x != null) { out.x = r3(nx(e.x)); out.y = r3(ny(e.y)); if (out.x < -.05 || out.x > 1.05 || out.y < -.05 || out.y > 1.05) { if (e.k === 'move') return; } }
    if (box && e.r) { const x0 = nx(e.r[0]), y0 = ny(e.r[1]); out.r = [r3(x0), r3(y0), r3(nx(e.r[0] + e.r[2]) - x0), r3(ny(e.r[1] + e.r[3]) - y0)]; }
    for (const k of ['l', 'kind', 's']) if (e[k]) out[k] = e[k];
    s.events.push(out);
  }
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (!E) return;
    if (m.type === 'recctl') {
      if (m.cmd === 'stop') stop(); else if (m.cmd === 'pause') toggle();
      else if (m.cmd === 'layout') setLayout(LAYOUTS[(LAYOUTS.indexOf(E.layout) + 1) % LAYOUTS.length]);
      else if (m.cmd === 'cam') setCam(!E.camOn); else if (m.cmd === 'mic') setMic(!E.micT?.enabled);
    }
    else if (m.type === 'rec-ev' && sender.tab && sender.tab.id === E.o.tabId) addEv(m);
  });

  return { start, stop, toggle, setLayout, setCam, setMic, boxes, elapsed: () => elapsed(), get state() { return E ? E.state : 'idle'; }, get live() { return live(); },
    get session() { return E; }, QUAL, AUTOQ, CORES, MEM, LAYOUTS };
})();
