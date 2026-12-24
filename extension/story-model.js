// A story: an ordered list of scenes made from recordings, screenshots, held frames and title cards, with instructions that are
// written once and shown in the video and the guide. Nothing here touches the page or a file; every change returns a new story, so
// one undo step is one earlier value.
//
// Time is whole microseconds. A scene covers [start, end): the moment two scenes meet belongs to the later one. Speeds are fractions
// and scene boundaries come from their exact running sum, so a long story ends where it should.
//
//   story { v, title, scenes, steps:{id: step}, cards:{id: card}, narration, music, look, outputs, cover, privacy }
//   clip  { id, kind:'clip', asset, source, in, out, rate:[n, d], vol, over, points:[{ step, at }], part? }   `over` is in recording time
//   hold  { id, kind:'hold', asset, source, at, rate, dur, over, card, step }
//   shot  { id, kind:'shot', asset, source, dur, card, step }
//   title { id, kind:'title', dur, text, sub, card style }
//   every scene also has { name, show:{ video, guide }, lock }
//   step  { id, text, alt, note }      note is private and never leaves the project
//   card  { id, layers, subject, at:{format: overrides} }
export const US = 1e6, HOLD = 2e6, SHOT = 4e6, MIN = 1e5, LIMIT = { scenes: 2000, steps: 4000, layers: 400, text: 4000, dur: 3.6e9 };
export const us = s => Math.round(s * US), seconds = u => u / US;
export const newId = () => crypto.randomUUID();
export const OUTPUTS = [
  { id: 'video', name: 'Tutorial video', icon: 'film', view: 'wide' }, { id: 'vertical', name: 'Vertical demo', icon: 'smartphone', view: 'v' }, { id: 'web', name: 'Interactive walkthrough', icon: 'globe', view: 'wide' },
  { id: 'guide', name: 'Illustrated guide', icon: 'list-ordered' }, { id: 'shots', name: 'Promotional screenshots', icon: 'image' }, { id: 'cover', name: 'Thumbnail and cover', icon: 'image' }];
const both = () => ({ video: true, guide: true }), copy = x => structuredClone(x), clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
export const emptyStory = (title = 'Untitled story') => ({ v: 1, title, scenes: [], steps: {}, cards: {}, narration: [], music: null, duck: true, look: null, cover: null, outputs: { video: { on: true, type: 'mp4', size: 1920 }, vertical: { on: false, scenes: null }, web: { on: false }, guide: { on: true, type: 'html' }, shots: { on: false, scenes: null }, cover: { on: false } } });

/* ---------- time ---------- */
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
// 1.25 becomes 5/4. Speeds come from a menu or a typed value with at most three decimals.
export function rateOf(v) { const n = Math.max(1, Math.round(v * 1000)), g = gcd(n, 1000); return [n / g, 1000 / g]; }
export const speed = s => s.rate ? s.rate[0] / s.rate[1] : 1;
export const lengthOf = s => s.kind === 'clip' ? Math.round((s.out - s.in) * s.rate[1] / s.rate[0]) : s.dur;
// Where each scene starts and ends. only(scene) leaves scenes out, for an output that shows fewer.
export function timeline(story, only = s => s.show.video) {
  const items = []; let n = 0n, d = 1n, start = 0; // the exact sum so far, as a fraction
  for (const scene of story.scenes) {
    if (!only(scene)) continue;
    let [a, b] = scene.kind === 'clip' ? [BigInt(scene.out - scene.in) * BigInt(scene.rate[1]), BigInt(scene.rate[0])] : [BigInt(scene.dur), 1n];
    n = n * b + a * d; d *= b; let x = n, y = d; while (y) [x, y] = [y, x % y]; if (x > 1n) { n /= x; d /= x; }
    const end = Number((2n * n + d) / (2n * d)); items.push({ scene, id: scene.id, i: items.length, start, end }); start = end;
  }
  return { items, total: start };
}
// The scene playing at t, how far into it, and the moment of its recording. Null at or after the end.
export function locate(line, t) {
  let lo = 0, hi = line.items.length; if (!hi || t < 0 || t >= line.total) return null;
  while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (line.items[m].start <= t) lo = m; else hi = m; }
  const it = line.items[lo], local = t - it.start, s = it.scene;
  return { ...it, local, src: s.kind === 'clip' ? Math.min(s.out - 1, s.in + Math.floor(local * s.rate[0] / s.rate[1])) : s.kind === 'hold' ? s.at : null };
}
// When a moment of a recording plays inside one scene, or null if that scene doesn't include it.
export const when = (it, src) => it.scene.kind === 'clip' && src >= it.scene.in && src < it.scene.out ? it.start + Math.round((src - it.scene.in) * it.scene.rate[1] / it.scene.rate[0]) : null;

