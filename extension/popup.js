import './theme.js';
import { initPalette } from './palette.js';
import { transition } from './motion.js';
import { DB, REC } from './db.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const st = { tab: 'shot', delay: 0, source: 'tab', audio: true, mic: false, cam: false, privacy: false };
const persist = () => chrome.storage.local.set({ ui: st, delay: st.delay });
function paint() {
  $('#tabs').classList.toggle('rec', st.tab === 'rec');
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
  $('#shot').hidden = st.tab !== 'shot'; $('#rec').hidden = st.tab !== 'rec';
  $$('#delay button').forEach(b => b.classList.toggle('on', +b.dataset.d === st.delay));
  $$('#source button').forEach(b => b.classList.toggle('on', b.dataset.s === st.source));
  ['audio', 'mic', 'cam'].forEach(k => $('#' + k).checked = st[k]);
  $$('.priv').forEach(x => x.checked = st.privacy);
}
const open = url => { chrome.tabs.create({ url: chrome.runtime.getURL(url) }); window.close(); };
const studio = id => { chrome.runtime.sendMessage({ type: 'open', id }); window.close(); };
$$('#tabs button').forEach(b => b.onclick = () => { st.tab = b.dataset.tab; transition(paint); persist(); });
$$('#delay button').forEach(b => b.onclick = () => { st.delay = +b.dataset.d; paint(); persist(); });
$$('#source button').forEach(b => b.onclick = () => { st.source = b.dataset.s; paint(); persist(); });
['audio', 'mic', 'cam'].forEach(k => $('#' + k).onchange = e => { st[k] = e.target.checked; persist(); });
$$('.priv').forEach(x => x.onchange = e => { st.privacy = e.target.checked; chrome.storage.local.set({ privacy: st.privacy }); paint(); });
$$('[data-m]').forEach(b => b.onclick = () => { chrome.runtime.sendMessage({ type: 'capture', mode: b.dataset.m }); window.close(); });
$('#studio').onclick = () => studio('');
$('[data-l=photos]').onclick = () => studio('');
$('[data-l=pinned]').onclick = () => studio('pinned');
document.querySelectorAll('footer a').forEach(a => a.addEventListener('click', e => e.preventDefault()));
$('#imp').onclick = () => studio('import');
$('#set').onclick = () => open('options.html');
$('#help').onclick = () => open('help.html');
$('#keysl').onclick = () => { chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); window.close(); };
$('#ver').textContent = chrome.runtime.getManifest().version;
// If the last screenshot was taken on a page that couldn't show the card or copy it, say so honestly and offer the editor.
chrome.storage.session.get('lastShot').then(({ lastShot: l }) => {
  if (!l || l.copied !== false || Date.now() - l.at > 10 * 60e3) return;
  $('#note').hidden = false; $('#noteopen').onclick = () => { chrome.storage.session.remove('lastShot'); studio(l.id); };
  chrome.action.setBadgeText({ text: '' });
});
// Show the keys Chrome really assigned (another extension may have taken one).
chrome.commands.getAll().then(cs => $$('kbd[data-c]').forEach(k => { const c = cs.find(x => x.name === k.dataset.c); k.textContent = c && c.shortcut ? c.shortcut : (k.dataset.c === 'capture-element' ? 'Pick one' : k.dataset.c === 'capture-responsive' ? '3 sizes' : 'No shortcut'); })).catch(() => { });
$('[data-l=rec]').onclick = () => open('recordings.html');
const granted = async n => { try { return (await navigator.permissions.query({ name: n })).state === 'granted'; } catch { return false; } };
async function launch(auto) {
  const err = $('#err'); err.textContent = '';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let sid = '';
  if (st.source !== 'screen') {
    if (!/^(https?|file):/.test(tab.url || '')) { err.textContent = 'This page can’t be recorded. Switch to a normal tab, or use Screen.'; return; }
    try { sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); } catch { }
  }
  const rs = (await chrome.storage.local.get('rs')).rs || {};
  await chrome.storage.local.set({ rs: { ...rs, sound: st.audio, mic: st.mic, cam: st.cam } });
  // One click: Tab and Area record in the background with the countdown on the page itself. The recorder page is only
  // needed for Screen, or to grant the microphone or camera the first time.
  if (auto && st.source !== 'screen' && (!st.mic || await granted('microphone')) && (!st.cam || await granted('camera'))) {
    chrome.runtime.sendMessage({ type: 'quick-rec', tabId: tab.id, sid, mode: st.source, sound: st.audio, mic: st.mic, cam: st.cam }); window.close(); return;
  }
  const base = chrome.runtime.getURL('recorder.html'), [ex] = await chrome.tabs.query({ url: base });
  if (ex && live) { await chrome.tabs.update(ex.id, { active: true }); await chrome.windows.update(ex.windowId, { focused: true }); window.close(); return; } // never close a recorder that is recording
  if (ex) await chrome.tabs.remove(ex.id);
  await chrome.tabs.create({ url: base + '#' + new URLSearchParams({ mode: st.source, tab: tab.id, auto: auto ? 1 : 0, sid }) });
  window.close();
}
$('#go').onclick = () => launch(true); $('#setup').onclick = () => launch(false);
const lt = () => { const r = live; if (!r) return; const s = r.acc + (r.s === 'recording' ? (Date.now() - r.t0) / 1000 : 0); $('#ltm').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
let live = null;
function paintLive(r) { if (r && r.s === 'starting') r = null; live = r; $('#live').hidden = !r; $('#go').disabled = !!r; if (r) { $('#lpz').textContent = r.s === 'paused' ? 'Resume' : 'Pause'; $('#lst').textContent = r.s === 'paused' ? 'Paused' : 'Recording'; lt(); } }
$('#lpz').onclick = () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'pause' }); $('#lstop').onclick = () => { chrome.runtime.sendMessage({ type: 'recctl', cmd: 'stop' }); window.close(); };
chrome.storage.onChanged.addListener((c, a) => { if (a === 'session' && c.recState) paintLive(c.recState.newValue); }); setInterval(lt, 500);
chrome.storage.session.get('recState').then(r => paintLive(r.recState || null));
(async () => {
  const L = await chrome.storage.local.get(['ui', 'privacy']); Object.assign(st, L.ui || {}); st.privacy = !!L.privacy; paint();
  const frames = (await DB.all()).sort((a, b) => b.created - a.created);
  $('#n1').textContent = frames.length; $('#n3').textContent = frames.filter(f => f.pinned).length;
  $('#n2').textContent = await REC.count();
  $('#recent').replaceChildren(...frames.slice(0, 5).map(f => {
    const b = document.createElement('button'), i = document.createElement('img'); i.alt = ''; i.src = URL.createObjectURL(f.thumb || f.src); b.title = f.name; b.append(i);
    b.onclick = () => { chrome.runtime.sendMessage({ type: 'open', id: f.id }); window.close(); }; return b;
  }));
})();

