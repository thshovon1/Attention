// 5.0 projects: one capture, independent edits, branches, versions, conflicts, migration, archives and interrupted restores.
import './idb.mjs';
import assert from 'node:assert/strict';
const settings = {};
const drafts = new Map();
globalThis.localStorage = { setItem: (k, v) => drafts.set(k, v), getItem: k => drafts.get(k) ?? null, removeItem: k => drafts.delete(k), key: i => [...drafts.keys()][i] ?? null, get length() { return drafts.size; } };
globalThis.chrome = { storage: { local: {
  async get(k) { return k === null ? structuredClone(settings) : Object.fromEntries([k].flat().filter(x => x in settings).map(x => [x, structuredClone(settings[x])])); },
  async set(o) { Object.assign(settings, structuredClone(o)); }, async remove(k) { for (const x of [k].flat()) delete settings[x]; } } } };

/* A version 4 database, exactly as 4.0 leaves it, with projects in settings. */
const png = s => new Blob([s], { type: 'image/png' }), webm = s => new Blob([s], { type: 'video/webm' });
const v4shot = { id: 'shot', src: png('original'), w: 800, h: 600, dpr: 1, name: 'Dashboard', created: 10, annotations: [{ id: 'm', t: 'rect', x1: 1, y1: 1, x2: 20, y2: 20 }], settings: { pad: 10 } };
const v4rec = { id: 'rec', blob: webm('video'), w: 1920, h: 1080, duration: 12, created: 20, name: 'Walkthrough', music: new File(['beat'], 'song.wav', { type: 'audio/wav', lastModified: 10 }) };
await new Promise((ok, no) => {
  const r = indexedDB.open('snapreel', 4);
  r.onupgradeneeded = () => {
    const d = r.result, t = r.transaction;
    for (const n of ['frames', 'recordings', 'live']) d.createObjectStore(n, { keyPath: 'id' });
    d.createObjectStore('chunks', { keyPath: ['r', 'i'] });
    for (const n of ['frames', 'recordings']) { const s = d.createObjectStore(n + '-index', { keyPath: 'id' }); s.createIndex('created', 'created'); s.createIndex('changed', 'changed'); d.createObjectStore(n + '-search', { keyPath: 'id' }); }
    t.objectStore('frames').put(v4shot); t.objectStore('recordings').put(v4rec);
    t.objectStore('frames-index').put({ id: 'shot', created: 10, changed: 10, name: 'Dashboard', size: 8 }); t.objectStore('recordings-index').put({ id: 'rec', created: 20, changed: 20, name: 'Walkthrough', size: 5 });
  };
  r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = () => no(r.error);
});
settings.projects4 = [{ id: 'P2', name: 'Client two', ids: ['rec'], created: 2, changed: 6, format: '9:16', kit: { name: 'Two' }, notes: '' }, { id: 'P1', name: 'Client one', ids: ['rec', 'shot'], created: 1, changed: 5, format: 'auto', kit: { name: 'One' }, notes: 'keep' }];
settings.edit_rec = { segs: [{ s: 0, e: 12, sp: 1 }], texts: [{ id: 't', text: 'Library' }], music: { name: 'song.wav', vol: .5 }, view: 'wide' };
const before = JSON.stringify(settings.projects4);

const { DB, REC, CORE, sourceId } = await import('../extension/db.js');
const P = await import('../extension/project-store.js');
const { packProject, unpackProject, installProject, collectProject } = await import('../extension/project-archive.js');
const { readProjectEdit, projectWriter, editGuard, readEdit } = await import('../extension/edit-guard.js');
const { parseContext, contextHash } = await import('../extension/context.js');
const count = store => CORE.transaction(store, 'readonly', t => t.objectStore(store).count());

/* ---------- migration ---------- */
// A failure half way leaves nothing, and the next start completes it.
const put = IDBObjectStore.prototype.put; let n = 0;
IDBObjectStore.prototype.put = function (...a) { if (this.name === 'members' && ++n === 2) throw Error('Disk full'); return put.apply(this, a); };
await assert.rejects(P.listProjects()); IDBObjectStore.prototype.put = put;
assert.equal(await count('projects'), 0); assert.equal(await count('meta'), 0);
assert.deepEqual((await P.listProjects()).map(p => p.name), ['Client two', 'Client one']);
assert.equal(JSON.stringify(settings.projects4), before, 'the 4.0 value stays as a backup');
assert.deepEqual([...await P.getProjectIds()].sort(), ['rec', 'shot']);
assert.equal(await (await DB.get('shot')).src.text(), 'original'); assert.equal((await REC.summaries()).length, 1);
await P.ensureProjects(); assert.equal(await count('projects'), 2);
settings.projects4 = 'damaged'; assert.equal((await P.listProjects()).length, 2); settings.projects4 = JSON.parse(before);