/* ---------- building ---------- */
// Overlays of an edit are timed on its own timeline. In a story they are kept in recording time, so splitting, reordering and
// changing speed need no conversion and nothing can be lost at a cut.
const toSource = (list, from, len, g) => list.filter(x => x.t1 > from && x.t0 < from + len).map(x => { const at = t => us(g.s + (t - from) * g.rate), y = { ...copy(x), t0: at(x.t0), t1: at(x.t1) }; delete y._cb; if (y.pts) y.pts = y.pts.map(p => ({ ...p, t: at(p.t) })); return y; });
export function clipsOf(rec, source, state) {
  const out = []; let at = 0;
  for (const g of state.segs?.length ? state.segs : [{ s: 0, e: rec.duration, rate: 1 }]) {
    const len = g.card ? g.dur : (g.e - g.s) / (g.rate || 1);
    if (g.card) { const { text = '', sub = '', ...style } = g.card; out.push({ id: newId(), kind: 'title', dur: us(len), text, sub, style, show: both() }); }
    else if (us(g.e) - us(g.s) >= 1) out.push({ id: newId(), kind: 'clip', asset: rec.id, source, in: us(g.s), out: us(g.e), rate: rateOf(g.rate || 1), vol: g.vol ?? 1, points: [], show: both(),
      over: { zooms: toSource(state.zooms || [], at, len, { ...g, rate: g.rate || 1 }), texts: toSource(state.texts || [], at, len, { ...g, rate: g.rate || 1 }), marks: toSource(state.marks || [], at, len, { ...g, rate: g.rate || 1 }) } });
    at += len;
  }
  return out;
}
export const shotScene = (shot, source, text = '') => { const card = newId(), step = newId(); return { scene: { id: newId(), kind: 'shot', asset: shot.id, source, dur: SHOT, card, step, show: both() }, card: { id: card, layers: [], subject: null, at: {} }, step: { id: step, text, alt: '', note: '' } }; };
export const titleScene = (text = 'Title', sub = '', style = { bg: 'gradient', motion: 'rise' }) => ({ id: newId(), kind: 'title', dur: 2.5e6, text, sub, style, show: { video: true, guide: false } });
const put = (story, scenes, more = {}) => ({ ...story, ...more, scenes });
const at = (story, id) => { const i = story.scenes.findIndex(s => s.id === id); if (i < 0) throw new Error('That scene is no longer in the story.'); return i; };
const free = s => { if (s.lock) throw new Error('This scene is locked. Unlock it to change it.'); return s; };
export const sceneOf = (story, id) => story.scenes.find(s => s.id === id) || null;
export function insert(story, scenes, index = story.scenes.length, { cards = [], steps = [] } = {}) {
  if (story.scenes.length + scenes.length > LIMIT.scenes) throw new Error('A story can hold up to ' + LIMIT.scenes + ' scenes.');
  const i = clampInt(index, 0, story.scenes.length);
  return put(story, [...story.scenes.slice(0, i), ...scenes, ...story.scenes.slice(i)], { cards: { ...story.cards, ...Object.fromEntries(cards.map(c => [c.id, c])) }, steps: { ...story.steps, ...Object.fromEntries(steps.map(s => [s.id, s])) } });
}
// Cuts a clip in two at a moment of its recording. Both halves remember they were one, so taking out what is between them joins them again.
function halves(s, src) {
  const part = s.part || newId(), side = p => p.at < src;
  return [{ ...s, out: src, part, points: s.points.filter(side) }, { ...unnamed(s), id: newId(), in: src, part, points: s.points.filter(p => !side(p)) }]; // the name, and so the chapter, stays where it began
}
const unnamed = s => { const c = copy(s); delete c.name; return c; };
// An output that lists its scenes keeps showing all of a clip after it was cut, and what was added inside it.
const alsoIn = (story, id, more) => { let out = null; for (const [k, o] of Object.entries(story.outputs)) if (Array.isArray(o.scenes) && o.scenes.includes(id)) (out ||= { ...story.outputs })[k] = { ...o, scenes: [...o.scenes, ...more] }; return out ? { ...story, outputs: out } : story; };
export function split(story, id, src) {
  const i = at(story, id), s = free(story.scenes[i]); if (s.kind !== 'clip' || src <= s.in || src >= s.out) return story;
  const two = halves(s, src); return alsoIn(put(story, [...story.scenes.slice(0, i), ...two, ...story.scenes.slice(i + 1)]), id, [two[1].id]);
}
// The signature step: the clip stops on one exact frame, an instruction is shown over it, and the clip carries on from that frame.
export function insertPause(story, id, src, { dur = HOLD, text = '', layers = [] } = {}) {
  const i = at(story, id), s = free(story.scenes[i]); if (s.kind !== 'clip') throw new Error('Choose a moment inside a recording. This scene has no recording frame to hold.');
  const f = clampInt(src, s.in, s.out - 1), card = { id: newId(), layers: copy(layers), subject: null, at: {} }, step = { id: newId(), text, alt: '', note: '' };
  const hold = { id: newId(), kind: 'hold', asset: s.asset, source: s.source, at: f, rate: s.rate, dur: clampInt(dur, MIN, LIMIT.dur), over: copy(s.over), card: card.id, step: step.id, show: both() };
  const mid = f <= s.in ? [hold, s] : [halves(s, f)[0], hold], rest = f <= s.in ? [] : [{ ...unnamed(s), id: newId(), in: f, part: mid[0].part, points: s.points.filter(p => p.at >= f) }];
  return { story: alsoIn(insert(put(story, [...story.scenes.slice(0, i), ...story.scenes.slice(i + 1)]), [...mid, ...rest], i, { cards: [card], steps: [step] }), id, [hold.id, ...rest.map(r => r.id)]), hold: hold.id, step: step.id, card: card.id };
}
const joins = (a, b) => a && b && a.kind === 'clip' && b.kind === 'clip' && a.part && a.part === b.part && a.source === b.source && a.out === b.in && a.rate[0] * b.rate[1] === b.rate[0] * a.rate[1] && a.vol === b.vol && JSON.stringify([a.over, a.show, !!a.lock]) === JSON.stringify([b.over, b.show, !!b.lock]);
// Drops instructions and cards nothing uses any more.
function tidy(story) {
  const steps = new Set(), cards = new Set(); for (const s of story.scenes) { if (s.step) steps.add(s.step); if (s.card) cards.add(s.card); for (const p of s.points || []) steps.add(p.step); }
  const keep = (o, ids) => Object.keys(o).every(k => ids.has(k)) ? o : Object.fromEntries(Object.entries(o).filter(([k]) => ids.has(k)));
  return { ...story, steps: keep(story.steps, steps), cards: keep(story.cards, cards), cover: story.cover && !sceneOf(story, story.cover.scene) ? null : story.cover, narration: story.narration.map(n => n.anchor && !sceneOf(story, n.anchor) ? { ...n, anchor: null } : n) };
}
export function remove(story, ids) {
  const gone = new Set([ids].flat()); for (const id of gone) free(story.scenes[at(story, id)]);
  const line = timeline(story), starts = new Map(line.items.map(x => [x.id, x.start])), out = [];
  // Narration that was placed against a removed scene stays where it plays now.
  const narration = story.narration.map(n => gone.has(n.anchor) ? { ...n, anchor: null, at: Math.max(0, (starts.get(n.anchor) || 0) + n.at) } : n);
  story.scenes.forEach((s, i) => { if (gone.has(s.id)) return; const last = out.at(-1); if (gone.has(story.scenes[i - 1]?.id) && joins(last, s)) out[out.length - 1] = { ...last, out: s.out, points: [...last.points, ...s.points] }; else out.push(s); });
  return tidy(put(story, out, { narration }));
}
export function move(story, id, to) {
  const i = at(story, id), s = free(story.scenes[i]), rest = story.scenes.filter(x => x !== s), j = clampInt(to, 0, rest.length); if (i === j) return story;
  return put(story, [...rest.slice(0, j), s, ...rest.slice(j)]);
}
// A second occurrence of the same footage. The instruction stays shared; Detach copy makes it separate.
export function duplicate(story, id) { const i = at(story, id), s = { ...copy(story.scenes[i]), id: newId(), lock: undefined, part: undefined }; return { story: insert(story, [s], i + 1), id: s.id }; }
export const change = (story, id, edit) => { const i = at(story, id), old = story.scenes[i]; if (!('lock' in edit)) free(old); const s = { ...old, ...edit, id: old.id, kind: old.kind }; if (s.dur != null) s.dur = clampInt(s.dur, MIN, LIMIT.dur); if (s.kind === 'clip' && s.out - s.in < 1) throw new Error('A clip needs some length.'); return put(story, story.scenes.map((x, k) => k === i ? s : x)); };
export const writeStep = (story, id, edit) => story.steps[id] ? { ...story, steps: { ...story.steps, [id]: { ...story.steps[id], ...edit, id } } } : story;
export const writeCard = (story, id, edit) => story.cards[id] ? { ...story, cards: { ...story.cards, [id]: { ...story.cards[id], ...edit, id } } } : story;
export const usesStep = (story, id) => story.scenes.filter(s => s.step === id || s.points?.some(p => p.step === id));
export function detach(story, id) {
  const s = sceneOf(story, id); if (!s?.step) return story; const step = { ...copy(story.steps[s.step]), id: newId() }, card = s.card && { ...copy(story.cards[s.card]), id: newId() };
  return { ...change(story, id, { step: step.id, ...card && { card: card.id } }), steps: { ...story.steps, [step.id]: step }, cards: card ? { ...story.cards, [card.id]: card } : story.cards };
}
// Another take of the same thing: the instruction, drawing, place and length stay. A clip starts at the same distance from its beginning.
export function replaceSource(story, id, { asset, source, duration = null }) {
  const s = sceneOf(story, id); if (!s?.asset) throw new Error('This scene has no capture to replace.');
  if (s.kind === 'shot') return change(story, id, { asset, source });
  const max = Math.max(1, us(duration || 0)); if (s.kind === 'hold') return change(story, id, { asset, source, at: Math.min(s.at, max - 1), over: { zooms: [], texts: [], marks: [] } });
  const len = Math.min(s.out - s.in, max), from = Math.min(s.in, max - len); return change(story, id, { asset, source, in: from, out: from + len, points: [], part: undefined, over: { zooms: [], texts: [], marks: [] } });
}

