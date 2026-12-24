// Everything a story can be exported as, made from one frozen version: videos (drawn by export-set.js through the story composer), the
// interactive walkthrough, the illustrated guide, promotional screenshots, the cover and subtitle files.
import { resolveSource, getSound, getEdit, readAssetEdit, openBranch, soundIds } from './project-store.js';
import { videoState } from './video-state.js';
import { openImage } from './tile-image.js';
import { createStory } from './story-compose.js';
import { approvedCaptions } from './privacy.js';
import { renderSet } from './export-set.js';
import { verifyVideo } from './export-verify.js';
import { makeZip } from './zip.js';
import { captions, chapters, emptyStory, guideSteps, pickScenes, sceneOf, seconds, speed, stepTimes, timeline, titleScene, US } from './story-model.js';

export const STORY_KINDS = { video: 'Tutorial video', vertical: 'Vertical demo', web: 'Interactive walkthrough', guide: 'Illustrated guide', shots: 'Promotional screenshots', cover: 'Cover', captions: 'Subtitles' };
const missing = (what, scene) => Object.assign(new Error(what), { name: 'MissingSource', scene });
// What a capture is, exactly. A job that is picked up later only runs on the very same bytes.
export const sourceKey = r => r.src ? { id: r.id, w: r.w, h: r.h, size: r.src.size, rev: r.srcRev || 0 } : { id: r.id, created: r.created, size: r.blob.size, camera: r.camBlob?.size || 0, mic: r.micBlob?.size || 0 };
export const storyAssets = story => [...new Set(story.scenes.map(s => s.asset).filter(Boolean))];
export const storySounds = story => [...new Set([...story.narration.map(n => n.source), ...soundIds(story)])];

// Freezes a story with everything it is made from: each capture's own edit in this version, its pixels or recording, and its sounds.
// A later edit, rename or deletion can't change a job that holds this.
export async function freezeStory(ctx, story, { revision = null } = {}) {
  const { head, project } = await openBranch(ctx.project, ctx.branch), rev = revision || head, assets = [];
  for (const id of storyAssets(story)) {
    const scene = story.scenes.find(s => s.asset === id), source = scene.source, edit = rev.edits[id] ? await getEdit(rev.edits[id]) : (await readAssetEdit(ctx, id).catch(() => { throw missing('A capture in this story is missing. Relink it in the project, or remove its scenes.', scene.id); })).edit;
    const record = await resolveSource(id, source); if (!record) throw missing('A capture in this story is missing. Relink it in the project, or remove its scenes.', scene.id);
    assets.push({ id, source, edit: edit?.id || null, data: structuredClone(edit?.data || {}), record });
  }
  const sounds = []; for (const id of storySounds(story)) { const row = await getSound(id); if (!row?.blob) throw missing('A sound file in this story is missing. Add it again or remove it.'); sounds.push({ id, name: row.name, blob: row.blob }); }
  return { story: structuredClone(story), assets, sounds, custom: rev.custom || null, at: { project: project.id, branch: ctx.branch, revision: rev.id } };
}
export const editIds = frozen => Object.fromEntries(frozen.assets.map(a => [a.id, a.edit]));

// The same thing without its media, for the list of interrupted exports, and back again.
export const thinStory = f => ({ ...f, assets: f.assets.map(({ record, ...a }) => ({ ...a, key: sourceKey(record) })), sounds: f.sounds.map(s => ({ id: s.id, name: s.name, size: s.blob.size })) });
export async function thickStory(t) {
  const assets = [], sounds = [];
  for (const { key, ...a } of t.assets) { const record = await resolveSource(a.id, a.source); if (!record || JSON.stringify(sourceKey(record)) !== JSON.stringify(key)) throw missing('A capture in this story is missing or has changed. Open the story and export it again.'); assets.push({ ...a, record }); }
  for (const s of t.sounds) { const row = await getSound(s.id); if (row?.blob?.size !== s.size) throw missing('A sound file in this story is missing or has changed. Open the story and export it again.'); sounds.push({ id: s.id, name: s.name, blob: row.blob }); }
  return { ...t, assets, sounds };
}
// Opens what the composer draws from. close() lets go of decoded pictures.
export async function openAssets(list, have = new Map()) {
  const map = new Map(), open = [];
  for (const a of list) {
    if (have.has(a.id)) { map.set(a.id, have.get(a.id)); continue; }
    if (a.record.src) { const frame = { ...a.record, ...structuredClone(a.data) }, img = await openImage(frame); open.push(img); map.set(a.id, { kind: 'shot', frame, img, edit: a.edit }); }
    else map.set(a.id, { kind: 'video', rec: a.record, state: videoState(a.record, a.data), edit: a.edit });
  }
  return { map, close: () => { for (const i of open) i.close?.(); } };
}
const VIEW = { video: 'wide', web: 'wide', vertical: 'v', guide: 'wide', shots: 'wide', cover: 'wide' };
export async function storyContext(frozen, output, opts = {}) {
  const { map, close } = await openAssets(frozen.assets), voices = new Map(frozen.sounds.map(s => [s.id, s.blob])), music = frozen.story.music?.source ? voices.get(frozen.story.music.source) : null;
  const make = (story = frozen.story, more = {}) => createStory(story, map, { view: opts.view || VIEW[output], output, custom: frozen.custom, music, voices, ...more });
  return { map, close, make };
}