/* ---------- one recording, two projects ---------- */
const one = await P.readAssetEdit({ project: 'P1' }, 'rec'), two = await P.readAssetEdit({ project: 'P2' }, 'rec');
assert.equal(one.edit.data.texts[0].text, 'Library'); assert(one.seeded); assert.notEqual(one.base, two.base);
assert.equal(await (await P.getSound(one.edit.data.music.source)).blob.text(), 'beat');
const [oneSaved, twoSaved] = await Promise.all([
  P.saveAssetEdit(one, 'rec', 'video', { ...one.edit.data, texts: [{ id: 't', text: 'First' }], view: 'square' }, one),
  P.saveAssetEdit(two, 'rec', 'video', { ...two.edit.data, texts: [{ id: 't', text: 'Second' }] }, two)]);
Object.assign(one, oneSaved); Object.assign(two, twoSaved);
assert.equal((await P.readAssetEdit(one, 'rec')).edit.data.texts[0].text, 'First');
assert.equal((await P.readAssetEdit(two, 'rec')).edit.data.texts[0].text, 'Second');
assert.equal((await readEdit('rec')).state.texts[0].text, 'Library', 'the shared edit is untouched');
assert.equal(await (await REC.get('rec')).blob.text(), 'video');
assert.equal((await P.readAssetEdit(one, 'rec')).kit.name, 'One'); assert.equal((await P.readAssetEdit(two, 'rec')).kit.name, 'Two');

/* ---------- versions, branches, restore ---------- */
const named = await P.saveVersion(one, 'Sent to client'); one.head = named.id;
Object.assign(one, await P.saveAssetEdit(one, 'rec', 'video', { ...one.edit.data, texts: [{ id: 't', text: 'Later' }] }, one));
const fork = await P.createBranch(one, 'Short cut', named.id), other = await P.readAssetEdit({ project: 'P1', branch: fork.id }, 'rec');
assert.equal(other.edit.data.texts[0].text, 'First');
Object.assign(other, await P.saveAssetEdit(other, 'rec', 'video', { ...other.edit.data, texts: [{ id: 't', text: 'Fork' }] }, other));
assert.equal((await P.readAssetEdit(one, 'rec')).edit.data.texts[0].text, 'Later');
const restored = await P.restoreVersion(one, named.id);
assert.equal(restored.parent, one.head); assert.equal((await P.readAssetEdit(one, 'rec')).edit.data.texts[0].text, 'First');
assert((await P.listVersions(one.branch)).some(v => v.id === one.head), 'the state before the restore is still there');
assert.deepEqual((await P.listVersions(one.branch, { named: true })).map(v => v.name), ['Sent to client']);
const diff = await P.compareRevisions(named.id, (await P.openBranch('P1', fork.id)).head.id);
assert.deepEqual(diff.assets.map(a => [a.asset, a.state, a.fields.join()]), [['rec', 'changed', 'texts']]);

/* ---------- stale saves ---------- */
const a = await P.readAssetEdit({ project: 'P1', branch: one.branch }, 'rec'), b = await P.readAssetEdit({ project: 'P1', branch: one.branch }, 'rec');
await P.saveAssetEdit(a, 'rec', 'video', { ...a.edit.data, texts: [{ id: 't', text: 'Tab A' }] }, a);
await assert.rejects(P.saveAssetEdit(b, 'rec', 'video', { ...b.edit.data, texts: [{ id: 't', text: 'Tab B' }] }, b), { name: 'StaleHead' });
assert.equal((await P.readAssetEdit(a, 'rec')).edit.data.texts[0].text, 'Tab A');
const kept = await P.branchDraft(a, 'Main draft', 'rec', 'video', { ...b.edit.data, texts: [{ id: 't', text: 'Tab B' }] });
assert.equal((await P.readAssetEdit({ project: 'P1', branch: kept.id }, 'rec')).edit.data.texts[0].text, 'Tab B');
// Two tabs on different captures of one branch both keep their work.
const s = await P.readAssetEdit(a, 'shot'), r = await P.readAssetEdit(a, 'rec');
await P.saveAssetEdit(r, 'rec', 'video', { ...r.edit.data, view: 'tall' }, r);
const moved = await P.saveAssetEdit(s, 'shot', 'shot', { ...s.edit.data, name: 'Renamed here' }, s); assert(moved.rebased);
assert.equal((await P.readAssetEdit(a, 'rec')).edit.data.view, 'tall'); assert.equal((await P.readAssetEdit(a, 'shot')).edit.data.name, 'Renamed here');
assert.equal((await DB.get('shot')).name, 'Dashboard');