/* ---------- what each output says ---------- */
// The guide in story order. An instruction used twice is written once, where it first appears.
export function guideSteps(story, only = null) {
  const seen = new Set(), out = [], add = (step, scene, src) => { const x = story.steps[step]; if (!x || seen.has(step) || !x.text.trim()) return; seen.add(step); out.push({ n: out.length + 1, id: step, text: x.text.trim(), alt: x.alt.trim() || x.text.trim(), scene: scene.id, src }); };
  for (const s of story.scenes) { if (!s.show.guide || only && !only.includes(s.id)) continue; if (s.step) add(s.step, s, s.kind === 'hold' ? s.at : null); for (const p of [...s.points || []].sort((a, b) => a.at - b.at)) add(p.step, s, p.at); }
  return out;
}
export const stepNumber = (story, id) => guideSteps(story).find(s => s.id === id)?.n ?? null;
// When each guide step happens in the finished video, for the steps that are in it.
export function stepTimes(story, line = timeline(story)) {
  const out = []; for (const g of guideSteps(story)) { const it = line.items.find(x => x.id === g.scene); if (!it) continue; const t = g.src != null && it.scene.kind === 'clip' ? when(it, g.src) : it.start; if (t != null) out.push({ ...g, t }); }
  return out;
}
export function chapters(story, line = timeline(story)) {
  const out = line.items.filter(x => x.scene.kind === 'title' || x.scene.name).map(x => ({ t: x.start, title: (x.scene.name || x.scene.text || 'Chapter').trim(), scene: x.id }));
  if (!out.length || out[0].t > 0) out.unshift({ t: 0, title: story.title, scene: line.items[0]?.id || null }); return out;
}
// What was said, on the story's own clock. A phrase cut in two keeps each word once, on the side where most of it was spoken, and a
// held frame never shows one.
export function spoken(scene, transcript) {
  if (scene.kind !== 'clip' || !(scene.vol > 0)) return []; const { in: a, out: b } = scene, out = [];
  for (const p of transcript || []) {
    const p0 = us(p.t0), p1 = us(p.t1); if (p1 <= a || p0 >= b) continue; const words = p.text.trim().split(/\s+/).filter(Boolean); if (!words.length) continue;
    const timed = p.words?.length === words.length, mid = i => timed ? us((p.words[i].t0 + p.words[i].t1) / 2) : p0 + (p1 - p0) * (i + .5) / words.length, mine = words.map((_, i) => i).filter(i => { const m = mid(i); return m >= a && m < b; }); if (!mine.length) continue;
    out.push({ from: Math.max(a, p0), to: Math.min(b, p1), text: mine.map(i => words[i]).join(' '), ...timed && { words: mine.map(i => p.words[i]) } });
  }
  return out;
}
export function captions(line, transcripts) {
  return line.items.flatMap(it => spoken(it.scene, transcripts[it.scene.asset]).map(p => ({ t0: when(it, p.from), t1: p.to >= it.scene.out ? it.end : when(it, p.to), text: p.text, scene: it.id })).filter(c => c.t1 > c.t0));
}
// Narration on the story's clock: placed from the start, or from a scene it belongs to and moves with. It plays through held frames.
export function narrationAt(story, line = timeline(story)) {
  return story.narration.flatMap(n => { const base = n.anchor ? line.items.find(x => x.id === n.anchor)?.start : 0; if (base == null) return []; const t0 = Math.max(0, base + n.at), t1 = Math.min(line.total, t0 + n.to - n.from); return t1 > t0 ? [{ ...n, t0, t1 }] : []; }).sort((a, b) => a.t0 - b.t0);
}
export const pickScenes = (story, output) => { const o = story.outputs[output] || {}, ids = Array.isArray(o.scenes) ? new Set(o.scenes) : null; return s => s.show.video && (!ids || ids.has(s.id)); };

