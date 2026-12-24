// Draws a story. Clips are drawn by the same composer as the video editor and pictures by the same renderer as Studio, so a scene
// looks the same in the preview, the guide, a still and the finished video. The object it returns can be handed to the export engine.
//   assets: Map of asset id → { kind: 'video', rec, state } or { kind: 'shot', frame, img }   (state: see video-state.js)
//   o: { view: 'wide' | 'v' | 'square' | …, output, custom, fps }
import { createComposer, HOLD_MAX, rr } from './video-compose.js';
import { sampleReader } from './export-reader.js';
import { mixedAudio, soundSources, runIn, timedSink } from './export-audio.js';
import { Mixer } from './mix-core.js';
import { approvedCaptions, coversAt, coverPicture } from './privacy.js';
import { arrange, natural } from './arrange.js';
import { drawArrangement, subjectOf } from './arrange-draw.js';
import { aspect } from './editor-formats.js';
import { curve } from './editor-motion.js';
import { applyMotion, styleZooms, motionOf, dimFor } from './motion.js';
import { LOOK } from './look.js';
import { clamp } from './ui.js';
import { US, seconds, speed, timeline, locate, pickScenes, stepNumber, narrationAt, spoken } from './story-model.js';
const FONT = 'Inter,system-ui,sans-serif', LEAD = 6, IN = .24, OUT = .16; // LEAD: footage before a cut that the camera path settles on, so a split never shows
const surface = () => globalThis.document ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
export const STORY_LOOK = { bg: 'gradient', c1: '#e9eef4', c2: '#c3d0de', angle: 155, color: '#f4f1ea', wall: 'glacier', pad: 5, radius: 12, shadow: 34 };
const RATIO = { wide: '16:9', v: '9:16', square: '1:1', feed: '4:5', photo: '3:2' };
const lum = hex => { const n = parseInt(String(hex || '#000000').slice(1), 16); return ((n >> 16 & 255) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) / 255; };
const ruler = surface().getContext('2d'); export const measure = (text, size, weight = 600) => { ruler.font = `${weight} ${size}px ${FONT}`; return ruler.measureText(text).width; };
export { subjectOf };
export function createStory(story, assets, o = {}) {
  const view = o.view || 'wide', output = o.output || (view === 'v' ? 'vertical' : 'video'), kept = o.from?.kept, line = o.line || timeline(story, o.only || pickScenes(story, output)), look = { ...STORY_LOOK, ...story.look }, opts = story.outputs[output] || {}, composers = new Map(), covers = surface();
  // Less movement: for the preview because the system asks for it (o.calm), or for the files because the story says so.
  const calm = o.calm ?? !!story.calm;
  // An edit makes a new story object, but the scenes it didn't touch keep their composers.
  const recipe = JSON.stringify([view, look, !!opts.captions, calm]); if (kept?.recipe === recipe) { for (const [k, c] of kept.composers) if (assets.get(c.scene.asset)?.state === c.state) composers.set(k, c); else c.C.release(); kept.composers.clear(); }
  const fps = o.fps || clamp(Math.max(24, ...line.items.filter(x => x.scene.kind === 'clip').map(x => Math.round(assets.get(x.scene.asset)?.rec?.fps || 30))), 24, 60);
  const S = { cancel: false, fps, camera: null, rec: null, music: story.music && { vol: story.music.vol ?? .35, duck: story.music.duck !== false }, musicFile: o.music || null, mix: null };
  const ratio = aspect(view, { custom: o.custom }) || 16 / 9, custom = view === 'custom' && o.custom;
  const layout = maxSide => { const even = v => Math.max(2, Math.round(v / 2) * 2), W = custom && maxSide >= 1e4 ? custom.width : even(maxSide * Math.min(1, ratio)), H = custom && maxSide >= 1e4 ? custom.height : even(maxSide / Math.max(1, ratio)); return { W, H, u: Math.min(W, H) }; };
  const asset = s => { const a = assets.get(s.asset); if (!a) throw Object.assign(new Error('A capture in this story is no longer available. Relink it in Projects.'), { name: 'MissingSource', scene: s.id }); return a; };
  // Recording time ⇄ the clock of one scene's composer.
  const base = s => (s.kind === 'hold' ? s.at : s.in) / US - LEAD * speed(s), toLocal = (s, src) => (src / US - base(s)) / speed(s);
  function composer(s) {
    let c = composers.get(s.id); if (c?.scene === s) { composers.delete(s.id); composers.set(s.id, c); return c; } c?.C.release();
    const a = asset(s), st = a.state, rate = speed(s), from = base(s), end = s.kind === 'hold' ? s.at / US + rate : s.out / US, local = l => l.map(x => ({ ...structuredClone(x), t0: toLocal(s, x.t0), t1: toLocal(s, x.t1), ...x.pts && { pts: x.pts.map(p => ({ ...p, t: toLocal(s, p.t) })) } })), wide = view === 'wide' || view === 'custom' || !['v', 'square', 'feed', 'photo'].includes(view);
    const m = s.motion, fx = !m || m.id === 'off' ? { ...st.fx, ...m && { still: true } } : { ...applyMotion({ ...st.fx, motion: undefined }, m.id, m.power), lens: m.lens || 0, ...m.dim != null && { dim: m.dim ? dimFor({ motion: m.id, power: m.power }) : 0 } };
    const own = { ...st, ver: 1, calm, playing: false, sel: null, tab: '', exact: true, view: wide ? 'o' : view, segs: [{ s: from, e: end, rate }], zooms: s.kind === 'hold' && m ? [] : m && m.id !== 'off' ? styleZooms(local(s.over.zooms), fx) : local(s.over.zooms), texts: local(s.over.texts), marks: local(s.over.marks), look: { ...st.look, bg: look.bg, c1: look.c1, c2: look.c2, angle: look.angle, color: look.color, wall: look.wall, pad: look.pad, radius: look.radius, shadow: look.shadow, ratio: RATIO.wide },
      fx: s.kind === 'hold' ? { ...fx, clicks: false, keys: false, lens: 0 } : fx, cap: { ...st.cap, burn: s.kind === 'clip' && !!opts.captions }, tr: s.kind === 'clip' ? spoken(s, approvedCaptions(st.tr || [], st.privacy)).map(p => ({ t0: p.from / US, t1: p.to / US, text: p.text, words: p.words })) : [] };
    if (s.kind === 'hold') own.texts = own.texts.map(x => ({ ...x })); const C = createComposer(own, {}); C.prepEvents(a.rec); c = { scene: s, C, S: own, state: a.state }; composers.set(s.id, c);
    while (composers.size > 6) { const [k, old] = composers.entries().next().value; old.C.release(); composers.delete(k); } return c;
  }
  const at = t => { const u = clamp(Math.round(t * US), 0, Math.max(0, line.total - 1)); return locate(line, u); };
  // For the export engine: null `card` means a picture is needed.
  const find = t => { const p = at(t); return p ? { ...p, card: p.scene.kind === 'title' ? p.scene : null, src: p.src == null ? null : p.src / US } : { card: true, src: null, scene: null }; };
  const words = s => story.steps[s.step]?.text.trim() || '';
  // A held frame can move into its detail and back out, so it joins the clips on both sides without a jump: 0 is the whole frame.
  const into = (s, local) => { const m = motionOf(s.motion?.id); if (!m || s.kind !== 'hold') return 0; if (calm) return 1; const d = s.dur / US, r = Math.min(m.ramp, d / 3); return curve(Math.min(1, local / r, (d - local) / r), m.ease); };
  const push = (s, own, sub, e) => { const m = motionOf(s.motion?.id); own.zooms = m && sub && e > 0 ? [{ t0: -1, t1: LEAD + 9, ramp: .001, scale: 1 + (m.scale - 1) * (s.motion.power ?? 100) / 100 * e, fx: .5 + (sub.x + sub.w / 2 - .5) * e, fy: .5 + (sub.y + sub.h / 2 - .5) * e, ease: 'linear' }] : m ? [] : own.zooms; };
  const appear = (local, dur) => Math.min(1, curve(local / IN, 'swift'), curve((dur - local) / OUT, 'swift'));

  function backdrop(c, W, H) {
    if (look.bg === 'wall' && look.wall) { const b = bases(W, H); if (b) { c.drawImage(b, 0, 0, W, H); return; } }
    if (look.bg === 'gradient') { const a = look.angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), r = (Math.abs(W * dx) + Math.abs(H * dy)) / 2, g = c.createLinearGradient(W / 2 - dx * r, H / 2 - dy * r, W / 2 + dx * r, H / 2 + dy * r); g.addColorStop(0, look.c1); g.addColorStop(1, look.c2); c.fillStyle = g; } else c.fillStyle = look.bg === 'solid' ? look.color : '#101114';
    c.fillRect(0, 0, W, H);
  }
  let wall = null; const bases = (W, H) => { if (wall?.width !== W || wall?.height !== H) { wall = surface(); wall.width = W; wall.height = H; const x = createComposer({ look: { ...look, pad: 0, shadow: 0, ratio: 'auto' }, vw: W, vh: H, formats: {}, exact: true, segs: [] }).baseLayer({ W, H, cx: 0, cy: 0, cw: 0, ch: 0, s: 1 }); wall.getContext('2d').drawImage(x, 0, 0); } return wall; };
  const paper = () => look.bg === 'solid' ? look.color : look.bg === 'gradient' ? look.c1 : '#1a2430';
  // An instruction over a full frame: number and words on a quiet backing, at whichever edge is away from the subject.
  function band(c, W, H, u, text, n, a, away) {
    if (!text || a <= 0) return; let fz = u * .036; const max = W * .8, lines = () => { c.font = `600 ${fz}px ${FONT}`; const out = []; for (const para of text.split('\n')) { let l = ''; for (const w of para.split(/\s+/)) { const t = l ? l + ' ' + w : w; if (l && c.measureText(t).width > max) { out.push(l); l = w; } else l = t; } out.push(l); } return out; };
    c.save(); let ls = lines(); while (ls.length > 4 && fz > u * .024) { fz *= .92; ls = lines(); } const lh = fz * 1.32, pad = fz * .75, dot = n ? fz * 1.55 : 0, w = Math.max(...ls.map(l => c.measureText(l).width)) + 2 * pad + (dot && dot + fz * .5), h = Math.max(ls.length * lh, dot) + pad * 1.1, x = (W - w) / 2, edge = u * .055, y = away === 'top' ? edge : H - edge - h;
    c.globalAlpha = a; if (!calm) c.translate(0, (1 - a) * (away === 'top' ? -1 : 1) * u * .012); c.shadowColor = 'rgba(0,0,0,.28)'; c.shadowBlur = fz * .9; c.shadowOffsetY = fz * .25; c.fillStyle = 'rgba(17,19,24,.94)'; rr(c, x, y, w, h, fz * .6); c.fill(); c.shadowColor = 'transparent'; let tx = x + pad;
    if (n) { c.fillStyle = look.accent || '#3b9bff'; c.beginPath(); c.arc(tx + dot / 2, y + h / 2, dot / 2, 0, 7); c.fill(); c.fillStyle = '#fff'; c.font = `700 ${fz * .82}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), tx + dot / 2, y + h / 2 + fz * .05); tx += dot + fz * .5; }
    c.fillStyle = '#fff'; c.font = `600 ${fz}px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle'; ls.forEach((l, i) => c.fillText(l, tx, y + h / 2 + (i - (ls.length - 1) / 2) * lh + fz * .04)); c.restore(); return { name: 'Instruction', x, y, w, h };
  }
  // Each canvas keeps its own copy of the marks with the places they were drawn at, so a thumbnail never moves what the stage picks from.
  const marks = (c, own, frame, img, m, a) => { if (!own?.length || a <= 0) return; const layers = own.map(x => ({ ...x })); c.canvas._marks = layers; c.save(); c.globalAlpha = a; const off = c.globalAlpha < 1 ? sheet(c.canvas.width, c.canvas.height) : null, g = off ? off.getContext('2d') : c; LOOK.renderMarks(g, { ...frame, annotations: layers, privacy: null, settings: { ...LOOK.preset('plain'), brand: { text: '' } } }, m, img); if (off) { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(off, 0, 0); } c.restore(); };
  let extra = null; const sheet = (w, h) => { extra ||= surface(); extra.width = w; extra.height = h; return extra; };
  // The picture a card is about, in its own pixels: a cleaned recording frame, or a screenshot with the edits it already has.
  function picture(s, img) {
    const a = asset(s); if (s.kind === 'hold') { const clean = coverPicture(img, coversAt(a.state.privacy, s.at / US), covers), w = a.state.vw, h = a.state.vh; return { img: clean, w, h, dpr: w / (a.rec.cssW || w / 1.25), crop: { x: 0, y: 0, w, h } }; }
    const f = a.frame, cr = story.cards[s.card]?.frame || f.settings?.crop || { x: 0, y: 0, w: f.w, h: f.h }; return { img: LOOK.redacted(img, f.privacy?.regions), w: f.w, h: f.h, dpr: f.dpr || 1, crop: cr, frame: f };
  }
  const plan = (s, W, H, pic) => {
    const card = story.cards[s.card], tune = card?.at?.[view] || {}, whole = subjectOf(card, pic.w, pic.h), cr = pic.crop, sub = whole && { x: clamp((whole.x * pic.w - cr.x) / cr.w, 0, 1), y: clamp((whole.y * pic.h - cr.y) / cr.h, 0, 1), w: Math.min(1, whole.w * pic.w / cr.w), h: Math.min(1, whole.h * pic.h / cr.h) };
    const kind = tune.arrange || opts.arrange || (s.kind === 'hold' && (view === 'wide' || view === 'custom' || !sub) ? 'frame' : natural(W / H)); if (kind === 'frame') return { kind, sub, tune }; const n = stepNumber(story, s.step);
    return { ...arrange(kind, { W, H, w: cr.w, h: cr.h, subject: tune.subject || sub, title: tune.title ?? (s.name || ''), caption: tune.caption ?? words(s), steps: kind === 'documentation' && words(s) ? [{ n: n || 1, text: words(s), x: sub ? sub.x + sub.w / 2 : .5, y: sub ? sub.y + sub.h / 2 : .5 }] : [], tune, measure }), sub, tune, n };
  };
  function drawPlan(c, p, s, pic, a, C) {
    const card = story.cards[s.card], { crop: cr } = pic;
    drawArrangement(c, p, { look, light: lum(paper()) > .55, accent: look.accent, panel: (c, q) => {
      const px = { x: cr.x + q.crop.x * cr.w, y: cr.y + q.crop.y * cr.h, w: q.crop.w * cr.w, h: q.crop.h * cr.h }, k = q.w / px.w, L = { W: p.W, H: p.H, ix: q.x, iy: q.y, iw: q.w, ih: q.h, k, cr: px, fs: 1, ox: 0, oy: 0, u: pic.dpr * k };
      if (pic.frame) { const f = pic.frame; LOOK.paint(c, pic.img, px.x, px.y, px.w, px.h, q.x, q.y, q.w, q.h); marks(c, f.annotations, f, pic.img, L, 1); }
      else { c.imageSmoothingQuality = 'high'; const iw = pic.img.displayWidth || pic.img.width, ih = pic.img.displayHeight || pic.img.height; c.drawImage(pic.img, px.x / pic.w * iw, px.y / pic.h * ih, px.w / pic.w * iw, px.h / pic.h * ih, q.x, q.y, q.w, q.h); const map = (nx, ny) => [q.x + (nx * pic.w - px.x) * k, q.y + (ny * pic.h - px.y) * k]; C.drawMarks(c, LEAD, map, k * pic.dpr, pic.img, iw, ih, { cx: q.x, cy: q.y, cw: q.w, ch: q.h }); }
      marks(c, card?.layers, pic.frame || {}, pic.img, L, a);
    } });
  }
  // img: the decoded frame or screenshot for this moment, already chosen by whoever plays or exports.
  function drawFrame(cv, t, maxSide, ui, al, img, src, v, cam, settled = false) {
    void ui; void al; void src; void v; const { W, H, u } = layout(maxSide), p = at(t); if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H; const c = cv.getContext('2d'); cv._scene = p?.id || null; cv._map = null; cv._marks = null; cv._boxes = []; cv._issues = null; cv._plan = null; if (!p) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); return; }
    const s = p.scene, local = p.local / US, a = settled ? 1 : s.kind === 'title' ? 1 : appear(local, s.dur / US);
    if (s.kind === 'title') { const dur = s.dur / US, k = createComposer({ look, calm, vw: W, vh: H, segs: [], formats: {} }); c.fillStyle = '#000'; c.fillRect(0, 0, W, H); k.drawCard(c, { cx: 0, cy: 0, cw: W, ch: H, W, H }, { ...s.style, text: s.text, sub: s.sub }, settled ? dur / 2 : local, dur); return; }
    if (s.kind === 'clip') { const { C } = composer(s); C.drawFrame(cv, LEAD + local, maxSide, false, 2, img, null, undefined, cam); cv._boxes = cv._L.boxes; return; }
    if (!img) { backdrop(c, W, H); return; } const pic = picture(s, img), P = plan(s, W, H, pic), card = story.cards[s.card];
    if (P.kind === 'frame' && s.kind === 'hold') {
      const { C, S: own } = composer(s); push(s, own, P.sub, settled ? 1 : into(s, local)); C.drawFrame(cv, LEAD, maxSide, false, 2, img, null, undefined, cam); const L = cv._L, V = cv._V, k = L.cw / (V.w * own.vw); cv._map = { x: L.cx - V.x * own.vw * k, y: L.cy - V.y * own.vh * k, k, w: own.vw, h: own.vh };
      c.save(); rr(c, L.cx, L.cy, L.cw, L.ch, L.v ? 0 : own.look.radius * L.s); c.clip(); marks(c, card?.layers, {}, pic.img, { W, H, ix: L.cx, iy: L.cy, iw: L.cw, ih: L.ch, k, cr: { x: V.x * own.vw, y: V.y * own.vh, w: V.w * own.vw, h: V.h * own.vh }, fs: 1, ox: 0, oy: 0, u: pic.dpr * k }, a); c.restore();
      const low = P.sub && (P.sub.y + P.sub.h / 2 - V.y) / V.h > .62, b = band(c, W, H, u, words(s), stepNumber(story, s.step), a, low ? 'top' : 'bottom'); if (b) cv._boxes.push(b); return;
    }
    const q = P.kind === 'frame' ? { ...arrange('desktop', { W, H, w: pic.crop.w, h: pic.crop.h, subject: P.sub, caption: words(s), title: s.name || '', tune: P.tune, measure }), n: null } : P; backdrop(c, W, H); drawPlan(c, q, s, pic, a, s.kind === 'hold' ? composer(s).C : null); const main = q.panels.at(-1), k = main.w / (main.crop.w * pic.crop.w); cv._map = { x: main.x - (pic.crop.x + main.crop.x * pic.crop.w) * k, y: main.y - (pic.crop.y + main.crop.y * pic.crop.h) * k, k, w: pic.w, h: pic.h }; cv._issues = q.issues; cv._plan = q;
  }
  function frameKey(t, stamp) {
    const p = at(t); if (!p) return 'end'; const s = p.scene, local = p.local / US, head = p.i + '|' + stamp; if (s.kind === 'clip') return head + composer(s).C.frameKey(LEAD + local, stamp, composer(s).S.view); if (s.kind === 'title') { const d = s.dur / US; return head + (s.style?.motion ? '|' + composerFade(local, d) : ''); } return head + '|' + appear(local, s.dur / US) + '|' + into(s, local);
  }
  const composerFade = (e, d) => curve(Math.min(e, d - e) / Math.min(d / 3, .48), 'swift');
  // Pictures and sound for the export engine, always from the original files. At most three recordings are open for pictures at once.
  async function feed(M) {
    const open = new Map(), sounds = new Map(), stills = []; let count = 0;
    const video = async s => { let v = open.get(s.asset); if (v) { open.delete(s.asset); open.set(s.asset, v); return v; } const a = asset(s), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(a.rec.blob) }), track = await input.getPrimaryVideoTrack(); if (!track) throw new Error('A recording in this story has no picture.'); v = { input, reader: sampleReader(M, track), cam: null, camInput: null }; if (a.state.camera?.show && a.rec.camBlob?.size) { v.camInput = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(a.rec.camBlob) }); const ct = await v.camInput.getPrimaryVideoTrack(); if (!ct) throw new Error('A camera track in this story could not be read.'); v.cam = sampleReader(M, ct); } open.set(s.asset, v); while (open.size > 3) { const [k, old] = open.entries().next().value; await shut(old); open.delete(k); } return v; };
    const shut = async v => { count += v.reader.count; await v.reader.close(); await v.cam?.close(); v.input.dispose?.(); v.camInput?.dispose?.(); };
    const sound = async id => { if (!sounds.has(id)) { const a = assets.get(id), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(a.rec.blob) }), r = await soundSources(M, a.rec, input); sounds.set(id, { ...r, input }); } return sounds.get(id); };
    let heard = false; for (const it of line.items) if (it.scene.kind === 'clip' && it.scene.vol > 0 && !heard) heard = (await sound(it.scene.asset)).sources.length > 0; const told = narrationAt(story, line);
    return {
      has: heard || told.length > 0, rate: 48000, channels: 2, get count() { return count + [...open.values()].reduce((n, v) => n + v.reader.count, 0); },
      async at(t, state) {
        const l = find(t), s = l.scene; if (!s || s.kind === 'title') return { l: { ...l, card: true }, smp: null, cam: null, asked: 0 };
        if (s.kind === 'shot') { const { img } = asset(s); return { l, smp: { timestamp: 0, toCanvasImageSource: () => img }, cam: null, asked: 0 }; }
        const v = await video(s); return { l, smp: await v.reader.at(l.src, state), cam: v.cam && await v.cam.at(l.src, state), asked: 1 };
      },
      sound: (own, live, sr, channels, { music, count: n }) => storySound(M, { story, line, assets, told, sound, voices: o.voices }, live, sr, channels, music, n),
      async close() { for (const v of open.values()) await shut(v); open.clear(); for (const x of sounds.values()) { x.close(); x.input.dispose?.(); } for (const x of stills) x.close?.(); }
    };
  }
  return { S, story, line, kept: { recipe, composers }, fps, view, layout, drawFrame, frameKey, feed, plan, picture, composer, at, find, HOLD_MAX, segLen: () => 0, total: () => line.total / US, locate: find,
    timing: () => JSON.stringify(['story', fps, line.items.map(x => { const s = x.scene; return [s.kind, s.asset, s.source, s.in, s.out, s.at, s.rate, x.end]; })]), soundKey: () => JSON.stringify([line.items.map(x => [x.id, x.end, x.scene.vol]), story.narration, story.music, story.duck]),
    // One finished picture of a scene, as the guide and stills use it: everything drawn in, nothing half faded.
    async still(M, cv, sceneId, maxSide, src = null) { const it = line.items.find(x => x.id === sceneId); if (!it) throw new Error('That scene is not in this output.'); const s = it.scene, t = s.kind === 'clip' ? (it.start + (src == null ? 0 : (src - s.in) / speed(s))) / US : (it.start + s.dur / 2) / US, f = await feed(M); try { const { l, smp, cam } = await f.at(t); drawFrame(cv, t, maxSide, false, 2, smp?.toCanvasImageSource() || null, l.src, view, cam?.toCanvasImageSource() || null, true); return cv; } finally { await f.close(); } },
    release() { for (const { C } of composers.values()) C.release(); composers.clear(); if (extra) extra.width = 1; covers.width = 1; wall = null; } };
}