/* ---------- autosave guard inside a project ---------- */
{
  const at = await readProjectEdit({ project: 'P2' }, 'rec'), status = []; let clash;
  const writer = projectWriter(at, 'rec', 'video');
  const guard = editGuard(x => status.push(x), () => {}, { write: writer, slot: () => at.slot, base: () => at.base, conflict: (draft, settle) => { clash = { draft, settle }; } });
  const saves = ['1', '2', '3'].map(t => guard.save('rec', { ...at.state, texts: [{ id: 't', text: t }] }));
  guard.checkpoint(); assert([...drafts.keys()].some(k => k.includes('P2/')), 'the draft belongs to this project');
  await Promise.all(saves); assert.equal(status.at(-1), 'Saved'); assert.equal(drafts.size, 0);
  assert.equal((await P.readAssetEdit({ project: 'P2' }, 'rec')).edit.data.texts[0].text, '3');
  const tab = await P.readAssetEdit({ project: 'P2' }, 'rec'); await P.saveAssetEdit(tab, 'rec', 'video', { ...tab.edit.data, texts: [{ id: 't', text: 'other tab' }] }, tab);
  await guard.save('rec', { ...at.state, texts: [{ id: 't', text: 'mine' }] });
  assert.equal(status.at(-1), 'Changed elsewhere'); assert.equal(clash.draft.texts[0].text, 'mine'); assert(!('_base' in clash.draft)); assert(guard.pending);
  clash.settle(); assert(!guard.pending);
  // A draft that was never saved comes back only on the version it was typed on.
  localStorage.setItem('attention-unsaved-' + at.slot, JSON.stringify({ ...at.state, texts: [{ id: 't', text: 'typed' }], _at: Date.now() + 1000, _base: (await P.readAssetEdit({ project: 'P2' }, 'rec')).base }));
  const back = await readProjectEdit({ project: 'P2' }, 'rec'); assert(back.recovered); assert.equal(back.state.texts[0].text, 'typed'); assert.equal((await readProjectEdit({ project: 'P1' }, 'rec')).recovered, false);
  drafts.clear();
}

/* ---------- pinned pictures ---------- */
const shot = await DB.get('shot'), pinned = (await P.readAssetEdit(a, 'shot')).source; assert.equal(pinned, sourceId(shot));
await DB.replaceSource({ ...shot, src: png('recaptured'), w: 900 });
assert.equal(await (await DB.get('shot')).src.text(), 'recaptured');
assert.equal(await (await P.resolveSource('shot', pinned)).src.text(), 'original'); assert.equal((await P.resolveSource('shot', pinned)).w, 800);
await P.sweepSources(); assert.equal(await (await P.resolveSource('shot', pinned)).src.text(), 'original', 'a pinned picture is not swept');

/* ---------- archive round trip ---------- */
const board = { id: 'board', src: png('board'), w: 10, h: 10, created: 5, annotations: [], settings: {}, board: { items: [{ id: 'shot' }] }, live: { url: 'https://example.test/' } };
await DB.put(board); await P.updateProject('P1', p => { p.ids.push('board'); }); await P.readAssetEdit(a, 'board');
const story = { v: 1, scenes: [{ id: 's1', kind: 'clip', asset: 'rec', source: sourceId(await REC.get('rec')), title: 'Open the report' }, { id: 's2', kind: 'still', asset: 'shot', source: pinned }] };
const st = await P.readStory(a); await P.saveStory(a, story, { head: st.head, base: st.base, sources: { rec: story.scenes[0].source, shot: pinned } });
const p1 = await P.getProject('P1'), file = await packProject(await collectProject(p1)), open = await unpackProject(file);
assert.equal(open.graph.branches.length, 3);
const copy = await installProject(open); assert.notEqual(copy.id, 'P1');
const branches = await P.listBranches(copy.id); assert.deepEqual(branches.map(b => b.name).sort(), ['Main', 'Main draft', 'Short cut']);
const main = branches.find(b => b.name === 'Main'), rs = await P.readStory({ project: copy.id, branch: main.id });
assert(copy.ids.includes(rs.story.scenes[0].asset)); assert.equal(rs.story.scenes[0].source, sourceId({ id: rs.story.scenes[0].asset }));
const copiedShot = rs.story.scenes[1]; assert.equal(await (await P.resolveSource(copiedShot.asset, copiedShot.source)).src.text(), 'original', 'the pinned picture travels with the backup');
const copiedBoard = await DB.get(copy.ids[2]); assert.equal(copiedBoard.board.items[0].id, copiedShot.asset); assert(!copiedBoard.live);
const cut = await P.readAssetEdit({ project: copy.id, branch: branches.find(b => b.name === 'Short cut').id }, rs.story.scenes[0].asset);
assert.equal(cut.edit.data.texts[0].text, 'Fork'); assert.equal(await (await P.getSound(cut.edit.data.music.source)).blob.text(), 'beat');
assert.equal((await P.listVersions(main.id, { named: true })).length, 1);
await assert.rejects(unpackProject(new Blob(['ATTN006\n', file.slice(8)])), /newer version/);
for (const [why, harm] of Object.entries({
  'missing edit': g => { g.edits.pop(); }, 'version loop': g => { const [x, y] = g.revisions.filter(r => r.branch === g.branches[0].id); x.parent = y.id; y.parent = x.id; },
  'branch without head': g => { g.branches[0].head = 'x'; }, 'unknown capture': g => { g.revisions[0].edits.zz = g.edits[0].id; }, 'repeated scene': g => { const e = g.edits.find(e => e.kind === 'story'); e.data.scenes.push(e.data.scenes[0]); },
  'missing sound': g => { g.sources = g.sources.filter(s => s.kind === 'image'); } })) {
  const bad = await collectProject(p1); bad.graph = structuredClone(bad.graph); harm(bad.graph); await assert.rejects(packProject(bad), /damaged/, why);
}