/* ---------- command palette ---------- */
initPalette({
  trigger: '.id', triggerClass: 'icon-only',
  actions: async () => {
    const cs = await chrome.commands.getAll().catch(() => []), key = n => cs.find(c => c.name === n)?.shortcut || undefined;
    const cap = (m, title, ic, cmd, kw) => ({ id: 'cap-' + m, title, group: 'Capture', icon: ic, keys: cmd && key(cmd), kw: 'screenshot capture ' + kw,
      run: () => { chrome.runtime.sendMessage({ type: 'capture', mode: m }); window.close(); } });
    const rec = (s, title, ic, kw) => ({ id: 'rec-' + s, title, group: 'Record', icon: ic, kw: 'record video ' + kw, hidden: !!live, run: () => { st.source = s; paint(); persist(); launch(true); } });
    return [
      cap('visible', 'Capture visible area', 'monitor', 'capture-visible', 'screen'),
      cap('full', 'Capture full page', 'page', 'capture-full', 'whole long scrolling'),
      cap('region', 'Select an area and scroll', 'region', 'capture-region', 'region crop part'),
      cap('element', 'Capture one element', 'region', 'capture-element', 'component part node pick isolate transparent'),
      cap('responsive', 'Capture on phone, tablet and desktop', 'monitor', 'capture-responsive', 'responsive mobile device sizes breakpoints'),
      cap('tabs', 'Capture all tabs in this window', 'tabs', null, 'every'),
      rec('tab', 'Record this tab', 'record', 'with sound'), rec('screen', 'Record the screen or a window', 'monitor', 'desktop'), rec('area', 'Record part of this tab', 'region', 'area region'),
      { id: 'priv', title: st.privacy ? 'Stop hiding private info' : 'Hide private info', sub: 'Blur emails, card numbers, keys and passwords', group: 'Capture', icon: 'shield', kw: 'privacy blur redact',
        run: () => { st.privacy = !st.privacy; chrome.storage.local.set({ privacy: st.privacy }); paint(); } },
      ...[0, 3, 5, 10].map(d => ({ id: 'delay-' + d, title: d ? `Capture delay: ${d} seconds` : 'Capture delay: off', group: 'Capture', icon: 'timer', kw: 'timer wait countdown', hidden: st.delay === d,
        run: () => { st.delay = d; paint(); persist(); } })),
    ];
  },
});
