import { $, $$, h, icon, keys, transition, clock, press, menu, toast, keep } from './ui.js';
import {setUI} from './theme.js';
import { initPalette } from './palette.js';
import { recStatus } from './rec-status.js';

// The captures come after the buttons: their code and data are only fetched once the popup has been painted.
const store = () => import('./db.js'), painted = () => new Promise(r => requestAnimationFrame(() => setTimeout(r)));

// Remembered between openings: the tab (Capture or Record) and the recording choices (`ui`, also read by the recording shortcut).
const st = { tab: 'shot', source: 'tab', audio: true, mic: false, cam: false };
let delay = 0, privacy = false, live = null, area = false;
const set = o => keep('Couldn’t save this choice.', () => chrome.storage.local.set(o)), persist = () => set({ ui: st });
const open = url => { chrome.tabs.create({ url: chrome.runtime.getURL(url) }); close(); };
const studio = id => { chrome.runtime.sendMessage({ type: 'open', id }); close(); };
const capture = mode => { chrome.runtime.sendMessage({ type: 'capture', mode }); close(); };

function paint() {
  press('#mode button', b => b.dataset.tab === st.tab);
  $('#shot').hidden = st.tab !== 'shot'; $('#rec').hidden = st.tab !== 'rec';
  press('#delay button', b => +b.dataset.d === delay);
  press('#source button', b => b.dataset.s === st.source);
  for (const k of ['audio', 'mic', 'cam']) $('#' + k).checked = st[k];
  const screen = st.source === 'screen';
  $('#shot .priv').checked = privacy;
  $('#rec .priv').disabled = screen;
  $('#rec .priv').checked = !screen && privacy;
  $('#maskHint').textContent = screen ? 'Unavailable for screen or window capture' : 'Covers detected details on the tab';
  $('#go small').textContent = screen ? 'Choose a screen' : '3-second countdown';
}
const setPrivacy = on => { privacy = on; set({ privacy }); paint(); };
const setDelay = d => { delay = d; set({ delay }); paint(); };

$$('#mode button').forEach(b => b.onclick = () => { if (st.tab === b.dataset.tab) return; st.tab = b.dataset.tab; closePeek(); transition(paint); persist(); if (st.tab === 'shot') recent(); });
$$('[data-m]').forEach(b => b.onclick = () => capture(b.dataset.m));
$$('#delay button').forEach(b => b.onclick = () => setDelay(+b.dataset.d));
$$('.priv').forEach(x => x.onchange = e => setPrivacy(e.target.checked));
$$('#source button').forEach(b => b.onclick = () => { st.source = b.dataset.s; paint(); persist(); });
for (const k of ['audio', 'mic', 'cam']) $('#' + k).onchange = e => { st[k] = e.target.checked; persist(); };
$('#projects').onclick = () => open('projects.html');
const density = $('#density');
function syncDensity() {
  const compact = document.documentElement.dataset.compact === 'true';
  density.setAttribute('aria-pressed', String(compact));
  density.dataset.tip = compact ? 'Use full-size popup' : 'Use compact popup';
}
syncDensity();
addEventListener('attn-ui', syncDensity);
density.onclick = async () => {
  density.disabled=true;
  try { await setUI({compact:document.documentElement.dataset.compact !== 'true'}); }
  catch { toast('Couldn’t save popup size.',{tone:'err'}); }
  finally { density.disabled=false; }
};
$('#lib').onclick = () => open('library.html');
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
  tickWhileLive(); if (!live) return;
  const paused = live.s === 'paused';
  $('#lst').textContent = paused ? 'Paused' : 'Recording'; $('#live').classList.toggle('paused', paused);
  $('#lpz').replaceChildren(icon(paused ? 'play' : 'pause', 'i sm'), paused ? 'Resume' : 'Pause');
  tick(); paintHow(live.health, live.live);
}
// Its storage, sound and frames, and the same mute and camera switches as in the recorder.
let how = null;
function paintHow(h, l = how?.l) {
  if (!live) return; how = { h, l }; const now = recStatus(h || {}, l || {}, live.s); $('#live').classList.toggle('warn', now.warn); $('#lhow').textContent = now.warn ? now.message : [now.storage.text, live.s === 'recording' && h?.fps != null && now.frames.text].filter(Boolean).join(' · ');
  for (const [id, has, on, a, b, off] of [['lmic', l?.hasMic && l.micLost == null, l?.mic, 'Mute microphone', 'Unmute microphone', 'mic'], ['lcam', l?.hasCam, l?.cam, 'Hide camera', 'Show camera', 'video']]) { const e = $('#' + id); e.hidden = !has; if (!has) continue; const name = on ? a : b; if (e.ariaLabel === name) continue; e.ariaLabel = name; e.dataset.tip = name; e.classList.toggle('off', !on); e.replaceChildren(icon(on ? off : off + '-off', 'i sm')); }
}
$('#lmic').onclick = () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'mic' }); $('#lcam').onclick = () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'cam' });
chrome.runtime.onMessage?.addListener(m => { if (m.type === 'rec-tick') paintHow(m.health); });
$('#lpz').onclick = () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'pause' });
$('#lstop').onclick = () => { chrome.runtime.sendMessage({ type: 'recctl', cmd: 'stop' }); close(); };
chrome.storage.onChanged.addListener((c, a) => { if (a === 'session' && c.recState) paintLive(c.recState.newValue); });
// A live connection exists only while the recording popup is visible. The
// recorder sends amplitude alone. Loss of the audio feed never blocks Stop.
const wave=$('#wave'), reduced=matchMedia('(prefers-reduced-motion: reduce)');
const bars=Array.from({length:9},()=>h('i',{'aria-hidden':'true'}));
const levels=new Float32Array(bars.length);
wave.append(...bars);
let ticker, meter;
function closeMeter() {
  const old=meter; meter=null;
  wave.hidden=true; levels.fill(0);
  try { old?.disconnect(); } catch {}
}
function connectMeter() {
  if (!live || live.s!=='recording' || document.hidden || reduced.matches) { closeMeter(); return; }
  if (meter) return;
  try {
    const port = meter = chrome.runtime.connect({name:'popup-meter'});
    port.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError;
      if(meter===port) closeMeter();
    });
    port.onMessage.addListener(msg=>{
      if(meter!==port || !Number.isFinite(msg?.level)) return;
      const value=Math.max(0,Math.min(1,msg.level));
      levels.copyWithin(0,1); levels[levels.length-1]=value;
      wave.hidden=false;
      wave.setAttribute('aria-valuenow',String(Math.round(value*100)));
      bars.forEach((bar,i)=>bar.style.height=Math.round(2+16*levels[i])+'px');
    });
  } catch { closeMeter(); }
}
reduced.addEventListener('change',connectMeter);
addEventListener('pagehide',closeMeter);
function tickWhileLive() {
  clearInterval(ticker); connectMeter();
  if (live?.s === 'recording' && !document.hidden) ticker = setInterval(tick, 500);
}
document.addEventListener('visibilitychange', tickWhileLive);

