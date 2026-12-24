// Projects, branches and versions. A project never edits a Library item: it keeps its own edits, pinned
// to exact source bytes, in immutable versions. A branch is a name with a pointer to its newest version.
//
//   project   { id, name, notes, ids, format, kit, branch, created, changed }   branch: the one opened last
//   branch    { id, project, name, head, from, created, changed }
//   revision  { id, project, branch, parent, seq, created, name, auto, edits:{asset: edit id}, sources:{asset: source id}, story: edit id, kit, format }
//   edit      { id, project, asset, kind: 'shot' | 'video' | 'story', data, created }
//   member    { project, asset, at }
//
// Every write names the version it started from. If the branch has moved on, the write is refused, unless
// the other change was to a different asset, in which case both are kept.
import { CORE, DB, REC, sourceId } from './db.js';
import { needsMask } from './library-privacy.js';
import { compareScenes } from './story-model.js';

const NAMES = ['projects', 'branches', 'revisions', 'edits', 'members', 'sources', 'meta'];
const FORMATS = ['16:9', '9:16', '1:1', '4:5', '3:2', '4:3', '3:4'];
const KEEP_AUTO = 60; // unnamed versions kept per branch
export const cleanName = n => String(n || '').trim().slice(0, 80);
export class StaleHead extends Error {
  constructor(head) { super('This version was changed in another tab.'); this.name = 'StaleHead'; this.head = head; }
}
export class MissingProject extends Error { constructor(what = 'project') { super(`This ${what} is no longer available.`); this.name = 'MissingProject'; } }

const hint = (() => { let c; return id => { try { c ||= new BroadcastChannel('attention-projects-v5'); c.postMessage({ id }); c.unref?.(); } catch { /* pages reread when they become visible */ } }; })();
export function onProjectChange(run) {
  const c = new BroadcastChannel('attention-projects-v5'); c.onmessage = e => run(e.data?.id); return () => c.close();
}
// Runs one transaction and resolves with what `run` hands to `done`. Throwing inside a request handler aborts it all.
function tx(names, mode, run) {
  let value, failure;
  return CORE.transaction(names, mode, t => {
    const guard = fn => (...a) => { try { return fn(...a); } catch (e) { failure = e; t.abort(); } };
    const get = (store, key, then) => { const r = t.objectStore(store).get(key); r.onsuccess = guard(() => then(r.result)); };
    run({ t, get, guard, put: (s, v) => t.objectStore(s).put(v), done: v => { value = v; } });
  }).then(() => value, e => { throw failure || e; });
}
const one = (store, key) => CORE.transaction(store, 'readonly', t => t.objectStore(store).get(key));
const by = (store, index, key) => CORE.transaction(store, 'readonly', t => t.objectStore(store).index(index).getAll(key));
const uid = () => crypto.randomUUID();

/* ---------- moving 4.0 projects over ---------- */
export const projectLock = run => globalThis.navigator?.locks ? navigator.locks.request('attention-project-membership', run) : run();
let ready = null;
// 4.0 kept projects in one settings value. They move into the database once, in a single transaction that also
// records that it happened, so a crash repeats the whole step and a second start does nothing. The old value stays where it was.
export function ensureProjects() {
  return ready ||= (async () => {
    if ((await one('meta', 'projects5'))?.at) return;
    await projectLock(async () => {
      if ((await one('meta', 'projects5'))?.at) return;
      const old = (await chrome.storage.local.get('projects4')).projects4 || [];
      if (!Array.isArray(old) || old.some(x => !x || typeof x.id !== 'string' || !Array.isArray(x.ids))) throw Error('Could not read project membership. Cleanup paused.');
      await tx(NAMES, 'readwrite', ({ t, put }) => {
        for (const p of [...old].reverse()) writeProject(t, { ...p, ids: [...new Set(p.ids)] }, { legacy: true });
        put('meta', { k: 'projects5', at: Date.now(), from: 'projects4', count: old.length });
      });
    });
  })().catch(e => { ready = null; throw e; });
}
// Writes a project with a first branch and an empty first version. Edits join it when each asset is first opened.
function writeProject(t, p, { legacy = false } = {}) {
  const now = Date.now(), branch = { id: uid(), project: p.id, name: 'Main', head: uid(), from: null, created: p.created || now, changed: p.changed || now };
  const row = { id: p.id, name: cleanName(p.name) || 'Untitled project', notes: String(p.notes || '').slice(0, 6000), ids: p.ids, format: FORMATS.includes(p.format) ? p.format : 'auto', kit: p.kit || null,
    branch: branch.id, created: p.created || now, changed: p.changed || now, ...legacy && { legacy: true } };
  t.objectStore('projects').put(row); t.objectStore('branches').put(branch);
  t.objectStore('revisions').put({ id: branch.head, project: p.id, branch: branch.id, parent: null, seq: 0, created: now, name: null, auto: true, edits: {}, sources: {}, story: null, kit: row.kit, format: row.format });
  for (const asset of p.ids) t.objectStore('members').put({ project: p.id, asset, at: now });
  return row;
}

