// The project, branch and version control shown beside the save status in Studio, the video editor and Story
// Studio, and the dialogs behind it: save a version, create a branch, compare, restore, and what to do when
// the same branch was changed in another tab.
import { h, icon, menu, dialog, toast, ago } from './ui.js';
import { openBranch, listBranches, listVersions, saveVersion, createBranch, restoreVersion, branchDraft, bringLibraryChanges, cleanName, onProjectChange } from './project-store.js';
import { contextHash } from './context.js';

const failed = e => toast(e.message || 'That didn’t work. Try again.', { tone: 'err' });
async function ask(title, text, label, value, action) {
  const input = h('input', { class: 'field', maxLength: 80, value, 'aria-label': label, autocomplete: 'off' });
  const answer = dialog({ title, text, body: input, actions: [{ label: 'Cancel', value: false }, { label: action, value: true, primary: true }] });
  input.focus(); input.select(); input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) input.closest('dialog').querySelector('.btn.primary').click(); };
  return await answer ? cleanName(input.value) : null;
}
const what = v => v.name || (v.restored ? 'Restored version' : v.seq ? 'Autosaved' : 'Start of branch');
export const versionLabel = v => `${what(v)} · ${new Date(v.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;

// ctx: { project, branch }. go(ctx) opens another branch or reloads this one; flush() finishes pending saves first.
export function projectBar(slot, ctx, { asset = null, go, flush = async () => {}, at = null } = {}) {
  const label = h('span', { class: 'pb-name' }), button = h('button', { class: 'btn ghost sm project-bar', type: 'button', 'aria-haspopup': 'menu', 'aria-label': 'Project and version' }, icon('layers', 'i sm'), label, icon('chevron-down', 'i sm'));
  let project = null, branch = null;
  const paint = async () => {
    try {
      ({ project, branch } = await openBranch(ctx.project, ctx.branch));
      label.replaceChildren(h('b', {}, project.name), h('i', { 'aria-hidden': 'true' }, '›'), h('span', {}, branch.name));
      button.dataset.tip = `${project.name} › ${branch.name}`; button.setAttribute('aria-label', `Project ${project.name}, version ${branch.name}`);
    } catch (e) { label.textContent = 'Project unavailable'; button.dataset.tip = e.message; }
  };
  const save = async () => { await flush(); const name = await ask('Save version', 'Keep the project as it is now. You can compare with it or restore it later.', 'Version name', new Date().toLocaleDateString([], { day: 'numeric', month: 'long' }) + ' review', 'Save version'); if (name) { await saveVersion(ctx, name); toast('Version saved', { tone: 'ok' }); } };
  const fork = async () => { await flush(); const name = await ask('Create branch', 'Try a different direction. This branch stays as it is.', 'Branch name', branch.name + ' alternative', 'Create branch'); if (name) { const b = await createBranch(ctx, name); go({ ...ctx, branch: b.id }); } };
  const compare = async () => { await flush(); (await import('./compare-versions.js')).openCompare(ctx, { asset }); };
  const restore = async () => {
    await flush();
    const rows = (await listVersions(ctx.branch)).slice(1, 80); if (!rows.length) return toast('No earlier versions yet.');
    let chosen = rows[0].id;
    const list = h('div', { class: 'version-list', role: 'radiogroup', 'aria-label': 'Versions' }, rows.map((v, i) => h('label', { class: 'row' + (v.name ? ' named' : '') },
      h('input', { type: 'radio', name: 'version', checked: !i, onchange: () => { chosen = v.id; } }), h('span', { class: 'grow' }, what(v), h('small', {}, new Date(v.created).toLocaleString())), h('small', {}, ago(v.created)))));
    if (await dialog({ title: 'Restore as new version', text: 'What you have now stays in the history, so you can come back to it.', body: list, actions: [{ label: 'Cancel', value: false }, { label: 'Restore', value: true, primary: true }] })) { await restoreVersion(ctx, chosen); go(ctx); }
  };
  const update = async () => {
    await flush();
    if (!await dialog({ title: 'Bring in Library changes?', text: 'This project’s edit of this item is replaced with the one in the Library. Your current version stays in the history.', actions: [{ label: 'Cancel', value: false }, { label: 'Bring in changes', value: true, primary: true }] })) return;
    await bringLibraryChanges(ctx, asset, at()); go(ctx);
  };
  const run = fn => () => fn().catch(failed);
  button.onclick = async () => {
    const branches = await listBranches(ctx.project).catch(() => []);
    menu(button, [{ label: 'Save version…', icon: 'save', run: run(save) }, { label: 'Create branch…', icon: 'git-branch', run: run(fork) }, { label: 'Compare…', icon: 'git-compare', run: run(compare) },
      { label: 'Restore as new version…', icon: 'history', run: run(restore) }, ...asset && at ? [{ label: 'Bring in Library changes…', icon: 'refresh-cw', run: run(update) }] : [],
      'sep', { heading: 'Branches' }, ...branches.map(b => ({ label: b.name, checked: b.id === ctx.branch, run: async () => { if (b.id !== ctx.branch) { await flush(); go({ ...ctx, branch: b.id }); } } })),
      'sep', { label: 'Open project', icon: 'layers', run: () => { location.href = 'projects.html#' + ctx.project; } }]);
  };
  slot.replaceWith(button); paint(); onProjectChange(id => { if (!id || id === ctx.project) paint(); });
  return { button, paint };
}
// Two tabs changed the same thing. Nothing is overwritten: reload the other tab's version, or keep this draft on a branch of its own.
export async function resolveConflict(ctx, { asset, kind, draft, go, settle, source }) {
  const pick = await dialog({ title: 'Changed in another tab', text: 'This branch has a newer version of what you were editing. Reload it, or keep your draft as a separate branch.',
    actions: [{ label: 'Reload', value: 'reload' }, { label: 'Save my draft as a branch', value: 'branch', primary: true }] });
  if (pick === 'branch') {
    try { const { branch } = await openBranch(ctx.project, ctx.branch), b = await branchDraft(ctx, branch.name + ' draft', asset, kind, draft, { source }); settle(); toast('Draft saved as “' + b.name + '”', { tone: 'ok' }); go({ ...ctx, branch: b.id }); }
    catch (e) { failed(e); }
  } else if (pick === 'reload') { settle(); go(ctx); }
}
export const openIn = (page, ctx) => { location.href = page + contextHash(ctx); };