/* ---------- which outputs a change touches ---------- */
const hash = s => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0'); };
// Everything one output is made from. `edits` names each capture's own edit, so a new mask or trim there counts too. Private notes,
// locks and other outputs' settings are left out: changing them changes no file.
export function fingerprint(story, output, edits = {}) {
  const line = timeline(story, pickScenes(story, output)), guide = guideSteps(story), num = new Map(guide.map(g => [g.id, g.n])), { made, on, ...options } = story.outputs[output] || {}; void made; void on;
  const scene = s => { const { lock, part, show, ...x } = s; void lock; void part; void show; return [x, s.asset && edits[s.asset] || null, s.card && story.cards[s.card] || null, s.step && [story.steps[s.step]?.text, num.get(s.step) ?? null]]; };
  const film = () => [line.items.map(x => scene(x.scene)), narrationAt(story, line), story.music, story.duck, story.look, line.total], steps = () => guide.map(g => { const s = sceneOf(story, g.scene); return [g.n, g.text, g.alt, scene({ ...s, dur: 0, vol: 0 }), g.src]; });
  const parts = { video: film, vertical: film, web: () => [film(), steps(), story.title, chapters(story, line)], guide: () => [steps(), story.title, story.look], shots: () => story.scenes.filter(s => ['hold', 'shot'].includes(s.kind) && (options.scenes ? options.scenes.includes(s.id) : true)).map(s => scene({ ...s, dur: 0 })).concat([story.look]), cover: () => [story.cover, story.look, story.cover && scene({ ...sceneOf(story, story.cover.scene), dur: 0, vol: 0, step: null, name: null, ...story.cover.src != null && { in: 0, out: 0, points: null } })] };
  return hash(JSON.stringify([output, options, parts[output]()]));
}
export const isStale = (story, output, edits) => { const m = story.outputs[output]?.made; return !!m && m.print !== fingerprint(story, output, edits); };
// An export can finish after its story was closed. It leaves a note under this name, which the story reads when it is opened again.
export const madeKey = (branch, output) => `made_${branch}_${output}`;
export const markMade = (story, output, edits, more = {}) => ({ ...story, outputs: { ...story.outputs, [output]: { ...story.outputs[output], made: { print: fingerprint(story, output, edits), at: Date.now(), ...more } } } });
// Sources each asset is pinned to, for the version that is saved.
export const sourcesOf = story => Object.fromEntries(story.scenes.filter(s => s.asset && s.source).map(s => [s.asset, s.source]));