/* ---------- projects ---------- */
export async function listProjects() {
  await ensureProjects();
  const rows = await CORE.transaction('projects', 'readonly', t => t.objectStore('projects').getAll());
  return rows.sort((a, b) => b.changed - a.changed || b.created - a.created || (a.id < b.id ? -1 : 1));
}
export async function getProject(id) { await ensureProjects(); return id ? await one('projects', id) || null : null; }
// Every asset any project depends on: members, pinned pictures, and what its saved versions use.
export async function getProjectIds() {
  await ensureProjects();
  return tx(['members', 'revisions'], 'readonly', ({ t, guard, done }) => {
    const out = new Set(), m = t.objectStore('members').getAllKeys(), c = t.objectStore('revisions').openCursor();
    m.onsuccess = guard(() => { for (const k of m.result) out.add(k[1]); });
    c.onsuccess = guard(() => {
      const r = c.result?.value; if (!r) return done(out);
      for (const id of Object.keys(r.edits)) out.add(id); for (const id of Object.keys(r.sources)) out.add(id);
      for (const list of Object.values(r.links || {})) for (const id of list) out.add(id);
      c.result.continue();
    });
  });
}
// Which projects use an asset. Reads only that asset's rows.
export async function projectsUsing(asset) {
  await ensureProjects();
  const rows = await by('members', 'asset', asset);
  return (await Promise.all(rows.map(r => one('projects', r.project)))).filter(Boolean);
}
export function newProject(name, ids = [], more = {}) {
  const title = cleanName(name);
  if (!title) throw Error('Give your project a name.');
  return { id: uid(), name: title, ids: [...new Set(ids)], created: Date.now(), changed: Date.now(), notes: String(more.notes || '').slice(0, 6000),
    format: FORMATS.includes(more.format) ? more.format : 'auto', kit: more.kit || null };
}
export async function insertProject(p) {
  await ensureProjects();
  const row = await tx(NAMES, 'readwrite', ({ t, get, done }) => get('projects', p.id, old => {
    if (old) throw Error('This project already exists.');
    done(writeProject(t, p));
  }));
  hint(p.id); return row;
}
export const addProject = p => projectLock(() => insertProject(p));
// change(row) edits name, notes, ids, kit and format; returning false deletes the project (its captures stay in the Library).
export async function updateProject(id, change) {
  await ensureProjects();
  const row = await tx(NAMES, 'readwrite', ({ t, get, put, done }) => get('projects', id, p => {
    if (!p) throw new MissingProject();
    const was = new Set(p.ids);
    if (change(p) === false) {
      for (const [store, index] of [['branches', 'project'], ['revisions', 'project'], ['edits', 'project']]) {
        const c = t.objectStore(store).index(index).openKeyCursor(id);
        c.onsuccess = () => { if (c.result) { t.objectStore(store).delete(c.result.primaryKey); c.result.continue(); } };
      }
      t.objectStore('members').delete(IDBKeyRange.bound([id], [id, []])); t.objectStore('projects').delete(id);
      return done(p);
    }
    p.ids = [...new Set(p.ids)]; p.changed = Date.now();
    const now = new Set(p.ids);
    for (const asset of now) if (!was.has(asset)) put('members', { project: id, asset, at: p.changed });
    for (const asset of was) if (!now.has(asset)) t.objectStore('members').delete([id, asset]);
    put('projects', p); done(p);
  }));
  hint(id); return row;
}

