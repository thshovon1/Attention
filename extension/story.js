// Story Studio: recordings, screenshots, held frames and titles in one order, with instructions that are written once. This file owns the
// document, saving, the stage, the scene list and the timeline. The properties and outputs are in story-panels.js.
import { $, h, icon, keys, menu, dialog, toast, clock, clamp, MOD } from './ui.js';
import { initPalette } from './palette.js';
import { parseContext, contextHash } from './context.js';
import { branchRows, readStory, readAssetEdit, resolveSource, saveStory, saveTogether, getSound, addSound, onProjectChange, openBranch } from './project-store.js';
import { projectBar, resolveConflict } from './project-bar.js';
import { editGuard, clearDraft } from './edit-guard.js';
import { DB, REC } from './db.js';
import { openAssets, cues } from './story-export.js';
import { createStory } from './story-compose.js';
import { createPlayer, frameReader } from './story-player.js';
import { createCanvas, TOOLS, NAME, shift } from './story-canvas.js';
import { soundSources } from './export-audio.js';
import { Peaks } from './peaks.js';
import { cssColor } from './theme.js';
import { panels } from './story-panels.js';
import { newCover } from './protect-panel.js';
import { createDirector } from './director-panel.js';
import * as SM from './story-model.js';
import { panes, presentation, focusView, focused, keepFolds, contextBar } from './shell.js';
const { US } = SM, loadMB = () => import('./mb.min.js').then(m => m.Mediabunny || m);
export const fmt = u => { const s = Math.max(0, u) / US; return clock(s) + '.' + String(Math.floor(s * 100 % 100)).padStart(2, '0'); };
const cv = $('#cv'), over = $('#over'), stage = $('#stage'), KIND = { clip: ['film', 'Clip'], hold: ['circle-pause', 'Annotated pause'], shot: ['image', 'Screenshot'], title: ['type', 'Title'] };
const VIEWS = [['wide', 'Landscape 16:9', 'rectangle-horizontal'], ['v', 'Vertical 9:16', 'smartphone'], ['square', 'Square 1:1', 'square'], ['feed', 'Feed 4:5', 'rectangle-vertical'], ['photo', 'Photo 3:2', 'image']];

// D: the document. story and data (this project's edits of its captures) change only through edit(), one undo step each.
const D = { ctx: null, project: null, story: SM.emptyStory(), data: {}, hist: [], hi: -1, head: null, base: null, made: {}, sources: {} };
const A = { D, assets: new Map(), missing: new Map(), sounds: new Map(), E: null, P: null, sel: { scene: null, mark: null }, tab: 'scenes', view: 'wide', tool: 'select', style: { color: '#ff453a', w: 4, size: 28 }, S: { busy: false }, pps: 60, loadMB, docName: () => D.story.title || 'Untitled story', fmt, KIND };
export default A;
const scene = (id = A.sel.scene) => id ? SM.sceneOf(D.story, id) : null; A.scene = scene;
const fail = e => { console.warn(e); toast(e?.message || 'That didn’t work. Try again.', { tone: 'err' }); };
const guarded = fn => async (...a) => { try { return await fn(...a); } catch (e) { fail(e); } }; A.guarded = guarded;

/* ---------- document ---------- */
// The preview moves less when the system asks for that. Files are not affected, and this can be switched in Composition.
const less = matchMedia('(prefers-reduced-motion: reduce)'); A.fullMotion = false; A.calm = () => !!D.story.calm || less.matches && !A.fullMotion; A.asksLess = () => less.matches; less.addEventListener('change', () => { if (D.story) { compose(); A.redraw(); } });
function compose(story = D.story) {
  if (A.trial) { A.trial = null; trialBadge(); }
  const old = A.E; A.E = createStory(story, A.assets, { view: A.view, output: A.view === 'v' ? 'vertical' : 'video', only: s => s.show.video, custom: D.head?.custom, from: old, calm: A.calm() });
  A.all = null; return A.E;
}
// Every scene, including those left out of the video, for thumbnails and for looking at one of them.
const everything = () => A.all ||= createStory(D.story, A.assets, { view: A.view, output: A.view === 'v' ? 'vertical' : 'video', only: () => true, line: SM.timeline(D.story, () => true) });
let joined = null;
// change: (story, data) => story | { story, data }. `join` merges a run of small changes, such as typing, into one step.
function edit(change, what, { join = null, quiet = false, select = undefined, keep = false } = {}) {
  let next; try { next = change(D.story, D.data); } catch (e) { fail(e); return false; } if (!next) return false; if (!next.story) next = { story: next, data: D.data }; if (next.story === D.story && next.data === D.data) return false;
  const row = { ...next, data: next.data || D.data, what, sel: { ...A.sel }, t: A.P?.t || 0 }, now = Date.now(); if (join && joined?.key === join && now - joined.at < 1500 && D.hi === D.hist.length - 1 && D.hi > 0) D.hist[D.hi] = { ...row, sel: D.hist[D.hi].sel, t: D.hist[D.hi].t }; else { D.hist.length = D.hi + 1; D.hist.push(row); if (D.hist.length > 200) D.hist.shift(); D.hi = D.hist.length - 1; }
  joined = join ? { key: join, at: now } : null; apply(row, { quiet, keep }); if (select !== undefined) A.select(select, { seek: select != null }); save(); return true;
}
A.edit = edit;
function apply(row, { quiet = false, keep = false } = {}) {
  const old = D.data; D.story = row.story; D.data = row.data; if (old !== D.data) for (const id of Object.keys(D.data)) if (old[id] !== D.data[id]) restate(id);
  if (A.sel.scene && !scene()) A.sel = { scene: null, mark: null }; compose(); paintAll({ quiet }); if (!keep) A.P?.seek(Math.min(A.P.t, A.E.line.total), { now: true }).catch?.(() => {});
}
function step(n) { const i = D.hi + n; if (i < 0 || i >= D.hist.length) return; const from = D.hist[D.hi], to = D.hist[i]; D.hi = i; joined = null; A.P.pause(); const back = n < 0 ? from : to; if (back.sel) A.sel = { ...back.sel }; apply(to, { keep: true }); A.P.seek(Math.min(n < 0 ? from.t : to.t, A.E.line.total), { now: true }); save(); toast((n < 0 ? 'Undid: ' : 'Redid: ') + (n < 0 ? from : to).what.toLowerCase()); }
A.undo = () => step(-1); A.redo = () => step(1);
// This project's own edit of a capture, as the composer needs it. Its settings changed, so what was drawn from it is redone.
function restate(id) { const a = A.assets.get(id), row = A.loaded.get(id); if (!a || !row) return; row.data = D.data[id]; A.assets.set(id, a.kind === 'video' ? { ...a, state: { ...a.state, ...structuredClone(D.data[id]) } } : { ...a, frame: { ...row.record, ...structuredClone(D.data[id]) } }); thumbs.clear(); }
A.loaded = new Map();
async function load(ids) {
  const list = []; for (const id of ids) { if (A.assets.has(id)) continue; try {
    const at = await readAssetEdit(D.ctx, id); D.head = { ...D.head, id: at.head }; const source = D.story.scenes.find(s => s.asset === id)?.source || at.source, record = await resolveSource(id, source); if (!record) throw new Error('missing');
    D.sources[id] = at.source; D.data = { ...D.data, [id]: at.edit.data }; if (D.hist[D.hi]) for (const r of D.hist) r.data = { [id]: at.edit.data, ...r.data }; saved.data = { ...saved.data, [id]: D.data[id] }; const row = { id, source: at.source, edit: at.base, data: at.edit.data, record }; A.loaded.set(id, row); list.push(row); A.missing.delete(id);
  } catch (e) { if (e.message !== 'missing' && e.name !== 'MissingProject') console.warn(e); A.missing.set(id, true); } }
  const { map } = await openAssets(list); for (const [k, v] of map) A.assets.set(k, v); return list;
}
A.load = load;
async function sound(id) { if (!A.sounds.has(id)) { const row = await getSound(id); if (row?.blob) A.sounds.set(id, row); } return A.sounds.get(id); }