// A cover is a scene of its own: the chosen moment with a title, laid out separately for each shape.
export function coverStory(story, view = null) {
  const c = story.cover, s = c && sceneOf(story, c.scene); if (!s) throw new Error('Choose a frame for the cover first.');
  const card = { id: 'cover-card', layers: [...s.card && story.cards[s.card]?.layers || [], ...c.layers || []], subject: c.subject || (s.card ? story.cards[s.card]?.subject : null) || null, frame: story.cards[s.card]?.frame, at: Object.fromEntries(Object.entries(c.at || {})) }, step = { id: 'cover-step', text: '', alt: c.title || '', note: '' };
  if (view) card.at = { ...card.at, [view]: { arrange: 'presentation', ...card.at[view], title: c.at?.[view]?.title ?? c.title ?? story.title, caption: c.at?.[view]?.caption ?? c.sub ?? '' } };
  if (s.kind === 'title') return { ...emptyStory(story.title), look: story.look, scenes: [{ ...titleScene(c.title || s.text, c.sub ?? s.sub, s.style), id: 'cover' }] };
  const { points, out, in: from, vol, name, ...rest } = s; void points; void out; void vol; void name;
  const scene = { ...rest, id: 'cover', kind: s.kind === 'shot' ? 'shot' : 'hold', dur: US, card: card.id, step: step.id, lock: undefined, show: { video: true, guide: true }, ...s.kind === 'clip' && { at: c.src ?? from } };
  return { ...emptyStory(story.title), look: story.look, scenes: [scene], cards: { [card.id]: card }, steps: { [step.id]: step } };
}
export async function drawCover(M, ctx, story, view = 'wide', side = 1920) { const E = ctx.make(coverStory(story, view), { view, output: 'cover', only: () => true }), cv = document.createElement('canvas'); try { await E.still(M, cv, 'cover', side); return cv; } finally { E.release(); } }

export const guideList = story => guideSteps(story);
// One guide picture: the exact frame or screenshot with its drawing. The words are next to it, so they aren't repeated inside.
export async function drawStep(M, ctx, story, step, side = 1600) {
  const s = sceneOf(story, step.scene), quiet = { ...story, steps: Object.fromEntries(Object.entries(story.steps).map(([k, v]) => [k, { ...v, text: '' }])), scenes: story.scenes.map(x => x.id === s.id ? { ...x, name: '' } : x) }, E = ctx.make(quiet, { view: 'wide', output: 'guide', only: x => x.id === s.id }), cv = document.createElement('canvas');
  try { await E.still(M, cv, s.id, side, s.kind === 'clip' ? step.src : null); return cv; } finally { E.release(); }
}
const png = cv => new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('This picture could not be written.')), 'image/png')), jpg = cv => new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('This picture could not be written.')), 'image/jpeg', .9));
export const cues = (story, map, only = s => s.show.video) => captions(timeline(story, only), Object.fromEntries([...map].filter(([, a]) => a.kind === 'video').map(([id, a]) => [id, approvedCaptions(a.state.tr || [], a.state.privacy)])));
const safe = n => String(n || 'Story').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 80) || 'Story';

