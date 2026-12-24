// Plays a story on the page. One clock runs through every scene: a clip follows its recording, everything else follows the page's own
// time. What is shown while moving may come from a playing video or a small preview copy; once it stops, the exact frame of the original
// takes its place. Exports never come through here.
import { clamp } from './ui.js';
import { openProxy, needsProxy, keyGap } from './proxy.js';
import { levelOf, mixOf } from './mix-core.js';
import { narrationAt, speed, US, when } from './story-model.js';

// Exact frames of the original recordings, for held frames, thumbnails and the paused picture.
export function frameReader(loadMB, assets) {
  const open = new Map(), frames = new Map(), busy = new Map(); let closed = false;
  async function source(id) { // `id#cam` is the camera recorded with it
    let s = open.get(id); if (s) { open.delete(id); open.set(id, s); return s; }
    const cam = id.endsWith('#cam'), a = assets().get(cam ? id.slice(0, -4) : id); if (a?.kind !== 'video' || cam && !a.rec.camBlob?.size) throw new Error('This recording is not available.');
    s = (async () => { const M = await loadMB(), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(cam ? a.rec.camBlob : a.rec.blob) }), track = await input.getPrimaryVideoTrack(); return { M, input, track, sink: new M.VideoSampleSink(track) }; })();
    open.set(id, s); s.catch(() => open.delete(id)); while (open.size > 3) { const [k, old] = open.entries().next().value; open.delete(k); old.then(x => x.input.dispose(), () => {}); } return s;
  }
  // The frame shown at `src` (µs), as an ImageBitmap no wider than `max`.
  async function frame(id, src, max = 1e5) {
    const key = [id, src, max].join('|'), have = frames.get(key); if (have) { frames.delete(key); frames.set(key, have); return have; }
    if (busy.has(key)) return busy.get(key);
    const job = (async () => {
      const { sink, track } = await source(id), t = src / US, s = await sink.getSample(t + 1e-4) || await sink.getSample(await track.getFirstTimestamp()); if (!s) throw new Error('This frame could not be read from the recording.');
      try { const w = s.displayWidth, h = s.displayHeight, k = Math.min(1, max / Math.max(w, h)), b = await createImageBitmap(s.toCanvasImageSource(), k < 1 ? { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: 'high' } : undefined); if (closed) { b.close(); throw new Error('closed'); } frames.set(key, b); while ([...frames.values()].reduce((n, f) => n + f.width * f.height, 0) > 4e7 && frames.size > 2) { const [k0, old] = frames.entries().next().value; frames.delete(k0); old.close(); } return b; } finally { s.close(); }
    })();
    busy.set(key, job); try { return await job; } finally { busy.delete(key); }
  }
  return { frame, forget(id) { for (const [k, b] of frames) if (k.startsWith(id + '|')) { frames.delete(k); b.close(); } }, close() { closed = true; for (const b of frames.values()) b.close(); frames.clear(); for (const s of open.values()) s.then(x => x.input.dispose(), () => {}); open.clear(); } };
}