/* ---------- saving ---------- */
const saved = { story: null, data: {}, made: '' }; let chain = Promise.resolve(), newest = null, timer = 0;
const withMade = story => ({ ...story, outputs: Object.fromEntries(Object.entries(story.outputs).map(([k, o]) => [k, D.made[k] ? { ...o, made: D.made[k] } : o])) });
const write = (_, { _at, _base, ...state }) => { const mine = newest = {}; return chain = chain.catch(() => {}).then(async () => {
  if (newest !== mine) return; const changes = Object.entries(state.data).filter(([id, d]) => d !== saved.data[id]).map(([asset, data]) => ({ asset, data, kind: A.assets.get(asset)?.kind === 'shot' ? 'shot' : 'video', source: D.sources[asset] })), at = { project: D.ctx.project, branch: D.ctx.branch };
  if (changes.length) { const r = await saveTogether(at, { head: D.head.id, changes, story: state.story }); D.head = { ...D.head, id: r.head }; D.base = r.story; for (const [id, b] of Object.entries(r.bases)) if (A.loaded.get(id)) A.loaded.get(id).edit = b; }
  else { const r = await saveStory(at, state.story, { head: D.head.id, base: D.base, sources: SM.sourcesOf(state.story) }); D.head = { ...D.head, id: r.head }; D.base = r.base; }
  saved.data = { ...saved.data, ...state.data };
}); };
const slot = () => `story/${D.ctx.project}/${D.ctx.branch}`, status = t => { $('#saved').textContent = t; };
const guard = editGuard(status, (copy, retry) => toast(copy ? 'Your latest changes are kept in this browser until they can be saved.' : 'Changes could not be saved. Keep this tab open.', { tone: 'err', ms: 0, action: { label: 'Retry', run: retry } }), { write, slot, base: () => D.base,
  conflict: (draft, settle) => resolveConflict(D.ctx, { asset: null, kind: 'story', draft: draft.story, go, settle }) });
function save() { clearTimeout(timer); status('Saving…'); timer = setTimeout(flushNow, 350); }
const flushNow = () => { clearTimeout(timer); timer = 0; return guard.save('story', { story: withMade(D.story), data: D.data }); };
const flush = async () => { if (timer) await flushNow(); await chain.catch(() => {}); if (guard.pending) throw new Error('The latest changes could not be saved yet. Try again.'); }; A.flush = flush;
$('#saved').onclick = () => guard.retry(); addEventListener('pagehide', () => { if (timer) flushNow(); guard.checkpoint(); });
const go = ctx => { location.hash = contextHash({ project: ctx.project, branch: ctx.branch }).slice(1); location.reload(); };

/* ---------- selection, stage ---------- */
A.select = (id, { seek = true, mark = null, focus = false } = {}) => { const s = scene(id); A.sel = { scene: s?.id || null, mark }; if (s && seek) { A.P.pause(); const it = A.E.line.items.find(x => x.id === s.id), p = it && A.E.at(A.P.t / US); if (it && p?.id !== s.id) A.P.seek(it.start, { now: true }); else A.P.settle(); } paintAll({ timeline: false }); keepHash(); if (focus) row(id)?.focus(); };
let hashTimer = 0; const keepHash = () => { clearTimeout(hashTimer); hashTimer = setTimeout(() => history.replaceState(null, '', contextHash({ project: D.ctx.project, branch: D.ctx.branch, scene: A.sel.scene, time: +(A.P.t / US).toFixed(2) })), 300); };
const solo = () => { const s = scene(); return s && !s.show.video ? s : null; };
const side = () => { const b = stageBox(); return Math.max(320, Math.min(1920, Math.round(Math.max(b.w, b.h) * Math.min(2, devicePixelRatio || 1)))); };
function stageBox() { const s = getComputedStyle(stage), w = Math.max(40, stage.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)), hh = Math.max(40, stage.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)), L = A.E.layout(1000), k = Math.min(w / L.W, hh / L.H); return { w: Math.floor(L.W * k), h: Math.floor(L.H * k) }; }
function fit() { if (!A.E) return; const b = stageBox(); for (const c of [cv, over]) { c.style.width = b.w + 'px'; c.style.height = b.h + 'px'; } }
let last = null;
// Paints one moment. `exact` is the original frame with everything on it, for a playhead at rest.
function draw(img, t, exact, cam = null) { const E = A.E; last = { img, t, exact, cam }; E.drawFrame(cv, t / US, side(), false, 2, img, null, undefined, cam, exact); C.paint(); notice(); }
async function drawSolo(s) { const T = everything(), it = T.line.items.find(x => x.id === s.id), img = s.kind === 'shot' ? A.assets.get(s.asset)?.img : s.kind === 'title' ? null : await reader.frame(s.asset, s.kind === 'hold' ? s.at : s.in); if (solo()?.id !== s.id) return; T.drawFrame(cv, (it.start + 1) / US, side(), false, 2, img, null, undefined, null, true); last = { img, solo: s.id }; C.paint(); notice(); }
const shown = () => { const s = scene(); return solo() || (cv._scene && cv._scene === s?.id) ? s : null; };
function notice(text = '') { const s = shown(), n = $('#notice'), issues = cv._issues || []; const msg = text || (A.missing.size && scene()?.asset && A.missing.has(scene().asset) ? 'This capture is missing. Relink it in the project, or replace it here.' : solo() ? 'Only in the guide. Turn on “Video” to include it in the video.' : issues.length ? issues[0].text + '. ' : ''); n.hidden = !msg; if (msg && n.dataset.msg !== msg) { n.dataset.msg = msg; n.replaceChildren(icon('info', 'i sm'), h('span', {}, msg), ...issues.length && s ? [h('button', { class: 'btn sm', onclick: () => { A.panelTab = 'scene'; paintPanel(); $('#panel [data-sec=framing]')?.scrollIntoView({ block: 'center' }); } }, 'Adjust framing')] : []); } if (!msg) n.dataset.msg = ''; }
const reader = frameReader(loadMB, () => A.assets); A.reader = reader;
const P = A.P = createPlayer({ get: () => ({ E: A.E, story: A.trial?.story || D.story, assets: A.trial?.assets || A.assets }), draw, reader, loadMB, voiceOf: id => A.sounds.get(id)?.blob, changed: moved, failed: (id, e) => { if (e) console.warn(e); notice('This recording could not be read here.'); } });
// Plays part of a version that isn't saved, such as a suggestion, and comes back to where you were.
A.trial = null; const trialBadge = (label = '') => { let b = $('#trial'); if (!label) { b?.remove(); return; } if (!b) stage.append(b = h('div', { id: 'trial', class: 'hud', role: 'status' })); b.replaceChildren(h('b', {}, label), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => A.stopTrial() }, 'Stop')); };
A.stopTrial = () => { if (!A.trial) return; const { back } = A.trial; P.pause(); compose(); paintAll({ timeline: false, quiet: true }); P.seek(Math.min(back, A.E.line.total), { now: true })?.catch?.(() => {}); };
A.tryOut = (story, data, from, to, label) => {
  const back = A.trial ? A.trial.back : P.t; P.pause(); let assets = A.assets; if (data !== D.data) { assets = new Map(A.assets); for (const id of Object.keys(data)) if (data[id] !== D.data[id] && assets.get(id)?.kind === 'video') { const a = assets.get(id); assets.set(id, { ...a, state: { ...a.state, ...structuredClone(data[id]) } }); } }
  A.trial = { story, assets, to, back }; A.sel = { ...A.sel, mark: null }; A.E = createStory(story, assets, { view: A.view, output: A.view === 'v' ? 'vertical' : 'video', only: s => s.show.video, custom: D.head?.custom, calm: A.calm() }); trialBadge(label); const mine = A.trial; P.seek(from, { now: true }); P.play(); return mine;
};
let at = null;
function moved(t) {
  if (A.trial) { $('#time b').textContent = fmt(t); if (t >= A.trial.to - 1) queueMicrotask(A.stopTrial); return; }
  $('#time b').textContent = fmt(t); $('#time span').textContent = fmt(A.E.line.total); const x = t / US * A.pps; ph.style.transform = `translateX(${x}px)`; $('#play')?.replaceChildren(icon(P.playing ? 'pause' : 'play')); $('#play')?.setAttribute('aria-label', P.playing ? 'Pause' : 'Play');
  const lanes = $('#lanes'); if (P.playing && (x < lanes.scrollLeft || x > lanes.scrollLeft + lanes.clientWidth - 60)) lanes.scrollLeft = Math.max(0, x - 80);
  const p = A.E.at(t / US); if (p && p.id !== at && t < A.E.line.total) { at = p.id; if (P.playing || !solo()) { if (A.sel.scene !== p.id) { A.sel = { scene: p.id, mark: null }; if (P.playing) follow(); else paintAll({ timeline: false }); } } } if (!P.playing) keepHash(); }
const follow = () => { for (const r of $('#list').querySelectorAll('.scene')) r.setAttribute('aria-selected', r.dataset.id === A.sel.scene); row(A.sel.scene)?.scrollIntoView({ block: 'nearest' }); toolbar(); };