/* ---------- branches and versions ---------- */
export async function listBranches(project) { return (await by('branches', 'project', project)).sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1)); }
export const getRevision = id => id ? one('revisions', id) : Promise.resolve(null);
export const getEdit = id => id ? one('edits', id) : Promise.resolve(null);
export async function listVersions(branch, { named = false } = {}) {
  const rows = (await by('revisions', 'branch', branch)).sort((a, b) => b.seq - a.seq || b.created - a.created);
  return named ? rows.filter(r => r.name) : rows;
}
// Opens a branch: the asked one, or the project's last. Resolves { project, branch, head } with the newest version.
export async function openBranch(projectId, branchId = null) {
  await ensureProjects();
  const project = await one('projects', projectId); if (!project) throw new MissingProject();
  let branch = await one('branches', branchId || project.branch);
  if (branch && branch.project !== projectId) branch = null;
  if (!branch && !branchId) branch = (await listBranches(projectId))[0];
  if (!branch) throw new MissingProject('branch');
  const head = await one('revisions', branch.head); if (!head) throw Error('The newest version of this branch could not be read.');
  return { project, branch, head };
}
export async function rememberBranch(project, branch) {
  await tx(['projects', 'branches'], 'readwrite', ({ get, put }) => get('branches', branch, b => {
    if (b?.project === project) get('projects', project, p => { if (p && p.branch !== branch) { p.branch = branch; put('projects', p); } });
  }));
}

// The single way a branch moves forward. `apply(next, head)` fills in the new version; it runs inside the transaction.
// base: { head } alone insists on that exact head; { head, slot, was } accepts a moved head when `slot` still holds `was`.
function advance(ctx, base, apply, { name = null, auto = true, edits = [], files = [] } = {}) {
  return tx(NAMES, 'readwrite', ({ t, get, put, done, guard }) => get('branches', ctx.branch, b => {
    if (!b || b.project !== ctx.project) throw new MissingProject('branch');
    get('revisions', b.head, head => {
      if (!head) throw Error('The newest version of this branch could not be read.');
      const slot = r => base.slot === 'story' ? r.story : r.edits[base.slot];
      if (base.head !== head.id && !(base.slot && (slot(head) || null) === (base.was || null))) throw new StaleHead(head.id);
      const now = Date.now(), next = { ...structuredClone(head), id: uid(), parent: head.id, seq: head.seq + 1, created: now, name: cleanName(name) || null, auto };
      apply(next, head);
      for (const e of edits) put('edits', e);
      for (const f of files) put('sources', f);
      put('revisions', next); b.head = next.id; b.changed = now; put('branches', b);
      get('projects', ctx.project, p => { if (p) { p.changed = now; p.branch = b.id; put('projects', p); } });
      if (next.seq % 16 === 0) prune(t, b, guard);
      done({ head: next, rebased: base.head !== head.id });
    });
  })).then(r => { hint(ctx.project); return r; });
}
// Old unnamed versions make room for new ones. Named versions, branch starting points and edits any kept version uses stay.
function prune(t, branch, guard) {
  const revs = t.objectStore('revisions').index('project').getAll(branch.project);
  revs.onsuccess = guard(() => {
    const all = revs.result, heads = t.objectStore('branches').index('project').getAll(branch.project);
    heads.onsuccess = guard(() => {
      const pinned = new Set(heads.result.flatMap(b => [b.head, b.from]));
      const auto = all.filter(r => r.branch === branch.id && r.auto && !r.name && !(r.held > Date.now() - 864e5) && !pinned.has(r.id)).sort((a, b) => b.seq - a.seq).slice(KEEP_AUTO);
      if (!auto.length) return;
      const gone = new Set(auto.map(r => r.id)), used = new Set(all.filter(r => !gone.has(r.id)).flatMap(r => [...Object.values(r.edits), r.story]));
      for (const id of gone) t.objectStore('revisions').delete(id);
      for (const id of new Set(auto.flatMap(r => [...Object.values(r.edits), r.story]))) if (id && !used.has(id)) t.objectStore('edits').delete(id);
    });
  });
}

