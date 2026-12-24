// Suggest first cut: reads what a story already knows (recorded clicks, sound, captions, page changes and whether the picture
// changes) and proposes edits a person can adjust, take or leave. It works on this computer, needs no model, and is only
// arithmetic: the same story and the same signals always give the same list. Nothing here changes a story except applyCut(), and
// that returns a new one.
//
//   signals: Map of asset -> { source, dur, w, h, events, sound, tr, privacy, fx, looks }
//     sound  null when the recording has none, else { hz, db, thr }     thr null: nothing stands out from a constant noise
//     looks  [{ from, to, cells, share }]  how many of 14,400 parts of the picture changed between two moments, in seconds
import * as SM from './story-model.js';
import { planZooms } from './motion.js';
import { coversAt } from './privacy.js';
const { US } = SM, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), sum = (l, f) => l.reduce((n, x) => n + f(x), 0), host = u => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } };
export const CUT = { least: 1.2, before: .7, after: 1.3, speech: .35, phrase: .25, edge: .5, small: 4, every: .5, coarse: 1, whole: .35 };
export const KINDS = { trim: ['Trim waiting time', 'scissors'], focus: ['Move closer', 'zoom-in'], chapter: ['Start a chapter', 'bookmark'], hold: ['Explain this moment', 'circle-pause'], calm: ['Calm the pointer', 'mouse-pointer-2'], highlight: ['Highlight version', 'sparkles'] };
const code = v => { const s = JSON.stringify(v); let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = (Math.imul(b, 33) ^ c) >>> 0; } return a.toString(36) + b.toString(36); }, ms = t => Math.round(t * 1000);

/* ---------- intervals, in seconds ---------- */
const merge = l => { const out = []; for (const [a, b] of l.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0])) { const p = out.at(-1); if (p && a <= p[1]) p[1] = Math.max(p[1], b); else out.push([a, b]); } return out; };
const without = (from, to, taken) => { const out = []; let at = from; for (const [a, b] of merge(taken)) { if (b <= at) continue; if (a >= to) break; if (a > at) out.push([at, a]); at = Math.max(at, b); } if (at < to) out.push([at, to]); return out; };
const meets = (l, a, b) => l.some(([x, y]) => x < b && y > a);

// The words an instruction starts from. A control's own name is used only when the caller says it may be shown.
export function stepText(e, typed, label = e.l) {
  const l = label ? `“${label}”` : '';
  switch (e.kind) {
    case 'field': return l ? `Click the ${l} field${typed ? ' and type' : ''}` : typed ? 'Click the field and type' : 'Click the field';
    case 'select': return l ? `Choose ${l}` : 'Choose an option';
    case 'check': return l ? `Tick ${l}` : 'Tick the box';
    case 'tab': return l ? `Open the ${l} tab` : 'Open the tab';
    default: return l ? `Click ${l}` : typed ? 'Click here and type' : 'Click here';
  }
}

/* ---------- what a recording says about itself ---------- */
// Stretches where something is heard, without the short dips between words.
export function heard(sound) {
  if (!sound || sound.thr == null) return null; const { db, hz, thr } = sound, out = [];
  for (let i = 0; i < db.length;) { if (db[i] < thr) { i++; continue; } let e = i; while (e < db.length && db[e] >= thr) e++; const p = out.at(-1); if (p && i / hz - p[1] < .3) p[1] = e / hz; else out.push([i / hz, e / hz]); i = e; }
  return out.filter(([a, b]) => b - a >= .05); // one click of a mouse isn't speech, but it is close to an action anyway
}
const silent = sound => { if (!sound) return true; if (sound.thr != null) return false; let top = -120; for (const v of sound.db) if (v > top) top = v; return top < -50; }; // a track that holds nothing
const ACTS = ['click', 'type', 'key', 'pick', 'scroll'];
function facts(sig) {
  const ev = (sig.events || []).filter(e => e && Number.isFinite(e.t)).sort((a, b) => a.t - b.t), acts = ev.filter(e => ACTS.includes(e.k)), pages = []; let last = null;
  for (const e of ev) { if (e.k !== 'nav' || !e.url || e.url === last) continue; last = e.url; const p = pages.at(-1), row = { t: e.t, title: (e.title || host(e.url) || 'Next page').slice(0, 120) }; if (p && e.t - p.t < 2) pages[pages.length - 1] = { ...row, t: p.t }; else pages.push(row); } // a quick redirect is one page change
  const quiet = silent(sig.sound), constant = !quiet && sig.sound.thr == null; return { ...sig, ev, acts, pages, speech: quiet ? [] : heard(sig.sound), quiet, constant, clicks: acts.filter(e => e.k === 'click' && e.x >= 0 && e.x <= 1 && e.y >= 0 && e.y <= 1), moves: ev.filter(e => (e.k === 'move' || e.k === 'click') && e.x != null) };
}
const covered = (sig, e) => coversAt(sig.privacy, e.t).some(r => e.x >= r.x - .01 && e.x <= r.x + r.w + .01 && e.y >= r.y - .01 && e.y <= r.y + r.h + .01);