/* ---------- drawing ---------- */
const drawable = () => { const s = shown(); return s && (['hold', 'shot'].includes(s.kind) || s.kind === 'clip' && A.covering) && cv._map ? s : null; };
A.layers = () => { const s = scene(); return s?.card && D.story.cards[s.card]?.layers || []; };
const ctxbar = contextBar(stage);
const C = createCanvas({ cv, over, map: () => drawable() ? cv._map : null, layers: A.layers, selected: () => A.sel.mark, locked: () => !drawable() || !!scene()?.lock, tool: () => A.tool, setTool: t => { A.tool = t; toolbar(); }, style: () => A.style,
  moved: box => { if (!box || P.playing) return ctxbar.hide(); const a = A.layers().find(x => x.id === A.sel.mark); if (!a) return ctxbar.hide(); const p = cv.getBoundingClientRect(), q = stage.getBoundingClientRect(), x = p.left - q.left, y = p.top - q.top;
    ctxbar.show(a.id, [x + box[0], y + box[1], x + box[2], y + box[3]], () => [{ label: 'Properties', icon: 'sliders-horizontal', run: () => { pane.set('side', true, { focus: true }); paintPanel(); } }, '|', { label: 'Duplicate', icon: 'copy-plus', run: () => { const m = A.layers().find(x => x.id === a.id), copy = { ...structuredClone(shift(m, 16, 16)), id: SM.newId() }; A.setLayers([...A.layers(), copy], 'Duplicate mark'); A.sel.mark = copy.id; paintPanel(); C.paint(); } },
      { label: 'Hide', icon: 'eye-off', run: () => { A.setLayers(A.layers().map(x => x.id === a.id ? { ...x, hidden: true } : x), 'Hide mark'); A.sel.mark = null; paintPanel(); C.paint(); } }, { label: 'Delete', icon: 'trash-2', keys: 'Del', danger: true, run: () => { A.setLayers(A.layers().filter(x => x.id !== a.id), 'Delete mark'); A.sel.mark = null; paintPanel(); C.paint(); over.focus({ preventScroll: true }); } }]); },
  select: id => { if (id === A.sel.mark) return; A.sel.mark = id; paintPanel(); if (A.tab === 'layers') paintNav(); C.paint(); toolbar(); },
  commit: (layers, what, o) => { A.setLayers(layers, what, o); }, live: layers => { const s = scene(); compose(layers ? SM.writeCard(D.story, s.card, { layers }) : D.story); if (last?.solo) { A.all = createStory(layers ? SM.writeCard(D.story, s.card, { layers }) : D.story, A.assets, { view: A.view, output: 'video', only: () => true }); const it = A.all.line.items.find(x => x.id === s.id); A.all.drawFrame(cv, (it.start + 1) / US, side(), false, 2, last.img, null, undefined, null, true); C.paint(); A.all = null; } else if (last) draw(last.img, last.t, true, last.cam); },
  special(a) { const m = cv._map, r = { x: clamp(Math.min(a.x1, a.x2) / m.w, 0, 1), y: clamp(Math.min(a.y1, a.y2) / m.h, 0, 1) }; r.w = Math.min(1, Math.max(a.x1, a.x2) / m.w) - r.x; r.h = Math.min(1, Math.max(a.y1, a.y2) / m.h) - r.y; const s = scene();
    if (a.t === 'subject') { edit(st => SM.writeCard(st, s.card, { subject: r }), 'Set focus area', { keep: true }); P.settle(); return true; } if (a.t === 'cover') { A.cover(s, r, m); return true; } return false; } });
A.setLayers = (layers, what, o = {}) => { const s = scene(); edit(st => SM.writeCard(st, s.card, { layers }), what, { keep: true, quiet: !!o.join, ...o }); redraw(); if (A.tab === 'layers') paintNav(); };
const redraw = () => { const s = solo(); if (s) drawSolo(s).catch(fail); else P.refresh(); }; A.redraw = redraw; A.recompose = () => { compose(); redraw(); };
// The moment of the story where a capture shows this second of itself, or the nearest one.
A.jumpTo = (id, sec) => { const u = SM.us(sec), L = A.E.line.items.filter(x => x.scene.asset === id), it = L.find(x => x.scene.kind === 'clip' && u >= x.scene.in && u < x.scene.out) || L.find(x => x.scene.kind === 'hold' && Math.abs(x.scene.at - u) < US / 10); if (!it) return void toast('This moment is not in the story.'); P.pause(); P.seek(it.scene.kind === 'clip' ? it.start + (u - it.scene.in) / SM.speed(it.scene) : it.start + 1, { now: true }); };
// Drawing a cover works on any picture from a recording, also while a clip is selected.
A.coverMode = () => { A.tool = A.covering ? 'cover' : A.tool === 'cover' ? 'select' : A.tool; toolbar(); if (A.covering) over.focus({ preventScroll: true }); };
// Removes part of a capture from every picture made from it in this project, for as long as it is shown.
A.cover = (s, r, m) => {
  const id = s.asset, a = A.assets.get(id), how = A.covering; A.covering = null; const p = { regions: [], ...D.data[id]?.privacy }, src = a.kind === 'video' ? (A.E.at(Math.min(P.t, A.E.line.total - 1) / US)?.src ?? s.at) / US : 0;
  const regions = how?.how === 'place' ? p.regions.map(o => o.id === how.id ? { ...o, pts: [...(o.pts || []).filter(q => Math.abs(q.s - src) > .02), { s: src, dx: r.x - o.x, dy: r.y - o.y }].sort((x, y) => x.s - y.s), w: Math.max(o.w, r.w), h: Math.max(o.h, r.h) } : o) : [...p.regions, a.kind === 'shot' ? { id: SM.newId(), x: r.x * m.w, y: r.y * m.h, w: r.w * m.w, h: r.h * m.h } : newCover(r, 0, +a.state.dur.toFixed(3) + 1)];
  edit((story, data) => ({ story, data: { ...data, [id]: { ...data[id], privacy: { ...p, regions } } } }), 'Cover for good', { keep: true }); A.coverMode(); redraw(); if (!how || how.how === 'new') toast(a.kind === 'shot' ? 'Covered in every picture made from this screenshot in this project.' : 'Covered through the whole recording. Set when it applies in the panel.', { tone: 'ok', ms: 6000 });
};
function toolbar() {
  const box = $('#tools'), s = scene(), on = s && ['hold', 'shot'].includes(s.kind) && !P.playing && !s.lock; box.hidden = !on; over.classList.toggle('off', !on && !(A.covering && s?.kind === 'clip')); if (!on) return; if (!box.childElementCount) box.append(...TOOLS.flatMap(([id, name, ic, key], i) => [i === 1 || i === 10 ? h('span', { class: 'vr' }) : null, h('button', { class: 'btn ghost icon', 'aria-label': name, dataset: { t: id, tip: name, keys: key }, onclick: () => { A.tool = A.tool === id ? 'select' : id; toolbar(); over.focus({ preventScroll: true }); } }, icon(ic))]).filter(Boolean));
  for (const b of box.querySelectorAll('[data-t]')) b.setAttribute('aria-pressed', b.dataset.t === A.tool);
}

/* ---------- thumbnails ---------- */
const thumbs = new Map(), seen = new IntersectionObserver(list => { for (const { target, isIntersecting } of list) if (isIntersecting) queueThumb(target); }, { root: $('#list'), rootMargin: '200px' }); let line = Promise.resolve();
const keyOf = s => JSON.stringify([s.id, A.view, s.asset, s.source, s.at ?? s.in, s.text, s.sub, s.name, s.card && D.story.cards[s.card], s.step && D.story.steps[s.step]?.text, D.story.look]);
function queueThumb(c) { const s = scene(c.dataset.id); if (!s) return; const key = keyOf(s), have = thumbs.get(s.id); if (have?.key === key && have.data === D.data[s.asset]) { put(c, have.c); return; } line = line.then(async () => { if (!c.isConnected || P.playing || !scene(s.id)) return; try { const t = await thumb(s, 160); thumbs.set(s.id, { key, c: t, data: D.data[s.asset] }); put(c, t); } catch { /* the row keeps its icon */ } await new Promise(r => setTimeout(r)); }); }
const put = (c, t) => { c.width = 144; c.height = 88; const g = c.getContext('2d'), k = Math.max(144 / t.width, 88 / t.height); g.drawImage(t, (144 - t.width * k) / 2, (88 - t.height * k) / 2, t.width * k, t.height * k); };
async function thumb(s, size) { const T = everything(), it = T.line.items.find(x => x.id === s.id), c = document.createElement('canvas'), img = s.kind === 'title' ? null : s.kind === 'shot' ? A.assets.get(s.asset)?.img : await reader.frame(s.asset, s.kind === 'hold' ? s.at : s.in, 480); if (s.kind !== 'title' && !img) throw new Error('missing'); if (img?.tiles) { const { complete } = await import('./tile-image.js'); await complete(img, () => T.drawFrame(c, (it.start + 1) / US, size, false, 2, img, null, undefined, null, true)); } else T.drawFrame(c, (it.start + 1) / US, size, false, 2, img, null, undefined, null, true); return c; }
A.thumb = thumb;