/* ---------- edits ---------- */
const VIDEO_KEYS = ['segs', 'zooms', 'texts', 'marks', 'tr', 'formats', 'camera', 'look', 'fx', 'cap', 'guide', 'music', 'mix', 'layouts', 'director', 'privacy', 'view'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] !== undefined).map(k => [k, structuredClone(o[k])]));
// The part of a screenshot a project may change without touching the shared original.
const SHOT_KEYS = ['settings', 'annotations', 'bgImg', 'name', 'board', 'arrange', 'privacy', 'formats'];
export const shotEdit = f => ({ ...pick(f, SHOT_KEYS), annotations: structuredClone(f.annotations || []) });
export const videoEdit = o => pick(o, VIDEO_KEYS);

async function libraryEdit(asset) {
  const f = await DB.get(asset); if (f) return { kind: 'shot', data: shotEdit(f), source: sourceId(f), record: f };
  const r = await REC.get(asset); if (!r) return null;
  const { readEdit } = await import('./edit-guard.js'), { state } = await readEdit(asset), data = state?.segs?.length ? videoEdit(state) : {};
  const files = [];
  if (r.music && data.music) { // the track becomes a file of its own that versions refer to
    data.music.source = `sound:${asset}:${r.music.size}:${r.music.lastModified || 0}`;
    files.push({ id: data.music.source, asset, kind: 'sound', name: data.music.name, blob: r.music, at: Date.now() });
  }
  return { kind: 'video', data, source: sourceId(r), record: r, files };
}
// An artboard's pictures are dependencies of the version that shows them.
const link = (r, asset, data) => { const ids = (data.board?.items || []).map(i => i.id).filter(Boolean); if (ids.length) r.links = { ...r.links, [asset]: ids }; else if (r.links) delete r.links[asset]; };
// The project's own edit of an asset. On first use it is copied from the Library edit and saved, so later Library changes
// don't restyle the project (bringLibraryChanges does that on request).
export async function readAssetEdit(ctx, asset) {
  const { project, branch, head } = await openBranch(ctx.project, ctx.branch);
  const at = { project: project.id, branch: branch.id };
  if (head.edits[asset]) {
    const e = await one('edits', head.edits[asset]); if (!e) throw Error('This edit could not be read. Restore an earlier version or a backup.');
    return { ...at, projectName: project.name, branchName: branch.name, head: head.id, base: e.id, edit: e, source: head.sources[asset], kit: head.kit, format: head.format };
  }
  const lib = await libraryEdit(asset); if (!lib) throw new MissingProject('capture');
  const e = { id: uid(), project: project.id, asset, kind: lib.kind, data: lib.data, created: Date.now(), seeded: true };
  try {
    const r = await advance(at, { head: head.id, slot: asset, was: null }, next => { next.edits[asset] = e.id; next.sources[asset] = lib.source; link(next, asset, lib.data); }, { edits: [e], files: lib.files });
    return { ...at, projectName: project.name, branchName: branch.name, head: r.head.id, base: e.id, edit: e, source: lib.source, kit: head.kit, format: head.format, seeded: true };
  } catch (err) {
    if (err.name === 'StaleHead') return readAssetEdit(ctx, asset); // another tab seeded it a moment ago
    throw err;
  }
}
// Saves an asset's edit as the branch's next version. Resolves the new { head, base } to pass with the following save.
export async function saveAssetEdit(ctx, asset, kind, data, { head, base, source, name, files } = {}) {
  const e = { id: uid(), project: ctx.project, asset, kind, data: structuredClone(data), created: Date.now() };
  const r = await advance(ctx, { head, slot: asset, was: base }, next => { next.edits[asset] = e.id; if (source) next.sources[asset] = source; link(next, asset, data); }, { edits: [e], name, files });
  return { head: r.head.id, base: e.id, rebased: r.rebased };
}
export async function readStory(ctx) {
  const { project, branch, head } = await openBranch(ctx.project, ctx.branch), e = head.story ? await one('edits', head.story) : null;
  return { project, branch, head: head.id, revision: head, base: e?.id || null, story: e?.data || null };
}
export async function saveStory(ctx, data, { head, base, name, sources = null, edits = [] } = {}) {
  const e = { id: uid(), project: ctx.project, asset: null, kind: 'story', data: structuredClone(data), created: Date.now() };
  const r = await advance(ctx, { head, slot: 'story', was: base }, next => {
    next.story = e.id; for (const x of edits) next.edits[x.asset] = x.id; Object.assign(next.sources, sources);
  }, { edits: [e, ...edits], name });
  return { head: r.head.id, base: e.id, rebased: r.rebased };
}
// Several assets and the story in one version, so accepting a recapture is a single undoable step.
export async function saveTogether(ctx, { head, changes = [], story = null, name = null, files = [] }) {
  const made = changes.map(c => ({ id: uid(), project: ctx.project, asset: c.asset, kind: c.kind, data: structuredClone(c.data), created: Date.now(), source: c.source }));
  const s = story && { id: uid(), project: ctx.project, asset: null, kind: 'story', data: structuredClone(story), created: Date.now() };
  const r = await advance(ctx, { head }, next => {
    for (const e of made) { next.edits[e.asset] = e.id; if (e.source) next.sources[e.asset] = e.source; }
    if (s) next.story = s.id;
  }, { edits: [...made, ...s ? [s] : []], name, files });
  return { head: r.head.id, bases: Object.fromEntries(made.map(e => [e.asset, e.id])), story: s?.id || null };
}
export async function bringLibraryChanges(ctx, asset, { head, base }) {
  const lib = await libraryEdit(asset); if (!lib) throw new MissingProject('capture');
  return saveAssetEdit(ctx, asset, lib.kind, lib.data, { head, base, source: lib.source, files: lib.files });
}

