// Reviewing a recapture. The newer picture waits beside the current one: both are shown under one divider with what changed
// outlined, and every mark, cover, crop and focus area that can't simply stay is listed with where it would go. Nothing is
// written until all of them are decided, and then everything is written together.
import { $, h, icon, dialog, toast, clamp } from './ui.js';
import { DB, sourceId } from './db.js';
import { openImage, paint, complete } from './tile-image.js';
import { cacheForget } from './cache-store.js';
import { findChanges } from './diff.js';
import { needsMask, safeLines } from './library-privacy.js';
import { matcher, targetsOf, place, stayPut, eyes, uncovered } from './living.js';
import { openBranch, readStory, saveTogether, restoreVersion, shotEdit, updateProject, projectsUsing, listBranches } from './project-store.js';

const STATES = { moved: ['Moved', 'move'], unchanged: ['In place', 'check'], ambiguous: ['Can’t tell', 'circle-help'], missing: ['Gone', 'circle-alert'] }, BY = { id: 'Found by its id on the page', row: 'Found by its name and the row it is in', name: 'Found by its name', around: 'What is around it moved the same way', picture: 'Found by what it looks like' };
const guarded = t => t.kind === 'privacy' || t.kind === 'crop', copyOf = o => JSON.parse(JSON.stringify(o ?? null)), px = b => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), own = (key, v) => key[0] === '_' ? undefined : v, editKey = f => JSON.stringify(shotEdit(f), own), clean = f => JSON.parse(editKey(f)); // names that start with _ are drawing notes, not edits
async function thumbOf(img) { const w = 320, c = new OffscreenCanvas(w, Math.max(1, Math.min(400, Math.round(img.height * w / img.width)))), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; await complete([img], () => paint(g, img, 0, 0, img.width, Math.min(img.height, c.height * img.width / w), 0, 0, c.width, Math.min(c.height, img.height * w / img.width))); return c.convertToBlob({ type: 'image/webp', quality: .85 }); }

