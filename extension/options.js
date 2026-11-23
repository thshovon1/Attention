import { ACCENTS, getUI, setUI } from './theme.js';
import { initPalette } from './palette.js';
import { RecStore, makeName } from './db.js';
const $ = s => document.querySelector(s);
$('#ver').textContent = 'Version ' + chrome.runtime.getManifest().version;
async function usage() { try { const e = await navigator.storage.estimate(); $('#use').textContent = 'Using ' + (e.usage / 1048576).toFixed(1) + ' MB'; } catch { $('#use').textContent = ''; } }
(async () => {
  const { store = {}, save = {}, shotFmt = 'png' } = await chrome.storage.local.get(['store', 'save', 'shotFmt']);
  $('#ik').value = store.imgKeep || 'day'; $('#rk').value = store.recKeep || 'day';
  $('#fmt').value = ['png', 'jpeg', 'webp'].includes(shotFmt) ? shotFmt : 'png';
  $('#pat').value = save.pattern || ''; $('#fold').value = save.folder || ''; $('#ask').checked = !!save.ask;
  const ex = () => $('#patx').textContent = makeName($('#pat').value, { url: 'https://www.example.com/page', title: 'Example page', kind: 'Screenshot' }) + '.png';
  const putSave = () => chrome.storage.local.set({ save: { pattern: $('#pat').value.trim(), folder: $('#fold').value.trim(), ask: $('#ask').checked } });
  $('#pat').oninput = () => { ex(); putSave(); }; $('#fold').onchange = $('#ask').onchange = putSave; ex();
  $('#fmt').onchange = () => chrome.storage.local.set({ shotFmt: $('#fmt').value });
  const saveStore = () => chrome.storage.local.set({ store: { imgKeep: $('#ik').value, recKeep: $('#rk').value } }).then(() => chrome.runtime.sendMessage({ type: 'purge' }));
  $('#ik').onchange = $('#rk').onchange = saveStore;
  const cs = await chrome.commands.getAll().catch(() => []);
  $('#keys').replaceChildren(...cs.filter(c => c.name !== '_execute_action').flatMap(c => {
    const d = document.createElement('span'), b = document.createElement('b'); d.textContent = c.description; b.textContent = c.shortcut || 'Not set'; if (!c.shortcut) b.className = 'none'; return [d, b];
  }));
  usage();
})();
$('#keyset').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
$('#clr').onclick = async () => {
  if (!confirm('Delete all screenshots and recordings stored in this browser? Pinned items too.')) return;
  await RecStore.clearAll();
  const keys = Object.keys(await chrome.storage.local.get(null)).filter(k => k.startsWith('edit_')); if (keys.length) await chrome.storage.local.remove(keys);
  $('#use').textContent = 'Cleared.'; $('#use').className = 'status ok'; setTimeout(() => { $('#use').className = 'status'; usage(); }, 1500);
};

// Appearance
const paintUI = u => {
  document.querySelectorAll('#theme button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === u.theme));
  document.querySelectorAll('#accents button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.h === u.accent));
};
document.querySelector('#accents').append(...ACCENTS.map(a => Object.assign(document.createElement('button'), { title: a.name, ariaLabel: a.name, style: `--ah:${a.h}`, onclick: () => setUI({ accent: a.h }) })));
document.querySelectorAll('#accents button').forEach((b, i) => b.dataset.h = ACCENTS[i].h);
document.querySelectorAll('#theme button').forEach(b => b.onclick = () => setUI({ theme: b.dataset.v }));
addEventListener('attn-ui', e => paintUI(e.detail));
getUI().then(paintUI);

initPalette();