/* ---------- scene list ---------- */
const row = id => id && $(`#list .scene[data-id="${CSS.escape(id)}"]`);
A.title = s => s.kind === 'title' ? s.text || 'Title' : s.name || D.story.steps[s.step]?.text || A.nameOf(s.asset);
A.nameOf = id => { const r = A.loaded.get(id)?.record; return r?.name || r?.title || (A.missing.has(id) ? 'Missing capture' : 'Untitled'); };
function sceneRow(s, i) {
  const num = SM.stepNumber(D.story, s.step), c = h('canvas', { width: 144, height: 88, dataset: { id: s.id }, 'aria-hidden': 'true' }), lost = s.asset && A.missing.has(s.asset);
  const li = h('li', { class: 'scene' + (s.show.video ? '' : ' hidden-video') + (lost ? ' missing' : ''), role: 'option', tabindex: s.id === A.sel.scene || !A.sel.scene && !i ? 0 : -1, 'aria-selected': s.id === A.sel.scene, dataset: { id: s.id }, 'aria-label': `${i + 1}. ${A.title(s)}, ${KIND[s.kind][1].toLowerCase()}, ${fmt(SM.lengthOf(s))}${s.show.video ? '' : ', guide only'}${s.lock ? ', locked' : ''}` },
    h('span', { class: 'n tnum' }, i + 1), lost ? h('span', { class: 'ph' }, icon('triangle-alert')) : c, h('div', { style: 'min-width:0' }, h('b', {}, A.title(s)), h('small', { class: 'tnum' }, icon(KIND[s.kind][0], 'i sm'), clock(SM.lengthOf(s) / US), num && h('span', { title: 'Guide step ' + num }, '· Step ' + num), s.lock && icon('lock', 'i sm'), !s.show.video && icon('eye-off', 'i sm'))),
    h('button', { class: 'btn ghost icon sm', tabindex: -1, 'aria-label': 'Actions for ' + A.title(s), onclick: e => { e.stopPropagation(); A.select(s.id); sceneMenu(e.currentTarget, s.id); } }, icon('ellipsis')));
  li.onclick = () => A.select(s.id); li.oncontextmenu = e => { e.preventDefault(); A.select(s.id); sceneMenu(li, s.id); }; li.onpointerdown = e => { if (e.button || e.target.closest('button') || s.lock) return; dragInto(e, { label: A.title(s), source: li, drop: k => edit(st => SM.move(st, s.id, k > D.story.scenes.findIndex(x => x.id === s.id) ? k - 1 : k), 'Reorder scenes', { select: s.id }) }); };
  if (!lost) seen.observe(c); return li;
}
const act = {
  up: id => edit(st => SM.move(st, id, st.scenes.findIndex(s => s.id === id) - 1), 'Reorder scenes', { select: id }), down: id => edit(st => SM.move(st, id, st.scenes.findIndex(s => s.id === id) + 1), 'Reorder scenes', { select: id }),
  copy: id => { let made; edit(st => { const r = SM.duplicate(st, id); made = r.id; return r.story; }, 'Duplicate scene'); if (made) A.select(made); }, remove: id => { const i = D.story.scenes.findIndex(s => s.id === id), t = P.t; if (edit(st => SM.remove(st, id), 'Remove scene')) { const next = D.story.scenes[Math.min(i, D.story.scenes.length - 1)]; A.select(next?.id || null, { seek: false }); P.seek(Math.min(t, A.E.line.total), { now: true }); toast('Scene removed', { action: { label: 'Undo', run: A.undo } }); } },
  lock: id => edit(st => SM.change(st, id, { lock: !scene(id).lock }), scene(id).lock ? 'Unlock scene' : 'Lock scene', { select: id }) };
Object.assign(A, { act });
function sceneMenu(anchor, id) { const s = scene(id), i = D.story.scenes.indexOf(s); menu(anchor, [{ label: 'Move up', icon: 'chevron-up', keys: 'Alt Up', disabled: !i || s.lock, run: () => act.up(id) }, { label: 'Move down', icon: 'chevron-down', keys: 'Alt Down', disabled: i === D.story.scenes.length - 1 || s.lock, run: () => act.down(id) }, { label: 'Duplicate', icon: 'copy-plus', keys: 'D', run: () => act.copy(id) }, ...s.asset ? [{ label: 'Replace with another capture…', icon: 'replace', disabled: s.lock, run: () => replace(id) }] : [],
  ...s.step && SM.usesStep(D.story, s.step).length > 1 ? [{ label: 'Detach copy', icon: 'unlink', run: () => A.detach(id) }] : [], { label: s.lock ? 'Unlock' : 'Lock', icon: s.lock ? 'lock-open' : 'lock', run: () => act.lock(id) }, 'sep', { label: 'Remove', icon: 'trash-2', keys: 'Del', danger: true, disabled: s.lock, run: () => act.remove(id) }], { end: true }); }
A.detach = id => { if (edit(st => SM.detach(st, id), 'Detach copy')) toast('This scene now has wording of its own.'); };
$('#list').addEventListener('keydown', e => {
  const li = e.target.closest?.('.scene'); if (!li || e.target.closest('button') || e.ctrlKey || e.metaKey) return; const id = li.dataset.id, rows = [...$('#list').querySelectorAll('.scene')], i = rows.indexOf(li), to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: rows.length - 1 }[e.key];
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); e.key === 'ArrowUp' ? i && act.up(id) : i < rows.length - 1 && act.down(id); row(id)?.focus(); } else if (to != null && !e.altKey) { e.preventDefault(); e.stopPropagation(); const n = rows[clamp(to, 0, rows.length - 1)]; A.select(n.dataset.id); row(n.dataset.id)?.focus(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); act.remove(id); row(A.sel.scene)?.focus(); } else if (e.key === 'ContextMenu' || e.shiftKey && e.key === 'F10') { e.preventDefault(); sceneMenu(li, id); }
});
// Dragging something into the scene list: a scene, a capture or a frame. drop(index) runs only when it is let go over the list.
function dragInto(e, { source = null, label = '', picture = null, drop }) {
  const from = [e.clientX, e.clientY]; let ghost = null, mark = null, index = null; const list = () => $('#list .scenes');
  const move = ev => {
    if (!ghost) { if (Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) < 6) return; if (A.tab !== 'scenes') { A.tab = 'scenes'; paintNav(); } pane.set('nav', true); ghost = h('div', { class: 'frame-ghost' }, picture, label); mark = h('li', { class: 'drop', role: 'presentation' }); document.body.append(ghost); source?.classList.add('dragging'); }
    ghost.style.left = ev.clientX + 'px'; ghost.style.top = ev.clientY + 'px'; const box = $('#list').getBoundingClientRect(), l = list(); if (!l || ev.clientX < box.left || ev.clientX > box.right || ev.clientY < box.top - 40 || ev.clientY > box.bottom + 20) { mark.remove(); index = null; return; }
    if (ev.clientY < box.top + 30) $('#list').scrollTop -= 12; else if (ev.clientY > box.bottom - 30) $('#list').scrollTop += 12; const rows = [...l.querySelectorAll('.scene')]; index = rows.findIndex(r => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }); if (index < 0) index = rows.length; l.insertBefore(mark, rows[index] || null);
  };
  const done = ok => () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); removeEventListener('keydown', esc, true); ghost?.remove(); mark?.remove(); source?.classList.remove('dragging'); if (ghost && ok && index != null) { const eat = x => { x.stopPropagation(); x.preventDefault(); }; addEventListener('click', eat, { capture: true, once: true }); setTimeout(() => removeEventListener('click', eat, true)); drop(index); } if (ghost && innerWidth <= 1180) $('#navigator').classList.remove('open'); }, up = done(true), stop = done(false), esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', stop); addEventListener('keydown', esc, true);
}