/* ---------- recent captures ---------- */
// Only thumbnail summaries enter the popup. Never start a video decoder just to show the four most recent items.
const peek = $('#peek');
let peekTimer, peekOwner = null;
function closePeek() {
  clearTimeout(peekTimer); peekOwner = null; peek.hidden = true; peek.replaceChildren();
}
function schedulePeek(b, x, url) {
  closePeek();
  if (!url) return;
  peekOwner = b;
  peekTimer = setTimeout(() => {
    if (peekOwner !== b || st.tab !== 'shot' || document.querySelector('dialog[open]')) return;
    const detail = [x.w && x.h && x.w + ' × ' + x.h, x.rec && clock(x.duration || 0)].filter(Boolean).join(' · ');
    peek.replaceChildren(h('img', { src: url, alt: '' }), h('div', {}, h('b', {}, x.name), h('small', {}, detail)));
    peek.hidden = false;
    peek.style.bottom = Math.ceil(document.body.getBoundingClientRect().bottom - b.getBoundingClientRect().top + 8) + 'px';
  }, 340);
}
addEventListener('keydown', closePeek, true);
addEventListener('blur', closePeek);
function recentTile(x) {
  const url = x.thumb && URL.createObjectURL(x.thumb);
  const tile = h('button', { class: 'fig', 'aria-label': x.name, onclick: () => x.rec ? open('editor.html#' + x.id) : studio(x.id) },
    h('span', { class: 'pic' }, url ? h('img', { src:url, alt:'', decoding:'async' }) : icon(x.rec ? 'film' : 'image'),
      x.rec && h('span', { class: 'dur tnum' }, icon('play'), clock(x.duration || 0))), h('span', { class:'cap' }, x.name));
  tile.onpointerenter = tile.onfocus = () => schedulePeek(tile, x, url);
  tile.onpointerleave = tile.onblur = closePeek;
  const more = h('button',{class:'item-menu', type:'button', 'aria-label':'Actions for ' + x.name, 'aria-haspopup':'menu'}, icon('ellipsis','i sm'));
  function actions(anchor) {
    closePeek();
    const items=[{label:x.rec?'Edit recording':'Open in Studio',icon:x.rec?'film':'pencil',run:()=>tile.click()}];
    if(!x.rec) items.push({label:'Copy image',icon:'copy',run:()=>saveRecent(x,true)});
    items.push({label:x.rec?(x.camSize?'Save screen track only':'Save original video'):'Save PNG',icon:'download',run:()=>saveRecent(x,false)});
    menu(anchor,items,{up:true,end:anchor.getBoundingClientRect().right>200});
  }
  more.onclick=()=>actions(more);
  tile.oncontextmenu=e=>{e.preventDefault(); actions(tile);};
  return h('div',{class:'recent-item'},tile,more);
}
// Defer image decoding and the screenshot renderer until the action is invoked.
// If a crop or a mask fails to render, never fall back to the source image.
async function saveRecent(x, copy) {
  try {
    if (copy) {
      const png=Promise.all([store().then(({DB})=>DB.get(x.id)),import('./look.js')]).then(([f,{LOOK}])=>LOOK.finished(f,'image/png'));
      await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
      toast('Copied to clipboard',{tone:'ok'});
    } else {
      const {DB,REC}=await store(), f=await (x.rec ? REC : DB).get(x.id);
      if(!f) throw Error('Capture unavailable');
      const blob=x.rec?(f.micBlob?await (await import('./rec-audio.js')).wholeRecording(f):f.blob):await (await import('./look.js')).LOOK.finished(f,'image/png');
      const ext=x.rec ? (blob.type.includes('mp4') ? '.mp4' : '.webm') : '.png';
      await (await import('./save.js')).saveBlob(blob,(f.name || 'Attention')+ext);
    }
  } catch {toast('Couldn’t '+(copy?'copy':'save')+' this capture. Open it in the editor and try again.',{tone:'err'});}
}
let recentReady = false;
async function recent() {
  if(recentReady) return;
  recentReady=true;
  try {
    await painted(); const { DB, REC } = await store(), [shots, recs, n, m] = await Promise.all([DB.recent(4), REC.recent(4), DB.count(), REC.count()]);
    const items = [...shots, ...recs.map(r => ({...r, rec:true}))].sort((a,b) => b.created-a.created).slice(0,4);
    $('#count').textContent = n + m ? (n + m) + (n + m === 1 ? ' capture' : ' captures') : '';
    $('#recent').replaceChildren(...(items.length ? items.map(recentTile) :
      [h('p', { class:'none' }, 'Your first capture will appear here.')]));
  } catch {
    recentReady = false;
    $('#recent').replaceChildren(h('p', { class:'none' }, 'Open the Library to view your captures.'));
  }
}

