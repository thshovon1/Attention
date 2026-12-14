import { $, $$, h, icon, keys, transition, clock } from './ui.js';
import { initPalette, openPalette } from './palette.js';
import { DB, REC } from './db.js';

// Remembered between openings: the tab (Capture or Record) and the recording choices (`ui`, also read by the recording shortcut).
const st = { tab: 'shot', source: 'tab', audio: true, mic: false, cam: false };
let delay = 0, privacy = false, live = null, area = false;
const persist = () => chrome.storage.local.set({ ui: st });
const press = (sel, on) => $$(sel).forEach(b => b.setAttribute('aria-pressed', on(b)));
const open = url => { chrome.tabs.create({ url: chrome.runtime.getURL(url) }); close(); };
const studio = id => { chrome.runtime.sendMessage({ type: 'open', id }); close(); };
const capture = mode => { chrome.runtime.sendMessage({ type: 'capture', mode }); close(); };

function paint() {
  press('#mode button', b => b.dataset.tab === st.tab);
  $('#shot').hidden = st.tab !== 'shot'; $('#rec').hidden = st.tab !== 'rec';
  press('#delay button', b => +b.dataset.d === delay);
  press('#source button', b => b.dataset.s === st.source);
  for (const k of ['audio', 'mic', 'cam']) $('#' + k).checked = st[k];
  $$('.priv').forEach(x => { x.checked = privacy; });
}
const setPrivacy = on => { privacy = on; chrome.storage.local.set({ privacy }); paint(); };
const setDelay = d => { delay = d; chrome.storage.local.set({ delay }); paint(); };

$$('#mode button').forEach(b => b.onclick = () => { if (st.tab === b.dataset.tab) return; st.tab = b.dataset.tab; transition(paint); persist(); });
$$('[data-m]').forEach(b => b.onclick = () => capture(b.dataset.m));
$$('#delay button').forEach(b => b.onclick = () => setDelay(+b.dataset.d));
$$('.priv').forEach(x => x.onchange = e => setPrivacy(e.target.checked));
$$('#source button').forEach(b => b.onclick = () => { st.source = b.dataset.s; paint(); persist(); });
for (const k of ['audio', 'mic', 'cam']) $('#' + k).onchange = e => { st[k] = e.target.checked; persist(); };
$('#lib').onclick = () => open('library.html');
$('#find').onclick = () => openPalette();
$('#set').onclick = () => open('options.html');
for (const a of [$('#all'), $('#help')]) a.onclick = e => { e.preventDefault(); open(a.getAttribute('href')); };
// 1, 2 and 3 take the three main captures without moving the pointer
addEventListener('keydown', e => {
  const i = '123'.indexOf(e.key);
  if (i < 0 || e.ctrlKey || e.metaKey || e.altKey || st.tab !== 'shot' || e.target.closest?.('input,[contenteditable],.cmdk')) return;
  e.preventDefault(); capture(['visible', 'full', 'region'][i]);
});

/* ---------- the keys Chrome really assigned (another extension may hold one) ---------- */
chrome.commands.getAll().then(cs => $$('.keys[data-c]').forEach(k => {
  const s = cs.find(c => c.name === k.dataset.c)?.shortcut;
  k.replaceChildren(...(s ? keys(s.split('+')) : [h('small', {}, 'No shortcut')]));
})).catch(() => { });

/* ---------- what's new, after an update ---------- */
chrome.storage.local.get('whatsNew').then(({ whatsNew }) => { $('#new').hidden = !whatsNew; });
$('#newOpen').onclick = () => { chrome.storage.local.remove('whatsNew'); open('help.html#whats-new'); };
$('#newX').onclick = () => { chrome.storage.local.remove('whatsNew'); $('#new').hidden = true; };

/* ---------- the last screenshot could not be copied (the page blocked the clipboard or the card) ---------- */
chrome.storage.session.get('lastShot').then(({ lastShot: l }) => {
  if (!l || l.copied !== false || Date.now() - l.at > 10 * 60e3) return;
  $('#note').hidden = false; chrome.action.setBadgeText({ text: '' });
  $('#noteOpen').onclick = () => { chrome.storage.session.remove('lastShot'); studio(l.id); };
});

/* ---------- recording ---------- */
const granted = async n => { try { return (await navigator.permissions.query({ name: n })).state === 'granted'; } catch { return false; } };
async function launch(auto) {
  const err = $('#err'); err.textContent = '';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let sid = '';
  if (st.source !== 'screen') {
    if (!/^(https?|file):/.test(tab.url || '')) { err.textContent = 'This page can’t be recorded. Switch to a web page, or record the screen.'; return; }
    try { sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); } catch { }
  }
  const rs = (await chrome.storage.local.get('rs')).rs || {};
  await chrome.storage.local.set({ rs: { ...rs, sound: st.audio, mic: st.mic, cam: st.cam } });
  // One click: Tab and Area record in the background with the countdown on the page itself. The recorder page is only
  // needed for Screen, or to grant the microphone or camera the first time.
  if (auto && st.source !== 'screen' && (!st.mic || await granted('microphone')) && (!st.cam || await granted('camera'))) {
    chrome.runtime.sendMessage({ type: 'quick-rec', tabId: tab.id, sid, mode: st.source, sound: st.audio, mic: st.mic, cam: st.cam }); close(); return;
  }
  const base = chrome.runtime.getURL('recorder.html'), [ex] = await chrome.tabs.query({ url: base });
  if (ex && live) { await chrome.tabs.update(ex.id, { active: true }); await chrome.windows.update(ex.windowId, { focused: true }); close(); return; } // never close a recorder that is recording
  if (ex) await chrome.tabs.remove(ex.id);
  await chrome.tabs.create({ url: base + '#' + new URLSearchParams({ mode: st.source, tab: tab.id, auto: auto ? 1 : 0, sid }) });
  close();
}
$('#go').onclick = () => launch(true);
$('#setup').onclick = () => launch(false);