/* ---------- navigator ---------- */
function paintNav() {
  for (const b of document.querySelectorAll('#navigator [data-tab]')) { const on = b.dataset.tab === A.tab; b.setAttribute('aria-pressed', on); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; } const box = $('#list'), top = box.scrollTop, foot = $('#nav-foot'); seen.disconnect(); box.setAttribute('aria-labelledby', 't-' + A.tab);
  if (A.tab === 'scenes') { const had = document.activeElement?.closest?.('.scene')?.dataset.id; box.replaceChildren(h('ol', { class: 'scenes', role: 'listbox', 'aria-label': 'Scenes' }, D.story.scenes.map(sceneRow))); if (!D.story.scenes.length) box.append(h('p', { class: 'hint', style: 'padding:12px' }, 'No scenes yet. Add a recording or a screenshot.')); foot.replaceChildren(h('button', { class: 'btn block', 'aria-haspopup': 'menu', onclick: e => addMenu(e.currentTarget) }, icon('plus', 'i sm'), 'Add scene')); if (had) row(had)?.focus(); }
  else if (A.tab === 'assets') { box.replaceChildren(h('div', {}, A.members.map(assetRow)), ...A.members.length ? [] : [h('p', { class: 'hint', style: 'padding:12px' }, 'This project has no captures yet.')]); foot.replaceChildren(h('a', { class: 'btn block', href: 'projects.html#' + D.ctx.project }, icon('plus', 'i sm'), 'Add captures to the project')); }
  else { const s = scene(), list = A.layers(); box.replaceChildren(!s?.card ? h('p', { class: 'hint', style: 'padding:12px' }, 'Select a held frame or a screenshot to see its marks.') : !list.length ? h('p', { class: 'hint', style: 'padding:12px' }, 'Nothing drawn yet. Pick a tool above the picture.') : h('div', {}, [...list].reverse().map(a => h('div', { class: 'layer-row' + (a.id === A.sel.mark ? ' on' : '') }, h('button', { 'aria-pressed': a.id === A.sel.mark, onclick: () => { A.sel.mark = a.id; paintNav(); paintPanel(); C.paint(); } }, icon(TOOLS.find(t => t[0] === a.t)?.[2] || 'square', 'i sm'), a.text || NAME[a.t] || a.t),
    h('button', { class: 'btn ghost icon sm', 'aria-label': a.hidden ? 'Show' : 'Hide', onclick: () => A.setLayers(list.map(x => x.id === a.id ? { ...x, hidden: !x.hidden } : x), a.hidden ? 'Show mark' : 'Hide mark') }, icon(a.hidden ? 'eye-off' : 'eye', 'i sm')), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Delete mark', onclick: () => { A.setLayers(list.filter(x => x.id !== a.id), 'Delete mark'); } }, icon('trash-2', 'i sm')))))); foot.replaceChildren(); }
  box.scrollTop = top;
}
for (const b of document.querySelectorAll('#navigator [data-tab]')) { b.onclick = () => { A.tab = b.dataset.tab; paintNav(); }; b.onkeydown = e => { const all = [...document.querySelectorAll('#navigator [data-tab]')], i = all.indexOf(b), n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (n == null) return; const t = all[(n + all.length) % all.length]; t.click(); t.focus(); e.preventDefault(); e.stopPropagation(); }; }
A.members = []; const pics = new Map();
function assetRow(a) { const video = a.kind === 'video', pic = a.thumb && !a.masked ? h('img', { alt: '', src: pics.get(a.id) || (pics.set(a.id, URL.createObjectURL(a.thumb)), pics.get(a.id)) }) : h('span', { class: 'ph' }, icon(video ? 'film' : 'image')); const b = h('button', { class: 'asset-row', 'aria-label': 'Add ' + (a.name || a.title || 'Untitled') + ' to the story', onclick: guarded(() => addAsset(a.id)) }, pic, h('div', { style: 'min-width:0' }, h('b', {}, a.name || a.title || 'Untitled'), h('small', { class: 'tnum' }, video ? clock(a.duration || 0) : `${a.w} × ${a.h}`)), icon('plus', 'i sm')); b.onpointerdown = e => { if (!e.button) dragInto(e, { label: a.name || a.title || 'Untitled', drop: guarded(k => addAsset(a.id, k)) }); }; return b; }
const after = () => { const i = D.story.scenes.findIndex(s => s.id === A.sel.scene); return i < 0 ? D.story.scenes.length : i + 1; };
async function addAsset(id, index = after()) {
  if (!A.assets.has(id)) await load([id]); const a = A.assets.get(id), l = A.loaded.get(id); if (!a) throw new Error('This capture is missing. Relink it in the project.'); let first;
  if (a.kind === 'video') { const clips = SM.clipsOf({ id, duration: a.state.dur }, l.source, a.state); first = clips[0]?.id; edit(st => SM.insert(st, clips, index), 'Add recording'); } else { const r = SM.shotScene({ id }, l.source); first = r.scene.id; edit(st => SM.insert(st, [r.scene], index, { cards: [r.card], steps: [r.step] }), 'Add screenshot'); }
  if (first) { A.tab = 'scenes'; A.select(first); P.seek(P.timeOf(first) ?? 0, { now: true }); row(first)?.scrollIntoView({ block: 'nearest' }); }
}
A.addAsset = addAsset;
const addTitle = () => { const s = SM.titleScene('Title'); edit(st => SM.insert(st, [s], D.story.scenes.length ? after() : 0), 'Add title', { select: s.id }); P.seek(P.timeOf(s.id) ?? 0, { now: true }); setTimeout(() => $('#panel textarea, #panel input.field')?.select?.()); };
function addMenu(anchor) { menu(anchor, [...A.members.slice(0, 12).map(a => ({ label: a.name || a.title || 'Untitled', icon: a.kind === 'video' ? 'film' : 'image', run: guarded(() => addAsset(a.id)) })), ...A.members.length ? ['sep'] : [], { label: 'Title card', icon: 'type', run: addTitle }, { label: 'Annotated pause…', icon: 'circle-pause', keys: 'I', run: insertPause }, { label: 'More captures…', icon: 'layers', run: () => { A.tab = 'assets'; paintNav(); } }], { up: true }); }
async function replace(id) {
  const s = scene(id), kind = s.kind === 'shot' ? 'image' : 'video', list = A.members.filter(a => a.kind === kind && a.id !== s.asset); if (!list.length) return toast('Add another ' + (kind === 'image' ? 'screenshot' : 'recording') + ' to the project first.');
  let pick = list[0].id; if (!await dialog({ title: 'Replace capture', text: 'The instruction, the drawing, its place and its length stay.', body: h('div', { class: 'version-list', role: 'radiogroup', 'aria-label': 'Captures' }, list.map((a, i) => h('label', { class: 'row' }, h('input', { type: 'radio', name: 'rep', checked: !i, onchange: () => { pick = a.id; } }), h('span', { class: 'grow' }, a.name || a.title || 'Untitled', h('small', {}, a.kind === 'video' ? clock(a.duration || 0) : `${a.w} × ${a.h}`))))), actions: [{ label: 'Cancel', value: false }, { label: 'Replace', value: true, primary: true }] })) return;
  await load([pick]); const a = A.assets.get(pick), l = A.loaded.get(pick); if (!a) throw new Error('This capture is missing.'); edit(st => SM.replaceSource(st, id, { asset: pick, source: l.source, duration: a.state?.dur }), 'Replace capture', { select: id }); P.settle();
}
A.replace = guarded(replace);

/* ---------- the annotated pause ---------- */
// The frame under the playhead, if there is one, with a small picture of it.
async function currentFrame() {
  const p = A.E.at(Math.min(P.t, A.E.line.total - 1) / US), s = p?.scene; if (!s) throw new Error('Add a recording first, then stop at the moment to explain.'); if (s.kind === 'hold') throw new Error('This moment is already held. Edit the pause, or move the playhead into the clip.'); if (s.kind !== 'clip') throw new Error('A ' + KIND[s.kind][1].toLowerCase() + ' has no recording frame to hold. Move the playhead into a clip.'); if (s.lock) throw new Error('This scene is locked. Unlock it to change it.');
  const img = await reader.frame(s.asset, p.src, 640), c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const { coverPicture, coversAt } = await import('./privacy.js'); c.getContext('2d').drawImage(coverPicture(img, coversAt(A.assets.get(s.asset).state.privacy, p.src / US), document.createElement('canvas')), 0, 0); return { scene: s, src: p.src, picture: c };
}
const insertPause = guarded(async () => {
  P.pause(); const back = { t: P.t, sel: { ...A.sel } }, f = await currentFrame(), text = h('textarea', { class: 'field', rows: 2, placeholder: 'What should people do here?', 'aria-label': 'Instruction', maxLength: 400 }), dur = h('input', { class: 'field', type: 'number', min: .5, max: 60, step: .5, value: 2, 'aria-label': 'Seconds' });
  const answer = dialog({ title: 'Insert annotated pause', text: `${A.nameOf(f.scene.asset)} at ${fmt(f.src)}`, body: h('div', { class: 'pause-preview' }, f.picture, h('label', { class: 'fld' }, h('span', {}, 'Instruction'), text), h('label', { class: 'fld' }, h('span', {}, 'Hold for (seconds)'), dur)), actions: [{ label: 'Cancel', value: false }, { label: 'Insert pause', value: true, primary: true }] }); text.focus();
  if (!await answer) { A.sel = back.sel; P.seek(back.t, { now: true }); paintAll({ timeline: false }); return; } putPause(f, { text: text.value.trim(), dur: SM.us(clamp(+dur.value || 2, .1, 3600)) });
});
function putPause(f, o = {}, index = null) {
  let hold; const i = D.story.scenes.findIndex(s => s.id === f.scene.id), here = index == null || index === i || index === i + 1;
  if (!edit(st => { const r = SM.insertPause(st, f.scene.id, f.src, o); hold = r.hold; if (here) return r.story; const s = SM.sceneOf(r.story, r.hold); return SM.insert(st, [s], index, { cards: [r.story.cards[s.card]], steps: [r.story.steps[s.step]] }); }, 'Insert annotated pause')) return;
  A.tab = 'scenes'; A.tool = 'ellipse'; A.select(hold); P.seek((P.timeOf(hold) ?? 0) + Math.min(SM.HOLD / 2, SM.lengthOf(scene(hold)) / 2), { now: true }); toast('The video now stops here for ' + (SM.lengthOf(scene(hold)) / US) + ' s. Circle what matters.', { action: { label: 'Undo', run: A.undo } });
}
A.insertPause = insertPause;
const splitHere = () => { const p = A.E.at(P.t / US); if (p?.scene.kind !== 'clip') return toast('Move the playhead into a clip to split it.'); edit(st => SM.split(st, p.id, p.src), 'Split clip', { keep: true }); }; A.split = splitHere;

/* ---------- timeline ---------- */
const inner = $('#inner'), ph = h('div', { id: 'ph' }, h('i')), peaks = new Map();
async function readPeaks(id) {
  if (peaks.has(id)) return peaks.get(id); const a = A.assets.get(id), out = { list: [], done: false }; peaks.set(id, out); const M = await loadMB(), input = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(a.rec.blob) }); let snd = null, slice = performance.now(), shownAt = slice;
  try { snd = await soundSources(M, a.rec, input); for (const s of snd.sources) { const p = new Peaks(a.state.dur); out.list.push(p); for await (const { buffer: b, timestamp } of s.sink.buffers()) { p.add(Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), timestamp + s.start, b.sampleRate); const now = performance.now(); if (now - slice > 8) { if (now - shownAt > 500) { shownAt = now; waves(); } await new Promise(r => setTimeout(r)); slice = performance.now(); } } } } catch (e) { console.warn('The sound could not be read', e); } finally { snd?.close(); input.dispose(); out.done = true; waves(); } return out;
}
let wave = null;
function waves() {
  if (!wave?.isConnected) return; const lanes = $('#lanes'), w = lanes.clientWidth, x0 = lanes.scrollLeft, d = devicePixelRatio || 1; wave.width = Math.round(w * d); wave.height = Math.round(43 * d); wave.style.width = w + 'px'; wave.style.height = '43px'; const g = wave.getContext('2d'); g.scale(d, d); g.fillStyle = cssColor('--mute');
  for (const it of A.E.line.items) { const s = it.scene, a = it.start / US * A.pps - x0, b = it.end / US * A.pps - x0; if (s.kind !== 'clip' || b < 0 || a > w) continue; const p = peaks.get(s.asset); g.fillStyle = cssColor('--raise'); g.beginPath(); g.roundRect(a + 1, 4, Math.max(1, b - a - 2), 35, 5); g.fill(); if (!p) { readPeaks(s.asset).catch(() => {}); continue; } g.save(); g.clip(); g.fillStyle = cssColor(s.vol > 0 ? '--mute' : '--faint'); for (let x = Math.max(0, Math.floor(a)); x < Math.min(w, b); x += 2) { const src = s.in / US + (x - a) / A.pps * SM.speed(s), v = Math.max(0, ...p.list.map(q => q.max(src, src + 2 / A.pps * SM.speed(s)))), hh = Math.max(.5, Math.min(1, Math.sqrt(v * s.vol)) * 16); g.fillRect(x, 21.5 - hh, 1.4, hh * 2); } g.restore(); }
}
function paintTime() {
  const { line: L } = A.E, pps = A.pps, w = Math.ceil(L.total / US * pps) + 120, lanes = $('#lanes'), from = lanes.scrollLeft - 400, to = lanes.scrollLeft + lanes.clientWidth + 400, vis = (a, b) => b / US * pps >= from && a / US * pps <= to, pos = (a, b) => `left:${a / US * pps}px;width:${Math.max(3, (b - a) / US * pps - 1)}px`; inner.style.width = w + 'px';
  const step = [.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find(s => s * pps >= 64) || 3600, ruler = h('div', { class: 'ruler' }); for (let t = Math.max(0, Math.floor(from / pps / step)) * step; t * pps < Math.min(to, w); t += step) ruler.append(h('span', { style: `left:${t * pps}px` }, clock(t) + (step < 1 ? '.' + Math.round(t % 1 * 10) : '')));
  ruler.onpointerdown = e => { if (e.button) return; ruler.setPointerCapture(e.pointerId); P.pause(); const go = ev => P.seek((ev.clientX - inner.getBoundingClientRect().left) / A.pps * US); go(e); ruler.onpointermove = go; ruler.onpointerup = ruler.onpointercancel = () => { ruler.onpointermove = null; P.settle(); }; };
  const strip = h('div', { class: 'track strip', role: 'group', 'aria-label': 'Scenes' }, L.items.filter(x => vis(x.start, x.end)).map(it => { const s = it.scene, b = h('button', { class: 'seg-b ' + s.kind, style: pos(it.start, it.end), 'aria-pressed': s.id === A.sel.scene, 'aria-label': `${A.title(s)}, ${fmt(it.start)}`, dataset: { id: s.id }, tabindex: -1, onclick: () => { A.select(s.id); } }, h('span', {}, A.title(s)), h('small', { class: 'tnum' }, clock((it.end - it.start) / US) + (s.kind === 'clip' && SM.speed(s) !== 1 ? ` · ${SM.speed(s)}×` : ''))); if (!s.lock && s.id === A.sel.scene) b.append(...s.kind === 'clip' ? [handle(s, 'l'), handle(s, 'r')] : [handle(s, 'r')]); return b; }));
  const caps = A.assets.size ? cues(D.story, A.assets).filter(c => vis(c.t0, c.t1)) : [], told = SM.narrationAt(D.story, L); wave = L.items.some(x => x.scene.kind === 'clip') ? h('canvas') : null;
  inner.replaceChildren(...[ruler, strip, wave && h('div', { class: 'track wave' }, wave), told.length && h('div', { class: 'track', role: 'group', 'aria-label': 'Narration' }, told.map(n => voiceBlock(n, pos))), D.story.music && h('div', { class: 'track' }, h('div', { class: 'seg-b voice', style: pos(0, L.total) + ';cursor:default' }, icon('music', 'i sm'), h('span', {}, D.story.music.name || 'Music'))), caps.length && h('div', { class: 'track', 'aria-label': 'Captions' }, caps.map(c => h('div', { class: 'seg-b cap', style: pos(c.t0, c.t1) }, h('span', {}, c.text)))), ph].filter(Boolean)); waves(); ph.style.transform = `translateX(${P.t / US * pps}px)`;
}
// Dragging an edge: a clip trims its recording, everything else changes how long it is shown.
function handle(s, edge) { return h('i', { class: 'h ' + (edge === 'l' ? 'l' : ''), onpointerdown: e => { if (e.button) return; e.stopPropagation(); e.preventDefault(); const x0 = e.clientX, start = { ...s }, max = A.assets.get(s.asset)?.state?.dur * US || Infinity; let now = null; const move = ev => { const d = (ev.clientX - x0) / A.pps * US; now = s.kind === 'clip' ? edge === 'l' ? { in: clamp(Math.round(start.in + d * SM.speed(s)), 0, start.out - SM.MIN) } : { out: clamp(Math.round(start.out + d * SM.speed(s)), start.in + SM.MIN, Math.round(max)) } : { dur: Math.max(SM.MIN, Math.round((start.dur + d) / 1e4) * 1e4) }; edit(st => SM.change(st, s.id, now), s.kind === 'clip' ? 'Trim clip' : 'Change length', { join: 'trim' + s.id + edge + x0, keep: true, quiet: true }); }, up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); paintAll({}); P.settle(); }; addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); } }); }
function voiceBlock(n, pos) { const b = h('div', { class: 'seg-b voice', style: pos(n.t0, n.t1), role: 'button', tabindex: 0, 'aria-label': `Narration at ${fmt(n.t0)}. Arrow keys move it.` }, icon('mic', 'i sm'), h('span', {}, A.sounds.get(n.source)?.name || 'Narration')); const nudge = (d, join) => edit(st => ({ ...st, narration: st.narration.map(x => x.id === n.id ? { ...x, at: Math.round(x.at + Math.max(d, -n.t0)) } : x) }), 'Move narration', { join, keep: true });
  b.onkeydown = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); nudge(d * (e.shiftKey ? 1 : .1) * US, 'voice' + n.id); inner.querySelector('.voice[tabindex]')?.focus(); } }; b.onclick = () => { A.panelTab = 'sound'; paintPanel(); };
  b.onpointerdown = e => { if (e.button) return; const x0 = e.clientX; let sum = 0; const move = ev => { const d = Math.round((ev.clientX - x0) / A.pps * US) - sum; if (Math.abs(ev.clientX - x0) > 3 && d) { sum += d; edit(st => ({ ...st, narration: st.narration.map(x => x.id === n.id ? { ...x, at: Math.max(-(n.t0 - n.at), n.at + sum) } : x) }), 'Move narration', { join: 'voice' + n.id + x0, keep: true, quiet: true }); } }, up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); }; addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); }; return b; }