// get() answers with { E, story, assets }: the composer for the version being edited. draw(img, t, exact) paints one moment.
export function createPlayer({ get, draw, changed, reader, loadMB, voiceOf, failed }) {
  const P = { t: 0, playing: false, exact: false }, pool = new Map(), proxies = new Map(); let raf = 0, last = 0, turn = 0, ac = null, node = null, music = null, voices = new Map(), listen = 1, wants = null, ended = null;
  const total = () => get().E.line.total;
  /* media elements: at most four, each showing one recording */
  function media(id, slot) {
    const key = id + '|' + slot; let m = pool.get(key); if (m) { pool.delete(key); pool.set(key, m); return m; }
    const a = get().assets.get(id), v = document.createElement('video'); v.preload = 'auto'; v.playsInline = true; v.preservesPitch = true; v.src = URL.createObjectURL(a.rec.blob); v.onerror = () => failed?.(id);
    const mic = a.rec.micBlob?.size ? new Audio(URL.createObjectURL(a.rec.micBlob)) : null; const cam = a.rec.camBlob?.size && a.state.camera?.show ? Object.assign(document.createElement('video'), { muted: true, preload: 'auto', src: URL.createObjectURL(a.rec.camBlob) }) : null; m = { id, key, v, mic, cam, start: a.rec.tracks?.mic?.start || 0, gain: null }; pool.set(key, m); if (ac) plug(m);
    while (pool.size > 4) { const [k, old] = pool.entries().next().value; pool.delete(k); drop(old); } return m;
  }
  function drop(m) { m.v.pause(); m.mic?.pause(); m.cam?.pause(); for (const e of [m.v, m.mic, m.cam]) if (e) { URL.revokeObjectURL(e.src); e.removeAttribute('src'); e.load(); } m.gain?.disconnect(); m.micGain?.disconnect(); }
  function plug(m) { m.gain = ac.createGain(); m.gain.gain.value = 0; ac.createMediaElementSource(m.v).connect(m.gain); m.gain.connect(node, 0, 0); if (m.mic) { m.micGain = ac.createGain(); m.micGain.gain.value = 0; ac.createMediaElementSource(m.mic).connect(m.micGain); m.micGain.connect(node, 0, 0); } }
  async function sound() { // Chrome starts sound only after a click, so this waits for the first Play.
    if (ac) return ac.resume(); ac = new AudioContext(); await ac.audioWorklet.addModule(new URL('/mix.worklet.js', location.href));
    node = new AudioWorkletNode(ac, 'attention-mix', { numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { mix: { duck: get().story.duck !== false, fades: false }, voice: true, role: 'tab' } }); P.out = ac.createGain(); P.out.gain.value = listen; node.connect(P.out); P.out.connect(ac.destination); node.port.postMessage({ clip: 1 });
    for (const m of pool.values()) plug(m); await ac.resume();
  }
  const slotOf = i => i % 2, itemAt = t => get().E.at(clamp(t, 0, Math.max(0, total() - 1)) / US);
  // Sound levels, narration and music follow the clock on every tick.
  function hear(p) {
    if (!ac) return; const { story, assets, E } = get();
    for (const m of pool.values()) { const on = P.playing && p?.scene.kind === 'clip' && m === p.m, a = assets.get(m.id), mix = mixOf(a?.state.mix), quiet = a?.state.privacy?.mutes?.some(x => m.v.currentTime >= x.t0 - .02 && m.v.currentTime < x.t1 + .02), v = on && !quiet ? p.scene.vol : 0, ramp = (g, x) => g && g.gain.setTargetAtTime(x, ac.currentTime, .004); ramp(m.gain, v * levelOf(mix, m.mic || !a?.rec.tracks?.mic?.main ? 'tab' : 'mic')); ramp(m.micGain, v * levelOf(mix, 'mic')); }
    for (const n of narrationAt(story, E.line)) {
      const file = voiceOf(n.source); if (!file) continue; let x = voices.get(n.id); if (!x) { const el = new Audio(URL.createObjectURL(file)); x = { el, g: ac.createGain() }; ac.createMediaElementSource(el).connect(x.g); x.g.connect(node, 0, 1); voices.set(n.id, x); }
      const on = P.playing && P.t >= n.t0 && P.t < n.t1, at = (P.t - n.t0 + n.from) / US; x.g.gain.value = n.vol ?? 1; if (on) { if (Math.abs(x.el.currentTime - at) > .12) x.el.currentTime = at; if (x.el.paused) x.el.play().catch(() => {}); } else if (!x.el.paused) x.el.pause();
    }
    const track = story.music?.source && voiceOf(story.music.source); if (track) { if (music?.source !== story.music.source) { music?.el.pause(); const el = new Audio(URL.createObjectURL(track)); el.loop = true; ac.createMediaElementSource(el).connect(node, 0, 2); music = { el, source: story.music.source }; } node.port.postMessage({ music: (story.music.vol ?? .35) * clamp((total() - P.t) / (1.5 * US), 0, 1), duck: story.music.duck !== false }); if (P.playing) { if (Math.abs(music.el.currentTime - P.t / US % (music.el.duration || 1e9)) > .2) music.el.currentTime = P.t / US % (music.el.duration || 1e9); if (music.el.paused) music.el.play().catch(() => {}); } else music.el.pause(); } else music?.el.pause();
  }
  // Get the next recording ready before its scene begins, so a cut doesn't wait for a decoder.
  function ahead(p) { const next = get().E.line.items[p.i + 1]; if (next?.scene.kind !== 'clip' || next.start - P.t > 2.5 * US) return; const m = media(next.scene.asset, slotOf(next.i)); if (m.ready === next.id) return; m.ready = next.id; m.v.pause(); m.v.currentTime = next.scene.in / US; }
  function tick(now) {
    if (!P.playing) return; const p = itemAt(P.t), dt = Math.min(250, now - last); last = now;
    if (!p) return stop(); let next = P.t;
    if (p.scene.kind === 'clip') {
      const m = p.m = media(p.scene.asset, slotOf(p.i)), v = m.v, rate = clamp(speed(p.scene), .0625, 16); if (v.playbackRate !== rate) v.playbackRate = rate; m.ready = p.id;
      if (m.at !== p.id) { m.at = p.id; if (Math.abs(v.currentTime - p.src / US) > .05) v.currentTime = p.src / US; }
      if (v.paused && v.readyState >= 2) { v.play().catch(() => {}); } for (const o of pool.values()) if (o !== m && !o.v.paused) { o.v.pause(); o.mic?.pause(); }
      if (m.mic) { const at = v.currentTime - m.start; if (at >= 0 && !v.paused) { if (Math.abs(m.mic.currentTime - at) > .08) m.mic.currentTime = at; m.mic.playbackRate = rate; if (m.mic.paused) m.mic.play().catch(() => {}); } else m.mic.pause(); }
      if (m.cam) { m.cam.playbackRate = rate; if (Math.abs(m.cam.currentTime - v.currentTime) > .08) m.cam.currentTime = v.currentTime; if (m.cam.paused && !v.paused) m.cam.play().catch(() => {}); }
      if (!v.seeking && v.readyState >= 2) { const src = Math.round(v.currentTime * US), end = src >= p.scene.out - 4000 || v.ended; next = end ? p.end : Math.max(P.t, p.start + Math.max(0, Math.round((src - p.scene.in) / speed(p.scene)))); if (!end) draw(v, P.t, false, m.cam?.readyState >= 2 ? m.cam : null); }
    } else {
      for (const o of pool.values()) { if (!o.v.paused) o.v.pause(); o.mic?.pause(); o.cam?.pause(); o.at = null; } next = P.t + dt * 1000;
      if (p.scene.kind === 'title') draw(null, P.t, false); else { const img = held(p); if (img) draw(img, P.t, false); else next = P.t; }
    }
    ahead(p); hear(p); P.t = next; changed(P.t); if (P.t >= total()) return stop(true); raf = requestAnimationFrame(tick);
  }
  let hold = { id: null, img: null }; // the picture of the held frame or screenshot being shown
  function held(p) { const s = p.scene; if (s.kind === 'shot') return get().assets.get(s.asset)?.img; const id = s.asset + '|' + s.at; if (hold.id !== id) { hold = { id, img: null }; const mine = hold; reader.frame(s.asset, s.at).then(b => { mine.img = b; }, e => { stop(); failed?.(s.asset, e); }); } return hold.img; }
  function stop(atEnd = false) { if (!P.playing) return; P.playing = false; cancelAnimationFrame(raf); for (const m of pool.values()) { m.v.pause(); m.mic?.pause(); m.cam?.pause(); m.at = null; } hear(null); if (atEnd) { P.t = total(); ended?.(); } changed(P.t); settle(); }
  // The exact picture for a paused playhead.
  async function settle() {
    const mine = ++turn, t = Math.min(P.t, Math.max(0, total() - 1)), p = itemAt(t); if (!p) return draw(null, 0, true);
    try { const s = p.scene, src = s.kind === 'hold' ? s.at : p.src, img = s.kind === 'title' ? null : s.kind === 'shot' ? get().assets.get(s.asset)?.img : await reader.frame(s.asset, src), cam = src != null && get().assets.get(s.asset)?.state?.camera?.show ? await reader.frame(s.asset + '#cam', src).catch(() => null) : null; if (mine !== turn || P.playing) return; P.exact = true; draw(img, t, true, cam); } catch (e) { if (mine === turn && e.message !== 'closed') failed?.(p.scene.asset, e); }
  }
  async function proxy(id) { // a small copy for dragging through recordings whose own frames are slow to reach
    if (proxies.has(id)) return proxies.get(id); proxies.set(id, null); const a = get().assets.get(id), r = a.rec, M = await loadMB(), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(r.blob) });
    try { if (await needsProxy(r, { w: a.state.vw, h: a.state.vh, dur: a.state.dur }, () => keyGap(M, input))) proxies.set(id, openProxy(r, a.state.dur)); } catch { /* the original is used */ } finally { input.dispose(); } return proxies.get(id);
  }
  // While dragging only the newest position is worth reading.
  let reading = false;
  async function scrub() {
    if (reading) return; reading = true;
    try {
      while (wants != null) {
        const t = wants, p = itemAt(t); wants = null; if (!p) break; const s = p.scene; let img = null, own = null;
        if (s.kind === 'shot') img = get().assets.get(s.asset)?.img; else if (s.kind === 'hold') img = await reader.frame(s.asset, s.at).catch(() => null);
        else if (s.kind === 'clip') { const px = await proxy(s.asset).catch(() => null), f = px && await px.frame(p.src / US).catch(() => null); if (f) img = own = f.frame; else img = await reader.frame(s.asset, p.src, 1280).catch(() => null); }
        if (!P.playing && wants == null) { if (img || s.kind === 'title') draw(img, t, false); clearTimeout(P.wait); P.wait = setTimeout(settle, 90); } own?.close?.();
      }
    } finally { reading = false; }
  }
  return Object.assign(P, {
    seek(t, { now = false } = {}) { P.t = clamp(Math.round(t), 0, total()); P.exact = false; turn++; for (const m of pool.values()) m.at = null; changed(P.t); if (P.playing) { last = performance.now(); return; } if (now) return settle(); wants = Math.min(P.t, Math.max(0, total() - 1)); return scrub(); },
    async play() { if (P.playing || !total()) return; if (P.t >= total() - 1) P.t = 0; await sound().catch(e => console.warn('Live sound is unavailable', e)); await Promise.all([0, 1].map(k => { const it = itemAt(P.t), x = it && get().E.line.items[it.i + k]; return x?.scene.kind === 'hold' ? reader.frame(x.scene.asset, x.scene.at).catch(() => {}) : null; })); P.playing = true; turn++; last = performance.now(); changed(P.t); raf = requestAnimationFrame(tick); },
    pause: () => stop(), settle, refresh() { hold = { id: null, img: null }; if (!P.playing) return settle(); }, volume(v) { listen = v; if (P.out) P.out.gain.value = v; }, onended: f => { ended = f; },
    timeOf: (id, src) => { const it = get().E.line.items.find(x => x.id === id); return it ? src == null ? it.start : when(it, src) ?? it.start : null; }, retune() { node?.port.postMessage({ mix: { duck: get().story.duck !== false, fades: false } }); },
    dropVoice(id) { const x = voices.get(id); if (x) { x.el.pause(); URL.revokeObjectURL(x.el.src); voices.delete(id); } },
    close() { stop(); for (const m of pool.values()) drop(m); pool.clear(); for (const p of proxies.values()) p?.close(); ac?.close(); music?.el.pause(); for (const x of voices.values()) x.el.pause(); }
  });
}