// While recording, a banner with the time, Pause and Stop sits above everything else.
const tick = () => { if (live) $('#ltm').textContent = clock(live.acc + (live.s === 'recording' ? (Date.now() - live.t0) / 1000 : 0)); };
function paintLive(r) {
  live = r && r.s !== 'starting' ? r : null;
  $('#live').hidden = !live; $('#go').disabled = !!live;
  if (!live) return;
  const paused = live.s === 'paused';
  $('#lst').textContent = paused ? 'Paused' : 'Recording'; $('#live').classList.toggle('paused', paused);
  $('#lpz').replaceChildren(icon(paused ? 'play' : 'pause', 'i sm'), paused ? 'Resume' : 'Pause');
  tick();
}
$('#lpz').onclick = () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'pause' });
$('#lstop').onclick = () => { chrome.runtime.sendMessage({ type: 'recctl', cmd: 'stop' }); close(); };
chrome.storage.onChanged.addListener((c, a) => { if (a === 'session' && c.recState) paintLive(c.recState.newValue); });
setInterval(tick, 500);

/* ---------- recent captures ---------- */
function thumbOf(x) {
  const pic = x.thumb || x.src;
  if (pic) return h('img', { alt: '', src: URL.createObjectURL(pic), decoding: 'async' });
  return h('video', { muted: true, preload: 'auto', src: URL.createObjectURL(x.blob) + '#t=0.5' }); // a recording the Library hasn't made a still for yet
}
async function recent() {
  const [shots, recs] = await Promise.all([DB.all(), REC.all()]);
  const items = [...shots, ...recs.map(r => ({ ...r, rec: true }))].sort((a, b) => b.created - a.created);
  $('#count').textContent = items.length ? `${items.length} capture${items.length > 1 ? 's' : ''}` : '';
  $('#recent').replaceChildren(...(items.length ? items.slice(0, 4).map(x => h('button', { class: 'fig', 'aria-label': x.name, onclick: () => x.rec ? open('editor.html#' + x.id) : studio(x.id) },
    h('span', { class: 'pic' }, thumbOf(x), x.rec && h('span', { class: 'dur tnum' }, icon('play'), clock(x.duration || 0))), h('span', { class: 'cap' }, x.name)))
    : [h('p', { class: 'none' }, 'Your screenshots and recordings will appear here.')]));
}

/* ---------- the palette's commands for this page ---------- */
initPalette({
  actions: async () => {
    const cs = await chrome.commands.getAll().catch(() => []), key = n => cs.find(c => c.name === n)?.shortcut || undefined;
    const cap = (m, title, ic, kw, hidden) => ({ id: 'cap-' + m, title, group: 'Capture', icon: ic, keys: key('capture-' + m), kw: 'screenshot capture ' + kw, hidden, run: () => capture(m) });
    const rec = (s, title, ic, kw) => ({ id: 'rec-' + s, title, group: 'Record', icon: ic, kw: 'record video ' + kw, hidden: !!live, run: () => { st.source = s; paint(); persist(); launch(true); } });
    return [
      cap('visible', 'Capture visible area', 'app-window', 'screen'),
      cap('full', 'Capture full page', 'unfold-vertical', 'whole long scrolling'),
      cap('region', 'Select an area', 'square-dashed', 'region crop part scroll'),
      cap('again', 'Capture the same area again', 'history', 'repeat last region', !area),
      cap('element', 'Capture one element', 'square-dashed-mouse-pointer', 'component part node pick isolate transparent'),
      cap('responsive', 'Capture on phone, tablet and desktop', 'monitor-smartphone', 'responsive mobile device sizes breakpoints'),
      cap('tabs', 'Capture all tabs in this window', 'square-stack', 'every'),
      rec('tab', 'Record this tab', 'app-window', 'with sound'), rec('screen', 'Record the screen or a window', 'monitor', 'desktop'), rec('area', 'Record part of this tab', 'square-dashed', 'area region'),
      { id: 'priv', title: privacy ? 'Stop hiding private info' : 'Hide private info', sub: 'Blur emails, card numbers, keys and passwords', group: 'Capture', icon: 'eye-off', kw: 'privacy blur redact',
        run: () => setPrivacy(!privacy) },
      ...[0, 3, 5, 10].map(d => ({ id: 'delay-' + d, title: d ? `Capture delay: ${d} seconds` : 'Capture delay: off', group: 'Capture', icon: 'timer', kw: 'timer wait countdown', hidden: delay === d, run: () => setDelay(d) })),
    ];
  },
});

/* ---------- start ---------- */
(async () => {
  const [L, { recState }, [tab]] = await Promise.all([chrome.storage.local.get(['ui', 'privacy', 'delay']), chrome.storage.session.get('recState'), chrome.tabs.query({ active: true, currentWindow: true })]);
  for (const k in st) if (L.ui?.[k] !== undefined) st[k] = L.ui[k];
  privacy = !!L.privacy; delay = L.delay || 0;
  paint(); paintLive(recState || null);
  // Same area again: the last area selected on this tab
  const a = tab && (await chrome.storage.session.get('areas')).areas?.[tab.id];
  if (a) { area = true; $('#again').hidden = false; $('#againSize').textContent = `${Math.round(a.w)} × ${Math.round(a.h)}`; }
  recent();
})();