let frameReq = 0; $('#lanes').onscroll = () => { frameReq ||= requestAnimationFrame(() => { frameReq = 0; paintTime(); }); };
let fitted = true; const zoom = v => { fitted = false; const lanes = $('#lanes'), x = P.t / US * A.pps - lanes.scrollLeft; A.pps = clamp(v, 4, 400); paintTime(); lanes.scrollLeft = P.t / US * A.pps - clamp(x, 40, lanes.clientWidth - 40); };
const fitTime = () => { fitted = true; A.pps = clamp(($('#lanes').clientWidth - 60) / Math.max(10, A.E.line.total / US), 4, 200); paintTime(); $('#right input') && ($('#right input').value = Math.log2(A.pps)); };

/* ---------- transport ---------- */
const tb = (ic, name, run, key, cls = '') => h('button', { class: 'btn ghost icon ' + cls, 'aria-label': name, dataset: { tip: name, ...key && { keys: key } }, onclick: run }, icon(ic));
const toggle = () => { if (P.playing) P.pause(); else { if (solo()) A.sel = { scene: null, mark: null }; toolbar(); P.play(); } setTimeout(toolbar); }, jump = d => { const items = A.E.line.items, p = A.E.at(P.t / US), i = p ? p.i : items.length, to = d < 0 ? P.t - (p?.start || 0) > .4 * US ? items[i] : items[Math.max(0, i - 1)] : items[i + 1]; P.pause(); P.seek(to ? to.start : d < 0 ? 0 : A.E.line.total, { now: true }); };
const grab = h('button', { class: 'btn ghost sm', id: 'grab', dataset: { tip: 'Drag this frame to the scene list, or press I', keys: 'I' }, 'aria-label': 'Insert annotated pause', onclick: insertPause }, icon('circle-pause', 'i sm'), h('span', { class: 'lbl' }, 'Insert pause'));
grab.onpointerdown = guarded(async e => { if (e.button) return; const ev = { clientX: e.clientX, clientY: e.clientY }; P.pause(); let f = null; const box = h('span'); dragInto(ev, { picture: box, label: 'Reading…', drop: guarded(async k => { f ||= await currentFrame(); putPause(f, {}, k); }) }); try { f = await currentFrame(); box.append(f.picture); const g = $('.frame-ghost'); if (g) g.lastChild.textContent = fmt(f.src); else box._label = fmt(f.src); } catch { /* said when it is dropped or clicked */ } });
$('#transport').append(tb('skip-back', 'Previous scene', () => jump(-1), 'Home'), h('button', { id: 'play', class: 'btn play', 'aria-label': 'Play', dataset: { tip: 'Play or pause', keys: 'Space' }, onclick: toggle }, icon('play')), tb('skip-forward', 'Next scene', () => jump(1), 'End'));
$('#right').append(grab, tb('wand-sparkles', 'Suggest first cut', () => A.director.open(), null), tb('scissors', 'Split at playhead', splitHere, 'S', 'xtra'), h('input', { type: 'range', min: 2, max: 8.6, step: .05, value: Math.log2(60), 'aria-label': 'Timeline zoom', oninput: e => zoom(2 ** +e.target.value) }), tb('unfold-vertical', 'Fit the timeline', fitTime, null, 'xtra'));
{ const r = $('#resize'), set = v => { const x = clamp(v, 90, innerHeight * .6); $('#work').style.setProperty('--timeline', x + 'px'); r.setAttribute('aria-valuenow', Math.round(x)); try { localStorage.setItem('story-timeline', x); } catch {} fit(); P.settle(); }, now = () => $('#lanes').clientHeight; try { const v = +localStorage.getItem('story-timeline'); if (v) $('#work').style.setProperty('--timeline', v + 'px'); } catch {} r.onpointerdown = e => { const y = e.clientY, b = now(); r.setPointerCapture(e.pointerId); r.onpointermove = ev => set(b + y - ev.clientY); r.onpointerup = () => { r.onpointermove = null; }; }; r.onkeydown = e => { const d = { ArrowUp: 16, ArrowDown: -16 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); set(now() + d); } }; }

