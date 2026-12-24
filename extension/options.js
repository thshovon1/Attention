import { $, $$, h, keys, dialog, toast, press, keep } from './ui.js';
import { ACCENTS, getUI, setUI } from './theme.js';
import { initPalette } from './palette.js';
import { DB, RecStore, makeName } from './db.js';
import { aiState, aiDownload } from './ai.js';
import { speechState, installSpeech } from './captions.js';

$('#ver').textContent = 'Version ' + chrome.runtime.getManifest().version;
initPalette({ trigger: '#end' });

// Every control saves at once; a quiet "Saved" in the top bar confirms it.
let savedT = 0;
const saved = () => { const s = $('#saved'); s.classList.add('on'); clearTimeout(savedT); savedT = setTimeout(() => s.classList.remove('on'), 1400); };
const LOST = 'Couldn’t save this setting.', put = o => keep(LOST, () => chrome.storage.local.set(o)).then(ok => ok && saved());
const fill = r => r.style.setProperty('--p', (r.value - r.min) / (r.max - r.min) * 100 + '%'); // ui.js only follows input events

/* ---------- contents: the section in view is marked ---------- */
const links = $$('.toc a'), seen = new Map();
const spy = new IntersectionObserver(es => {
  for (const e of es) seen.set(e.target.id, e.isIntersecting);
  const cur = links.find(a => seen.get(a.hash.slice(1)));
  if (cur) links.forEach(a => a.setAttribute('aria-current', a === cur));
}, { rootMargin: '-80px 0px -55% 0px' });
$$('main>section').forEach(s => spy.observe(s));

/* ---------- appearance ---------- */
const choose = async patch => { if (await keep('Couldn’t save appearance.', async () => { await setUI(patch); paintUI(await getUI()); saved(); })) return; paintUI(await getUI()); };
$('#accents').append(...ACCENTS.map(a => h('button', { type: 'button', style: `--ah:${a.h};--ac:${a.c}`, dataset: { h: a.h }, 'aria-label': a.name, onclick: () => choose({ accent: a.h }) },
  h('i'), h('span', {}, a.name))));
$$('#theme button').forEach(b => b.onclick = () => choose({ theme: b.dataset.v }));
$('#compact').onchange = e => choose({compact:e.target.checked});
const paintUI = u => { $('#compact').checked = !!u.compact; press('#theme button', b => b.dataset.v === u.theme); press('#accents button', b => +b.dataset.h === u.accent); };
addEventListener('attn-ui', e => paintUI(e.detail));
getUI().then(paintUI);

/* ---------- capture ---------- */
$('#fmt').onchange = () => put({ shotFmt: $('#fmt').value });
$$('#delay button').forEach(b => b.onclick = () => { press('#delay button', x => x === b); put({ delay: +b.dataset.d }); });

