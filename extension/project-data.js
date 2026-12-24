// The names the rest of Attention uses for project membership and style. The data lives in project-store.js.
export { projectLock, listProjects, getProject, getProjectIds, projectsUsing, cleanName, newProject, insertProject, addProject, updateProject } from './project-store.js';
import { listProjects, getProject, openBranch } from './project-store.js';

export function expandAssets(roots, frames) {
  const found = new Set(roots), linked = new Map(frames.filter(f => f.links?.length).map(f => [f.id, f.links]));
  for (const id of found) for (const child of linked.get(id) || []) found.add(child);
  return found;
}
const styled = p => p.kit || (p.format && p.format !== 'auto');
// With a project named, only that project's branch is consulted. Without one, the item's most recently opened project answers.
export async function getProjectStyle(id, ctx = null) {
  if (ctx?.project) {
    const { project, head } = await openBranch(ctx.project, ctx.branch).catch(async () => ({ project: await getProject(ctx.project), head: null }));
    const p = head || project; return p && styled(p) ? { name: project.name, kit: p.kit || null, format: p.format || 'auto' } : null;
  }
  const [rows, { projectLast4: last }] = await Promise.all([listProjects(), chrome.storage.local.get('projectLast4')]);
  const matches = rows.filter(p => p.ids.includes(id) && styled(p)), p = matches.find(row => row.id === last) || matches[0];
  return p && { name: p.name, kit: p.kit || null, format: p.format || 'auto' };
}
