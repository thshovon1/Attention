// Which project, branch and asset a page is working on. Editors carry it in the address, so a reload, a
// duplicate tab and a restored session all open the same edit. A link with only an asset ID opens the
// Library edit, as it always did.
const ID = /^[\w:@.-]{1,200}$/;
const good = v => typeof v === 'string' && ID.test(v) ? v : null;
export function parseContext(hash = '') {
  const raw = String(hash).replace(/^#/, ''), cut = raw.indexOf('?');
  let asset = cut < 0 ? raw : raw.slice(0, cut);
  try { asset = decodeURIComponent(asset); } catch { asset = ''; }
  const q = new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)), project = good(q.get('project')), branch = project && good(q.get('branch'));
  const time = Number(q.get('time'));
  return { asset: good(asset), project, branch: branch || null, scene: project ? good(q.get('scene')) : null, time: q.has('time') && Number.isFinite(time) && time >= 0 ? time : null };
}
export function contextHash({ asset, project, branch, scene, time } = {}) {
  const q = new URLSearchParams();
  if (project) { q.set('project', project); if (branch) q.set('branch', branch); if (scene) q.set('scene', scene); }
  if (time != null) q.set('time', String(time));
  return '#' + (asset ? encodeURIComponent(asset) : '') + (q.size ? '?' + q : '');
}
// One key per editable thing: the Library edit of an asset, or that asset inside one branch.
export const contextKey = c => c?.project ? `${c.project}/${c.branch}/${c.asset}` : c?.asset || '';