// f: the screenshot as Studio holds it, with its picture. next: what refreshShot staged. project: null, or { ctx, at } where `at`
// names the version its edit is based on. again(): the screenshot as it is stored now. Resolves null when discarded, or
// { undo } once saved. The staged picture is released in every case except a page that closes half way, which can resume.
export async function reviewUpdate({ f, next, project = null, boards = [], again }) {
  const nextShot = { ...next, id: f.id + '~next', srcRev: next.at }, imgs = { before: null, after: null }, release = async () => { imgs.before?.close?.(); imgs.after?.close?.(); await cacheForget(nextShot.id).catch(() => {}); };
  try { imgs.before = await openImage(f); imgs.after = await openImage(nextShot); } catch (e) { await release(); throw e; }
  let cover = new OffscreenCanvas(1, 1); const grey = new Map();
  const read = async (which, b, w, ht) => {
    const key = [which, b.x, b.y, b.w, b.h, w, ht].map(v => +v ? Math.round(v * 10) : v).join(); if (grey.has(key)) return grey.get(key); if (cover.width < w || cover.height < ht) cover = new OffscreenCanvas(Math.max(cover.width, w), Math.max(cover.height, ht));
    const g = cover.getContext('2d', { willReadFrequently: true }), img = imgs[which], sx = Math.max(0, b.x), sy = Math.max(0, b.y), ex = Math.min(img.width, b.x + b.w), ey = Math.min(img.height, b.y + b.h), kx = w / b.w, ky = ht / b.h, out = new Float32Array(w * ht); let d;
    await complete([img], () => { g.fillStyle = '#808080'; g.fillRect(0, 0, w, ht); if (ex > sx && ey > sy) paint(g, img, sx, sy, ex - sx, ey - sy, (sx - b.x) * kx, (sy - b.y) * ky, (ex - sx) * kx, (ey - sy) * ky); d = g.getImageData(0, 0, w, ht).data; }); for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11; if (grey.size > 60) grey.clear(); grey.set(key, out); return out;
  };
  const changes = await findChanges(imgs.before, imgs.after), untouched = !changes.regions.length && f.w === next.w && f.h === next.h, k = (next.dpr || 1) / (f.dpr || 1);
  if (untouched) { await release(); await DB.unstage(f.id); return { untouched: true }; }
  const see = eyes(read, f, next); let model, closed = false;

  /* ---------- what has to be decided ---------- */
  async function survey(shot, old = null) {
    const st = project && await readStory(project.ctx), scenes = (st?.story?.scenes || []).filter(s => s.asset === shot.id), cards = {}; scenes.forEach(s => { const c = s.card && st.story.cards[s.card]; if (c) cards[s.card] = { ...copyOf({ layers: c.layers, subject: c.subject, at: c.at }), name: 'Scene ' + (st.story.scenes.indexOf(s) + 1) }; });
    const match = matcher(shot, next), list = []; for (const t of targetsOf(shot, cards)) list.push({ ...t, found: t.off ? { state: 'unchanged', to: stayPut(t, k), by: 'around' } : await match(t, see) });
    const picks = new Map(); for (const t of list) { const was = old?.picks.get(t.id), before = old?.list.find(x => x.id === t.id); if (was && before && same(before.box, t.box)) picks.set(t.id, was); }
    const keep = old?.keep || new Set(scenes.filter(s => s.lock).map(s => s.id));
    return { shot, edit: editKey(shot), list, picks, cards, scenes, story: st?.story || null, storyBase: st?.base || null, head: st?.head || null, keep, locked: new Set(scenes.filter(s => s.lock).map(s => s.id)), extras: new Map(), spared: old?.spared || new Set() };
  }
  const usedCard = id => model.scenes.some(s => s.card === id && !model.keep.has(s.id)), active = () => model.list.filter(t => !t.owner.startsWith('card/') || usedCard(t.owner.slice(5)));
  const asks = t => !t.off && (t.found.state !== 'unchanged' || guarded(t)), pick = t => model.picks.get(t.id), open = () => active().filter(t => asks(t) && !pick(t)), boxFor = t => { const p = pick(t); return p?.how === 'remove' ? null : p?.box || (p?.how === 'keep' ? stayPut(t, k) : t.found.state === 'moved' ? t.found.to : stayPut(t, k)); };
  const clear = t => t.found.state === 'moved' && !guarded(t);
  // Words that were under a cover and have turned up outside every cover. They are covered too unless you say otherwise.
  const strays = () => { const mine = active().filter(t => t.kind === 'privacy'); return uncovered(model.shot, next, mine.map(t => t.box), mine.map(boxFor).filter(Boolean)); };
  model = await survey(f);

  /* ---------- the two pictures ---------- */
  const W = Math.max(f.w / (f.dpr || 1), next.w / (next.dpr || 1)), draw = async (which, shot) => { const s = Math.min(1, 2000 / shot.w, 12000 / shot.h), c = h('canvas', { width: Math.max(1, Math.round(shot.w * s)), height: Math.max(1, Math.round(shot.h * s)), class: which }), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; await complete([imgs[which]], () => paint(g, imgs[which], 0, 0, shot.w, shot.h, 0, 0, c.width, c.height)); c.style.width = shot.w / (shot.dpr || 1) / W * 100 + '%'; return c; };
  const after = await draw('after', next), before = await draw('before', f), cut = h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': 'Divider between before and after' }), over = h('div', { class: 'living-over' }), pic = h('div', { class: 'living-pic' }, after, before, h('i', { class: 'cmp-line' }), over), stage = h('div', { class: 'living-stage' }, pic);
  pic.style.aspectRatio = `${W}/${Math.max(f.h / (f.dpr || 1), next.h / (next.dpr || 1))}`; const setCut = v => { cut.value = v; cut.style.setProperty('--p', v + '%'); pic.style.setProperty('--cut', v + '%'); }; cut.oninput = () => setCut(cut.value); setCut(50);
  pic.onpointerdown = e => { if (e.target.closest('.spot')) return; const go = ev => { const r = pic.getBoundingClientRect(); setCut(clamp((ev.clientX - r.left) / r.width * 100, 0, 100)); }; go(e); pic.setPointerCapture(e.pointerId); pic.onpointermove = go; pic.onpointerup = pic.onpointercancel = () => { pic.onpointermove = null; }; };
  const H = Math.max(f.h / (f.dpr || 1), next.h / (next.dpr || 1)), pos = (el, b, d) => Object.assign(el.style, { left: b.x / d / W * 100 + '%', top: b.y / d / H * 100 + '%', width: b.w / d / W * 100 + '%', height: b.h / d / H * 100 + '%' });
  let on = null, showChanges = true;
  function paintOver() {
    const kids = []; if (showChanges) for (const r of changes.regions) { const e = h('i', { class: 'diff' + (r.w * r.h > next.w * next.h * .3 ? ' big' : '') }); pos(e, r, next.dpr || 1); kids.push(e); }
    for (const t of active()) {
      if (t.off) continue; const cur = t.id === on, p = pick(t), b = boxFor(t); if (!cur && !asks(t)) continue;
      if (cur || t.found.state !== 'unchanged') { const e = h('i', { class: 'was' + (cur ? ' on' : '') }); pos(e, stayPut(t, k), next.dpr || 1); kids.push(e); }
      if (cur && !p && t.found.options?.length) t.found.options.forEach((o, i) => { const e = h('button', { class: 'spot option', type: 'button', 'aria-label': `Place ${i + 1} for ${t.name}`, onclick: () => choose(t, { how: 'accept', box: o }) }, h('b', {}, i + 1)); pos(e, o, next.dpr || 1); kids.push(e); });
      else if (b) { const e = h('button', { class: `spot ${t.kind}` + (cur ? ' on' : '') + (p ? ' done' : ''), type: 'button', dataset: { id: t.id }, 'aria-label': `${t.name}${t.where ? ', ' + t.where : ''}. Arrow keys move it, Alt with arrow keys resizes it.` }, h('i'), cur && h('i', { class: 'grip' })); pos(e, b, next.dpr || 1); wire(e, t); kids.push(e); }
    }
    for (const b of strays()) if (!model.spared.has(px(b).x + ',' + px(b).y)) { const e = h('i', { class: 'spot privacy extra' }); pos(e, b, next.dpr || 1); kids.push(e); }
    const held = document.activeElement?.closest?.('.living-over .spot')?.dataset.id; over.replaceChildren(...kids); if (held) over.querySelector(`[data-id="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
  }
  function wire(e, t) {
    const d = next.dpr || 1, limit = b => ({ w: clamp(b.w, 4, next.w), h: clamp(b.h, 4, next.h), x: clamp(b.x, 0, Math.max(0, next.w - Math.min(b.w, next.w))), y: clamp(b.y, 0, Math.max(0, next.h - Math.min(b.h, next.h))) });
    e.onclick = () => focus(t.id, { scroll: false });
    e.onpointerdown = ev => { if (ev.button) return; ev.preventDefault(); e.focus({ preventScroll: true }); const grip = ev.target.classList.contains('grip'), from = boxFor(t), r = pic.getBoundingClientRect(), s = W * d / r.width, x0 = ev.clientX, y0 = ev.clientY; let now = null; e.setPointerCapture(ev.pointerId); e.onpointermove = m => { const dx = (m.clientX - x0) * s, dy = (m.clientY - y0) * s; if (!now && Math.hypot(m.clientX - x0, m.clientY - y0) < 3) return; now = limit(grip ? { ...from, w: from.w + dx, h: from.h + dy } : { ...from, x: from.x + dx, y: from.y + dy }); pos(e, now, d); }; e.onpointerup = () => { e.onpointermove = e.onpointerup = null; if (now) choose(t, { how: 'place', box: now }); }; };
    e.onkeydown = ev => { const a = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key]; if (!a) return; ev.preventDefault(); ev.stopPropagation(); const n = (ev.shiftKey ? 10 : 1) * d, b = boxFor(t); choose(t, { how: 'place', box: limit(ev.altKey && !t.point ? { ...b, w: b.w + a[0] * n, h: b.h + a[1] * n } : { ...b, x: b.x + a[0] * n, y: b.y + a[1] * n }) }); };
  }

  /* ---------- the list ---------- */
  const list = h('div', { class: 'living-list' }), count = h('output', { class: 'living-count', role: 'status' }), note = h('p', { class: 'linked warn', hidden: true, role: 'alert' });
  const all = h('button', { class: 'btn', type: 'button', onclick: () => { for (const t of active()) if (clear(t) && !pick(t)) model.picks.set(t.id, { how: 'accept', box: t.found.to }); refresh(); } }), use = h('button', { class: 'btn primary', type: 'button', onclick: () => apply() }, 'Use this version'), drop = h('button', { class: 'btn', type: 'button', onclick: () => finish(null) }, 'Discard');
  function choose(t, p) { model.picks.set(t.id, p); on = t.id; refresh(); }
  function focus(id, { scroll = true } = {}) { on = id; refresh(); const t = model.list.find(x => x.id === id), b = t && (boxFor(t) || stayPut(t, k)); if (scroll && b) { const y = (b.y + b.h / 2) / (next.dpr || 1) / H * pic.clientHeight, left = b.x / (next.dpr || 1) / W * 100; stage.scrollTo({ top: y - stage.clientHeight / 2 }); if (left - 3 < +cut.value) setCut(Math.max(0, left - 3)); } } // its new place is only meaningful over the new picture
  function row(t) {
    const s = STATES[t.found.state], p = pick(t), opt = t.found.options || [], b = (label, how, box, extra) => h('button', { class: 'btn sm', type: 'button', 'aria-pressed': String(p?.how === how && (!box || !p.box || same(px(p.box), px(box)))), onclick: () => choose(t, { how, ...box && { box } }), ...extra }, label);
    const why = t.kind === 'privacy' && t.found.state === 'unchanged' ? 'The page changed, so check that it still hides everything it should.' : t.found.why || BY[t.found.by] || '';
    return h('div', { class: 'living-row' + (t.id === on ? ' on' : '') + (p ? ' done' : ''), role: 'group', 'aria-label': t.name, dataset: { id: t.id, state: t.found.state } },
      h('button', { class: 'what', type: 'button', onclick: () => focus(t.id) }, icon(guarded(t) ? t.kind === 'crop' ? 'crop' : 'shield-check' : t.kind === 'focus' ? 'focus' : 'pen-line', 'i sm'), h('b', {}, t.name), t.where && h('small', {}, t.where), h('span', { class: 'chip ' + t.found.state }, icon(s[1], 'i sm'), s[0])),
      h('p', {}, why.replace(/[^.]$/, '$&.'), t.found.renamed && ' Its words changed.'),
      h('div', { class: 'acts' }, t.found.state === 'moved' ? b('Accept', 'accept', t.found.to) : opt.map((o, i) => b(opt.length > 1 ? `Place ${i + 1}` : 'Accept', 'accept', o)), h('button', { class: 'btn sm', type: 'button', 'aria-pressed': String(p?.how === 'place'), onclick: () => { focus(t.id); if (!pick(t)) { model.picks.set(t.id, { how: 'place', box: boxFor(t) }); refresh(); } setCut(0); over.querySelector(`[data-id="${CSS.escape(t.id)}"]`)?.focus({ preventScroll: true }); } }, 'Reposition'), b(guarded(t) && t.found.state === 'unchanged' ? 'Looks right' : 'Keep previous', 'keep'), t.found.state === 'missing' && !guarded(t) && t.kind === 'mark' && b('Remove', 'remove')));
  }
  function refresh() {
    const rows = active(), need = rows.filter(asks), left = open(), still = rows.filter(t => !asks(t)), found = strays(), moves = need.filter(t => clear(t) && !pick(t)), kids = [], grew = Math.round(next.h / (next.dpr || 1) - f.h / (f.dpr || 1));
    kids.push(h('p', { class: 'living-sum' }, `${changes.regions.length} ${changes.regions.length === 1 ? 'area' : 'areas'} changed` + (Math.abs(grew) > 1 ? `. The picture is ${Math.abs(grew)} px ${grew > 0 ? 'taller' : 'shorter'}.` : '.')));
    if (need.length) kids.push(h('section', {}, h('h3', {}, 'To check'), need.map(row)));
    if (found.length) kids.push(h('section', {}, h('h3', {}, 'Covered words found elsewhere'), found.map(b => { const key = px(b).x + ',' + px(b).y; return h('label', { class: 'row' }, h('span', { class: 'grow' }, 'Cover them here too', h('small', {}, `At ${px(b).x}, ${px(b).y}`)), h('input', { type: 'checkbox', checked: !model.spared.has(key), onchange: e => { e.target.checked ? model.spared.delete(key) : model.spared.add(key); refresh(); } })); })));
    if (still.length) kids.push(h('details', {}, h('summary', {}, `${still.length} ${still.length === 1 ? 'mark stays' : 'marks stay'} where ${still.length === 1 ? 'it is' : 'they are'}`), still.map(t => h('button', { class: 'what', type: 'button', onclick: () => focus(t.id) }, icon('check', 'i sm'), h('b', {}, t.name), t.where && h('small', {}, t.where)))));
    kids.push(outputs()); const held = document.activeElement, at = held?.closest?.('.living-row')?.dataset.id, label = held?.textContent, top = list.scrollTop, folds = [...list.querySelectorAll('details')].map(d => d.open);
    list.replaceChildren(...kids.filter(Boolean)); list.querySelectorAll('details').forEach((d, i) => { d.open = !!folds[i]; }); list.scrollTop = top; if (at) [...list.querySelectorAll(`.living-row[data-id="${CSS.escape(at)}"] button`)].find(x => x.textContent === label)?.focus({ preventScroll: true });
    count.textContent = left.length ? `${left.length} to check` : 'Ready'; all.hidden = !moves.length; all.textContent = `Accept ${moves.length} clear ${moves.length === 1 ? 'move' : 'moves'}`; use.disabled = !!left.length; paintOver();
  }

  /* ---------- where it is used ---------- */
  let elsewhere = [];
  function outputs() {
    const kids = []; for (const s of model.scenes) { const n = model.story.scenes.indexOf(s) + 1, locked = model.locked.has(s.id), text = model.story.steps[s.step]?.text; kids.push(h('label', { class: 'row' }, h('span', { class: 'grow' }, `Scene ${n}${text ? ' · ' + text : ''}`, h('small', {}, locked ? 'Locked, so it keeps the earlier picture' : model.keep.has(s.id) ? 'Keeps the earlier picture as a separate screenshot' : 'Shows the new picture')), h('input', { type: 'checkbox', checked: !model.keep.has(s.id), disabled: locked, onchange: e => { e.target.checked ? model.keep.delete(s.id) : model.keep.add(s.id); refresh(); } }))); }
    const formats = Object.values(model.shot.formats || {}).filter(r => r && typeof r === 'object' && !Array.isArray(r)).length; if (formats) kids.push(h('p', { class: 'use' }, icon('layout-grid', 'i sm'), 'Its formats use the new picture'));
    const made = Object.entries(model.story?.outputs || {}).filter(([, o]) => o?.made).length; if (made && model.scenes.length > model.keep.size) kids.push(h('p', { class: 'use' }, icon('film', 'i sm'), `${made} finished ${made === 1 ? 'export needs' : 'exports need'} making again`));
    for (const b of boards) kids.push(h('p', { class: 'use' }, icon('layout-template', 'i sm'), `The artboard “${b}” shows the new picture`)); for (const e of elsewhere) kids.push(h('p', { class: 'use' }, icon('shield-check', 'i sm'), e));
    return kids.length ? h('section', {}, h('h3', {}, 'Where it is used'), kids) : null;
  }
  if (project) elsewhere = (await listBranches(project.ctx.project).catch(() => [])).filter(b => b.id !== project.ctx.branch).map(b => `The branch “${b.name}” keeps the earlier picture`), elsewhere.push('The Library keeps the earlier picture');
  else elsewhere = (await projectsUsing(f.id).catch(() => [])).map(p => `The project “${p.name}” keeps the earlier picture`);

  /* ---------- saving ---------- */
  async function apply() {
    if (open().length || use.disabled) return; use.disabled = true; drop.disabled = true; note.hidden = true;
    try {
      const places = new Map(); for (const t of active()) { const p = pick(t); if (p?.how === 'remove') places.set(t.id, 'remove'); else if (asks(t)) places.set(t.id, boxFor(t)); }
      const extra = strays().filter(b => !model.spared.has(px(b).x + ',' + px(b).y)), done = place(model.shot, model.cards, model.list, places, next, extra), shot = { ...model.shot, ...done.edit, src: next.src, w: next.w, h: next.h, dpr: next.dpr, text: next.text };
      const thumb = needsMask(shot) ? null : await thumbOf(imgs.after), text = next.text && safeLines(shot); closing = project ? await saveProject(done, thumb, text) : await saveLibrary(done, thumb, text); finish(closing);
    } catch (e) {
      if (e?.name !== 'StaleHead') { console.warn(e); note.hidden = false; note.textContent = e?.message || 'The update couldn’t be saved. Try again.'; drop.disabled = false; refresh(); return; }
      const now = await again().catch(() => null); drop.disabled = false; if (!now?.src || sourceId(now) !== sourceId(model.shot)) { toast('This picture was already replaced somewhere else. The update was discarded.', { tone: 'err', ms: 8000 }); return finish(null); }
      model = await survey(now, model); note.hidden = false; note.replaceChildren(icon('triangle-alert', 'i sm'), h('span', {}, 'It was edited somewhere else while you were reviewing. Nothing was saved yet. Check what is new, then use this version again.')); refresh();
    }
  }
  async function saveLibrary({ edit }, thumb, text) {
    const base = model.edit, was = await DB.get(f.id); if (!was) throw new Error('This screenshot was deleted.');
    const old = { src: was.src, thumb: needsMask(was) ? null : was.thumb, w: was.w, h: was.h, dpr: was.dpr, at: was.updated || was.created, edit: clean(was), ...was.text && { text: was.text }, ...was.anchors && { anchors: was.anchors } };
    const rec = { ...was, ...edit, src: next.src, thumb, w: next.w, h: next.h, dpr: next.dpr, updated: Date.now(), revisions: undefined, versions: [old, ...was.versions || []].slice(0, 5) }; for (const [key, v] of [['text', text], ['anchors', next.anchors], ['privacyApplied', next.privacyApplied || undefined], ['privacy', edit.privacy], ['formats', edit.formats], ['revisions', undefined]]) if (v === undefined || v === null) delete rec[key]; else rec[key] = v;
    await DB.replaceSource(rec, { expect: r => (r.srcRev || 0) === (model.shot.srcRev || 0) && editKey(r) === base }); const saved = editKey(rec), rev = rec.srcRev;
    return { undo: async () => { await DB.replaceSource({ ...was, updated: Date.now() }, { expect: r => r.srcRev === rev && editKey(r) === saved }); } };
  }
  async function saveProject({ edit, cards }, thumb, text) {
    const { ctx } = project, rev = 'b' + crypto.randomUUID().slice(0, 13), source = `${f.id}@${rev}`, file = { id: source, asset: f.id, rev, kind: 'image', blob: next.src, w: next.w, h: next.h, dpr: next.dpr || 1, thumb, ...text && { text }, ...next.anchors && { anchors: next.anchors }, at: Date.now() };
    const changes = [{ asset: f.id, kind: 'shot', data: { ...clean(model.shot), ...edit }, source }], kept = model.scenes.filter(s => model.keep.has(s.id)); let story = null, spare = null;
    if (kept.length) { // these scenes stay on the earlier picture, which becomes a screenshot of its own
      const { project5, libraryName, pinned5, live, versions, revisions, srcRev, updated, ...rest } = model.shot; void project5, libraryName, pinned5, live, versions, revisions, srcRev, updated;
      spare = { ...rest, id: crypto.randomUUID(), name: `${f.name} (earlier)`, named: true, created: Date.now(), thumb: needsMask(model.shot) ? null : f.thumb }; changes.push({ asset: spare.id, kind: 'shot', data: clean(spare), source: spare.id + '@0' });
    }
    if (model.scenes.length) story = { ...model.story, scenes: model.story.scenes.map(s => s.asset !== f.id ? s : model.keep.has(s.id) ? { ...s, asset: spare.id, source: spare.id + '@0' } : { ...s, source }), cards: { ...model.story.cards, ...Object.fromEntries(Object.entries(cards).filter(([id]) => usedCard(id)).map(([id, c]) => { const { name, ...own } = c; void name; return [id, { ...model.story.cards[id], ...own }]; })) } };
    if (spare) { await DB.put(spare); await updateProject(ctx.project, p => { p.ids.push(spare.id); }); }
    try {
      for (let turn = 0; ; turn++) {
        const { head } = await openBranch(ctx.project, ctx.branch), edited = head.edits[f.id] !== project.at.base || (head.story || null) !== model.storyBase; if (edited) throw Object.assign(new Error('Changed'), { name: 'StaleHead' });
        try { const r = await saveTogether(ctx, { head: head.id, changes, story, files: [file] }); await DB.unstage(f.id); return { undo: async () => { await restoreVersion(ctx, head.id, { head: r.head }); if (spare) { await updateProject(ctx.project, p => { p.ids = p.ids.filter(x => x !== spare.id); }); await DB.del(spare.id); } }, reload: true }; } catch (e) { if (e.name !== 'StaleHead' || turn > 3) throw e; } // something unrelated in the branch moved on: look again
      }
    } catch (e) { if (spare) { await updateProject(ctx.project, p => { p.ids = p.ids.filter(x => x !== spare.id); }).catch(() => {}); await DB.del(spare.id).catch(() => {}); } throw e; }
  }

  /* ---------- the window ---------- */
  let resolve, closing = null; const done = new Promise(r => { resolve = r; });
  const shut = h('button', { class: 'btn ghost icon', type: 'button', 'aria-label': 'Discard this update', dataset: { tip: 'Discard' }, onclick: () => finish(null) }, icon('x')), mark = h('button', { class: 'btn sm', type: 'button', 'aria-pressed': 'true', onclick: e => { showChanges = !showChanges; e.currentTarget.setAttribute('aria-pressed', String(showChanges)); paintOver(); } }, icon('scan', 'i sm'), 'Changed areas');
  const d = h('dialog', { class: 'workbench living', 'aria-label': 'Review the update' }, h('header', {}, icon('refresh-cw'), h('h2', {}, 'Review the update'), h('span', { class: 'ellipsis' }, f.name), h('span', { class: 'grow' }), mark, shut),
    h('div', { class: 'living-body' }, h('div', { class: 'living-left' }, h('div', { class: 'living-cut' }, h('span', {}, 'Before'), cut, h('span', {}, 'After')), stage), h('aside', {}, note, list)), h('footer', {}, count, h('span', { class: 'grow' }), drop, all, use));
  async function finish(result) { if (closed) return; if (!result && [...model.picks.values()].some(p => p.how === 'place') && !await dialog({ title: 'Discard this update?', text: 'The screenshot stays as it is. The places you chose are lost.', actions: [{ label: 'Keep reviewing', value: false }, { label: 'Discard', value: true, danger: true }] })) return; closed = true; if (!result) await DB.unstage(f.id).catch(() => {}); await release(); d.close(); d.remove(); resolve(result); }
  d.addEventListener('cancel', e => { e.preventDefault(); finish(null); }); document.body.append(d); d.showModal(); refresh(); const firstOne = open()[0]; if (firstOne) focus(firstOne.id); $('.living-row .btn', d)?.focus({ preventScroll: true }); return done;
}