/* ---------- capture style (its renderer loads after first paint) ---------- */
async function captureStyle() {
  const [{ LOOK }, { WALL }, { CAP_DEFAULT, loadCapStyle, saveCapStyle, isOriginal }] = await Promise.all([import('./look.js'), import('./wallpapers.js'), import('./capstyle.js')]);
  const BGS = [
    { id: 'none', name: 'None', bg: { type: 'none' } }, { id: 'white', name: 'White', bg: { type: 'solid', color: '#ffffff' } },
    { id: 'paper', name: 'Paper', bg: { type: 'solid', color: '#f4f1ea' } }, { id: 'graphite', name: 'Graphite', bg: { type: 'solid', color: '#17191e' } },
    { id: 'glacier', name: 'Glacier', bg: { type: 'gradient', c1: '#bfe3ff', c2: '#4a76f0', angle: 135 } },
    { id: 'aurora', name: 'Aurora', bg: { type: 'wall', wall: 'aurora' } }, { id: 'peach', name: 'Peach', bg: { type: 'wall', wall: 'peach' } },
  ];
  const sameBg = (a, b) => a.type === b.type && (a.type === 'solid' ? a.color === b.color : a.type === 'gradient' ? a.c1 === b.c1 && a.c2 === b.c2 : a.type === 'wall' ? a.wall === b.wall : true);
  function swatch(b) {
    const c = h('canvas', { width: 64, height: 40 }), g = c.getContext('2d');
    if (b.type === 'solid') { g.fillStyle = b.color; g.fillRect(0, 0, 64, 40); }
    else if (b.type === 'gradient') { const l = g.createLinearGradient(0, 0, 64, 40); l.addColorStop(0, b.c1); l.addColorStop(1, b.c2); g.fillStyle = l; g.fillRect(0, 0, 64, 40); }
    else if (b.type === 'wall') g.drawImage(WALL.render(b.wall, 64, 40), 0, 0);
    return c;
  }
  $('#capBg').append(...BGS.map(b => h('button', { type: 'button', dataset: { bg: b.id, tip: b.name }, 'aria-label': b.name, onclick: () => setCS({ bg: b.bg }) }, swatch(b.bg))));

  // The preview shows the newest screenshot's top (or a drawn page when there is none) the way a capture of a 1280 × 800 window comes out.
  const sample = new OffscreenCanvas(1280, 800);
  async function makeSample() {
    const g = sample.getContext('2d'), [latest] = await DB.recent(1), f = latest && await DB.get(latest.id);
    if (f) { const b = await createImageBitmap(f.src); g.drawImage(b, 0, 0, 1280, b.height * 1280 / b.width); b.close(); return; }
    g.fillStyle = '#f7f8fa'; g.fillRect(0, 0, 1280, 800); g.fillStyle = '#fff'; g.fillRect(0, 0, 1280, 64); g.fillStyle = '#eef0f3'; g.fillRect(0, 64, 240, 736);
    g.fillStyle = '#1b1d22'; g.fillRect(32, 22, 120, 20); g.fillStyle = '#4a76f0'; g.fillRect(1120, 18, 128, 28);
    for (let i = 0; i < 6; i++) { g.fillStyle = i ? '#c9cdd4' : '#1b1d22'; g.fillRect(32, 104 + i * 40, i ? 140 : 110, 12); }
    g.fillStyle = '#1b1d22'; g.fillRect(288, 104, 360, 28);
    for (let i = 0; i < 3; i++) { g.fillStyle = '#fff'; g.fillRect(288 + i * 320, 168, 296, 150); g.fillStyle = '#d5d9df'; g.fillRect(312 + i * 320, 196, 120, 12); g.fillStyle = '#1b1d22'; g.fillRect(312 + i * 320, 230, 160, 28); }
    g.fillStyle = '#fff'; g.fillRect(288, 342, 936, 420); g.strokeStyle = '#4a76f0'; g.lineWidth = 4; g.beginPath(); g.moveTo(320, 700);
    for (let x = 0; x <= 24; x++) g.lineTo(320 + x * 36, 700 - x * 11 - Math.sin(x) * 30);
    g.stroke();
  }
  let cs = CAP_DEFAULT, lastOn = CAP_DEFAULT;
  function drawPreview() {
    const cv = $('#capPreview'), d = devicePixelRatio, W = Math.round(cv.clientWidth * d), H = Math.round(cv.clientHeight * d), out = new OffscreenCanvas(1, 1);
    if (!W || !H) return;
    LOOK.render({ settings: cs, dpr: 1, annotations: [] }, out, sample, null, { fit: { w: W - 64 * d, h: H - 64 * d } });
    cv.width = W; cv.height = H; cv.getContext('2d').drawImage(out, Math.round((W - out.width) / 2), Math.round((H - out.height) / 2));
  }
  function paintCS() {
    const pad = Math.max(...cs.pad), padded = pad > 0, show = (id, v, text) => { const r = $(id); r.value = v; fill(r); r.nextElementSibling.textContent = text; };
    $('#capOriginal').checked = isOriginal(cs);
    show('#capRadius', cs.radius, cs.radius ? `${cs.radius} px` : 'Square');
    show('#capPad', pad, padded ? `${pad} px` : 'None');
    show('#capShadow', padded ? cs.shadow : 0, !padded ? 'Needs padding' : cs.shadow && cs.shadowKind !== 'none' ? `${cs.shadow}` : 'Off');
    $('#capShadow').disabled = !padded; $('#capShadowRow').classList.toggle('off', !padded);
    $('#capBgRow').hidden = !padded;
    press('#capBg button', b => sameBg(cs.bg, BGS.find(x => x.id === b.dataset.bg).bg));
    drawPreview();
  }
  function setCS(patch) {
    cs = LOOK.norm({ ...cs, ...patch });
    if (!isOriginal(cs)) lastOn = cs;
    saveCapStyle(cs).then(saved); paintCS();
  }
  $('#capOriginal').onchange = e => setCS(e.target.checked ? LOOK.preset('plain') : lastOn);
  $('#capRadius').oninput = e => setCS({ radius: +e.target.value });
  $('#capPad').oninput = e => { const v = +e.target.value; setCS({ pad: [v, v, v, v] }); };
  $('#capShadow').oninput = e => { const v = +e.target.value; setCS({ shadow: v, shadowKind: v && cs.shadowKind === 'none' ? 'soft' : cs.shadowKind }); };
  // Studio's "Use as my capture style" may change it while this page is open
  chrome.storage.onChanged.addListener((c, a) => {
    if (a === 'local' && c.capStyle) loadCapStyle().then(s => { if (JSON.stringify(s) !== JSON.stringify(cs)) { cs = s; if (!isOriginal(s)) lastOn = s; paintCS(); } });
  });
  new ResizeObserver(drawPreview).observe($('#capPreview'));
  cs = await loadCapStyle(); if (!isOriginal(cs)) lastOn = cs;
  paintCS();
  const { kitPicker } = await import('./kits.js');
  $('.cs-prev').after(kitPicker({ get: () => cs, apply: next => setCS(next) }));
  await makeSample(); drawPreview();
}