// Everything except the videos, which the queue draws together. `job` is { S:{cancel} }, progress(0…1).
export async function exportStory(frozen, output, options, { M, progress = () => {}, job, temp }) {
  const { story } = frozen, title = safe(story.title), ctx = await storyContext(frozen, output, options), stop = () => job.S.cancel;
  const { guidePage, guideZip, webPage } = await import('./vexport.js');
  try {
    if (output === 'captions') {
      const { subtitleText } = await import('./vexport.js'), list = cues(story, ctx.map).map(c => [c.t0 / US, c.t1 / US, c.text]); if (!list.length) throw new Error('There are no captions in this story.');
      return { blob: subtitleText(list, options.sub), name: `${title}.${options.sub}`, stats: { cues: list.length } };
    }
    if (output === 'guide') {
      const list = guideList(story), out = []; if (!list.length) throw new Error('There are no written steps yet. Write an instruction, or include a step in the guide.');
      for (const s of list) { if (stop()) return null; out.push({ text: s.text, alt: s.alt, blob: await jpg(await drawStep(M, ctx, story, s)) }); progress(out.length / list.length); }
      return options.type === 'md' ? { blob: await guideZip(title, out), name: title + ' guide.zip', stats: { steps: out.length } } : { blob: await guidePage(title, out), name: title + ' guide.html', stats: { steps: out.length } };
    }
    if (output === 'shots') {
      const pick = options.scenes, list = story.scenes.filter(s => ['hold', 'shot'].includes(s.kind) && (!pick || pick.includes(s.id))), files = []; if (!list.length) throw new Error('Choose at least one held frame or screenshot.');
      for (const s of list) { if (stop()) return null; const E = ctx.make(story, { view: options.view || 'wide', output: 'shots', only: x => x.id === s.id }), cv = document.createElement('canvas'); try { await E.still(M, cv, s.id, options.size || 2400); } finally { E.release(); } files.push({ cv: null, w: cv.width, h: cv.height, blob: await png(cv), label: story.steps[s.step]?.text || s.name || 'Screenshot' }); progress(files.length / list.length); }
      if (files.length === 1) return { blob: files[0].blob, name: `${title} ${safe(files[0].label)}.png`, stats: { w: files[0].w, h: files[0].h, files: 1 } };
      const entries = []; for (const [i, f] of files.entries()) entries.push({ name: `${String(i + 1).padStart(2, '0')} ${safe(f.label)}.png`, data: new Uint8Array(await f.blob.arrayBuffer()) });
      return { blob: makeZip(entries), name: title + ' screenshots.zip', stats: { files: entries.length } };
    }
    if (output === 'cover') { const cv = await drawCover(M, ctx, story, options.view || 'wide', options.size || 1920); return { blob: await png(cv), name: title + ' cover.png', stats: { w: cv.width, h: cv.height } }; }
    if (output === 'web') {
      const E = ctx.make(); E.S = job.S; let r = null;
      const run = kind => renderSet(M, [{ E, kind, maxSide: options.size || 1920, view: 'wide', report: p => progress(p * .9), temp }]).then(([x]) => { if (!x.ok) throw x.error; return x.value; });
      try { try { r = await run('mp4'); } catch (e) { if (stop()) return null; r = await run('webm'); } if (!r || stop()) return null; await verifyVideo(r.blob, r.stats, M);
        const total = E.total(), marks = chapters(story, E.line), steps = stepTimes(story, E.line).map(s => ({ t: seconds(s.t), text: s.text }));
        for (const c of marks) { if (stop()) return null; const it = E.line.items.find(x => x.id === c.scene), cv = document.createElement('canvas'); if (it) { await E.still(M, cv, it.id, 360, it.scene.kind === 'clip' ? Math.min(it.scene.out - 1, it.scene.in + Math.round(.6 * US * speed(it.scene))) : null); c.pic = cv.toDataURL('image/jpeg', .8); } }
        const blob = await webPage({ title, duration: total, chapters: marks.map(c => ({ t: seconds(c.t), title: c.title, pic: c.pic })), steps }, r.blob, { stop, progress: p => progress(.92 + .08 * p) });
        return blob && { blob, name: title + ' walkthrough.html', stats: { ...r.stats, chapters: marks.length, steps: steps.length } };
      } finally { E.release(); }
    }
    throw new Error('Unknown output ' + output);
  } finally { ctx.close(); }
}
export const videoScenes = (story, output) => timeline(story, pickScenes(story, output)).items.length;