/* ---------- version actions ---------- */
// Names the state as it is now. The named version is kept until its project is deleted.
export async function saveVersion(ctx, name) {
  const title = cleanName(name); if (!title) throw Error('Give this version a name.');
  const { head } = await openBranch(ctx.project, ctx.branch);
  return (await advance(ctx, { head: head.id }, () => {}, { name: title, auto: false })).head;
}
export async function createBranch(ctx, name, from = null) {
  const title = cleanName(name); if (!title) throw Error('Give this branch a name.');
  const row = await tx(NAMES, 'readwrite', ({ get, put, done }) => get('branches', ctx.branch, b => {
    if (!b || b.project !== ctx.project) throw new MissingProject('branch');
    get('revisions', from || b.head, r => {
      if (!r || r.project !== ctx.project) throw new MissingProject('version');
      const now = Date.now(), branch = { id: uid(), project: ctx.project, name: title, head: uid(), from: r.id, created: now, changed: now };
      put('branches', branch); put('revisions', { ...structuredClone(r), id: branch.head, branch: branch.id, parent: r.id, seq: 0, created: now, name: null, auto: true });
      get('projects', ctx.project, p => { p.branch = branch.id; p.changed = now; put('projects', p); done(branch); });
    });
  }));
  hint(ctx.project); return row;
}
// Puts an unsaved draft that lost a race onto a branch of its own, so neither side's work is lost.
export async function branchDraft(ctx, name, asset, kind, data, { source } = {}) {
  const b = await createBranch(ctx, name), at = { project: ctx.project, branch: b.id }, { head } = await openBranch(ctx.project, b.id);
  await (asset ? saveAssetEdit(at, asset, kind, data, { head: head.id, base: head.edits[asset], source }) : saveStory(at, data, { head: head.id, base: head.story }));
  return b;
}
// Goes back by adding a version, so what you had stays in the history.
export async function restoreVersion(ctx, revision, { head } = {}) {
  const old = await one('revisions', revision); if (!old || old.project !== ctx.project) throw new MissingProject('version');
  const at = head || (await openBranch(ctx.project, ctx.branch)).head.id;
  return (await advance(ctx, { head: at }, next => { for (const k of ['edits', 'sources', 'story', 'kit', 'format']) next[k] = structuredClone(old[k]); next.restored = old.id; }, { auto: true })).head;
}
export async function renameBranch(ctx, name) {
  const title = cleanName(name); if (!title) throw Error('Give this branch a name.');
  await tx(['branches'], 'readwrite', ({ get, put }) => get('branches', ctx.branch, b => { if (!b) throw new MissingProject('branch'); b.name = title; put('branches', b); }));
  hint(ctx.project);
}
export async function deleteBranch(ctx) {
  await tx(NAMES, 'readwrite', ({ t, get, put, guard }) => {
    const all = t.objectStore('branches').index('project').getAll(ctx.project);
    all.onsuccess = guard(() => {
      if (all.result.length < 2) throw Error('Keep at least one branch.');
      const next = all.result.find(b => b.id !== ctx.branch);
      t.objectStore('branches').delete(ctx.branch);
      get('projects', ctx.project, p => { if (p?.branch === ctx.branch) { p.branch = next.id; put('projects', p); } });
      const revs = t.objectStore('revisions').index('project').getAll(ctx.project);
      revs.onsuccess = guard(() => {
        const starts = new Set(all.result.filter(b => b.id !== ctx.branch).map(b => b.from));
        const gone = revs.result.filter(r => r.branch === ctx.branch && !starts.has(r.id)), stay = new Set(revs.result.filter(r => !gone.includes(r)).flatMap(r => [...Object.values(r.edits), r.story]));
        for (const r of gone) { t.objectStore('revisions').delete(r.id); for (const e of [...Object.values(r.edits), r.story]) if (e && !stay.has(e)) t.objectStore('edits').delete(e); }
      });
    });
  });
  hint(ctx.project);
}
// A queued export keeps the version it was made from, for as long as the export can be picked up again.
export async function holdRevision(id, on = true) {
  await tx(['revisions'], 'readwrite', ({ get, put }) => get('revisions', id, r => { if (!r) return; if (on) r.held = Date.now(); else delete r.held; put('revisions', r); }));
}
export async function setProjectStyle(ctx, { kit, format }) {
  const { head } = await openBranch(ctx.project, ctx.branch);
  return (await advance(ctx, { head: head.id }, next => { if (kit !== undefined) next.kit = kit; if (format !== undefined) next.format = FORMATS.includes(format) ? format : 'auto'; })).head;
}