/* ---------- checking what comes from a file ---------- */
export function checkStory(d) {
  const bad = what => { throw new Error('This story can’t be read: ' + what + '.'); }, ok = (c, what) => { if (!c) bad(what); }, int = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi, str = (v, n = LIMIT.text) => typeof v === 'string' && v.length <= n, id = v => typeof v === 'string' && /^[\w:@.-]{1,200}$/.test(v), obj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  ok(obj(d) && d.v === 1 && Array.isArray(d.scenes) && obj(d.steps) && obj(d.cards) && obj(d.outputs) && Array.isArray(d.narration), 'its shape is unknown'); ok(str(d.title, 200), 'its title'); ok(d.scenes.length <= LIMIT.scenes, 'too many scenes');
  if (d.review != null) ok(obj(d.review) && ['ok', 'seen'].every(k => d.review[k] == null || obj(d.review[k]) && Object.keys(d.review[k]).length <= 5000 && Object.values(d.review[k]).every(Number.isFinite)), 'its sharing check');
  if (d.director != null) ok(obj(d.director) && Array.isArray(d.director.no) && d.director.no.length <= 2000 && d.director.no.every(id), 'its dismissed suggestions');
  const ids = new Set(), steps = Object.entries(d.steps), cards = Object.entries(d.cards); ok(steps.length <= LIMIT.steps && cards.length <= LIMIT.steps, 'too many steps');
  for (const [k, s] of steps) ok(id(k) && obj(s) && s.id === k && str(s.text) && str(s.alt) && str(s.note), 'a step'); for (const [k, c] of cards) ok(id(k) && obj(c) && c.id === k && Array.isArray(c.layers) && c.layers.length <= LIMIT.layers && c.layers.every(obj), 'a card');
  const moves = m => m == null || obj(m) && ['off', 'subtle', 'professional', 'cinematic'].includes(m.id) && ['power', 'lens'].every(k => m[k] == null || Number.isFinite(m[k]) && m[k] >= 0 && m[k] <= 100) && (m.dim == null || typeof m.dim === 'boolean'); ok(d.calm == null || typeof d.calm === 'boolean', 'its motion');
  for (const s of d.scenes) {
    ok(obj(s) && id(s.id) && !ids.has(s.id) && obj(s.show) && typeof s.show.video === 'boolean' && typeof s.show.guide === 'boolean' && (s.name == null || str(s.name, 200)) && moves(s.motion), 'a scene'); ids.add(s.id);
    if (s.kind === 'title') { ok(int(s.dur, 1, LIMIT.dur) && str(s.text) && str(s.sub), 'a title'); continue; }
    ok(['clip', 'hold', 'shot'].includes(s.kind) && id(s.asset) && id(s.source), 'a scene’s capture');
    if (s.kind !== 'shot') { const r = s.rate; ok(Array.isArray(r) && r.length === 2 && r.every(v => int(v, 1, 1e5)) && r[0] / r[1] >= .05 && r[0] / r[1] <= 100, 'a speed'); ok(obj(s.over) && ['zooms', 'texts', 'marks'].every(k => Array.isArray(s.over[k]) && s.over[k].length <= 2000 && s.over[k].every(o => obj(o) && int(o.t0, -LIMIT.dur * 10, LIMIT.dur * 100) && int(o.t1, -LIMIT.dur * 10, LIMIT.dur * 100))), 'a scene’s overlays'); }
    if (s.kind === 'clip') ok(int(s.in, 0, LIMIT.dur * 10) && int(s.out, 1, LIMIT.dur * 10) && s.out > s.in && Number.isFinite(s.vol) && s.vol >= 0 && s.vol <= 4 && Array.isArray(s.points) && s.points.length <= 2000 && s.points.every(p => obj(p) && int(p.at, 0, LIMIT.dur * 10) && p.step in d.steps), 'a clip');
    else { ok(int(s.dur, 1, LIMIT.dur) && Object.hasOwn(d.cards, s.card) && Object.hasOwn(d.steps, s.step), 'a held frame'); if (s.kind === 'hold') ok(int(s.at, 0, LIMIT.dur * 10), 'a held frame'); }
  }
  for (const n of d.narration) ok(obj(n) && id(n.id) && str(n.source, 200) && n.source.startsWith('sound:') && int(n.at, -LIMIT.dur, LIMIT.dur * 10) && int(n.from, 0, LIMIT.dur * 10) && int(n.to, 1, LIMIT.dur * 10) && n.to > n.from && (n.anchor == null || ids.has(n.anchor)), 'narration');
  ok(d.cover == null || obj(d.cover) && ids.has(d.cover.scene), 'its cover'); for (const [k, o] of Object.entries(d.outputs)) ok(OUTPUTS.some(x => x.id === k) && obj(o) && (o.scenes == null || Array.isArray(o.scenes) && o.scenes.every(id)), 'an output');
  return d;
}