/* ---------- the page ---------- */
A.readPeaks = readPeaks; A.go = go; A.director = createDirector(A); const { paintPanel, openExport } = panels(A); A.paintPanel = paintPanel;
function views() { $('#views').replaceChildren(...VIEWS.map(([id, name, ic]) => h('button', { class: 'btn ghost icon sm', 'aria-label': name, 'aria-pressed': A.view === id, dataset: { tip: name }, onclick: () => { A.view = id; compose(); thumbs.clear(); fit(); views(); redraw(); paintPanel(); } }, icon(ic, 'i sm')))); }
function paintAll({ quiet = false, timeline = true } = {}) {
  $('#undo').disabled = D.hi <= 0; $('#redo').disabled = D.hi >= D.hist.length - 1; $('#undo').dataset.tip = D.hi > 0 ? 'Undo: ' + D.hist[D.hi].what.toLowerCase() : 'Undo'; $('#exp').disabled = !D.story.scenes.length; const any = D.story.scenes.length > 0; blank(!any);
  if (!quiet || A.tab === 'scenes') paintNav(); if ((timeline || quiet) && fitted && !document.querySelector('.seg-b .h:active')) fitTime(); else if (timeline || quiet) paintTime(); else for (const b of inner.querySelectorAll('.strip .seg-b')) b.setAttribute('aria-pressed', b.dataset.id === A.sel.scene); if (!timeline) paintTime(); if (!quiet) paintPanel(); toolbar(); views(); $('#time span').textContent = fmt(A.E.line.total); fit(); const s = solo(); if (s) drawSolo(s).catch(fail);
}
function blank(on) { const b = $('#blank'); b.hidden = !on; if (!on) return; b.replaceChildren(h('div', { class: 'art' }, icon('clapperboard')), h('h3', {}, 'Tell it once, share it everywhere'), h('p', {}, 'Start from a recording. Stop at the moment that matters, circle it and say what to do. The video, the guide and the pictures all follow.'), h('div', { class: 'acts' }, ...A.members.slice(0, 3).map(a => h('button', { class: 'btn', onclick: guarded(() => addAsset(a.id)) }, icon(a.kind === 'video' ? 'film' : 'image', 'i sm'), a.name || a.title || 'Untitled')), h('button', { class: 'btn', onclick: addTitle }, icon('type', 'i sm'), 'Title card'))); }
const pane = A.pane = panes({ page: 'story', nav: $('#navigator'), side: $('#panel'), home: { nav: () => $('#toggle-nav'), side: () => $('#fold') } });
presentation({ time: () => P.t, seek: t => P.seek(t, { now: true }), play: () => P.play(), pause: () => P.pause(), playButton: () => $('#play'), changed: () => { fit(); P.settle(); } });
$('#toggle-nav').dataset.keys = `${MOD} \\`; $('#focusview').onclick = () => focusView(); keepFolds($('#panel'), 'story', () => A.sel.mark ? 'mark' : scene()?.kind || 'story');
$('#undo').onclick = A.undo; $('#redo').onclick = A.redo; $('#exp').onclick = guarded(openExport);
$('#name').oninput = e => edit(st => ({ ...st, title: e.target.value.trim() || 'Untitled story' }), 'Rename story', { join: 'title', quiet: true, keep: true });
const help = () => dialog({ title: 'Keyboard shortcuts', body: h('dl', { style: 'display:grid;grid-template-columns:auto 1fr;gap:8px 16px;margin:0' }, [[['Space'], 'Play or pause'], [['Left'], 'Back one frame'], [['Right'], 'Forward one frame'], [['Home'], 'Previous scene'], [['End'], 'Next scene'], [['F'], 'Focus mode'], [['I'], 'Insert annotated pause'], [['S'], 'Split at the playhead'], [['Alt', 'Up'], 'Move the scene up'], [['Alt', 'Down'], 'Move the scene down'], [['D'], 'Duplicate scene'], [['Del'], 'Remove scene or mark'], [[MOD, 'Z'], 'Undo'], [[MOD, 'Shift', 'Z'], 'Redo']].flatMap(([k, t]) => [h('dt', {}, keys(k)), h('dd', { style: 'margin:0' }, t)])) });
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || document.querySelector('.menu:popover-open')) return; const typing = e.target.closest?.('input:not([type=range]),textarea,select,[contenteditable]'), k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z' && !typing) { e.preventDefault(); e.shiftKey ? A.redo() : A.undo(); return; } if (mod && k === 'y' && !typing) { e.preventDefault(); A.redo(); return; } if (mod && k === '\\') { e.preventDefault(); return pane.toggle('nav'); } if (typing || mod || e.altKey) return;
  if (k === 'f' && !e.repeat || e.key === 'Escape' && focused()) { e.preventDefault(); return focusView(); } if (e.key === ' ' && !e.target.closest?.('button,[role=button],[role=option] button')) { e.preventDefault(); return toggle(); }
  const f = 1 / (A.E.fps || 30) * US, run = { ArrowLeft: () => { P.pause(); P.seek(Math.max(0, Math.round((P.t - f) / f) * f), { now: true }); }, ArrowRight: () => { P.pause(); P.seek(Math.round((P.t + f) / f) * f, { now: true }); }, Home: () => jump(-1), End: () => jump(1), i: insertPause, s: splitHere, d: () => A.sel.scene && act.copy(A.sel.scene), delete: () => A.sel.scene && act.remove(A.sel.scene), '?': help }[e.key.length > 1 && e.key !== 'Delete' ? e.key : k];
  if (run) { e.preventDefault(); return run(); } const t = TOOLS.find(x => x[3].toLowerCase() === k); if (t && !$('#tools').hidden) { A.tool = t[0]; toolbar(); over.focus({ preventScroll: true }); }
});
new ResizeObserver(() => { if (!A.E) return; fit(); if (!P.playing) last && !solo() ? P.settle() : redraw(); waves(); }).observe(stage);
initPalette({ trigger: '.topbar .vr', actions: () => [{ id: 'st-play', title: P.playing ? 'Pause' : 'Play', group: 'Story', icon: 'play', keys: 'Space', run: toggle }, { id: 'st-pause', title: 'Insert annotated pause', group: 'Story', icon: 'circle-pause', keys: 'I', kw: 'hold freeze frame explain', run: insertPause }, { id: 'st-split', title: 'Split at playhead', group: 'Story', icon: 'scissors', keys: 'S', run: splitHere }, { id: 'st-cut', title: 'Suggest first cut', sub: 'Trims, chapters and closer views you can play before you apply them', group: 'Story', icon: 'wand-sparkles', kw: 'director automatic auto edit rough cut highlights silence', run: () => A.director.open() }, { id: 'st-title', title: 'Add title card', group: 'Story', icon: 'type', run: addTitle }, { id: 'st-export', title: 'Export…', group: 'Story', icon: 'download', run: openExport }, { id: 'st-keys', title: 'Show keyboard shortcuts', group: 'Story', icon: 'keyboard', keys: '?', run: help }, ...D.story.scenes.slice(0, 60).map((s, i) => ({ id: 'st-s-' + s.id, title: `Go to scene ${i + 1}: ${A.title(s)}`, group: 'Scenes', icon: KIND[s.kind][0], transient: true, run: () => A.select(s.id) }))] });
A.addVoice = async (file, { name } = {}) => { const M = await loadMB(), input = new M.Input({ formats: [M.WEBM, M.MATROSKA, M.MP4, M.WAVE, M.OGG, M.FLAC, M.MP3, M.ADTS], source: new M.BlobSource(file) }); let len; try { const t = await input.getPrimaryAudioTrack(); if (!t) throw new Error('This file has no sound.'); len = await t.computeDuration(); } catch (e) { throw new Error(/no sound/.test(e.message) ? e.message : 'This sound file could not be read. Use MP3, M4A, WAV, OGG or FLAC.'); } finally { input.dispose(); } const r = await addSound(file, { name: name || file.name, kind: 'narration' }); A.sounds.set(r.id, r); const p = A.E.at(Math.min(P.t, Math.max(0, A.E.line.total - 1)) / US); edit(st => ({ ...st, narration: [...st.narration, { id: SM.newId(), source: r.id, at: p ? P.t - p.start : 0, from: 0, to: SM.us(len), vol: 1, anchor: p?.id || null }] }), 'Add narration', { keep: true }); };
A.makeStory = (st, o) => createStory(st, A.assets, { custom: D.head?.custom, ...o });
A.addMusic = async file => { const r = await addSound(file, { kind: 'sound' }); A.sounds.set(r.id, r); edit(st => ({ ...st, music: { source: r.id, name: r.name, vol: .35, duck: true } }), 'Add music', { keep: true }); };
A.setMade = (output, row) => { D.made[output] = row; chrome.storage.local.remove(SM.madeKey(D.ctx.branch, output)).catch(() => {}); paintPanel(); save(); };
// Files that were finished while this story was closed. Notes nobody came back for are dropped after a month.
async function whileAway() {
  const keys = (await chrome.storage.local.getKeys()).filter(k => k.startsWith('made_')); if (!keys.length) return false; const notes = await chrome.storage.local.get(keys), used = []; let any = false;
  for (const { id } of SM.OUTPUTS) { const k = SM.madeKey(D.ctx.branch, id), n = notes[k]; if (!n) continue; used.push(k); if (n.at > (D.made[id]?.at || 0)) { D.made[id] = n; any = true; } }
  await chrome.storage.local.remove([...used, ...keys.filter(k => !(notes[k]?.at > Date.now() - 2592e6))]); return any;
}

