// Saving files from Attention pages: optional folder inside Downloads, and "Ask where to save each file".
export async function saveBlob(blob, name) {
  const { save = {} } = await chrome.storage.local.get('save');
  const clean = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 180) || 'file';
  const dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  const filename = (save.folder ? clean(save.folder) + '/' : '') + clean(base) + ext, url = URL.createObjectURL(blob);
  try { await chrome.downloads.download({ url, filename, saveAs: !!save.ask, conflictAction: 'uniquify' }); } // a cancelled dialog just saves nothing
  catch (e) { console.warn('Download API failed, using a link', e); const a = document.createElement('a'); a.href = url; a.download = clean(base) + ext; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 300000);
}