/* ---------- shortcuts ---------- */
async function paintKeys() {
  const all = (await chrome.commands.getAll().catch(() => [])).filter(c => c.name !== '_execute_action'), M = chrome.runtime.getManifest().commands || {};
  const taken = all.filter(c => !c.shortcut && M[c.name]?.suggested_key);
  $('#keys').replaceChildren(...all.map(c => h('div', { class: 'row' }, h('span', { class: 'grow' }, c.description),
    c.shortcut ? h('span', { class: 'keys' }, keys(c.shortcut.split('+')))
      : taken.includes(c) ? h('span', { class: 'badge warn' }, 'Taken by another extension') : h('span', { class: 'muted' }, 'Not set'))));
  $('#keysNote').textContent = taken.length ? `${taken.length} shortcut${taken.length > 1 ? 's' : ''} couldn’t be assigned.` : 'Give any of them the keys you like.';
}
$('#keyset').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });

/* ---------- on-device AI and captions ---------- */
const STATES = { available: ['Ready', 'ok'], downloadable: ['Not downloaded', ''], downloading: ['Downloading', 'acc'], unavailable: ['Not available', ''] };
function paintState(p, s, note) {
  const [text, tone] = STATES[s] || STATES.unavailable;
  Object.assign($(`#${p}State`), { textContent: text, className: 'badge ' + tone });
  $(`#${p}Note`).textContent = note[s] || note.unavailable;
  $(`#${p}Get`).hidden = s !== 'downloadable';
}
const AI_NOTE = { available: 'On this computer and ready.', downloadable: 'Chrome downloads it once, then it works offline.', downloading: 'Chrome is downloading it.',
  unavailable: 'This computer or Chrome version doesn’t support it.' };
const SR_NOTE = { available: 'On this computer and ready.', downloadable: 'Install the language pack for your language once.', downloading: 'Chrome is installing it.',
  unavailable: 'Not supported here, so recordings have no live captions.' };
const paintAI = async () => { const s = await aiState(); paintState('ai', s, AI_NOTE); $('#aiOn').disabled = s === 'unavailable'; };
const paintSR = async () => { const s = await speechState(); paintState('sr', s, SR_NOTE); $('#capsOn').disabled = s === 'unavailable'; };
$('#aiGet').onclick = async () => {
  $('#aiProg').hidden = false; paintState('ai', 'downloading', AI_NOTE);
  try { await aiDownload(p => { $('#aiBar').value = p; }); toast('On-device AI is ready', { tone: 'ok' }); }
  catch { toast('The model couldn’t be downloaded', { tone: 'err' }); }
  $('#aiProg').hidden = true; paintAI();
};
$('#srGet').onclick = async () => {
  paintState('sr', 'downloading', SR_NOTE);
  const ok = await installSpeech().catch(() => false);
  toast(ok ? 'Speech recognition is ready' : 'Speech recognition couldn’t be installed', { tone: ok ? 'ok' : 'err' });
  paintSR();
};
$('#aiOn').onchange = e => put({ ai: e.target.checked });
$('#capsOn').onchange = e => put({ captions: e.target.checked });

