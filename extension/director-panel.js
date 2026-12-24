// The side of Suggest first cut a person sees: it listens to and looks at the recordings of the story in the background, lists what
// it found with the reason and the time, plays each one before and after, and applies what is ticked as one step. The list itself
// comes from director.js, which is asked again whenever the story changes, so an old suggestion can never be applied to a new edit.
import { h, icon, toast, clock } from './ui.js';
import { suggest, scanPlan, applyCut, adjust, highlightStory, KINDS } from './director.js';
import { statsOf } from './peaks.js';
import { createBranch, readStory, saveStory } from './project-store.js';
import * as SM from './story-model.js';
const { US } = SM, secs = t => (Math.round(t * 10) / 10).toFixed(1) + ' s', NAMES = { all: 'Locked', trim: 'Waiting time', focus: 'Moving closer', chapter: 'Chapters', hold: 'Explaining', calm: 'Pointer', highlight: 'Highlights' };

export function createDirector(A) {
  const { D, edit } = A, R = { state: 'idle', p: 0, text: '', on: new Map(), patch: new Map(), open: new Set(), looks: new Map(), sound: new Map(), job: null, error: '', was: null, list: [], notes: [] };
  const used = () => [...new Set(D.story.scenes.filter(s => s.kind === 'clip' && s.show.video).map(s => s.asset))].filter(id => A.assets.get(id)?.kind === 'video'), keyOf = id => id + '|' + (D.story.scenes.find(s => s.asset === id)?.source || '');
  const signals = (data = D.data) => new Map(used().map(id => { const a = A.assets.get(id), key = keyOf(id), st = data[id] === D.data[id] ? a.state : { ...a.state, ...data[id] }; return [id, { source: key, dur: st.dur, w: a.rec.w || st.vw, h: a.rec.h || st.vh, events: a.rec.events, sound: R.sound.get(key) ?? null, tr: st.tr, privacy: st.privacy, fx: st.fx, looks: [...(R.looks.get(key) || new Map()).values()] }]; }));
  const missing = sig => { const out = new Map(); for (const [id, p] of scanPlan(D.story, sig)) { const have = R.looks.get(keyOf(id)) || new Map(), pairs = p.pairs.filter(([a, b]) => !have.has(a + '|' + b)); if (pairs.length) out.set(id, { pairs, times: [...new Set(pairs.flat())].sort((a, b) => a - b) }); } return out; };
  // Asked again after every change. What was ticked stays ticked as long as it is still true.
  function refresh() { if (R.state !== 'ready') return; const stamp = [D.story, D.data, R.looks.size]; if (R.was && stamp.every((x, i) => x === R.was[i])) return; R.was = stamp; const sig = signals(), r = suggest(D.story, sig); R.list = r.list; R.notes = r.notes; R.unseen = missing(sig).size > 0; for (const p of R.list) if (!R.on.has(p.id)) R.on.set(p.id, !['hold', 'highlight'].includes(p.kind)); }
  const chosen = () => R.list.filter(p => p.kind !== 'highlight' && R.on.get(p.id)).map(p => adjust(p, R.patch.get(p.id)));

  async function look(id, { times, pairs }, job, progress) {
    const key = keyOf(id), w = new Worker(new URL('./director.worker.js', import.meta.url), { type: 'module' }); job.stop = () => w.terminate();
    return new Promise((ok, no) => { job.signal.addEventListener('abort', () => { w.terminate(); no(job.signal.reason); }, { once: true }); w.onerror = e => { e.preventDefault?.(); no(new Error('This recording could not be read.')); }; w.onmessage = ({ data }) => { if (data.p != null) return progress(data.p); w.terminate(); if (data.error) return no(new Error(data.error)); const have = R.looks.get(key) || new Map(); for (const x of data.looks) have.set(x.from + '|' + x.to, x); R.looks.set(key, new Map(have)); ok(); }; w.postMessage({ blob: A.assets.get(id).rec.blob, times, pairs }); });
  }
  async function start() {
    if (R.job) return; const ids = used(); R.error = ''; if (!ids.length) { R.state = 'empty'; return A.paintPanel(); } const ac = new AbortController(), job = R.job = { signal: ac.signal, cancel: () => ac.abort(new DOMException('Cancelled', 'AbortError')) }; R.state = 'busy'; const stop = () => { if (ac.signal.aborted) throw ac.signal.reason; }, tell = (p, text) => { R.p = p; R.text = text; paintBusy(); }; tell(0, 'Listening for quiet moments'); A.paintPanel();
    try {
      for (const [i, id] of ids.entries()) { const key = keyOf(id); if (R.sound.has(key)) continue; const p = await A.readPeaks(id); while (!p.done) { stop(); await new Promise(r => setTimeout(r, 60)); tell(.4 * (i + Math.min(.95, (p.list[0]?.until || 0) / A.assets.get(id).state.dur)) / ids.length, 'Listening for quiet moments'); } stop(); R.sound.set(key, p.list.length ? statsOf(p.list.map(x => [x, 1])) : null); }
      const plan = [...missing(signals())], all = plan.reduce((n, [, p]) => n + p.times.length, 0) || 1; let done = 0; for (const [id, p] of plan) { stop(); try { await look(id, p, job, q => tell(.4 + .6 * (done + q * p.times.length) / all, 'Checking where the picture stands still')); } catch (e) { if (ac.signal.aborted) throw e; console.warn(e); R.error = `“${A.nameOf(id)}” couldn’t be looked at, so its waiting time isn’t suggested.`; } done += p.times.length; }
      R.state = 'ready'; R.was = null; refresh();
    } catch (e) { if (!ac.signal.aborted) { console.warn(e); R.error = 'The recordings couldn’t be read. Try again.'; } R.state = R.list.length ? 'ready' : 'idle'; } finally { R.job = null; A.paintPanel(); }
  }
  const cancel = () => R.job?.cancel();
  let bar = null, says = null; const paintBusy = () => { if (bar) { bar.value = R.p; if (says.textContent !== R.text) says.textContent = R.text; } };

  /* ---------- playing it ---------- */
  function play(p, after) {
    const q = adjust(p, R.patch.get(p.id)), lead = 1.2 * US; if (q.kind === 'highlight') { const st = highlightStory(D.story, q.parts); return A.tryOut(st, D.data, 0, SM.timeline(st).total, 'Highlight version'); }
    const line = SM.timeline(D.story), it = line.items.find(x => x.id === q.scene); if (!it) return; const t = src => SM.when(it, SM.us(src)) ?? it.end, from = Math.max(0, t(q.a) - lead), end = t(q.b); if (!after) return A.tryOut(D.story, D.data, from, Math.min(line.total, end + lead), 'Before');
    const r = applyCut(D.story, D.data, [q]), total = SM.timeline(r.story).total; A.tryOut(r.story, r.data, from, Math.min(total, q.kind === 'trim' ? t(q.a) + lead : q.kind === 'hold' ? t(q.a) + SM.us(q.dur) + lead : q.kind === 'chapter' ? t(q.a) + (q.as === 'title' ? 2.5 * US : 0) + lead : end + lead), 'After');
  }

  /* ---------- changing the story ---------- */
  function apply(only = null) {
    refresh(); const want = only ? [adjust(only, R.patch.get(only.id))].filter(p => R.list.some(x => x.id === p.id)) : chosen(); if (!want.length) return toast('Nothing is ticked, or the story has changed. Look at the list again.'); let left = [], before = SM.timeline(D.story).total;
    if (!edit((st, data) => { const r = applyCut(st, data, want); left = r.left; return { story: SM.checkStory(settled(r.story, r.data, want)), data: r.data }; }, want.length === 1 ? KINDS[want[0].kind][0] : 'First cut')) return; const n = want.length - left.length, saved = before - SM.timeline(D.story).total;
    toast(`${n} ${n === 1 ? 'suggestion' : 'suggestions'} applied` + (saved > US / 10 ? `, ${secs(saved / US)} shorter` : '') + (left.length ? `. ${left.length} left out: ${left[0].why.toLowerCase()}` : ''), { tone: 'ok', ms: 8000, action: { label: 'Undo', run: A.undo } });
  }
  // What you kept of a trimmed stretch was your choice, so it isn't offered again.
  function settled(st, data, want) { const cut = want.filter(p => p.kind === 'trim'); if (!cut.length) return st; const again = suggest(st, signals(data)).list.filter(x => x.kind === 'trim' && cut.some(p => p.asset === x.asset && x.a >= p.min - .05 && x.b <= p.max + .05)).map(x => x.id); return again.length ? { ...st, director: { no: [...st.director?.no || [], ...again].slice(-2000) } } : st; }
  const dismiss = p => { if (edit(st => ({ ...st, director: { no: [...st.director?.no || [], p.id].slice(-2000) } }), 'Dismiss suggestion', { keep: true })) toast('Dismissed. It won’t come back unless that part changes.', { action: { label: 'Undo', run: A.undo } }); };
  const branch = A.guarded(async p => { await A.flush(); const st = SM.checkStory(highlightStory(D.story, p.parts)), b = await createBranch(D.ctx, 'Highlights'), ctx = { project: D.ctx.project, branch: b.id }, at = await readStory(ctx); await saveStory(ctx, { ...st, outputs: st.outputs }, { head: at.head, base: at.base, sources: SM.sourcesOf(st) }); toast(`The branch “Highlights” is ${clock(p.dur)} long. This one stays as it is.`, { tone: 'ok', ms: 0, action: { label: 'Open it', run: () => A.go(ctx) } }); });

  /* ---------- the panel ---------- */
  const small = (label, ic, run, more = {}) => h('button', { class: 'btn ghost sm', type: 'button', onclick: run, ...more }, ic && icon(ic, 'i sm'), label);
  const num = (label, value, run, o) => h('label', { class: 'fld' }, h('span', {}, label), h('input', { class: 'field tnum', type: 'number', step: .1, value: +value.toFixed(1), 'aria-label': label, ...o, onchange: e => { if (Number.isFinite(+e.target.value)) run(+e.target.value); A.paintPanel(); } }));
  function tune(p, q) {
    const set = patch => R.patch.set(p.id, { ...R.patch.get(p.id), ...patch }), start = p.kind === 'trim' && (SM.timeline(D.story).items.find(x => x.id === p.scene)?.scene.in || 0) / US; void start;
    if (p.kind === 'trim') return h('div', { class: 'two' }, num('Keep before (s)', q.a - p.min, v => set({ a: p.min + v }), { min: 0, max: +(p.max - p.min - .3).toFixed(1) }), num('Keep after (s)', p.max - q.b, v => set({ b: p.max - v }), { min: 0, max: +(p.max - p.min - .3).toFixed(1) }));
    if (p.kind === 'focus') { const o = h('output', {}, q.scale.toFixed(2) + '×'); return h('label', { class: 'fld' }, h('span', {}, 'How close', o), h('input', { type: 'range', min: 1.05, max: 3, step: .05, value: q.scale, 'aria-label': 'How close', oninput: e => { set({ scale: +e.target.value }); o.textContent = (+e.target.value).toFixed(2) + '×'; } })); }
    if (p.kind === 'hold') return h('div', { class: 'stack' }, h('label', { class: 'fld' }, h('span', {}, 'Instruction'), h('textarea', { class: 'field', rows: 2, maxLength: 400, value: q.text, oninput: e => set({ text: e.target.value }) })), num('Hold for (seconds)', q.dur, v => set({ dur: v }), { min: .5, max: 30, step: .5 }));
    if (p.kind === 'chapter') return h('div', { class: 'stack' }, h('label', { class: 'fld' }, h('span', {}, 'Name'), h('input', { class: 'field', value: q.text, placeholder: 'Next part', maxLength: 200, oninput: e => set({ text: e.target.value }) })), h('div', { class: 'seg', role: 'group', 'aria-label': 'Shown as' }, [['chapter', 'Chapter'], ['title', 'Title card']].map(([v, t]) => h('button', { type: 'button', 'aria-pressed': q.as === v, onclick: () => { set({ as: v }); A.paintPanel(); } }, t))));
    return null;
  }
  const titleOf = q => q.kind === 'trim' ? `Trim ${secs((q.b - q.a) / (q.b0 - q.a0) * q.saves)} of waiting` : q.kind === 'chapter' ? (q.as === 'title' ? 'Title card' : 'Chapter') + (q.text ? ` “${q.text}”` : '') : q.kind === 'focus' ? `Move closer, ${q.scale.toFixed(2)}×` : KINDS[q.kind][0];
  function card(p) {
    const q = { ...adjust(p, R.patch.get(p.id)), a0: p.a, b0: p.b }, name = titleOf(q), line = SM.timeline(D.story), it = line.items.find(x => x.id === p.scene), t = s => it ? SM.when(it, SM.us(s)) ?? it.end : 0, moment = ['hold', 'chapter'].includes(p.kind), when = clock(t(q.a) / US) + (moment ? '' : '–' + clock(t(q.b) / US)), open = R.open.has(p.id), body = open && tune(p, q), can = p.kind !== 'calm', seen = !(p.kind === 'chapter' && q.as !== 'title');
    return h('li', { class: 'cut' + (R.on.get(p.id) ? ' on' : ''), dataset: { id: p.id, kind: p.kind } }, h('label', { class: 'cut-top' }, h('input', { type: 'checkbox', class: 'check', checked: !!R.on.get(p.id), onchange: e => { R.on.set(p.id, e.target.checked); A.paintPanel(); } }), icon(KINDS[p.kind][1], 'i sm'), h('b', {}, name)), h('p', {}, h('span', { class: 'tnum' }, when), ' ', p.why),
      h('div', { class: 'acts' }, small(seen ? 'Before' : 'Play', 'play', () => play(p, false), { 'aria-label': (seen ? 'Play before: ' : 'Play: ') + name }), seen && small('After', 'play', () => play(p, true), { 'aria-label': 'Play after: ' + name }), can && small('Adjust', null, () => { open ? R.open.delete(p.id) : R.open.add(p.id); A.paintPanel(); }, { 'aria-expanded': open, 'aria-label': 'Adjust: ' + name }), h('span', { class: 'grow' }), small(null, 'check', () => apply(p), { class: 'btn ghost icon sm', 'aria-label': 'Apply only this: ' + name, dataset: { tip: 'Apply only this' } }), small(null, 'x', () => dismiss(p), { class: 'btn ghost icon sm', 'aria-label': 'Dismiss: ' + name, dataset: { tip: 'Dismiss' } })), body);
  }
  const short = p => h('section', { class: 'sec' }, h('span', { class: 'eyebrow' }, 'Highlight version'), h('p', { class: 'hint' }, p.why), h('p', { class: 'cut-sum tnum' }, clock(SM.timeline(D.story).total / US), ' → ', h('b', {}, 'about ' + clock(p.dur))), h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => play(p, true) }, icon('play', 'i sm'), 'Play it'), h('button', { class: 'btn sm', type: 'button', onclick: () => branch(p) }, icon('git-branch', 'i sm'), 'Create branch'), small('Dismiss', null, () => dismiss(p))));
  function view() {
    refresh(); const head = h('header', { class: 'cut-head' }, h('div', { class: 'hd' }, icon('wand-sparkles'), h('h2', {}, 'First cut'), h('button', { class: 'btn ghost icon sm', type: 'button', 'aria-label': 'Close first cut', dataset: { tip: 'Close' }, onclick: close }, icon('x', 'i sm'))), h('p', {}, 'Made on this computer from clicks, sound and the picture.')), oops = R.error && h('div', { class: 'linked warn', role: 'alert' }, icon('triangle-alert', 'i sm'), h('span', {}, R.error)); bar = says = null;
    if (R.state === 'busy') return [head, h('section', { class: 'sec' }, says = h('p', { class: 'hint', role: 'status' }, R.text), bar = h('progress', { class: 'bar', max: 1, value: R.p, 'aria-label': 'Reading the recordings' }), h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: cancel }, 'Cancel')))];
    if (R.state === 'empty') return [head, h('section', { class: 'sec' }, h('p', { class: 'hint' }, 'Add a recording to the story first. Screenshots and titles have nothing to cut.'))]; if (R.state === 'idle') return [head, oops, h('section', { class: 'sec' }, h('p', { class: 'hint' }, 'It suggests edits you can play, adjust, apply or dismiss. Nothing changes until you apply something.'), h('button', { class: 'btn primary block', type: 'button', onclick: start }, icon('wand-sparkles', 'i sm'), 'Suggest first cut'))];
    const list = R.list.filter(p => p.kind !== 'highlight'), best = R.list.find(p => p.kind === 'highlight'), pick = chosen(), now = SM.timeline(D.story).total, then = pick.length ? SM.timeline(applyCut(D.story, D.data, pick).story).total : now, no = D.story.director?.no.length || 0;
    return [head, oops, R.unseen && h('div', { class: 'linked' }, icon('scan-eye', 'i sm'), h('span', {}, 'The story has parts that weren’t looked at yet.'), h('button', { class: 'btn ghost sm', type: 'button', onclick: start }, 'Look')), h('section', { class: 'sec' }, list.length ? h('div', { class: 'cut-bar' }, h('p', { class: 'cut-sum tnum', role: 'status' }, clock(now / US), pick.length ? [' → ', h('b', {}, clock(then / US))] : null), h('button', { class: 'btn primary', type: 'button', disabled: !pick.length, onclick: () => apply() }, pick.length ? `Apply ${pick.length}` : 'Apply')) : h('p', { class: 'hint' }, 'Nothing more to suggest here.'), h('ul', { class: 'cuts' }, list.map(card))), best && short(best),
      (R.notes.length || no) && h('section', { class: 'sec' }, h('span', { class: 'eyebrow' }, 'Not suggested'), R.notes.map(n => h('p', { class: 'hint' }, h('b', {}, NAMES[n.kind] + ': '), n.why)), no ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => edit(st => ({ ...st, director: { no: [] } }), 'Bring back suggestions', { keep: true }) }, 'Bring back dismissed') : null)];
  }
  const close = () => { cancel(); A.stopTrial(); A.panelTab = 'scene'; A.paintPanel(); };
  const open = (go = true) => { A.pane.set('side', true); A.panelTab = 'director'; A.paintPanel(); if (go && R.state === 'idle') start(); };
  return { view, open, start, cancel, state: R };
}