/* ---------- backups and restores ---------- */
// Everything the project's own history needs, read in one transaction. Null for a project that has none yet.
export async function projectGraph(id) {
  await ensureProjects();
  const out = await tx(['branches', 'revisions', 'edits', 'sources'], 'readonly', ({ t, guard, done }) => {
    const all = store => t.objectStore(store).index('project').getAll(id), b = all('branches'), r = all('revisions'), e = all('edits');
    e.onsuccess = guard(() => {
      const kept = new Set(r.result.flatMap(x => [...Object.values(x.edits), x.story])), edits = e.result.filter(x => kept.has(x.id)), known = new Set(r.result.map(x => x.id));
      const revisions = r.result.map(x => ({ ...x, parent: known.has(x.parent) ? x.parent : null })), branches = b.result.map(x => ({ ...x, from: known.has(x.from) ? x.from : null }));
      const want = new Set([...revisions.flatMap(x => Object.values(x.sources || {})), ...edits.flatMap(x => soundIds(x.data))]), sources = [];
      done({ branches, revisions, edits, sources });
      for (const s of want) if (s) { const g = t.objectStore('sources').get(s); g.onsuccess = () => { if (g.result) sources.push(g.result); }; }
    });
  });
  return out?.branches.length ? out : null;
}
export async function stageImport(edits) {
  const id = uid(); let release = () => {};
  if (globalThis.navigator?.locks) await new Promise((ok, no) => navigator.locks.request('attention-import:' + id, () => new Promise(r => { release = r; ok(); })).catch(no));
  await CORE.transaction('intents', 'readwrite', t => t.objectStore('intents').put({ id, kind: 'import', edits, at: Date.now() }));
  return { id, release };
}
export async function dropImport(id) {
  const row = await one('intents', id); if (!row) return;
  if (row.edits.length) await chrome.storage.local.remove(row.edits);
  await CORE.transaction('intents', 'readwrite', t => t.objectStore('intents').delete(id));
}
// Clears what a restore staged before its tab closed. Nothing was published, so only that restore's own settings go.
export async function reconcileImports() {
  const rows = await CORE.transaction('intents', 'readonly', t => t.objectStore('intents').getAll()); let n = 0;
  for (const row of rows.filter(r => r.kind === 'import')) {
    const clear = async lock => { if (lock !== null) { await dropImport(row.id); n++; } };
    await (globalThis.navigator?.locks ? navigator.locks.request('attention-import:' + row.id, { ifAvailable: true }, clear) : clear());
  }
  return n;
}
export async function publishProject({ project, records, graph, intent }) {
  await ensureProjects();
  const row = await tx([...CORE.media.flatMap(CORE.tables), 'changes', 'intents', ...NAMES], 'readwrite', ({ t, get, guard, done }) => get('intents', intent, found => {
    if (intent && !found) throw Error('This restore was interrupted. Start it again.');
    for (const f of records) { const n = f.src ? 'frames' : 'recordings', add = t.objectStore(n).add(f); add.onsuccess = guard(() => CORE.putMedia(t, n, f)); }
    let saved;
    if (graph) {
      const now = Date.now(); saved = { ...project, created: now, changed: now, branch: project.branch };
      t.objectStore('projects').add(saved);
      for (const asset of project.ids) t.objectStore('members').put({ project: project.id, asset, at: now });
      for (const store of ['branches', 'revisions', 'edits', 'sources']) for (const x of graph[store]) t.objectStore(store).add(x);
    } else saved = writeProject(t, project);
    if (intent) t.objectStore('intents').delete(intent);
    done(saved);
  }));
  for (const [n, list] of [['frames', records.filter(f => f.src)], ['recordings', records.filter(f => f.blob)]]) if (list.length) CORE.announce(n, list.map(f => f.id));
  hint(project.id); return row;
}