// The parts of a clip where nothing is known to happen: no speech, no caption, no action, no page change, no narration over it,
// nothing drawn on it and no instruction. Whether the picture stands still there has to be looked at.
function idle(it, f, told) {
  const s = it.scene, from = s.in / US, to = s.out / US, src = t => (s.in + (t - it.start) * s.rate[0] / s.rate[1]) / US, taken = [[from - 1, from + CUT.edge], [to - CUT.edge, to + 1]]; if (f.constant) return [];
  for (const [a, b] of f.speech) taken.push([a - CUT.speech, b + CUT.speech]); for (const p of f.tr || []) if (p.text?.trim()) taken.push([p.t0 - CUT.phrase, p.t1 + CUT.phrase]);
  for (const e of f.acts) taken.push([e.t - CUT.before, e.t + CUT.after]); for (const p of f.pages) taken.push([p.t - CUT.before, p.t + CUT.after]); for (const p of s.points || []) taken.push([p.at / US - 1.5, p.at / US + 1.5]);
  for (const n of told) if (n.t0 < it.end && n.t1 > it.start) taken.push([src(n.t0) - .3, src(n.t1) + .3]);
  for (const k of ['texts', 'marks']) for (const x of s.over?.[k] || []) taken.push([x.t0 / US - .2, x.t1 / US + .2]); for (const z of s.over?.zooms || []) if (!z.auto) taken.push([z.t0 / US - .2, z.t1 / US + .2]);
  return without(from, to, taken).filter(([a, b]) => b - a >= CUT.least);
}
// The moments of each recording that have to be looked at, oldest first, as pairs of neighbours.
export function scanPlan(story, signals) {
  const line = SM.timeline(story), told = SM.narrationAt(story, line), out = new Map();
  for (const [asset, sig] of signals) {
    const f = facts(sig), at = new Set(), pairs = new Map(), run = (a, b, step) => { const n = Math.max(1, Math.round((b - a) / step)); let p = null; for (let i = 0; i <= n; i++) { const t = Math.min(Math.max(0, f.dur - .05), ms(a + (b - a) * i / n) / 1000); at.add(t); if (p != null && t > p) pairs.set(p + '|' + t, [p, t]); p = t; } };
    for (const it of line.items) { const s = it.scene; if (s.asset !== asset || s.kind !== 'clip' || s.lock) continue; for (const [a, b] of idle(it, f, told)) run(a, b, CUT.every); if (!f.pages.length) run(s.in / US, s.out / US, CUT.coarse); }
    if (at.size) out.set(asset, { times: [...at].sort((a, b) => a - b), pairs: [...pairs.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]) });
  }
  return out;
}