/* ---------- sound ---------- */
// Each clip's own mix, silence under holds, stills and titles, then narration laid across the whole story and music under both.
async function* storySound(M, { story, line, assets, told, sound, voices }, live, sr, channels, music, end) {
  const stopped = () => live.cancel, edge = Math.round(.005 * sr), mixer = new Mixer(sr, { duck: story.duck !== false, fades: false }, { voice: told.length > 0 }), inputs = [], tail = 1.5 * sr;
  const joined = (a, b) => a?.scene.kind === 'clip' && b?.scene.kind === 'clip' && a.scene.asset === b.scene.asset && a.scene.source === b.scene.source && a.scene.out === b.scene.in && speed(a.scene) === 1 && speed(b.scene) === 1 && a.scene.vol === b.scene.vol;
  // One narration recording as a queue of samples; it is opened when the story reaches it.
  const voice = told.map(n => ({ n, from: Math.round(n.t0 / US * sr), to: Math.round(n.t1 / US * sr), it: null, left: null, at: 0 }));
  async function talk(out, start, n) {
    for (const v of voice) {
      if (v.done || v.from >= start + n || v.to <= start) continue; let p = Math.max(0, v.from - start);
      if (!v.it) { const file = voices?.get(v.n.source); if (!file) throw new Error('A narration recording is missing. Relink or remove it and try again.'); const input = new M.Input({ formats: [M.WEBM, M.MATROSKA, M.MP4, M.WAVE, M.OGG, M.FLAC, M.MP3, M.ADTS], source: new M.BlobSource(file) }); inputs.push(input); const track = await input.getPrimaryAudioTrack(); if (!track) throw new Error('A narration recording has no sound.');
        const g = { s: v.n.from / US, e: v.n.from / US + (v.n.t1 - v.n.t0) / US, rate: 1, vol: v.n.vol ?? 1 }; v.it = mixedAudio({ S: { segs: [g], mix: { fades: false }, music: null, get cancel() { return stopped(); } }, segLen: x => x.e - x.s }, [{ role: 'tab', sink: timedSink(M, track), start: -await runIn(M, input, track), rate: track.sampleRate, channels: track.numberOfChannels }], sr, 1, { count: v.to - v.from }); }
      while (p < n) { if (!v.left || v.at >= v.left.length) { const x = await v.it.next(); if (x.done) { v.done = true; break; } v.left = x.value.getChannelData(0); v.at = 0; } const k = Math.min(n - p, v.left.length - v.at); for (let i = 0; i < k; i++) out[p + i] += v.left[v.at + i]; v.at += k; p += k; }
    }
  }
  let written = 0;
  try {
    for (const [i, it] of line.items.entries()) {
      const until = i === line.items.length - 1 ? end : Math.min(end, Math.round(it.end / US * sr)), n = until - written; if (n < 1) continue; const s = it.scene, src = s.kind === 'clip' && s.vol > 0 ? await sound(s.asset) : null; let blocks;
      if (src?.sources.length) { const st = assets.get(s.asset).state, g = { s: s.in / US, e: s.out / US, rate: speed(s), vol: s.vol }; blocks = mixedAudio({ S: { segs: [g], mix: st.mix, privacy: st.privacy, music: null, get cancel() { return stopped(); } }, segLen: x => (x.e - x.s) / x.rate }, src.sources, sr, 2, { count: n }); } else blocks = quiet(n);
      const soft = s.kind === 'clip', fadeIn = soft && i > 0 && !joined(line.items[i - 1], it), fadeOut = soft && i < line.items.length - 1 && !joined(it, line.items[i + 1]); let at = 0;
      for await (const b of blocks) {
        if (stopped()) return; const len = Math.min(b.length, n - at); if (len < 1) break; const part = [0, 1].map(k => b.getChannelData ? b.getChannelData(Math.min(k, b.numberOfChannels - 1)).slice(0, len) : new Float32Array(len));
        for (const d of part) for (let q = 0; q < len; q++) { const x = at + q; if (fadeIn && x < edge) d[q] *= x / edge; if (fadeOut && x >= n - edge) d[q] *= Math.max(0, n - 1 - x) / edge; }
        const said = new Float32Array(len); if (voice.length) await talk(said, written, len); const buffer = new AudioBuffer({ length: len, numberOfChannels: channels, sampleRate: sr }), out = Array.from({ length: channels }, (_, k) => buffer.getChannelData(k)); let mus = null;
        if (music) { mus = [0, 1].map(k => { const from = music.getChannelData(Math.min(k, music.numberOfChannels - 1)), to = new Float32Array(len); for (let q = 0, x = written % music.length; q < len; q++) { to[q] = from[x]; if (++x >= music.length) x = 0; } return to; }); }
        const base = written; mixer.process(part, said, mus, out, len, { clip: 1, level: music ? q => (story.music.vol ?? .35) * clamp((end - base - q) / tail, 0, 1) : null, musicDuck: story.music?.duck !== false }); at += len; written += len; yield buffer;
      }
    }
  } finally { for (const v of voice) await v.it?.return?.().catch(() => {}); for (const x of inputs) x.dispose?.(); }
}
function* quiet(n) { for (let at = 0; at < n; at += 4800) yield { length: Math.min(4800, n - at) }; }