/* ---------- comparing ---------- */
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
// What differs between two versions, by asset, setting and scene. Scenes are matched by their IDs, so a reorder is a move.
export async function compareRevisions(a, b) {
  const [A, B] = await Promise.all([getRevision(a), getRevision(b)]); if (!A || !B) throw new MissingProject('version');
  const load = async r => ({ edits: new Map(await Promise.all(Object.entries(r.edits).map(async ([k, id]) => [k, await getEdit(id)]))), story: (await getEdit(r.story))?.data || null });
  const [ea, eb] = await Promise.all([load(A), load(B)]), assets = [];
  for (const id of new Set([...ea.edits.keys(), ...eb.edits.keys()])) {
    const x = ea.edits.get(id), y = eb.edits.get(id);
    if (!x || !y) { assets.push({ asset: id, kind: (x || y).kind, state: x ? 'removed' : 'added', fields: [], used: !!(x ? eb : ea).story?.scenes?.some(s => s.asset === id) }); continue; }
    const fields = [...new Set([...Object.keys(x.data), ...Object.keys(y.data)])].filter(k => !same(x.data[k], y.data[k]));
    if (fields.length || A.sources[id] !== B.sources[id]) assets.push({ asset: id, kind: y.kind, state: 'changed', fields, source: A.sources[id] !== B.sources[id] });
  }
  const scenes = compareScenes(ea.story, eb.story), x = ea.story || {}, y = eb.story || {}, plain = o => Object.fromEntries(Object.entries(o || {}).map(([k, { made, ...v }]) => [k, v])); // when a file was made isn't a setting
  const story = x.scenes && y.scenes ? ['title', 'look', 'music', 'narration', 'duck', 'cover', 'calm'].filter(k => !same(x[k] ?? null, y[k] ?? null)) : [];
  return { a: A, b: B, assets, scenes, story, told: [!!ea.story, !!eb.story], kit: !same(A.kit, B.kit), format: A.format !== B.format, outputs: !same(plain(x.outputs), plain(y.outputs)) };
}