async function start() {
  const ctx = parseContext(location.hash), wantsCut = /[?&]cut=1\b/.test(location.hash); if (!ctx.project) { location.replace('projects.html'); return; } const s = await readStory(ctx); D.ctx = { project: s.project.id, branch: s.branch.id }; D.project = s.project; D.head = s.revision; D.base = s.base; D.story = s.story ? SM.checkStory(s.story) : SM.emptyStory(s.project.name); $('#home').href = 'projects.html#' + s.project.id;
  let draft; try { draft = JSON.parse(localStorage.getItem('attention-unsaved-' + slot())); } catch {} let recovered = false; if (draft?.story && draft._base === D.base) { try { D.story = SM.checkStory(draft.story); recovered = true; } catch { clearDraft(slot()); } } else if (draft?.story && draft._at > D.head.created) resolveConflict(D.ctx, { asset: null, kind: 'story', draft: draft.story, go, settle: () => clearDraft(slot()) }); else if (draft) clearDraft(slot());
  for (const [k, o] of Object.entries(D.story.outputs)) if (o.made) { const { made, ...rest } = o; D.made[k] = made; D.story = { ...D.story, outputs: { ...D.story.outputs, [k]: rest } }; }
  const away = await whileAway().catch(() => false);
  projectBar($('#project-slot'), D.ctx, { go, flush }); $('#name').value = D.story.title; document.title = D.story.title + ' · Story · Attention';
  const [shots, recs] = await Promise.all([DB.summariesOf(s.project.ids), REC.summariesOf(s.project.ids)]), by = new Map([...shots.map(x => ({ ...x, kind: 'image' })), ...recs.map(x => ({ ...x, kind: 'video' }))].map(x => [x.id, x])); A.members = await branchRows(D.ctx, s.project.ids.map(id => by.get(id)).filter(Boolean));
  await load([...new Set(D.story.scenes.map(x => x.asset).filter(Boolean))]); await Promise.all([...D.story.narration.map(n => n.source), D.story.music?.source].filter(Boolean).map(sound)); if (recovered && draft.data) for (const [id, d] of Object.entries(draft.data)) if (A.assets.has(id) && JSON.stringify(d) !== JSON.stringify(D.data[id])) { D.data = { ...D.data, [id]: d }; restate(id); }
  await document.fonts.load('600 16px Inter'); D.hist = [{ story: D.story, data: D.data, what: 'Open', sel: { ...A.sel }, t: 0 }]; D.hi = 0; compose(); $('#app').inert = false; if (ctx.scene && scene(ctx.scene)) A.sel.scene = ctx.scene; paintAll({}); fitTime(); const first = A.sel.scene && P.timeOf(A.sel.scene); await P.seek(ctx.time != null ? ctx.time * US : first || 0, { now: true }); status('Saved'); if (away && !recovered) save(); if (recovered) { save(); toast('Recovered changes that had not been saved.', { tone: 'ok' }); }
  onProjectChange(guarded(async id => { if (id && id !== D.ctx.project || timer || guard.pending) return; const { head } = await openBranch(D.ctx.project, D.ctx.branch); if (head.id === D.head.id) return; let touched = false; for (const [a, l] of A.loaded) if (head.edits[a] && head.edits[a] !== l.edit) { A.assets.delete(a); reader.forget(a); touched = true; } if (head.story !== D.base) return void toast('This story was changed in another tab.', { ms: 0, action: { label: 'Reload', run: () => location.reload() } }); D.head = head; if (touched) { await load([...A.loaded.keys()]); D.hist[D.hi] = { ...D.hist[D.hi], data: D.data }; thumbs.clear(); compose(); paintAll({}); P.refresh(); } }));
  globalThis.STORY = A; if (wantsCut) A.director.open();
}
start().catch(e => { console.warn(e); $('#app').inert = false; $('#blank').hidden = false; $('#blank').replaceChildren(h('div', { class: 'art' }, icon('circle-alert')), h('h3', {}, 'This story can’t be opened'), h('p', {}, e.message || 'Try again from the project.'), h('a', { class: 'btn primary', href: 'projects.html' }, 'Open Projects')); });