/* ---------- a restore cut off after staging ---------- */
const totals = async () => [await count('frames'), await count('recordings'), await count('projects'), await count('revisions'), Object.keys(settings).filter(k => k.startsWith('edit_')).length].join();
const steady = await totals(), intent = await P.stageImport(['edit_ghost']); settings.edit_ghost = { segs: [] }; intent.release(); await new Promise(r => setTimeout(r, 5));
assert.equal(await P.reconcileImports(), 1); assert.equal(await P.reconcileImports(), 0); assert.equal(await totals(), steady);
const mid = await P.stageImport([]); assert.equal(globalThis.navigator?.locks ? await P.reconcileImports() : 0, 0, 'a running restore is left alone'); mid.release();

/* ---------- deleting ---------- */
await P.updateProject('P1', p => { p.ids = p.ids.filter(x => x !== 'shot'); });
assert((await P.getProjectIds()).has('shot'), 'versions still need a capture that left the project');
await P.updateProject(copy.id, () => false); assert.equal((await P.listBranches(copy.id)).length, 0); assert.equal(await CORE.transaction('revisions', 'readonly', t => t.objectStore('revisions').index('project').count(copy.id)), 0);
await assert.rejects(P.deleteBranch({ project: 'P2', branch: (await P.openBranch('P2')).branch.id }), /at least one/);
await REC.del('rec'); assert.equal(await P.resolveSource('rec', one.source), null, 'a missing recording is reported, not replaced');
await REC.put({ ...v4rec, id: 'again', music: undefined }); await P.relinkAsset(a, 'rec', 'again');
const re = await P.openBranch('P1', a.branch); assert(!re.head.edits.rec); assert.equal((await P.readAssetEdit(a, 'again')).edit.data.view, 'tall'); assert.equal((await P.readStory(a)).story.scenes[0].asset, 'again');

/* ---------- old automatic versions make room ---------- */
let at = await P.readAssetEdit({ project: 'P2' }, 'again').catch(() => null) || await (async () => { await P.updateProject('P2', p => { p.ids.push('again'); }); return P.readAssetEdit({ project: 'P2' }, 'again'); })();
const keep = await P.saveVersion(at, 'Keep me'); at.head = keep.id;
for (let i = 0; i < 160; i++) Object.assign(at, await P.saveAssetEdit(at, 'again', 'video', { segs: [{ s: 0, e: i + 1 }] }, at));
const left = await P.listVersions(at.branch); assert(left.length < 90, String(left.length)); assert(left.some(v => v.name === 'Keep me')); assert.equal((await P.getEdit((await P.getRevision(keep.id)).edits.again)) != null, true);

/* ---------- addresses ---------- */
assert.deepEqual(parseContext('#abc?time=4.5'), { asset: 'abc', project: null, branch: null, scene: null, time: 4.5 });
assert.deepEqual(parseContext(contextHash({ asset: 'a b', project: 'p' })), { asset: null, project: 'p', branch: null, scene: null, time: null });
assert.equal(parseContext('#x?project=<script>').project, null);
const log = await CORE.changesSince(0); assert(log.last > 0 && log.rows.length > 3);
console.log('PASS 5.0 projects: 4.0 migration, independent edits, versions, branches, conflicts, pinned pictures, archives, interrupted restores and relinking.');
process.exit(0);