/* ---------- two versions of a story ---------- */
const FIELDS = [['Cut', 'in', 'out'], ['Length', 'dur'], ['Frame', 'at'], ['Speed', 'rate'], ['Volume', 'vol'], ['Picture', 'asset', 'source'], ['Name', 'name'], ['Title', 'text', 'sub', 'style'], ['Zooms, texts and marks', 'over'], ['Motion', 'motion'], ['Steps', 'points'], ['Where it is shown', 'show']];
const equal = (a, b) => { const sort = v => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : Array.isArray(v) ? v.map(sort) : v; return JSON.stringify(sort(a) ?? null) === JSON.stringify(sort(b) ?? null); };
export const sceneTitle = (story, s) => s.kind === 'title' ? s.text || 'Title' : s.name || story.steps[s.step]?.text || '';
// What happened to every scene from one version to the next, in the order of the later one, with removed scenes where they used to be.
// A scene only counts as moved when it changed places with others that are in both; a new scene before it doesn't move it.
export function compareScenes(a, b) {
  const A = a?.scenes || [], B = b?.scenes || [], at = new Map(A.map((s, i) => [s.id, i])), both = B.filter(s => at.has(s.id)).map(s => at.get(s.id)), best = [], prev = []; // the longest run that kept its order stays put
  both.forEach((v, i) => { let lo = 0, hi = best.length; while (lo < hi) { const m = (lo + hi) >> 1; both[best[m]] < v ? lo = m + 1 : hi = m; } prev[i] = lo ? best[lo - 1] : -1; best[lo] = i; });
  const still = new Set(); for (let i = best.length ? best.at(-1) : -1; i >= 0; i = prev[i]) still.add(both[i]);
  const rows = B.map(s => { const i = at.get(s.id); if (i == null) return { id: s.id, asset: s.asset, title: sceneTitle(b, s), state: 'added', fields: [] };
    const o = A[i], fields = FIELDS.filter(([, ...k]) => k.some(x => !equal(o[x], s[x]))).map(([n]) => n); if (!equal(a.cards?.[o.card], b.cards?.[s.card])) fields.push('Drawing and framing'); if ([[o.step, s.step], ...(s.points || []).map((p, n) => [o.points?.[n]?.step, p.step])].some(([x, y]) => !equal(a.steps?.[x], b.steps?.[y]))) fields.push('Words');
    return { id: s.id, asset: s.asset, title: sceneTitle(b, s), state: fields.length ? 'changed' : still.has(i) ? 'same' : 'moved', moved: !still.has(i), fields }; });
  const have = new Set(B.map(s => s.id)); let after = null; for (const s of A) { if (have.has(s.id)) { after = s.id; continue; } const row = { id: s.id, asset: s.asset, title: sceneTitle(a, s), state: 'removed', fields: [] }, i = after == null ? -1 : rows.findIndex(r => r.id === after); rows.splice(i + 1, 0, row); after = s.id; }
  return rows;
}
// One playhead for two timelines: every scene gets as long as the longer of its two versions, and a scene that only one of them has
// leaves the other side empty meanwhile.
export function alignLines(a, b, rows) {
  const A = new Map(a.items.map(x => [x.id, x])), B = new Map(b.items.map(x => [x.id, x])), out = []; let at = 0;
  for (const r of rows) { const x = A.get(r.id) || null, y = B.get(r.id) || null; if (!x && !y) continue; const len = Math.max(x ? x.end - x.start : 0, y ? y.end - y.start : 0); out.push({ id: r.id, state: r.state === 'same' && !x !== !y ? 'changed' : r.state, title: r.title, a: x, b: y, at, len }); at += len; }
  return { parts: out, total: at };
}
