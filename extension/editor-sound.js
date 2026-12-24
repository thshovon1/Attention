// The video editor's sound: what is heard while editing (through the same mixer an export uses), the loudness of every recorded
// source, its waveform lane and the controls in the Audio panel.
import { h, icon, clamp } from './ui.js';
import { cssColor } from './theme.js';
import { MIX, mixOf, levelOf } from './mix-core.js';
import { Peaks, statsOf } from './peaks.js';
import { cacheItem, cachePart, cacheAdd, cacheStart, cacheUpdate } from './cache-store.js';
import { soundSources } from './export-audio.js';
import { isSilenced } from './privacy.js';
import { follow, hasMic } from './rec-audio.js';
const NAMES = { tab: ['Page sound', 'volume-2'], mic: ['Microphone', 'mic'], mixed: ['Recording sound', 'volume-2'] };
export function createSound({ S, vid, mus, loadMB, openInput, segLen, total, redraw, strips, toast }) {
  const A = { ac: null, node: null }, micEl = new Audio(); micEl.preload = 'auto'; let heard = 1, listeners = new Set(), clip = -1, level = -1, duck = null;
  try { heard = clamp(+(localStorage.getItem('editor-listen') ?? 1), 0, 1); } catch { /* full volume */ }
  const roles = () => hasMic(S.rec) ? ['tab', 'mic'] : [S.rec?.tracks?.mic?.main ? 'mic' : 'tab'], label = role => !hasMic(S.rec) && role === 'tab' && !S.rec?.tracks?.tab ? NAMES.mixed : NAMES[role];
  const post = m => A.node?.port?.postMessage(m), mix = () => S.mix?.mic && S.mix.tab ? S.mix : S.mix = mixOf(S.mix);
  function open() { if (hasMic(S.rec)) micEl.src = URL.createObjectURL(S.rec.micBlob); }
  let starting = null;
  // The graph starts with the first playback, because Chrome only allows sound after a click.
  function start() {
    if (starting) { A.ac.resume(); return starting; }
    A.ac = new AudioContext(); return starting = (async () => {
      const src = [vid, ...hasMic(S.rec) ? [micEl] : []].map(e => A.ac.createMediaElementSource(e)), music = A.ac.createMediaElementSource(mus); A.out = A.ac.createGain(); A.out.gain.value = heard; A.out.connect(A.ac.destination); mus.volume = 1;
      try {
        await A.ac.audioWorklet.addModule(new URL('/mix.worklet.js', location.href)); const voice = roles().includes('mic');
        A.node = new AudioWorkletNode(A.ac, 'attention-mix', { numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { mix: mix(), voice, role: voice && !hasMic(S.rec) ? 'mic' : 'tab' } });
        src[0].connect(A.node, 0, 0); src[1]?.connect(A.node, 0, 1); music.connect(A.node, 0, 2); A.node.connect(A.out); A.node.port.onmessage = e => { for (const f of listeners) f(e.data); };
      } catch (e) { // Without the mixer the levels still work. Ducking and noise reduction are then only in the finished file.
        console.warn('Live mixing is unavailable', e); A.gains = src.map(s => { const g = A.ac.createGain(); s.connect(g); g.connect(A.out); return g; }); A.music = A.ac.createGain(); music.connect(A.music); A.music.connect(A.out);
      }
      clip = level = -1; duck = null; apply(); await A.ac.resume();
    })();
  }
  let hush = false; // inside a silenced stretch, which is not in the finished file either
  const clipVol = () => { const g = S.segs[S.ci]; return g && !g.card && !hush ? (g.vol ?? 1) : 0; };
  function apply() { const m = mix(); post({ mix: m }); if (A.gains) roles().forEach((r, i) => { A.gains[i].gain.value = levelOf(m, r) * clipVol(); }); monitor(); }
  function monitor() { const v = clipVol(); if (v !== clip) { clip = v; post({ clip: v }); if (A.gains) apply(); } }
  // Follows the edited clock through cuts, title cards, speed changes and shuttling. src is null where nothing recorded plays.
  function sync(src) { hush = src != null && isSilenced(S.privacy, src); monitor(); if (hasMic(S.rec)) follow(micEl, vid, { start: S.rec.tracks?.mic?.start || 0, at: src ?? -1, playing: src != null && S.playing && S.shuttle > 0 && !vid.paused }); }
  function setMusic(v, d) { if (v !== level || d !== duck) { level = v; duck = d; post({ music: v, duck: d }); if (A.music) A.music.gain.value = v; } }
  const cut = () => post({ cut: true });

  /* ---------- loudness ---------- */
  const heardPeaks = new Map(); let reading = null, silent = false; // silent: read, and nothing there
  async function readOne(source) {
    const key = ['levels', 1, S.rec.id, source.role, source.size, Math.round(S.dur * 100)].join(':');
    try { const it = await cacheItem(key); if (it?.done) { heardPeaks.set(source.role, await Peaks.unpack(await cachePart(key, 'all'), S.dur)); strips(); cacheUpdate(key, {}).catch(() => {}); return; } } catch { /* read again */ }
    const p = new Peaks(S.dur); heardPeaks.set(source.role, p); let slice = performance.now(), shown = slice;
    for await (const { buffer: b, timestamp } of source.sink.buffers()) {
      p.add(Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), timestamp + source.start, b.sampleRate); const now = performance.now();
      if (now - slice > 8) { if (now - shown > 400) { shown = now; strips(); } await new Promise(r => setTimeout(r)); slice = performance.now(); } // stay out of the way of the interface
    }
    strips(); const blob = p.pack(); cacheStart({ key, id: S.rec.id, kind: 'levels' }).then(() => cacheAdd(key, [['all', blob]])).then(() => cacheUpdate(key, { done: true, size: blob.size })).catch(() => {});
  }
  const read = () => reading ||= (async () => {
    const M = await loadMB(), input = openInput(M); let sound = null;
    try { sound = await soundSources(M, S.rec, input); for (const s of sound.sources) await readOne({ ...s, size: s.role === 'mic' && hasMic(S.rec) ? S.rec.micBlob.size : S.rec.blob.size }); } finally { sound?.close(); input.dispose(); } return heardPeaks.size > 0;
  })().catch(e => { console.warn('The sound could not be read', e); return false; });
  // of: 'mic' or 'tab' to look at one source, otherwise the recording as it is mixed now. Null when there is no sound.
  async function stats(of) {
    if (!await read()) return null; const m = mix(), rows = [...heardPeaks].filter(([r]) => !of || r === of).map(([r, p]) => [p, of ? 1 : levelOf(m, r)]); return rows.length ? statsOf(rows) : null;
  }

  /* ---------- waveforms ---------- */
  const lanes = () => hasMic(S.rec) ? ['tab', 'mic'] : [], ROW = 34;
  function draw(g, w, x0, pps) {
    const m = mix(); let at = 0;
    for (const seg of S.segs) {
      const len = segLen(seg), a = at * pps - x0, b = (at + len) * pps - x0; at += len; if (seg.card || b < 0 || a > w) continue; const from = Math.max(a, 0), to = Math.min(b, w);
      lanes().forEach((role, i) => {
        const y = 3 + i * ROW, mid = y + (ROW - 5) / 2, on = levelOf(m, role) * (seg.vol ?? 1), p = heardPeaks.get(role); g.fillStyle = cssColor('--raise'); g.beginPath(); g.roundRect(a + .5, y, b - a - 1, ROW - 5, 5); g.fill(); if (!p) return;
        g.save(); g.clip(); g.fillStyle = cssColor(role === 'mic' ? '--acc' : '--mute'); g.globalAlpha = on ? 1 : .3; g.beginPath(); const clipped = [];
        for (let x = Math.floor(from); x < to; x += 2) { const s = seg.s + (x - a) / pps * seg.rate, v = p.max(s, s + 2 / pps * seg.rate), t = Math.max(.5, Math.min(1, Math.sqrt(v * (on || 1))) * (ROW - 9) / 2); g.rect(x, mid - t, 1.4, t * 2); if (v * on > 1) clipped.push(x); } g.fill();
        if (clipped.length) { g.fillStyle = cssColor('--danger'); for (const x of clipped) g.fillRect(x, y, 2, 3); }
        // Stretches muted while recording are hatched, so silence that was chosen isn't mistaken for a fault.
        if (role === 'mic') for (const [c, d] of gaps()) {
          const l = Math.max(from, a + (c - seg.s) / seg.rate * pps), r = Math.min(to, a + (d - seg.s) / seg.rate * pps); if (r <= l) continue;
          g.save(); g.beginPath(); g.rect(l, y, r - l, ROW - 5); g.clip(); g.globalAlpha = .5; g.strokeStyle = cssColor('--mute'); g.beginPath(); for (let x = Math.floor(l / 7) * 7 - ROW; x < r; x += 7) { g.moveTo(x, y + ROW); g.lineTo(x + ROW, y); } g.stroke(); g.restore();
        }
        g.restore();
      });
    }
  }
  const gaps = () => (S.rec.tracks?.mic?.gaps || []).map(([a, b]) => [a, b ?? S.dur]);

  /* ---------- controls ---------- */
  function panel({ sec, hint, slider, toggleRow, changed }) {
    const m = mix(), both = hasMic(S.rec), out = []; listeners.clear(); if (silent) return [sec('Recording sound', hint('This recording has no sound.'))];
    const change = f => { f(); apply(); changed(); };
    for (const role of roles()) {
      const [name, ic] = label(role), src = m[role], bar = h('i'), warn = h('button', { class: 'clip', hidden: true, 'aria-label': `${name} is too loud in places. Clear this warning.`, dataset: { tip: 'Too loud in places. Lower the level.' }, onclick: () => { warn.hidden = true; } }, 'Too loud');
      listeners.add(d => { if (!bar.isConnected) return; const v = Math.max(0, 1 + 20 * Math.log10(d[role] || 1e-4) / 54); bar.style.transform = `scaleX(${Math.min(1, v)})`; if (d[role] > 1) warn.hidden = false; });
      const key = (k, text, tip) => h('button', { class: 'btn sm', 'aria-pressed': String(!!src[k]), 'aria-label': `${text} ${name.toLowerCase()}`, dataset: { tip }, onclick: () => change(() => { src[k] = !src[k]; }) }, text);
      out.push(h('div', { class: 'src' + (levelOf(m, role) ? '' : ' off') }, h('div', { class: 'src-h' }, icon(ic, 'i sm'), h('b', {}, name), warn, key('mute', 'Mute', 'Leave this out of the video'), both && key('solo', 'Solo', 'Only this source')), h('div', { class: 'src-m', 'aria-hidden': 'true' }, bar),
        slider('Level', () => Math.round(src.gain * 100), v => { src.gain = v / 100; apply(); }, 0, 200, 1, '%'), role === 'mic' && slider('Reduce background noise', () => Math.round(src.clean * 100), v => { src.clean = v / 100; apply(); }, 0, 100, 5, '%')));
    }
    const lost = both && S.rec.tracks?.mic?.ended;
    return [sec('Recording sound', ...out, !both && !S.rec.tracks && hint('This recording has one mixed track, so page sound and microphone can’t be changed separately.'), lost && hint(`The microphone stopped at ${Math.floor(lost / 60)}:${String(Math.floor(lost % 60)).padStart(2, '0')}. The page’s sound carries on.`),
      both && toggleRow('Lower page sound while you talk', 'It comes back when you stop', () => m.duck, v => { m.duck = v; apply(); }), toggleRow('Smooth cuts', 'A very short fade where clips join', () => m.fades, v => { m.fades = v; }),
      slider('Preview volume', () => Math.round(heard * 100), v => { heard = v / 100; if (A.out) A.out.gain.value = heard; try { localStorage.setItem('editor-listen', heard); } catch { /* this session only */ } }, 0, 100, 1, '%'), hint('Preview volume changes only what you hear here.'))];
  }
  return { A, start, apply, monitor, sync, cut, setMusic, open, read: () => read().then(ok => { silent = !ok; return ok; }), stats, lanes, ROW, draw, panel, peaks: role => heardPeaks.get(role), get both() { return hasMic(S.rec); }, mic: micEl, close() { listeners.clear(); micEl.pause(); A.ac?.close().catch(() => {}); }, MIX };
}