/* ---------- pinned sources ---------- */
// The exact picture a version was made on: the Library's current bytes when they are still the same, or the kept copy.
// Resolves null when neither exists any more, which blocks that asset's output until it is relinked.
export async function resolveSource(asset, id) {
  const f = await DB.get(asset);
  if (f) { if (!id || sourceId(f) === id) return f; const old = await one('sources', id); return old ? { ...f, ...pickSource(old), pinned5: old.id } : null; }
  const r = await REC.get(asset); if (r) return r;
  const old = id && await one('sources', id); return old?.blob && old.kind === 'image' ? { id: asset, name: 'Kept picture', annotations: [], created: old.at, ...pickSource(old), pinned5: old.id } : null;
}
// Library rows as one branch shows them in a list: its own names, the picture its edit was made on, and no picture at all
// where this branch covers or crops something, even if the Library doesn't.
export async function branchRows(ctx, rows) {
  const { head } = await openBranch(ctx.project, ctx.branch), mine = rows.filter(r => r && !r.lost && head.edits[r.id]), edits = new Map(), old = new Map(); if (!mine.length) return rows;
  await CORE.transaction(['edits', 'sources'], 'readonly', t => { for (const r of mine) {
    const e = t.objectStore('edits').get(head.edits[r.id]); e.onsuccess = () => { if (e.result) edits.set(r.id, e.result.data); };
    const id = head.sources[r.id]; if (r.kind !== 'video' && id && id !== sourceId(r)) { const s = t.objectStore('sources').get(id); s.onsuccess = () => { if (s.result) old.set(r.id, s.result); }; }
  } });
  return rows.map(r => { const d = r && edits.get(r.id); if (!d) return r; const s = old.get(r.id), masked = needsMask(d), next = { ...r, ...d.name && { name: d.name }, ...s && { w: s.w, h: s.h, thumb: s.thumb || null } }; return masked ? { ...next, thumb: null, masked: true, covered: true } : next; });
}
const pickSource = s => ({ src: s.blob, w: s.w, h: s.h, dpr: s.dpr, thumb: s.thumb || null, text: s.text, anchors: s.anchors, srcRev: s.rev });
// Sound files a project uses (music, narration). Versions refer to them by ID, so an undo or an older version still finds them.
export async function addSound(file, { name = file.name || 'Sound', kind = 'sound', ...more } = {}) {
  const row = { id: 'sound:' + uid(), asset: null, kind, name, blob: file, at: Date.now(), ...more };
  await CORE.transaction('sources', 'readwrite', t => t.objectStore('sources').put(row)); return row;
}
export const getSound = id => id ? one('sources', id) : Promise.resolve(null);
export const soundIds = data => [...JSON.stringify(data || null).matchAll(/"source":"(sound:[^"]+)"/g)].map(m => m[1]);
export const keepSource = f => CORE.transaction('sources', 'readwrite', t => t.objectStore('sources').put(CORE.sourceOf(f)));
// Points a project at a replacement for a missing capture, in every edit and scene of the branch, as one version.
export async function relinkAsset(ctx, from, to) {
  const next = await libraryEdit(to); if (!next) throw new MissingProject('capture');
  const { head } = await openBranch(ctx.project, ctx.branch), old = head.edits[from] && await getEdit(head.edits[from]);
  if (old && old.kind !== next.kind) throw Error(old.kind === 'shot' ? 'Choose a screenshot to replace this one.' : 'Choose a recording to replace this one.');
  const e = { id: uid(), project: ctx.project, asset: to, kind: next.kind, data: old ? old.data : next.data, created: Date.now() }, st = head.story && await getEdit(head.story);
  const story = st && { ...st, id: uid(), created: Date.now(), data: JSON.parse(JSON.stringify(st.data), (k, v) => k === 'asset' && v === from ? to : k === 'source' && typeof v === 'string' && v.startsWith(from + '@') ? next.source : v) };
  await advance(ctx, { head: head.id }, r => { delete r.edits[from]; delete r.sources[from]; r.edits[to] = e.id; r.sources[to] = next.source; if (story) r.story = story.id; }, { edits: [e, ...story ? [story] : []] });
  await updateProject(ctx.project, p => { p.ids = p.ids.map(x => x === from ? to : x); });
}
// Source copies no version pins any more, removed in one pass.
export async function sweepSources() {
  await ensureProjects();
  return tx(['revisions', 'edits', 'sources'], 'readwrite', ({ t, guard, done }) => {
    const used = new Set(), fresh = Date.now() - 864e5;
    const drop = () => {
      const s = t.objectStore('sources').openCursor(); let n = 0;
      s.onsuccess = guard(() => { const c = s.result; if (!c) return done(n); if (!used.has(c.primaryKey) && c.value.at < fresh) { c.delete(); n++; } c.continue(); });
    };
    const scan = (store, note, then) => { const c = t.objectStore(store).openCursor(); c.onsuccess = guard(() => { if (!c.result) return then(); note(c.result.value); c.result.continue(); }); };
    scan('revisions', r => { for (const s of Object.values(r.sources || {})) used.add(s); }, () => scan('edits', e => { for (const s of soundIds(e.data)) used.add(s); }, drop));
  });
}
