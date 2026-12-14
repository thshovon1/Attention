// Welcome: opens once, on first install. Shows the real shortcuts, lets you pick a theme and accent, and gets out of the way.
import { $, $$, h, keys, MOD } from './ui.js';
import { ACCENTS, getUI, setUI } from './theme.js';
import { initPalette } from './palette.js';

initPalette();
const close = async () => chrome.tabs.remove((await chrome.tabs.getCurrent()).id);
$$('.done').forEach(b => b.onclick = close);
$('#keys-link').onclick = e => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); };

// The hint about pinning disappears once Attention is on the toolbar.
const pinned = async () => (await chrome.action.getUserSettings?.())?.isOnToolbar;
$('#pin-x').onclick = () => $('#pin').remove();
pinned().then(on => on && $('#pin')?.remove());
addEventListener('focus', () => pinned().then(on => on && $('#pin')?.remove()));

const KEYS = [['capture-visible', 'Capture the visible area'], ['capture-region', 'Select an area'], ['capture-full', 'Capture the full page'],
  ['stop-recording', 'Start or stop recording a tab']];
chrome.commands.getAll().then(cs => {
  const key = name => cs.find(c => c.name === name)?.shortcut;
  const kbd = s => s ? keys(s.split('+')) : [h('span', { class: 'unset' }, 'Not set')];
  $('#k-visible').replaceChildren(...key('capture-visible') ? kbd(key('capture-visible')) : [h('b', {}, 'your shortcut')]);
  $('#keys').replaceChildren(...KEYS.map(([name, label]) => h('div', {}, h('dt', {}, label), h('dd', {}, kbd(key(name))))),
    h('div', {}, h('dt', {}, 'Search every command'), h('dd', {}, keys(MOD, 'K'))));
});

function paint(u) {
  $$('#theme button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === u.theme)));
  $$('#accents button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.h === u.accent)));
  $('#acc-name').textContent = ACCENTS.find(a => a.h === u.accent)?.name || '';
}
$('#accents').replaceChildren(...ACCENTS.map(a => h('button', { type: 'button', 'aria-label': a.name, dataset: { h: a.h, tip: a.name }, style: `--sw-h:${a.h};--sw-c:${a.c}` })));
$('#theme').onclick = async e => { const b = e.target.closest('button'); if (b) paint(await setUI({ theme: b.dataset.v })); };
$('#accents').onclick = async e => { const b = e.target.closest('button'); if (b) paint(await setUI({ accent: +b.dataset.h })); };
getUI().then(paint);