/* ---------- suggestions ---------- */
// Returns { list, notes }. Every suggestion: { id, kind, scene, asset, a, b, why, ...what can be adjusted }, in recording seconds.
export function suggest(story, signals) {
  const line = SM.timeline(story), told = SM.narrationAt(story, line), no = new Set(story.director?.no || []), F = new Map([...signals].map(([k, v]) => [k, facts(v)])), list = [], notes = [], times = new Map(), note = (kind, why) => { if (!notes.some(n => n.kind === kind && n.why === why)) notes.push({ kind, why }); };
  const clips = line.items.filter(x => x.scene.kind === 'clip' && F.has(x.scene.asset)), locked = clips.filter(x => x.scene.lock), over = (it, a, b) => { const p = SM.when(it, SM.us(a)) ?? it.start, q = SM.when(it, SM.us(b)) ?? it.end; return told.some(n => n.t0 < q && n.t1 > p); };
  // The same footage can be in a story twice. The name of a suggestion counts occurrences, so it doesn't depend on scene ids.
  const add = (kind, it, a, b, more, key = []) => { const base = code([kind, it.scene.asset, it.scene.source, ms(a), ms(b), key]), n = times.get(base) || 0; times.set(base, n + 1); const row = { id: `${kind}-${base}-${n}`, kind, scene: it.scene.id, asset: it.scene.asset, a, b, at: it.start + Math.max(0, Math.round((SM.us(a) - it.scene.in) * it.scene.rate[1] / it.scene.rate[0])), ...more }; if (!no.has(row.id)) list.push(row); };
  for (const it of clips) {
    const s = it.scene, f = F.get(s.asset), from = s.in / US, to = s.out / US, rate = SM.speed(s); if (s.lock) continue; const inside = e => e.t >= from && e.t < to, toSrc = t => from + t * rate, toOwn = t => (t - from) / rate;
    /* waiting time: nothing heard, nothing done, and the picture was looked at and stood still */
    const looks = (f.looks || []).filter(x => x.to > from && x.from < to), seen = merge(looks.filter(x => x.to - x.from <= CUT.every * 1.6).map(x => [x.from, x.to])), busy = looks.filter(x => x.cells >= CUT.small).map(x => [x.from - .2, x.to + .4]), room = idle(it, f, told);
    for (const [wa, wb] of room) for (const [sa, sb] of seen.map(([a, b]) => [Math.max(a, wa), Math.min(b, wb)]).filter(([a, b]) => b > a)) for (const [a, b] of without(sa, sb, busy)) if (b - a >= CUT.least && (b - a) / rate >= .8) add('trim', it, a, b, { min: a, max: b, saves: (b - a) / rate, why: f.quiet ? 'The picture doesn’t change and nothing is clicked.' : 'Nothing is said, nothing is clicked and the picture doesn’t change.' });
    if (f.constant) note('trim', 'There is a constant sound such as music or a fan, so quiet stretches can’t be told apart.');
    /* related clicks close together */
    const acts = []; let click = null; for (const e of f.acts) { if (!inside(e)) continue; if (e.k === 'click' && e.x != null) { click = covered(f, e) || !f.clicks.includes(e) ? null : e; if (click) acts.push({ t: e.t, x: e.x, y: e.y, e }); } else if (e.k === 'type' && click) acts.push({ t: e.t, x: click.x, y: click.y, e }); }
    const groups = []; for (const p of acts) { const g = groups.at(-1); if (g && toOwn(p.t) - toOwn(g.at(-1).t) <= 3) g.push(p); else groups.push([p]); }
    for (const g of groups) {
      const xs = g.map(p => p.x), ys = g.map(p => p.y), w = Math.max(...xs) - Math.min(...xs), hh = Math.max(...ys) - Math.min(...ys); if (g.length < 2 || w > .45 || hh > .45) continue; const scale = Math.round(clamp(.62 / Math.max(w + .12, hh + .12, .3), 1.25, 2) * 20) / 20;
      const [z] = planZooms(g.map(p => ({ t: toOwn(p.t), x: p.x, y: p.y })), { total: toOwn(to), scale, ramp: .4 }); if (!z) continue; const a = Math.max(from, toSrc(z.t0)), b = Math.min(to, toSrc(z.t1)), mine = (s.over?.zooms || []).filter(x => x.t0 / US < b && x.t1 / US > a);
      if (s.motion?.id === 'off') { note('focus', 'Motion is switched off for some scenes, so nothing moves there.'); continue; } if (mine.length) { note('focus', mine.some(x => !x.auto) ? 'Zooms you placed by hand were left alone.' : 'The picture already follows the clicks in some scenes.'); continue; }
      const n = g.filter(p => p.e.k === 'click').length, typed = g.length > n; add('focus', it, a, b, { scale, zoom: { fx: z.fx, fy: z.fy, ramp: z.ramp, glide: z.glide, ...z.pts && { pts: z.pts.map(p => ({ ...p, t: SM.us(toSrc(p.t)) })) } }, why: n > 1 ? `${n} clicks close together${typed ? ' and some typing' : ''}.` : 'A click followed by typing in the same place.' });
    }
    /* a new page, or a new picture when no pages were recorded */
    const named = t => clips.concat(line.items.filter(x => x.scene.kind === 'title')).some(x => { const u = SM.when(it, SM.us(t)) ?? (t <= from ? it.start : it.end); return (x.scene.kind === 'title' || x.scene.name) && Math.abs((x.scene.kind === 'title' ? x.end : x.start) - u) < 1.5 * US; });
    const whole = looks.filter(x => x.share >= CUT.whole), turns = f.pages.length ? f.pages.map((p, i) => ({ t: p.t, title: p.title, first: !i, why: i ? 'The recording moves to another page.' : 'This is where the recording starts.' })) : whole.filter((x, i) => !i || x.from - whole[i - 1].from > 8).map(x => ({ t: x.to, title: '', why: 'The whole picture changes here.' }));
    for (const p of turns) {
      const t = p.first && p.t <= from ? from : p.t; if (t < from || t >= to - 1 || p.first && it.start > 0 && t === from || named(t)) continue; const begin = t - from < .3 ? from : t; if (told.length && begin > from && over(it, begin - .05, begin + .05)) { note('chapter', 'A page change under narration was left alone.'); continue; }
      add('chapter', it, begin, Math.min(to, begin + 3), { text: p.title, as: 'chapter', why: p.why }, [p.title]);
    }
    /* trying again, going back and forth, or many controls in one place */
    let free = -Infinity; for (let i = 0; i < f.clicks.length; i++) {
      const e = f.clicks[i]; if (!inside(e) || e.t < free) continue; const near = (q, r) => Math.hypot(q.x - e.x, q.y - e.y) < r, next = f.clicks.slice(i, i + 12).filter(q => q.t < to && q.t - e.t < 5), again = next.filter((q, k) => near(q, .035) && (!k || q.t - next[k - 1].t > .35)), many = next.filter((q, k) => near(q, .22) && !next.slice(0, k).some(p => Math.hypot(q.x - p.x, q.y - p.y) < .03));
      const before = f.moves.filter(m => m.t > e.t - 7 && m.t < e.t), rest = f.acts.filter(q => q.t < e.t).at(-1), wait = e.t - Math.max(from, rest?.t ?? from), close = before.filter(m => near(m, .16) && m.t > (rest?.t ?? -1)); let turnsBack = 0; for (let k = 2; k < close.length; k++) if ((close[k].x - close[k - 1].x) * (close[k - 1].x - close[k - 2].x) < 0 || (close[k].y - close[k - 1].y) * (close[k - 1].y - close[k - 2].y) < 0) turnsBack++;
      const why = again.length >= 3 ? `The same place is clicked ${again.length} times.` : wait >= 3.5 && close.length >= 6 && turnsBack >= 3 ? 'The pointer goes back and forth here before the click.' : many.length >= 4 ? `${many.length} controls close together are used here.` : ''; if (!why) continue;
      const t = Math.max(from, e.t - .12); free = e.t + 6; if (line.items.some(x => x.scene.kind === 'hold' && x.scene.asset === s.asset && Math.abs(x.scene.at / US - e.t) < 1.5)) continue; if (over(it, t - .05, t + .05)) { note('hold', 'A moment under narration was left alone.'); continue; }
      const typed = f.acts.find(q => q.t > e.t)?.k === 'type'; add('hold', it, t, t, { text: stepText(e, typed, covered(f, e) ? '' : e.l), dur: 2.5, spot: covered(f, e) || !f.w ? null : (e.r?.[2] > 0 ? e.r : [e.x - .03, e.y - .04, .06, .08]).concat(f.w, f.h), why });
    }
  }
  /* a pointer that wanders: one suggestion per recording, because its look is one setting */
  for (const [asset, f] of F) {
    const mine = clips.filter(x => x.scene.asset === asset && !x.scene.lock); if (!mine.length) continue; if (f.moves.length < 4) { note('calm', 'The pointer is part of the picture in some recordings, so it can’t be calmed.'); continue; }
    const wander = []; let run = null; const end = () => { if (run && run.b - run.a >= 2 && run.far > 1.6 && run.far > 3 * Math.hypot(run.x1 - run.x0, run.y1 - run.y0)) wander.push([run.a, run.b]); run = null; };
    for (const m of f.moves) { if (m.k === 'click' || run && m.t - run.b > 1.2) { end(); if (m.k === 'click') continue; } if (!run) run = { a: m.t, b: m.t, x0: m.x, y0: m.y, x1: m.x, y1: m.y, far: 0 }; else { run.far += Math.hypot(m.x - run.x1, m.y - run.y1); run.b = m.t; run.x1 = m.x; run.y1 = m.y; } } end();
    const it = mine.find(x => wander.some(([a, b]) => a < x.scene.out / US && b > x.scene.in / US)); if (!it) continue; const hit = wander.find(([a, b]) => a < it.scene.out / US && b > it.scene.in / US), fx = f.fx || {}; if (fx.cursor === false) { note('calm', 'The pointer isn’t shown, so there is nothing to calm.'); continue; }
    if ((fx.smooth ?? 50) >= 85 && !fx.trail && !fx.blur) { note('calm', 'The pointer is already as calm as it can be.'); continue; } add('calm', it, Math.max(hit[0], it.scene.in / US), Math.min(hit[1], it.scene.out / US), { count: wander.length, why: `It wanders ${wander.length === 1 ? 'here' : wander.length + ' times'} without clicking. Clicks stay as visible as they are.` });
  }
  const all = [...F.values()]; if (locked.length) note('all', locked.length === 1 ? 'One locked scene was left alone.' : `${locked.length} locked scenes were left alone.`);
  if (all.length && !all.some(f => f.clicks.length)) { note('focus', 'No clicks were recorded, so there is nothing to move closer to. Record a tab to have them.'); note('hold', 'Without recorded clicks, hesitation can’t be seen. Use Insert pause where something needs explaining.'); }
  if (all.length && all.every(f => f.quiet)) note('trim', 'There is no sound, so waiting time was found from the picture and the clicks alone.');
  const h = highlights(story, F, line); if (h.parts) { const id = 'highlight-' + code(h.parts.map(p => [p.asset, ms(p.a), ms(p.b)])); if (!no.has(id)) list.push({ id, kind: 'highlight', at: line.total + 1, scene: h.parts[0].scene, asset: h.parts[0].asset, a: h.parts[0].a, b: h.parts[0].b, parts: h.parts, dur: h.dur, why: h.why }); } else note('highlight', h.why);
  list.sort((p, q) => p.at - q.at || (p.id < q.id ? -1 : 1)); return { list, notes };
}