/* ---------- saving and storage ---------- */
const example = () => { $('#patx').textContent = makeName($('#pat').value, { url: 'https://www.example.com/page', title: 'Example page', kind: 'Screenshot' }) + '.png'; };
const putSave = () => put({ save: { pattern: $('#pat').value.trim(), folder: $('#fold').value.trim(), ask: $('#ask').checked } });
$('#pat').oninput = () => { example(); putSave(); };
$('#fold').onchange = $('#ask').onchange = putSave;
const putStore = () => put({ store: { imgKeep: $('#ik').value, recKeep: $('#rk').value } }).then(() => chrome.runtime.sendMessage({ type: 'purge' }));
$('#ik').onchange = $('#rk').onchange = putStore;
async function usage() {
  const e = await navigator.storage.estimate().catch(() => null);
  const gauge = $('#storageGauge'), warn = $('#storageWarning');
  gauge.hidden = !e?.quota;
  warn.hidden = true;
  if (!e) { $('#use').textContent = 'Storage estimate unavailable.'; return; }
  const mb = n => n < 1048576 ? '<1 MB' : n < 1073741824 ? (n/1048576).toFixed(1) + ' MB' : (n/1073741824).toFixed(1) + ' GB';
  $('#use').textContent = mb(e.usage) + (e.quota ? ' used of an estimated ' + mb(e.quota) : ' used');
  if (!e.quota) return;
  gauge.value = Math.min(1, e.usage / e.quota);
  if (gauge.value >= .85 || e.quota - e.usage < 256 * 1048576) {
    warn.textContent = 'Storage is running low. Back up projects and remove unused captures before recording.';
    warn.hidden = false;
  }
}
$('#clr').onclick = async () => {
  const yes = await dialog({ title: 'Clear everything?', text: 'This permanently deletes all projects, screenshots and recordings in Attention, including pinned items and project assets. Back up your projects first.',
    actions: [{ label: 'Cancel', value: false }, { label: 'Clear everything', value: true, danger: true }] });
  if (!yes) return;
  await RecStore.clearAll();
  const edits = Object.keys(await chrome.storage.local.get(null)).filter(k => k.startsWith('edit_'));
  if (edits.length) await chrome.storage.local.remove(edits);
  toast('Everything was cleared', { tone: 'ok' }); usage();
};

/* ---------- privacy: the permission log ---------- */
const when = t => { const d = new Date(t), today = d.toDateString() === new Date().toDateString();
  return (today ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ') + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
async function paintLedger() {
  const { ledger = [], ledgerOff } = await chrome.storage.local.get(['ledger', 'ledgerOff']);
  $('#ledgerOn').checked = !ledgerOff;
  $('#ledgerN').textContent = ledger.length ? `${ledger.length} entr${ledger.length > 1 ? 'ies' : 'y'}` : '';
  $('#ledger').replaceChildren(...(ledger.length ? ledger.slice(0, 100).map(e => h('tr', {}, h('td', { class: 'tnum' }, when(e.at)), h('td', {}, h('b', {}, e.what), h('small', {}, e.why)), h('td', { class: 'host' }, e.host || '')))
    : [h('tr', {}, h('td', { class: 'none', colSpan: 3 }, 'Nothing yet. Entries appear here when Attention uses one of these powers.'))]));
}
$('#ledgerOn').onchange = e => put({ ledgerOff: !e.target.checked });
$('#ledgerClr').onclick = () => put({ ledger: [] });
chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && (c.ledger || c.ledgerOff)) paintLedger(); });

/* ---------- load ---------- */
(async () => {
  const L = await chrome.storage.local.get(['store', 'save', 'shotFmt', 'delay', 'ai', 'captions']), store = L.store || {}, save = L.save || {};
  $('#fmt').value = ['png', 'jpeg', 'webp'].includes(L.shotFmt) ? L.shotFmt : 'png';
  press('#delay button', b => +b.dataset.d === (L.delay || 0));
  $('#pat').value = save.pattern || ''; $('#fold').value = save.folder || ''; $('#ask').checked = !!save.ask; example();
  $('#ik').value = store.imgKeep || 'day'; $('#rk').value = store.recKeep || 'day';
  $('#aiOn').checked = L.ai !== false; $('#capsOn').checked = L.captions !== false;
  paintLedger(); paintKeys(); usage(); paintAI(); paintSR(); captureStyle();
})();
