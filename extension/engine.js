import { CHUNKS, LIVE, RecStore } from './db.js';
import { markRecording } from './busy.js';
import { cacheTrim } from './cache-store.js';
/* Attention recording engine. Used by the recorder page and by the offscreen document (one-click recording).
   The two video streams and interaction log are checkpointed locally while capture is running. */
export const Engine = (() => {
  const QUAL = { light: { fps: 24, bpp: .055, cap: 1280 }, balanced: { fps: 30, bpp: .085, cap: 1920 }, high: { fps: 60, bpp: .11, cap: 2560 } };
  const CORES = navigator.hardwareConcurrency || 4, MEM = navigator.deviceMemory || 4, AUTOQ = (CORES <= 4 || MEM <= 4) ? 'light' : 'balanced';
  const MIMES = ['video/mp4;codecs=avc1,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=avc1,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
  const SZ = { s: .18, m: .25, l: .34 }, LAYOUTS = ['bubble', 'side', 'full'], BUBBLE = { x: .12, y: .8, size: 'm' }, BACK = '#101114';
  const even = n => Math.max(2, Math.round(n / 2) * 2), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), r3 = v => Math.round(v * 1000) / 1000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ticker = ms => {
    const w = new Worker(new URL('./recorder-tick.js', import.meta.url));
    w.postMessage(ms); return w;
  };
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
    const x = clamp(b.x * W - d / 2, 0, W - d), y = clamp(b.y * H - d / 2, 0, H - d);
    return { scr: [0, 0, W, H], cam: layout === 'bubble' ? [x, y, d, d] : null, r: d / 2 };
  }
  const shown = s => s.camOn ? s.layout : 'none';
  const live = (s = E) => s && { layout: s.layout, cam: s.camOn, mic: !!s.micT?.enabled, hasCam: !!s.o.cam, editable: s.editable, hasMic: !!s.micT, micLost: s.tracks?.mic?.ended ?? null, sound: !!s.o.tabAudio };

  function emit(s) {
    send({ type: 'rec-state', st: s.state === 'idle' ? null : { s: s.state, t0: s.t0, acc: s.acc, tabId: s.o.tabId || 0, host: s.o.host || '', live: live(s), health: s.health || null } });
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
      const lay = camF && !s.editable ? shown(s) : 'none', L = boxes(lay, W, H, W / H, o.bubble);
      if (lay === 'side') {
        g.fillStyle = BACK; g.fillRect(0, 0, W, H);
        g.save(); g.beginPath(); g.roundRect(...L.scr, L.r); g.clip(); g.drawImage(scr, ...src, ...L.scr); g.restore();
      } else if (L.scr) g.drawImage(scr, ...src, 0, 0, W, H);
      if (L.cam) cam(L.cam, L.r, lay === 'bubble');
      ct.requestFrame(); last = performance.now(); s.painted++; dirty = false;
    };
    const camTrack = !s.editable && o.cam && o.cam.getVideoTracks()[0];
    let dirty = false;
    const S = frames(o.video, f => { scr?.close(); scr = f; if (!camTrack) draw(); else if (shown(s) !== 'full') dirty = true; });
    const C = camTrack ? frames(camTrack, f => { camF?.close(); camF = f; if (s.camOn) dirty = true; }) : null;
    const f0 = await Promise.race([S.first, sleep(5000).then(() => null)]);
    if (!f0) { S.stop(); C && C.stop(); throw new Error('The video source sent no picture.'); }
    const fw = f0.displayWidth, fh = f0.displayHeight, k = a ? fw / a.vw : 1;
    const sw0 = a ? a.w * k : fw, sh0 = a ? a.h * k : fh, sc = Math.min(1, q.cap / Math.max(sw0, sh0));
    W = even(sw0 * sc); H = even(sh0 * sc); const c = document.createElement('canvas'); c.width = W; c.height = H;
    g = c.getContext('2d', { alpha: false, desynchronized: true }); ct = c.captureStream(0).getVideoTracks()[0];
    const w = ticker(camTrack ? Math.round(1000 / s.limit) : 1000);
    // Do not composite an unchanged screen when the camera is hidden, paused or slower than the display.
    w.onmessage = ({ data }) => {
      if (s.state !== 'recording') return;
      if (camTrack) {
        s.ticks++;
        if (performance.timeOrigin + performance.now() - data > 1000 / s.limit) { s.late++; return; }
        if (dirty) draw();
      }
      if (!dirty && performance.now() - last > 950) { ct.requestFrame(); last = performance.now(); }
    };
    return { track: ct, W, H, draw, pace: fps => camTrack && w.postMessage(Math.round(1000 / fps)), stop() { S.stop(); C && C.stop(); w.terminate(); scr && scr.close(); camF && camF.close(); scr = camF = null; ct.stop(); } };
  }

  function meta(s) {
    return { id: s.id, mime: s.mime, w: s.W, h: s.H, created: s.created, acc: elapsed(s), hb: Date.now(), cssW: s.cssW, fps: s.fps,
      mode: s.o.mode || '', name: s.o.name || '', mic: !!s.o.mic, cam: !!s.o.cam, page: s.o.page || null, ...s.tracks && { tracks: s.tracks },
      camera: s.o.cam ? { layout: s.o.camera?.layout || 'bubble', bg: s.o.camera?.bg || 'none',
        ...s.editable && { editable: true, bubble: { ...(s.o.bubble || BUBBLE) }, mime: s.camRec?.mimeType || 'video/webm' } } : null };
  }

  // Saving is ordered. Consume only new interaction batches, even on a very long walkthrough.
  function write(s, part) {
    const bytes = part.b?.size || 0;
    s.pending += bytes;
    s.writes = s.writes.then(async () => {
      try { await CHUNKS.put(part); s.size += bytes; }
      catch (e) { fail(s, e); }
      finally { s.pending -= bytes; }
    });
    if (s.pending > 48 * 1024 * 1024) fail(s, new Error('Storage is too slow to keep up with recording.'));
  }
  function checkpoint(s) {
    if (s.events.length || s.tx.length) {
      write(s, { r: s.id + '-ev', i: s.batch++, events: s.events.splice(0), transcript: s.tx.splice(0) });
    }
  }
  function fail(s, err) {
    if (s.writeErr || s !== E) return;
    s.writeErr = err || new Error('Recording interrupted');
    s.o.onError?.(s.writeErr);
    stop();
  }
  // How long there is room to record, from what this recording really uses. Saving joins the pieces into one file, so for a
  // moment it needs the space twice. Caches make way first; then the recording is finished while it can still be saved.
  async function room(s) {
    const now = performance.now(); if (now - (s.roomAt ?? -Infinity) < 4000 || !navigator.storage?.estimate) return; s.roomAt = now;
    try {
      const { quota, usage = 0 } = await navigator.storage.estimate(); if (!quota || s !== E) return;
      const t = elapsed(s), rate = t > 6 ? s.size / t : s.bits / 8, free = quota - usage; s.left = Math.max(0, (free - s.size * 1.05 - 4e7) / Math.max(1e3, rate * 2.05));
      if (s.left < 180 && !s.shed) { s.shed = true; s.roomAt = null; await cacheTrim({ cap: 0 }).catch(() => {}); return; }
      if (s.left < 10 && s.shed && (s.state === 'recording' || s.state === 'paused')) { s.full = true; s.o.onFull?.(); send({ type: 'rec-full' }); stop(); }
    } catch { /* an estimate is only an estimate */ }
  }
  // Source delivery and encoder frame rate are different. Count delivered frames where the browser
  // exposes them, otherwise show the negotiated limit. Low activity alone is never a sign of overload.
  function sample(s) {
    const now = performance.now(), dt = (now - s.previous) / 1000;
    const stats = s.o.video.stats, delivered = stats?.deliveredFrames, dropped = stats?.discardedFrames;
    const count = s.comp ? s.painted : delivered;
    const active = s.state === 'recording';
    const measured = active && dt > .2 && Number.isFinite(count) && Number.isFinite(s.prevCount)
      ? Math.max(0, Math.round((count - s.prevCount) / dt)) : null;
    const shed = dropped - s.prevDrop, flow = delivered - s.prevDelivered;
    const slow = (shed >= 3 && shed > .12 * (shed + flow)) || (s.ticks > 5 && s.late > .15 * s.ticks)
      || s.pending > 8 * 1024 * 1024 || dt > 1.6;
    s.prevDrop = dropped; s.prevDelivered = delivered; s.previous = now; s.prevCount = count;
    s.late = s.ticks = 0;
    s.pressure = active && slow ? s.pressure + 1 : 0;
    s.good = active && !slow ? s.good + 1 : 0;
    if (s.adaptive && (s.pressure >= 2 || (s.good >= 10 && s.limit < s.fps))) {
      const next = s.good >= 10 ? s.fps : Math.min(s.fps, s.limit > 24 ? 24 : 15);
      if (next !== s.limit) {
        s.limit = next;
        s.comp?.pace(next);
        s.o.video.applyConstraints({ frameRate: { ideal: next, max: next } }).catch(() => {});
        s.o.onPace?.(next);
      }
      s.pressure = s.good = 0;
    }
    s.health = { fps: measured, limit: s.limit, target: s.q.fps, adjusted: s.limit < s.fps, slow, bytes: s.size, left: s.left ?? null, audio: s.ac?.state || null,
      saving: s.pending, ...(s.writeErr ? { error: s.writeErr.message } : {}) };
    s.o.onHealth?.(s.health);
    if (active) send({ type: 'rec-tick', t: elapsed(s), s: s.state, health: s.health });
  }
  function sidecar(s) {
    // Clone so hiding the bubble cuts the recorded pixels too, independently of the camera preview.
    const t = s.camTrack = s.o.cam.getVideoTracks()[0].clone();
    const mimeType = ['video/webm;codecs=vp8', 'video/mp4;codecs=avc1', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
    const cam = s.camRec = new MediaRecorder(new MediaStream([t]), { mimeType: mimeType || '', videoBitsPerSecond: 1800000 });
    let i = 0;
    cam.ondataavailable = e => { if (e.data.size) write(s, { r: s.id + '-cam', i: i++, b: e.data }); };
    cam.onerror = e => fail(s, e.error);
    s.camDone = new Promise(resolve => { cam.onstop = () => { resolve(); if (s.state === 'recording' || s.state === 'paused') fail(s, new Error('Camera disconnected.')); }; });
  }

  // The microphone gets a file of its own next to the screen file with the tab's sound, so each can be changed later. Both
  // start together and pause together. Where this file lies on the recording's clock is read from both files at
  // the end (`start`, see db.js): the recorders' own start events come with their first bytes, and those can be a second apart.
  const MIC = ['audio/webm;codecs=opus', 'audio/mp4;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm'];
  function micTrack(s, track) {
    const mimeType = MIC.find(m => MediaRecorder.isTypeSupported(m)) || '', rec = s.micRec = new MediaRecorder(new MediaStream([track]), { mimeType, audioBitsPerSecond: 96000 });
    let i = 0; s.tracks = { tab: { role: 'tab', start: 0 }, mic: { role: 'mic', start: 0, rate: track.getSettings().sampleRate || 48000, mime: rec.mimeType || mimeType, gaps: [] } };
    rec.ondataavailable = e => { if (e.data.size) write(s, { r: s.id + '-mic', i: i++, b: e.data }); };
    // Losing this file never ends the recording. What was said so far stays, and the rest is marked as missing.
    rec.onerror = () => lostMic(s);
    s.micDone = new Promise(resolve => { rec.onstop = () => { resolve(); if (s.state === 'recording' || s.state === 'paused') lostMic(s); }; });
  }
  // A microphone can still be waking up when the recording begins. Its file then starts late, but its times start at zero all the same.
  // So the arrival of the first sound of each source is noted, on the clock both share. `late` is how much later the microphone came.
  async function firstSound(s, track) {
    const t = track.clone(), rd = new MediaStreamTrackProcessor({ track: t }).readable.getReader(), done = () => { rd.cancel().catch(() => {}); t.stop(); }; s.waiting.push(done);
    try { const { value: v } = await rd.read(); if (!v) return null; const at = { stamp: v.timestamp / 1e6, came: (performance.now() - v.duration / 1000) / 1000 }; v.close(); return at; } finally { done(); }
  }
  async function noteLate(s, tab, mic) {
    try {
      const [a, b] = await Promise.all([firstSound(s, tab), firstSound(s, mic)]); if (!a || !b || s.acc || s.state !== 'recording' || !s.tracks?.mic) return; // after a pause the clocks no longer say the same
      const came = b.came - a.came, stamp = b.stamp - a.stamp; s.tracks.mic.late = Math.round((Math.abs(stamp - came) < .1 ? stamp : came) * 1e6) / 1e6;
    } catch { /* without it the ends of both files are compared, see db.js */ }
  }
  function lostMic(s) { if (s.tracks?.mic && !s.tracks.mic.ended) { s.tracks.mic.ended = r3(elapsed(s)); s.o.onMicLost?.(); send({ type: 'rec-mic-lost' }); emit(s); } }

  async function start(o) {
    if (E) throw new Error('Already recording');
    const q = { ...(QUAL[o.quality && o.quality !== 'auto' ? o.quality : AUTOQ] || QUAL.balanced) };
    if (+o.fps) q.fps = +o.fps; // a frame rate you chose wins over the quality preset
    const editable = !!(o.cam && o.camera?.editable && o.camera.layout === 'bubble');
    const s = { o, q, editable, adaptive: (!o.quality || o.quality === 'auto') && !+o.fps,
      pending: 0, batch: 0, painted: 0, ticks: 0, late: 0, pressure: 0, good: 0, id: Date.now().toString(36), created: Date.now(), state: 'starting', t0: 0, acc: 0, seq: 0, size: 0, writes: Promise.resolve(), events: [], tx: [], waiting: [],
      cssW: o.area ? o.area.w : 0, layout: LAYOUTS.includes(o.camera?.layout) ? o.camera.layout : 'bubble', camOn: !!o.cam };
    E = s;
    try {
      await o.video.applyConstraints({ frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
      s.fps = s.limit = Math.max(1, Math.min(q.fps, Math.round(o.video.getSettings().frameRate || q.fps)));
      let vtrack, W, H;
      if ((o.cam && !editable) || o.area) { s.comp = await compose(o, q, s); vtrack = s.comp.track; W = s.comp.W; H = s.comp.H; }
      else { vtrack = o.video; const st = vtrack.getSettings(); W = st.width || 1280; H = st.height || 720; }
      const at = [], tabA = o.tabAudio || null, micT = s.micT = o.mic ? o.mic.getAudioTracks()[0] : null;
      if (o.monitor && tabA) { s.ac = new AudioContext(); s.ac.createMediaStreamSource(new MediaStream([tabA])).connect(s.ac.destination); }
      let micOut = null;
      if (tabA && micT) {
        // Each track goes straight into its recorder. A detour through an AudioContext loses or repeats 10 ms whenever the computer is busy, and over an hour that adds up.
        if (!o.oneTrack && MIC.some(x => MediaRecorder.isTypeSupported(x))) { at.push(tabA); micOut = micT; }
        else { // this browser can only keep one: say so instead of pretending
          s.ac = s.ac || new AudioContext(); const d = s.ac.createMediaStreamDestination(); for (const t of [tabA, micT]) s.ac.createMediaStreamSource(new MediaStream([t])).connect(d);
          at.push(d.stream.getAudioTracks()[0]); s.tracks = { mixed: { role: 'mixed', start: 0 } };
        }
      } else if (tabA || micT) at.push(tabA || micT); // a single source is recorded directly, no mixing needed
      if (s.ac && s.ac.state !== 'running') await s.ac.resume().catch(() => { });
      s.mime = MIMES.find(m => MediaRecorder.isTypeSupported(m)) || ''; s.W = W; s.H = H;
      const rec = s.rec = new MediaRecorder(new MediaStream([vtrack, ...at]), { mimeType: s.mime, videoBitsPerSecond: Math.round(clamp(W * H * q.fps * q.bpp, 1.5e6, 25e6)), audioBitsPerSecond: 128000,
        videoKeyFrameIntervalDuration: 2000 }); // MP4 pieces are only written at key frames: a crash then loses two seconds at most, and seeking stays quick
      s.bits = rec.videoBitsPerSecond + (at.length ? 128000 : 0) + (micOut ? 96000 : 0) + (editable ? 1800000 : 0);
      if (editable) sidecar(s);
      if (micOut) micTrack(s, micOut);
      else if (!s.tracks && (tabA || micT)) s.tracks = { [tabA ? 'tab' : 'mic']: { role: tabA ? 'tab' : 'mic', start: 0, main: true } };
      s.micLost = () => { if (s.tracks?.mic) lostMic(s); }; micT?.addEventListener('ended', s.micLost, { once: true });
      rec.ondataavailable = e => { if (e.data.size) write(s, { r: s.id, i: s.seq++, b: e.data }); };
      rec.onstop = () => finish(s);
      rec.onerror = e => fail(s, e.error);
      s.ended = () => { if (E === s) stop(); };
      o.video.addEventListener('ended', s.ended, { once: true });
      await LIVE.put(meta(s));
      if (o.video.readyState === 'ended') throw new Error('Screen sharing stopped. Choose a source and try again.');
      s.tk = ticker(1000);
      s.release = markRecording(); if (micOut) noteLate(s, tabA, micOut); s.camRec?.start(1000); s.micRec?.start(1000); rec.start(1000); s.t0 = Date.now(); s.previous = performance.now(); s.state = 'recording'; emit(s); s.comp?.draw();
      const what = ({ tab: 'Tab recording', area: 'Tab recording (part of the page)', screen: 'Screen recording' })[o.mode] || 'Recording';
      send({ type: 'ledger', what, why: ['picture', tabA ? 'page sound' : '', micT ? 'microphone' : '', o.cam ? 'camera' : ''].filter(Boolean).join(', '), url: o.page?.url || '' });
      if (o.page) s.events.push({ k: 'nav', t: 0, url: o.page.url || '', title: o.page.title || '' });
      s.tk.onmessage = () => {
        if (s.state === 'stopping' || s !== E) return;
        sample(s); checkpoint(s); room(s);
        s.writes = s.writes.then(() => LIVE.put(meta(s))).catch(e => fail(s, e));
      };
      if (o.captions && micT) captions(s);
      return s.id;
    } catch (e) {
      for (const rec of [s.rec, s.camRec, s.micRec]) if (rec && rec.state !== 'inactive') {
        rec.ondataavailable = rec.onstop = rec.onerror = null;
        try { rec.stop(); } catch { }
      }
      cleanup(s); E = null; await LIVE.del(s.id).catch(() => {}); throw e;
    }
  }
  // Phrases from on-device speech recognition, kept with the recording as its transcript.
  async function captions(s) {
    const c = await import('./captions.js').catch(() => null);
    if (!c || E !== s || await c.speechState() !== 'available' || E !== s || s.state === 'stopping') return;
    s.cap = c.listen(s.micT, () => elapsed(s), s.tx);
    if (s.state !== 'recording' || !s.micT.enabled) s.cap.pause();
  }
  // No audio processing until the popup asks for live levels. Only amplitude travels over the port.
  chrome.runtime.onConnect?.addListener(port => {
    const s=E;
    if (port.name!=='popup-meter' || !s || (!s.micT && !s.o.tabAudio)) return;
    let context, timer, stopped=false;
    const stopMeter=()=>{
      if(stopped) return;
      stopped=true; clearInterval(timer); context?.close().catch(()=>{});
      if(s.stopMeter===stopMeter) s.stopMeter=null;
    };
    s.stopMeter?.(); s.stopMeter=stopMeter;
    port.onDisconnect.addListener(stopMeter);
    try {
      context=new AudioContext();
      const analyser=context.createAnalyser();
      analyser.fftSize=512;
      for(const track of [s.micT,s.o.tabAudio]) if(track)
        context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const data=new Float32Array(analyser.fftSize);
      context.resume().catch(stopMeter);
      timer=setInterval(()=>{
        if(E!==s) return stopMeter();
        analyser.getFloatTimeDomainData(data);
        let sum=0;
        for(const v of data) sum+=v*v;
        const level=s.state==='recording'?Math.min(1,Math.sqrt(sum/data.length)*5):0;
        try {port.postMessage({level});} catch {stopMeter();}
      },65);
    } catch {stopMeter();}
  });
  function cleanup(s) {
    s.stopMeter?.(); s.release?.(); s.waiting.forEach(f => f());
    s.micT?.removeEventListener('ended', s.micLost);
    if (s.ended) s.o.video.removeEventListener('ended', s.ended);
    s.tk?.terminate(); s.camTrack?.stop(); try { s.comp && s.comp.stop(); } catch { } try { s.ac && s.ac.close(); } catch { }
  }
  function toggle() {
    const s = E; if (!s) return;
    if (s.state === 'recording') { s.acc = elapsed(s); s.rec.pause(); s.camRec?.pause(); s.micRec?.state === 'recording' && s.micRec.pause(); s.state = 'paused'; s.cap?.pause(); }
    else if (s.state === 'paused') { s.rec.resume(); s.camRec?.resume(); s.micRec?.state === 'paused' && s.micRec.resume(); s.t0 = Date.now(); s.state = 'recording'; s.comp && s.comp.draw(); if (s.micT?.enabled) s.cap?.resume(); } else return;
    emit(s);
  }
  // Live changes while recording. Layout changes are kept on the timeline, so the editor knows where the screen was.
  const relaid = s => { s.events.push({ k: 'layout', t: r3(elapsed(s)), layout: shown(s) }); s.comp?.draw(); emit(s); };
  function setLayout(l) { const s = E; if (s?.o.cam && !s.editable && LAYOUTS.includes(l) && l !== s.layout) { s.layout = l; relaid(s); } }
  function setCam(on) { const s = E; if (s?.o.cam && on !== s.camOn) { s.camOn = on; if (s.camTrack) s.camTrack.enabled = on; relaid(s); } }
  function setMic(on) {
    const s = E; if (!s?.micT) return;
    // A muted stretch is remembered, so the editor can show it as chosen silence.
    if (on !== s.micT.enabled && s.tracks?.mic) { const g = s.tracks.mic.gaps ||= [], t = r3(elapsed(s)); if (!on) g.push([t, null]); else if (g.length) g.at(-1)[1] ??= t; }
    s.micT.enabled = on; if (on && s.state === 'recording') s.cap?.resume(); else s.cap?.pause();
    emit(s);
  }
  function stop() {
    const s = E; if (!s || (s.state !== 'recording' && s.state !== 'paused')) return;
    s.acc = elapsed(s); s.state = 'stopping'; emit(s);
    for (const r of [s.camRec, s.micRec]) if (r && r.state !== 'inactive') r.stop();
    try { s.rec.stop(); } catch { finish(s); }
  }
  async function finish(s) {
    if (s.done) return; s.done = true;
    if (s.state !== 'stopping') { s.acc = elapsed(s); s.state = 'stopping'; emit(s); }
    for (const r of [s.camRec, s.micRec]) if (r && r.state !== 'inactive') r.stop();
    await Promise.all([s.camDone, s.micDone, s.cap?.stop().catch(() => {})]);
    cleanup(s); checkpoint(s); await s.writes;
    let id = null;
    try {
      const final = meta(s);
      if (s.writeErr) { final.recovered = true; final.name = 'Interrupted · ' + (final.name || 'Recording'); }
      id = await RecStore.assemble(s.id, final);
    } catch (e) { s.writeErr ||= e; console.error('Could not save the recording', e); }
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
    const L = s.o.cam && !s.editable ? boxes(shown(s), s.W, s.H, s.W / s.H, s.o.bubble) : null, box = L ? L.scr && L.scr.map((v, i) => v / (i % 2 ? s.H : s.W)) : [0, 0, 1, 1];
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
    get session() { return E; }, separate: MIC.some(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }), QUAL, AUTOQ, CORES, MEM, LAYOUTS };
})();