/* ---------- the short version ---------- */
function highlights(story, F, line) {
  const total = line.total / US; if (total < 20) return { why: 'The story is short already, so a highlight version wouldn’t save anything.' }; const found = [];
  let part = 0; for (const it of line.items) { if (it.scene.kind === 'title' || it.scene.name) part++; const f = F.get(it.scene.asset), s = it.scene; if (s.kind !== 'clip' || !f) continue; let last = null; for (const e of f.clicks) { if (e.t < s.in / US || e.t >= s.out / US) continue; if (last && e.t - last.t < 1 && Math.hypot(e.x - last.x, e.y - last.y) < .04) continue; last = e; const page = part + f.pages.filter(p => p.t <= e.t).length, after = f.clicks.find(q => q.t > e.t + .6); found.push({ it, e, page, score: (e.l ? 2 : 0) + (['link', 'check', 'select'].includes(e.kind) ? 1 : 0) + (!after || after.t - e.t > 3 ? 1.5 : 0) + (f.pages.some(p => p.t > e.t && p.t - e.t < 2.5) ? 2 : 0) }); } }
  if (found.length < 2) return { why: 'There are too few clicks to tell which moments matter most.' };
  const goal = Math.min(60, total * .45), pages = [...new Set(found.map(x => x.page))], picked = []; let used = 0; const rank = found.slice().sort((p, q) => q.score - p.score || p.it.start - q.it.start || p.e.t - q.e.t);
  const take = x => { if (picked.includes(x) || used + 2.8 > goal && picked.length > 1) return; picked.push(x); used += 2.8; }; for (const p of pages) { const best = rank.find(x => x.page === p); if (best) take(best); } for (const x of rank) take(x);
  const parts = []; for (const it of line.items) { const s = it.scene, mine = picked.filter(x => x.it === it).map(x => [Math.max(s.in / US, x.e.t - 1.1), Math.min(s.out / US, x.e.t + 1.7)]); for (const [a, b] of merge(mine.map(([a, b]) => [a, b + .6]))) parts.push({ scene: s.id, asset: s.asset, a, b: Math.min(s.out / US, b - .6) }); }
  const made = highlightStory(story, parts), dur = SM.timeline(made).total / US; if (dur > total * .75) return { why: 'The important moments fill most of the story, so a highlight version wouldn’t be much shorter.' };
  return { parts, dur, why: `The ${picked.length} moments that matter most${pages.length > 1 ? `, from ${pages.length} parts` : ''}${story.narration.length ? '. Narration isn’t included, because it wouldn’t fit the shorter pictures' : ''}.` };
}
// A story with only those moments. Titles, screenshots and held frames inside them stay.
export function highlightStory(story, parts) {
  const scenes = []; for (const s of story.scenes) { if (!s.show.video) continue; const mine = parts.filter(p => p.scene === s.id); if (s.kind === 'clip') mine.forEach((p, i) => { const a = Math.max(s.in, SM.us(p.a)), b = Math.min(s.out, SM.us(p.b)); if (b > a) scenes.push({ ...structuredClone(s), id: i ? `${s.id}.h${i}` : s.id, part: undefined, lock: undefined, in: a, out: b, name: i ? undefined : s.name, points: (s.points || []).filter(q => q.at >= a && q.at < b) }); }); else if (s.kind !== 'hold' || parts.some(p => p.asset === s.asset && s.at >= SM.us(p.a) && s.at <= SM.us(p.b))) scenes.push(structuredClone(s)); }
  const steps = new Set(scenes.flatMap(s => [s.step, ...(s.points || []).map(p => p.step)])), cards = new Set(scenes.map(s => s.card)), only = (o, ids) => Object.fromEntries(Object.entries(o).filter(([k]) => ids.has(k))), ids = new Set(scenes.map(s => s.id));
  return { ...story, scenes, steps: only(story.steps, steps), cards: only(story.cards, cards), narration: [], cover: story.cover && ids.has(story.cover.scene) ? story.cover : null, outputs: Object.fromEntries(Object.entries(story.outputs).map(([k, { made, scenes: some, ...o }]) => { void made; void some; return [k, o]; })), director: undefined };
}

