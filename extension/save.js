// Saving files from Attention: optional folder inside Downloads, "Ask where to save each file", and names safe on every system.
const clean = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 180) || 'file';
const split = name => { const dot = name.lastIndexOf('.'); return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']; };
// Downloads a URL (pages pass object URLs; the service worker, which has none, passes data: URLs). Resolves to the download id.
export async function saveUrl(url, name) {
  const { save = {} } = await chrome.storage.local.get('save'), [base, ext] = split(name);
  return chrome.downloads.download({ url, filename: (save.folder ? clean(save.folder) + '/' : '') + clean(base) + ext, saveAs: !!save.ask, conflictAction: 'uniquify' });
}
export async function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  try { return await saveUrl(url, name); } // a cancelled dialog just saves nothing
  catch (e) { console.warn('Download API failed, using a link', e); const [base, ext] = split(name); const a = document.createElement('a'); a.href = url; a.download = clean(base) + ext; a.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 300000); }
}
