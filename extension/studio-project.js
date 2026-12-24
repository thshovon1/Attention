// Studio working inside a project. The list holds only that project's screenshots, each shown with the
// branch's own edit over the exact picture that edit was made on. Saving adds a version to the branch and
// never writes to the shared Library item.
import { DB } from './db.js';
import { openBranch, branchRows, resolveSource, shotEdit, updateProject, rememberBranch } from './project-store.js';
import { readProjectEdit, projectWriter, keepDraft, clearDraft } from './edit-guard.js';

export async function bindProject(ctx) {
  const { project, branch } = await openBranch(ctx.project, ctx.branch), at = { project: project.id, branch: branch.id };
  rememberBranch(project.id, branch.id).catch(() => {});
  const edits = new Map(), writers = new Map(), turns = new Map(), missing = new Set();
  const own = f => edits.get(f.id);
  return {
    ctx: at, name: project.name, branch: branch.name, missing, own,
    // Lightweight rows for the project's own screenshots. Nothing else in the Library is read.
    async frames() {
      const { project: p } = await openBranch(at.project, at.branch), rows = await DB.summariesOf(p.ids), head = (await openBranch(at.project, at.branch)).head;
      missing.clear();
      const found = new Set(rows.map(r => r.id));
      for (const id of p.ids) if (!found.has(id) && head.edits[id] && head.sources[id]?.includes('@')) missing.add(id);
      return branchRows(at, rows);
    },
    async get(id) {
      const e = await readProjectEdit(at, id), f = await resolveSource(id, e.source);
      if (!f?.src) throw Object.assign(new Error('The original of this screenshot is no longer available. Relink it in Projects.'), { name: 'MissingSource' });
      const { name, ...edit } = e.state;
      edits.set(id, e);
      return { ...f, revisions: undefined, ...structuredClone(edit), ...name && { name }, libraryName: f.name, project5: { ...at, recovered: e.recovered, stale: e.stale } };
    },
    async put(f) {
      let e = own(f); if (!e) edits.set(f.id, e = await readProjectEdit(at, f.id));
      if (!writers.has(f.id)) writers.set(f.id, projectWriter(e, f.id, 'shot'));
      const state = shotEdit(f), turn = {}; turns.set(f.id, turn); keepDraft(e.slot, state, e);
      await writers.get(f.id)(f.id, state); if (turns.get(f.id) === turn) clearDraft(e.slot);
    },
    async add(f) {
      await DB.put(f);
      await updateProject(at.project, p => { p.ids.push(f.id); });
      edits.set(f.id, await readProjectEdit(at, f.id));
    },
    remove: id => updateProject(at.project, p => { p.ids = p.ids.filter(x => x !== id); }),
    reread: id => { const e = edits.get(id); if (e) clearDraft(e.slot); edits.delete(id); writers.delete(id); },
  };
}
