// Compares two versions of a project: any version of this branch or another one. Screenshots are shown with a divider,
// recordings side by side on one shared playhead, and stories scene by scene. Only finished pictures are drawn, so a
// covered region stays covered here too.
import { h, icon, dialog, toast, clock } from './ui.js';
import { listBranches, listVersions, compareRevisions, getEdit, resolveSource, openBranch } from './project-store.js';
import { REC } from './db.js';
import { LOOK } from './look.js';
import { openImage } from './tile-image.js';
import { createComposer } from './video-compose.js';
import { videoState } from './video-state.js';

const WORDS = { settings: 'Style', annotations: 'Marks', bgImg: 'Backdrop', name: 'Name', board: 'Artboard', arrange: 'Layout', privacy: 'Privacy', segs: 'Cuts and speed', zooms: 'Zooms', texts: 'Titles', marks: 'Marks', tr: 'Captions',
  formats: 'Formats', camera: 'Camera', look: 'Backdrop', fx: 'Cursor and effects', cap: 'Caption style', guide: 'Guide', music: 'Music', mix: 'Sound', layouts: 'Layouts', view: 'Shown format', director: 'Suggestions' };
export const fieldName = f => WORDS[f] || f;
const slide = (range, t) => { range.value = t; range.style.setProperty('--p', range.value / (range.max || 1) * 100 + '%'); return +range.value; };
const label = v => (v.name || (v.restored ? 'Restored' : v.seq ? 'Autosaved' : 'Start')) + ' · ' + new Date(v.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

async function stillOf(asset, edit, source, max = 1600) {
  const f = await resolveSource(asset, source); if (!f?.src) return null;
  const img = await openImage(f), bg = edit.data.bgImg ? await createImageBitmap(await (await fetch(edit.data.bgImg)).blob()).catch(() => null) : null, c = document.createElement('canvas');
  try { await LOOK.rendered({ ...f, ...structuredClone(edit.data), settings: LOOK.norm(edit.data.settings) }, c, img, bg, { fit: { w: max, h: max } }); } finally { img.close(); bg?.close(); }
  return c;
}
// Two pictures under one divider. The divider is a slider, so arrow keys move it.
export function divider(before, after, names = ['Before', 'After']) {
  const range = h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': 'Divider', class: 'cmp-range' }), box = h('div', { class: 'cmp-still' });
  const w = Math.max(before.width, after.width), hgt = Math.max(before.height, after.height);
  for (const [c, k] of [[after, 'after'], [before, 'before']]) { c.className = k; c.style.width = c.width / w * 100 + '%'; }
  box.style.aspectRatio = `${w}/${hgt}`; box.style.setProperty('--cut', '50%');
  range.oninput = () => box.style.setProperty('--cut', range.value + '%');
  box.append(after, before, h('i', { class: 'cmp-line' }), h('span', { class: 'chip l' }, names[0]), h('span', { class: 'chip r' }, names[1]), range); return box;
}
async function motion(asset, a, b, stops) {
  const rec = await REC.get(asset); if (!rec) return h('p', { class: 'muted' }, 'The original recording is missing.');
  const url = URL.createObjectURL(rec.blob), sides = [a, b].map(e => {
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = url; const S = videoState(rec, e.data), C = createComposer(S, { video: v }); C.prepEvents(rec); return { v, S, C, cv: h('canvas') };
  });
  await Promise.all(sides.map(s => new Promise((ok, no) => { s.v.onloadeddata = ok; s.v.onerror = () => no(Error('The recording could not be read.')); })));
  const len = Math.max(...sides.map(s => s.C.total())), time = h('output', { class: 'tnum' }), range = h('input', { type: 'range', min: 0, max: len, step: 1 / 30, value: 0, 'aria-label': 'Shared playhead' });
  let turn = 0, playing = 0;
  const seek = (v, t) => new Promise(ok => { if (Math.abs(v.currentTime - t) < .004 && v.readyState >= 2) return ok(); v.onseeked = ok; v.currentTime = t; });
  const show = async t => {
    const mine = ++turn; time.textContent = clock(t) + ' / ' + clock(len);
    await Promise.all(sides.map(async s => {
      const at = Math.min(t, s.C.total() - .001), loc = s.C.locate(at); if (!loc.card) await seek(s.v, loc.src); if (mine !== turn) return;
      s.C.drawFrame(s.cv, at, 900, false, 2, loc.card ? null : s.v, loc.src, s.S.view); s.cv.classList.toggle('over', t >= s.C.total());
    }));
  };
  const play = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Play both', onclick: () => { if (playing) { clearInterval(playing); playing = 0; } else playing = setInterval(() => { show(slide(range, +range.value + .1)); if (+range.value >= len) { clearInterval(playing); playing = 0; play.replaceChildren(icon('play')); } }, 100); play.replaceChildren(icon(playing ? 'pause' : 'play')); } }, icon('play'));
  range.oninput = () => show(+range.value); show(slide(range, Math.min(1, len / 4))); // titles and marks have faded in by then
  const node = h('div', { class: 'cmp-motion' }, h('div', { class: 'cmp-pair' }, h('figure', {}, sides[0].cv, h('figcaption', {}, 'Earlier · ' + clock(sides[0].C.total()))), h('figure', {}, sides[1].cv, h('figcaption', {}, 'Later · ' + clock(sides[1].C.total())))),
    h('div', { class: 'cmp-transport' }, play, range, time), stops);
  node.stop = () => { clearInterval(playing); for (const s of sides) { s.v.removeAttribute('src'); s.v.load(); s.C.release(); } URL.revokeObjectURL(url); };
  return node;
}
// The whole story of both versions on one playhead. Scenes are matched by what they are, not by when they play.
async function stories(ctx, d) {
  const [{ freezeStory, openAssets }, { createStory }, { frameReader }, { alignLines, locate, US }] = await Promise.all([import('./story-export.js'), import('./story-compose.js'), import('./story-player.js'), import('./story-model.js')]);
  const mb = () => import('./mb.min.js').then(m => m.Mediabunny || m), sides = [];
  const close = () => { for (const s of sides) { s.reader.close(); s.E.release(); s.open.close(); } };
  try { for (const rev of [d.a, d.b]) { const f = await freezeStory({ project: ctx.project, branch: rev.branch }, (await getEdit(rev.story)).data, { revision: rev }), open = await openAssets(f.assets), E = createStory(f.story, open.map, { custom: f.custom }); sides.push({ E, open, reader: frameReader(mb, () => open.map), cv: h('canvas') }); } } catch (e) { close(); throw e; }
  const line = alignLines(sides[0].E.line, sides[1].E.line, d.scenes), len = line.total / US, time = h('output', { class: 'tnum' }), range = h('input', { type: 'range', min: 0, max: len, step: 1 / 30, value: 0, 'aria-label': 'Shared playhead' });
  const boxes = sides.map(s => h('div', { class: 'cmp-screen' }, s.cv, h('p', { class: 'cmp-gone', hidden: true }, 'Not in this version'))), strip = h('div', { class: 'cmp-strip', role: 'group', 'aria-label': 'Scenes' }, line.parts.map((p, i) => h('button', { type: 'button', class: p.state, style: `flex-grow:${p.len}`, 'aria-label': `Scene ${i + 1}${p.title ? ', ' + p.title : ''}, ${{ same: 'the same', added: 'added', removed: 'removed', moved: 'moved', changed: 'changed' }[p.state]}`, onclick: () => show(slide(range, (p.at + Math.min(p.len / 2, US)) / US)).catch(() => {}) })));
  let turn = 0, timer = 0, busy = false;
  const partAt = t => { const u = Math.min(line.total - 1, Math.max(0, Math.round(t * US))); return [line.parts.findLast(p => p.at <= u), u]; };
  async function show(t) {
    const mine = ++turn, [part, u] = partAt(t); time.textContent = clock(t) + ' / ' + clock(len); if (!part) return; [...strip.children].forEach((b, i) => b.setAttribute('aria-pressed', String(line.parts[i] === part)));
    await Promise.all(sides.map(async (s, i) => {
      const it = i ? part.b : part.a; boxes[i].lastChild.hidden = !!it; s.cv.classList.toggle('gone', !it); if (!it) return; const at = it.start + Math.min(u - part.at, it.end - it.start - 1), p = locate(s.E.line, at), a = p.scene.asset && s.open.map.get(p.scene.asset);
      const img = p.scene.kind === 'title' ? null : a.kind === 'shot' ? a.img : await s.reader.frame(p.scene.asset, p.src, 960); if (mine === turn) { s.E.drawFrame(s.cv, at / US, 900, false, 2, img); s.cv.classList.toggle('over', u - part.at >= it.end - it.start); }
    }));
  }
  const stop = () => { clearInterval(timer); timer = 0; play.replaceChildren(icon('play')); }, play = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Play both', onclick: () => { if (timer) return stop(); if (+range.value >= len - .05) slide(range, 0); timer = setInterval(async () => { if (busy) return; busy = true; try { await show(slide(range, +range.value + .1)); } catch { stop(); } busy = false; if (+range.value >= len - .01) stop(); }, 100); play.replaceChildren(icon('pause')); } }, icon('play'));
  range.oninput = () => show(+range.value).catch(() => {}); const first = line.parts.find(p => p.state !== 'same') || line.parts[0]; slide(range, first ? (first.at + Math.min(first.len / 2, US)) / US : 0); await document.fonts.load('600 16px Inter'); await show(+range.value);
  const node = h('div', { class: 'cmp-motion' }, h('div', { class: 'cmp-pair' }, sides.map((s, i) => h('figure', {}, boxes[i], h('figcaption', {}, ['Earlier', 'Later'][i] + ' · ' + clock(s.E.line.total / US))))), h('div', { class: 'cmp-transport' }, play, h('div', { class: 'cmp-track' }, strip, range), time));
  node.stop = () => { clearInterval(timer); turn++; close(); }; node.go = id => { const p = line.parts.find(x => x.id === id); if (p) show(slide(range, (p.at + Math.min(p.len / 2, US)) / US)).catch(() => {}); }; return node;
}
const TOLD = { title: 'Story name', look: 'Story style', music: 'Music', narration: 'Narration', duck: 'Sound balance', cover: 'Cover', calm: 'Motion' };
export async function openCompare(ctx, { asset = null, left = null, right = null } = {}) {
  const [branches, { head }] = await Promise.all([listBranches(ctx.project), openBranch(ctx.project, ctx.branch)]);
  const versions = (await Promise.all(branches.map(async b => (await listVersions(b.id)).filter(v => v.name || v.id === b.head || b.id === ctx.branch).slice(0, 60).map(v => ({ ...v, branchName: b.name }))))).flat();
  if (versions.length < 2) return toast('Save a version or make a change first.');
  const first = left || versions.find(v => v.name && v.id !== head.id)?.id || versions.find(v => v.branch === ctx.branch && v.id !== head.id)?.id || versions.find(v => v.id !== head.id).id;
  const pick = (value, name) => h('select', { class: 'field', 'aria-label': name, onchange: () => load() }, versions.map(v => h('option', { value: v.id, selected: v.id === value }, (branches.length > 1 ? v.branchName + ' · ' : '') + label(v))));
  const A = pick(first, 'Earlier version'), B = pick(right || head.id, 'Later version'), body = h('div', { class: 'compare-body', 'aria-live': 'polite' }); let view = null, turn = 0;
  async function load() {
    const mine = ++turn; view?.stop?.(); view = null; body.replaceChildren(h('p', { class: 'muted' }, 'Comparing…'));
    try {
      const d = await compareRevisions(A.value, B.value), names = new Map((await Promise.all(d.assets.map(async a => [a.asset, (await resolveSource(a.asset, d.b.sources[a.asset] || d.a.sources[a.asset]))?.name || 'Missing capture']))));
      if (mine !== turn) return;
      const list = h('ul', { class: 'compare-list' }), stage = h('div', { class: 'compare-stage' });
      const showAsset = async a => {
        view?.stop?.(); view = null; for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === a.asset));
        const [x, y] = await Promise.all([getEdit(d.a.edits[a.asset]), getEdit(d.b.edits[a.asset])]); if (!x || !y) return stage.replaceChildren(h('p', { class: 'muted' }, a.used ? 'Its own edit exists in one of the two versions only.' : a.state === 'added' ? 'Only in the later version.' : 'Only in the earlier version.'));
        if (a.kind === 'shot') { const [m, n] = await Promise.all([stillOf(a.asset, x, d.a.sources[a.asset]), stillOf(a.asset, y, d.b.sources[a.asset])]); if (mine === turn) stage.replaceChildren(m && n ? divider(m, n, ['Earlier', 'Later']) : h('p', { class: 'muted' }, 'The original picture is missing.')); }
        else { view = await motion(a.asset, x, y); if (mine === turn) stage.replaceChildren(view); else view.stop?.(); }
      };
      const fail = e => { if (mine === turn) stage.replaceChildren(h('p', { role: 'alert' }, e.message)); }, whole = d.told[0] && d.told[1], told = d.scenes.some(s => s.state !== 'same') || d.story.length;
      const showStory = async id => { if (!view?.go) { view?.stop?.(); view = null; for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === '*story')); stage.replaceChildren(h('p', { class: 'muted' }, 'Opening both stories…')); const v = await stories(ctx, d); if (mine !== turn) return v.stop(); view = v; stage.replaceChildren(v); } if (id) view.go(id); };
      const notes = a => a.state === 'changed' ? [...a.fields.map(fieldName), ...a.source ? ['New picture'] : []].join(', ') : a.used ? a.state === 'added' ? 'First edit' : 'Back to the Library edit' : a.state === 'added' ? 'Added' : 'Removed';
      if (whole && (told || d.assets.length)) list.append(h('li', {}, h('button', { type: 'button', class: 'row', 'aria-pressed': 'false', dataset: { id: '*story' }, onclick: () => showStory().catch(fail) }, icon('clapperboard', 'i sm'), h('span', { class: 'grow' }, 'Story', h('small', {}, told ? 'Play both versions' : 'Same scenes')))));
      else if (d.told[0] !== d.told[1]) list.append(h('li', { class: 'row' }, icon('clapperboard', 'i sm'), d.told[1] ? 'Story added' : 'Story removed'));
      list.append(...d.assets.map(a => h('li', {}, h('button', { type: 'button', class: 'row', 'aria-pressed': 'false', dataset: { id: a.asset }, onclick: () => showAsset(a).catch(e => toast(e.message, { tone: 'err' })) }, icon(a.kind === 'shot' ? 'image' : 'film', 'i sm'), h('span', { class: 'grow' }, names.get(a.asset), h('small', {}, notes(a)))))),
        ...d.scenes.filter(s => s.state !== 'same').map(s => h('li', {}, h('button', { type: 'button', class: 'row scene-' + s.state, disabled: !whole, onclick: () => showStory(s.id).catch(fail) }, icon({ added: 'plus', removed: 'minus', moved: 'arrow-up-down', changed: 'pencil' }[s.state], 'i sm'), h('span', { class: 'grow' }, s.title || names.get(s.asset) || 'Scene', h('small', {}, { added: 'Scene added', removed: 'Scene removed', moved: 'Scene moved', changed: s.fields.join(', ') + (s.moved ? ', moved' : '') }[s.state]))))),
        ...d.story.map(k => h('li', { class: 'row' }, icon('settings-2', 'i sm'), TOLD[k] + ' changed')),
        ...[[d.kit, 'Brand kit changed'], [d.format, 'Preferred format changed'], [d.outputs, 'Output settings changed']].filter(([on]) => on).map(([, t]) => h('li', { class: 'row' }, icon('settings-2', 'i sm'), t)));
      if (!list.childElementCount) return body.replaceChildren(h('p', { class: 'muted' }, 'These versions are the same.'));
      body.replaceChildren(list, stage); const start = d.assets.find(a => a.asset === asset); if (start) await showAsset(start); else if (whole && told) await showStory().catch(fail); else if (d.assets[0]) await showAsset(d.assets[0]); else stage.remove();
    } catch (e) { if (mine === turn) body.replaceChildren(h('p', { role: 'alert' }, e.message)); }
  }
  const done = dialog({ title: 'Compare versions', body: h('div', { class: 'compare' }, h('div', { class: 'compare-pick' }, A, icon('arrow-right', 'i sm'), B), body), wide: true, actions: [{ label: 'Close', value: true }] });
  document.querySelector('dialog[open]:last-of-type')?.classList.add('compare-dialog'); await load(); await done; turn++; view?.stop?.();
}
