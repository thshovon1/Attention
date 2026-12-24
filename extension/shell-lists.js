// What the navigator can say about the project around the open capture: the scenes of its story and its other captures.
import { h, icon, clock } from './ui.js';
import { DB, REC } from './db.js';
import { branchRows, openBranch, readStory } from './project-store.js';
import { contextHash } from './context.js';
import { lengthOf, US } from './story-model.js';
import { navRow } from './shell.js';
import { pager } from './library-pages.js';

const urls = new WeakMap(), hint = (...t) => h('p', { class: 'hint nav-hint' }, ...t);
// A picture kept with a capture, unless private details in it still have to be covered.
const pic = r => { if (!r?.thumb || r.masked || r.needsMask) return h('span', { class: 'ph' }, icon(r?.kind === 'video' ? 'film' : 'image')); if (!urls.has(r.thumb)) urls.set(r.thumb, URL.createObjectURL(r.thumb)); return h('img', { alt: '', src: urls.get(r.thumb), decoding: 'async' }); };
async function records(ids, ctx) { const [a, b] = await Promise.all([DB.summariesOf(ids), REC.summariesOf(ids)]), m = new Map([...a.map(r => [r.id, { ...r, kind: 'image' }]), ...b.map(r => [r.id, { ...r, kind: 'video' }])]); const rows = ids.map(id => m.get(id) || { id, lost: true }); return ctx ? branchRows(ctx, rows) : rows; }
export const pageFor = (r, ctx) => (r.kind === 'video' ? 'editor.html' : 'studio.html') + contextHash({ asset: r.id, ...ctx });
const nameOf = r => r?.name || r?.title || (r?.lost ? 'Missing capture' : 'Untitled');

// The scenes of the story in this project version, with the ones that use the open capture marked.
export async function storyScenes(ctx, asset) {
  if (!ctx) return { rows: [], uses: [] };
  const { story } = await readStory(ctx); if (!story?.scenes?.length) return { rows: [], uses: [] };
  const recs = new Map((await records([...new Set(story.scenes.map(s => s.asset).filter(Boolean))], ctx)).map(r => [r.id, r])), KIND = { clip: 'film', hold: 'circle-pause', shot: 'image', title: 'type' };
  const rows = story.scenes.map((s, i) => ({ s, i, title: s.kind === 'title' ? s.text || 'Title' : s.name || story.steps[s.step]?.text || nameOf(recs.get(s.asset)), rec: recs.get(s.asset), icon: KIND[s.kind], mine: s.asset === asset }));
  return { story, rows, uses: rows.filter(r => r.mine) };
}
export function scenesOfStory(ctx, data, asset) {
  if (!ctx) return [hint('Scenes come from a project’s story. Open this capture from a project, or start one there.')];
  if (!data.rows.length) return [hint('This project has no story yet.')];
  return data.rows.map(({ s, i, title, rec, icon: ic, mine }) => navRow({ n: i + 1, title, sub: clock(lengthOf(s) / US), on: mine, tag: mine ? icon('link-2', 'i sm') : null, label: `${i + 1}. ${title}, ${clock(lengthOf(s) / US)}${mine ? ', uses this capture' : ''}. Open in the story`,
    href: 'story.html' + contextHash({ ...ctx, scene: s.id }), pic: s.asset ? pic(rec) : h('span', { class: 'ph' }, icon(ic)) }));
}
export const storyLink = ctx => ctx ? h('a', { class: 'btn block', href: 'story.html' + contextHash(ctx) }, icon('clapperboard', 'i sm'), 'Open the story') : h('a', { class: 'btn block', href: 'projects.html' }, icon('folder-open', 'i sm'), 'Projects');

// The project's captures, or the newest ones in the Library, a page at a time.
export async function captures(ctx, current, { more = null } = {}) {
  let rows, list = more;
  if (ctx) { const { project } = await openBranch(ctx.project, ctx.branch); rows = { items: await records(project.ids, { project: project.id, branch: ctx.branch }), done: true }; } else { list ||= pager({ size: 40 }); rows = await list.next(40); }
  return { rows: rows.items.map(r => r.lost ? navRow({ title: 'Missing capture', ic: 'triangle-alert', run: () => { location.href = 'projects.html#' + ctx.project; } }) : navRow({ title: nameOf(r), sub: r.kind === 'video' ? clock(r.duration || 0) : `${r.w} × ${r.h}`, on: r.id === current, href: pageFor(r, ctx), pic: pic(r) })), more: rows.done ? null : list };
}