/* ---------- the palette's commands for this page ---------- */
initPalette({
  trigger: '#lib', small: true,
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
      { id: 'priv', title: privacy ? 'Stop hiding private info' : 'Hide private info', sub: 'Blur emails, card numbers, keys and passwords', group: 'Options', icon: 'eye-off', kw: 'privacy blur redact',
        run: () => setPrivacy(!privacy) },
      ...[0, 3, 5, 10].map(d => ({ id: 'delay-' + d, title: d ? `Capture delay: ${d} seconds` : 'Capture delay: off', group: 'Options', icon: 'timer', kw: 'timer wait countdown', hidden: delay === d, run: () => setDelay(d) })),
    ];
  },
});

/* ---------- start ---------- */
(async () => {
  const [L, { recState }, [tab]] = await Promise.all([chrome.storage.local.get(['ui', 'privacy', 'delay']), chrome.storage.session.get('recState'), chrome.tabs.query({ active: true, currentWindow: true })]);
  for (const k in st) if (L.ui?.[k] !== undefined) st[k] = L.ui[k];
  privacy = !!L.privacy; delay = L.delay || 0;
  paint(); paintLive(recState || null);
  if(st.tab==='shot') recent();
  // Show immediately useful actions on this tab. Keep screen recording available on Chrome pages.
  if (tab && !/^(https?|file):/.test(tab.url || '') && !tab.url?.startsWith(chrome.runtime.getURL(''))) {
    for (const name of ['element', 'responsive']) {
      const b = document.querySelector('[data-m="' + name + '"]');
      b.disabled = true; b.dataset.tip = 'Switch to a web page to use this';
    }
    if (st.source !== 'screen') { st.source = 'screen'; paint(); }
  }
  // Same area again: the last area selected on this tab
  const a = tab && (await chrome.storage.session.get('areas')).areas?.[tab.id];
  if (a) { area = true; $('#again').hidden = false; $('#againSize').textContent = `${Math.round(a.w)} × ${Math.round(a.h)}`; }
})();