/* ---------- applying ---------- */
// Takes what a person changed about a suggestion, inside what is safe: a trim can only get shorter than the empty stretch it was found in.
export function adjust(p, patch = {}) {
  const q = { ...p }; if (p.kind === 'trim') { const least = Math.min(.3, p.b - p.a); q.a = clamp(+(patch.a ?? p.a), p.min, p.max - least); q.b = clamp(+(patch.b ?? p.b), q.a + least, p.max); }
  if (p.kind === 'focus') q.scale = clamp(+(patch.scale ?? p.scale), 1.05, 3); if (p.kind === 'hold') { q.text = String(patch.text ?? p.text).slice(0, 400); q.dur = clamp(+(patch.dur ?? p.dur) || 2.5, .5, 30); } if (p.kind === 'chapter') { q.text = String(patch.text ?? p.text).slice(0, 200); q.as = (patch.as ?? p.as) === 'title' ? 'title' : 'chapter'; } return q;
}
// Two suggestions can want the same moment. What explains or names something wins over a move, and both win over a cut.
export function settle(chosen) {
  const by = k => chosen.filter(p => p.kind === k), out = by('chapter').concat(by('calm')), left = []; for (const p of by('hold')) { const other = out.find(q => q.kind === 'hold' && q.scene === p.scene && Math.abs(q.a - p.a) < 3); other ? left.push({ id: p.id, why: 'Another pause is close by.' }) : out.push(p); }
  for (const p of by('focus')) out.push(p);
  for (const p of by('trim')) { const taken = out.filter(q => q.scene === p.scene && ['focus', 'hold', 'chapter'].includes(q.kind)).map(q => q.kind === 'focus' ? [q.a, q.b] : [q.a - .3, q.a + .5]), rest = without(p.a, p.b, taken).sort((x, y) => y[1] - y[0] - (x[1] - x[0]) || x[0] - y[0])[0]; if (!rest || rest[1] - rest[0] < .5) left.push({ id: p.id, why: 'The picture moves closer at that moment.' }); else out.push({ ...p, a: rest[0], b: rest[1], saves: p.saves * (rest[1] - rest[0]) / (p.b - p.a) }); }
  return { list: out, left };
}
// data: this project's edit of each recording. Works backwards through every clip, so earlier moments keep their place.
export function applyCut(story, data, chosen) {
  const { list, left } = settle(chosen), line = SM.timeline(story), told = SM.narrationAt(story, line), cuts = [], adds = []; let st = story, d = data;
  for (const p of list.filter(p => p.kind === 'calm')) d = { ...d, [p.asset]: { ...d[p.asset], fx: { ...d[p.asset]?.fx, smooth: Math.max(85, d[p.asset]?.fx?.smooth ?? 0), trail: 0, blur: 0 } } };
  for (const it of line.items) {
    const mine = list.filter(p => p.scene === it.id && p.kind !== 'calm' && p.kind !== 'highlight'); if (!mine.length) continue; if (it.scene.lock) { mine.forEach(p => left.push({ id: p.id, why: 'The scene is locked.' })); continue; } const at = t => SM.when(it, SM.us(t)) ?? (SM.us(t) <= it.scene.in ? it.start : it.end);
    const zooms = mine.filter(p => p.kind === 'focus').map(p => ({ t0: SM.us(p.a), t1: SM.us(p.b), scale: p.scale, ...p.zoom, auto: true })); // overlays are kept in microseconds of the recording
    if (zooms.length) { const s = SM.sceneOf(st, it.id); st = SM.change(st, it.id, { over: { ...s.over, zooms: [...s.over?.zooms || [], ...zooms].sort((a, b) => a.t0 - b.t0) } }); }
    for (const p of mine.filter(p => p.kind !== 'focus').sort((p, q) => q.a - p.a || (p.kind === 'chapter' ? -1 : 1))) {
      const id = it.id, u = SM.us(p.a), after = () => st.scenes[st.scenes.findIndex(s => s.id === id) + 1];
      if (p.kind === 'trim') { const v = SM.us(p.b); st = SM.split(st, id, v); st = SM.split(st, id, u); st = SM.remove(st, after().id); cuts.push([at(p.a), at(p.b)]); }
      else if (p.kind === 'hold') { const [x, y, w, hh, W, H] = p.spot || [], layers = p.spot ? [{ id: SM.newId(), t: 'rect', x1: (x - .008) * W, y1: (y - .012) * H, x2: (x + w + .008) * W, y2: (y + hh + .012) * H, color: '#ff453a', w: 4 }] : []; st = SM.insertPause(st, id, u, { dur: SM.us(p.dur), text: p.text.trim(), layers }).story; adds.push([at(p.a), SM.us(p.dur)]); }
      else { // a chapter begins with the scene that carries its name, or with a card
        const s = SM.sceneOf(st, id), first = u <= s.in; if (!first) st = SM.split(st, id, u); const target = first ? id : after().id, name = p.text.trim() || 'Next part'; if (p.as === 'title') { const card = SM.titleScene(name); st = SM.insert(st, [card], st.scenes.findIndex(x => x.id === target)); adds.push([at(p.a), card.dur]); } else st = SM.change(st, target, { name });
      }
    }
  }
  // Narration stays with the picture it was spoken over.
  if (told.length && (cuts.length || adds.length)) { const moved = t => t - sum(cuts, ([a, b]) => Math.max(0, Math.min(t, b) - a)) + sum(adds.filter(([at]) => at <= t), x => x[1]), now = new Map(SM.timeline(st).items.map(x => [x.id, x.start])); st = { ...st, narration: st.narration.map(n => { const was = told.find(x => x.id === n.id); if (!was) return n; const t = moved(was.t0), base = n.anchor != null && now.has(n.anchor) ? now.get(n.anchor) : null; return base == null ? { ...n, anchor: null, at: t } : { ...n, at: t - base }; }) }; }
  return { story: st, data: d, left };
}
