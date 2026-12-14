import { currentScheme, toggleTheme } from './theme.js';
import { initPalette } from './palette.js';
import { RecStore, makeName } from './db.js';
import { Engine } from './engine.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const MAC = /Mac|iPhone|iPad/.test(navigator.platform), H = new URLSearchParams(location.hash.slice(1));
const { CORES, MEM, AUTOQ, QUAL } = Engine;
const SZ = { s: .18, m: .25, l: .34 }, COLORS = ['#ffffff', '#64748b', '#1e1e24', '#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ff4565', '#a855f7'], DOTS = [3, 5, 7, 10, 13];
const R = { mode: H.get('mode') || 'tab', tabId: +H.get('tab') || 0, sid: H.get('sid') || '', stream: null, label: '', area: null, tabInfo: null,
  micOn: false, camOn: false, sound: true, mic: null, cam: null, devs: { mic: '', cam: '' }, bubble: { x: .12, y: .8, size: 'm' }, self: false,
  quality: 'auto', fps: 0, speed: 'off', color: '#ff4565', pen: 1, privacy: false, state: 'idle', eng: null, cancel: false, W: 0, H: 0 };
const A = {}, frame = $('#frame'), pv = $('#pv'), cvid = $('#cvid'), bubble = $('#bubble');
const gUM = c => navigator.mediaDevices.getUserMedia(c);

/* ---------- settings, theme, hotkey chips ---------- */
async function loadSettings() {
  const s = (await chrome.storage.local.get('rs')).rs || {};
  for (const k of ['sound', 'devs', 'bubble', 'self', 'quality', 'fps', 'speed', 'color', 'pen']) if (s[k] !== undefined) R[k] = s[k];
  R.micWant = s.mic; R.camWant = s.cam;
  R.privacy = !!(await chrome.storage.local.get('privacy')).privacy;
}
const saveSettings = () => chrome.storage.local.set({ rs: { sound: R.sound, devs: R.devs, bubble: R.bubble, self: R.self, quality: R.quality, fps: R.fps, speed: R.speed, color: R.color, pen: R.pen, mic: R.micOn, cam: R.camOn } });
// The theme button flips the app-wide theme (Settings → Appearance); the label shows what a press switches to.
function applyTheme() {
  const t = currentScheme();
  $('#theme span').textContent = t === 'dark' ? 'Light' : 'Dark'; $('#theme use').setAttribute('href', t === 'dark' ? '#i-sun' : '#i-moon');
}
$('#theme').onclick = () => toggleTheme();
addEventListener('attn-ui', applyTheme);
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);
$$('.keys').forEach(k => { k.innerHTML = `<kbd>${MAC ? '⌥' : 'Alt'}</kbd><kbd>${MAC ? '⇧' : 'Shift'}</kbd><kbd>${k.dataset.k}</kbd>`; });
let tt; function toast(m, ms = 3200) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), ms); }

/* ---------- ui paint ---------- */
function paintModes() {
  const btns = $$('#modes button'); btns.forEach(b => b.classList.toggle('on', b.dataset.m === R.mode));
  const on = btns.find(b => b.dataset.m === R.mode), i = $('#modes i'); i.style.width = on.offsetWidth + 'px'; i.style.transform = `translateX(${on.offsetLeft}px)`;
  $('#selfW').classList.toggle('dis', R.mode !== 'screen');
}
function paintToggles() {
  $('#micS').classList.toggle('on', R.micOn); $('#micB use').setAttribute('href', R.micOn ? '#i-mic' : '#i-micoff');
  $('#camS').classList.toggle('on', R.camOn); $('#camB use').setAttribute('href', R.camOn ? '#i-cam' : '#i-camoff');
  $('#sndB').classList.toggle('on', R.sound); $('#sndB use').setAttribute('href', R.sound ? '#i-spk' : '#i-spkoff'); $('#self').checked = R.self; $('#priv').checked = R.privacy;
  $$('#speed button').forEach(b => b.classList.toggle('on', b.dataset.v === R.speed)); $$('#quality button').forEach(b => b.classList.toggle('on', b.dataset.v === R.quality)); $$('#fps button').forEach(b => b.classList.toggle('on', +b.dataset.v === +R.fps));
  $$('#sws button').forEach(b => b.classList.toggle('on', b.dataset.c === R.color.toLowerCase())); $$('#dots button').forEach((b, i) => b.classList.toggle('on', i === R.pen));
}
function buildDraw() {
  $('#sws').replaceChildren(...COLORS.map(c => Object.assign(document.createElement('button'), { style: `background:${c}`, title: c, onclick: () => { R.color = c; $('#cc').value = c; paintToggles(); pushCfg(); saveSettings(); } })));
  $$('#sws button').forEach((b, i) => b.dataset.c = COLORS[i]);
  $('#dots').replaceChildren(...DOTS.map((d, i) => { const b = document.createElement('button'), s = document.createElement('i'); s.style.cssText = `width:${d}px;height:${d}px`; b.append(s); b.onclick = () => { R.pen = i; paintToggles(); pushCfg(); saveSettings(); }; return b; }));
  $('#cc').value = R.color; $('#cc').oninput = e => { R.color = e.target.value; paintToggles(); pushCfg(); };
  $('#cc').onchange = saveSettings;
}
$$('#speed button').forEach(b => b.onclick = () => { R.speed = b.dataset.v; paintToggles(); pushCfg(); saveSettings(); });
$$('#quality button').forEach(b => b.onclick = () => { R.quality = b.dataset.v; paintToggles(); saveSettings(); hw(); });
$$('#fps button').forEach(b => b.onclick = () => { R.fps = +b.dataset.v; paintToggles(); saveSettings(); hw(); });
$('#self').onchange = e => { R.self = e.target.checked; saveSettings(); };
$('#priv').onchange = e => { R.privacy = e.target.checked; chrome.storage.local.set({ privacy: R.privacy }); pushCfg(); };
const hw = () => $('#hw').textContent = `Tuned for this PC: ${CORES} cores${MEM ? ', ' + MEM + '+ GB' : ''}. Quality ${R.quality === 'auto' ? 'Auto → ' + AUTOQ : R.quality}, ${R.fps || QUAL[R.quality === 'auto' ? AUTOQ : R.quality].fps} fps${R.fps ? ' (your choice)' : ''}, hardware H.264 when available.`;
// Shows the keys Chrome actually has for Attention, since another extension or Chrome itself may have taken one.
async function keysInfo() {
  const cs = await chrome.commands.getAll().catch(() => []), k = n => (cs.find(c => c.name === n) || {}).shortcut || 'not set';
  const p = $('#keys'); p.replaceChildren(`Start or stop recording: ${k('stop-recording')} · Pause or resume: ${k('pause-recording')} · `, Object.assign(document.createElement('a'), { textContent: 'Change shortcuts', href: '#', onclick: e => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); } }));
}
function showEmpty(title, sub, action, fn) {
  frame.classList.remove('has'); $('#etitle').textContent = title; $('#esub').textContent = sub; $('#empty button')?.remove();
  if (action) { const b = Object.assign(document.createElement('button'), { className: 'chip', textContent: action, onclick: fn }); $('#empty').append(b); }
}
function paintSrc() {
  const sc = R.mode === 'screen', ti = R.tabInfo;
  $('#stitle').textContent = sc ? (R.label || 'Screen or window') : ti ? ti.title || ti.url : 'Nothing selected';
  let host = ''; if (!sc && ti && ti.url) try { host = new URL(ti.url).host; } catch { }
  $('#shost').textContent = host;
  const f = $('#fav'); if (!sc && ti && ti.fav) f.src = ti.fav; else f.removeAttribute('src');
  const w = R.W, h = R.H; $('#dims').textContent = w ? `${R.mode} / ${w}×${h}` : '';
}

/* ---------- audio graph (created only when needed) ---------- */
function actx() { if (!A.ac) { A.ac = new AudioContext(); A.dest = A.ac.createMediaStreamDestination(); } if (A.ac.state === 'suspended') A.ac.resume().catch(() => { }); return A.ac; }
async function audioReady() {
  if (!A.ac || A.ac.state === 'running') return true;
  if (!navigator.userActivation.isActive) {
    toast('Click anywhere on this page once to enable sound.', 12000);
    await new Promise(r => { const f = () => { removeEventListener('pointerdown', f, true); removeEventListener('keydown', f, true); r(); }; addEventListener('pointerdown', f, true); addEventListener('keydown', f, true); });
    toast('Sound enabled', 1200);
  }
  await A.ac.resume().catch(() => { }); return true;
}
function routeTab(stream) {
  try { A.tab && A.tab.disconnect(); } catch { } A.tab = null;
  const at = stream.getAudioTracks(); if (!at.length) return;
  actx(); A.tab = A.ac.createMediaStreamSource(new MediaStream(at));
  if (R.mode !== 'screen') A.tab.connect(A.ac.destination); // tab capture mutes the tab, so play it back
}

/* ---------- sources ---------- */
function stopSource() {
  if (R.stream) { R.stream.getTracks().forEach(t => { t.onended = null; t.stop(); }); R.stream = null; }
  pv.srcObject = null; R.W = R.H = 0;
}
async function acquire() {
  if (R.state !== 'idle') return;
  stopSource(); const mode = R.mode;
  try {
    let s;
    if (mode === 'screen') {
      s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: R.sound ? { echoCancellation: false } : false, selfBrowserSurface: R.self ? 'include' : 'exclude', systemAudio: 'include', surfaceSwitching: 'include', monitorTypeSurfaces: 'include' });
      R.label = s.getVideoTracks()[0].label.replace(/^(screen|window):\d+:\d+/, 'Screen or window') || 'Screen or window';
    } else {
      if (!R.tabId) throw new Error('No tab to record. Choose one with Change.');
      let sid = R.sid; R.sid = '';
      if (!sid) sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: R.tabId });
      const c = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: sid } };
      s = await gUM({ audio: R.sound ? c : false, video: { mandatory: { ...c.mandatory, maxFrameRate: 30 } } });
    }
    if (mode !== R.mode) { s.getTracks().forEach(t => t.stop()); return; }
    attach(s);
  } catch (e) {
    console.warn(e);
    if (mode === 'screen') showEmpty('Nothing shared yet', 'Click Record, or Screen, to choose a screen or window.');
    else showEmpty('Chrome blocked direct tab capture', 'It only allows this for the tab where Attention was opened. You can pick any tab with Chrome’s own picker instead.', 'Pick a tab with Chrome', pickViaChrome);
    toast(e.name === 'NotAllowedError' && mode === 'screen' ? 'Sharing was cancelled.' : (e.message || 'Could not start capture.'));
  }
}
async function pickViaChrome() {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: { ideal: 30 } }, audio: R.sound, preferCurrentTab: false, selfBrowserSurface: 'exclude' });
    R.label = s.getVideoTracks()[0].label; R.tabInfo = { title: R.label, url: '' }; attach(s);
  } catch (e) { toast('Sharing was cancelled.'); }
}
function attach(s) {
  R.stream = s; const vt = s.getVideoTracks()[0]; pv.srcObject = new MediaStream([vt]); pv.play().catch(() => { });
  vt.onended = () => { if (R.state !== 'idle') stopRecord(); else { R.stream = null; pv.srcObject = null; showEmpty('The source ended', 'Pick it again below.'); } };
  vt.applyConstraints({ frameRate: { ideal: 10 } }).catch(() => { }); // keep the live preview cheap while idle
  frame.classList.add('has'); routeTab(s);
  pv.onloadedmetadata = () => { layoutPreview(); };
  if (pv.videoWidth) layoutPreview();
}
function layoutPreview() {
  const vw = pv.videoWidth, vh = pv.videoHeight; if (!vw) return;
  let rx = 0, ry = 0, rw = vw, rh = vh; const a = R.mode === 'area' && R.area;
  if (a) { const k = vw / a.vw; rx = a.x * k; ry = a.y * k; rw = a.w * k; rh = a.h * k; }
  R.W = Math.round(rw); R.H = Math.round(rh); document.documentElement.style.setProperty('--ar', rw / rh); frame.style.setProperty('--ar', rw / rh); $('#srcbar').style.setProperty('--ar', rw / rh);
  const fw = $('#vwrap').clientWidth, s = fw / rw; pv.style.width = vw * s + 'px'; pv.style.height = vh * s + 'px'; pv.style.left = -rx * s + 'px'; pv.style.top = -ry * s + 'px';
  positionBubble(); paintSrc();
}
new ResizeObserver(() => layoutPreview()).observe(frame);
function pickRegion() {
  return new Promise(res => {
    const o = document.createElement('div'); o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(0,0,0,.3);user-select:none';
    const b = document.createElement('div'); b.style.cssText = 'position:fixed;display:none;border:2px solid #118AB2;border-radius:3px;background:rgba(17,138,178,.12);pointer-events:none';
    const t = document.createElement('div'); t.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);font:13px system-ui;color:#fff;background:#11131a;padding:8px 14px;border-radius:10px;pointer-events:none;box-shadow:0 8px 30px #0008';
    t.textContent = 'Drag to choose the area to record. Esc to cancel.'; o.append(b, t); document.documentElement.append(o);
    let sx, sy, r = null; const done = v => { removeEventListener('keydown', key, true); o.remove(); setTimeout(() => res(v), 180); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } }; addEventListener('keydown', key, true);
    o.onmousedown = e => { sx = e.clientX; sy = e.clientY; b.style.display = 'block'; e.preventDefault(); };
    o.onmousemove = e => { if (sx == null) return; r = { x: Math.min(sx, e.clientX), y: Math.min(sy, e.clientY), w: Math.abs(e.clientX - sx), h: Math.abs(e.clientY - sy) }; Object.assign(b.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); t.textContent = Math.round(r.w) + ' × ' + Math.round(r.h); };
    o.onmouseup = () => done(r && r.w > 24 && r.h > 24 ? { ...r, vw: innerWidth, vh: innerHeight } : null);
  });
}
async function backToRecorder() { const me = await chrome.tabs.getCurrent(); if (me) { await chrome.windows.update(me.windowId, { focused: true }); await chrome.tabs.update(me.id, { active: true }); } }
async function focusTarget() { const t = await chrome.tabs.get(R.tabId); await chrome.windows.update(t.windowId, { focused: true }); await chrome.tabs.update(R.tabId, { active: true }); }
async function pickArea() {
  if (!R.tabId) return false;
  try {
    await focusTarget(); const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: R.tabId }, func: pickRegion });
    await backToRecorder(); if (!r) { toast('Area selection cancelled.'); return false; }
    R.area = r; layoutPreview(); return true;
  } catch (e) { await backToRecorder(); toast('This page can’t be selected: ' + e.message); return false; }
}

/* ---------- tab picker ---------- */
async function openPicker() {
  const list = $('#plist'), tabs = (await chrome.tabs.query({})).filter(t => /^(https?|file):/.test(t.url || '')).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  list.replaceChildren(...(tabs.length ? tabs : [{ title: 'No recordable tabs are open.', url: '', id: 0 }]).map((t, i) => {
    const b = document.createElement('button'); b.className = 'pi'; b.style.setProperty('--i', i);
    b.innerHTML = `<img alt=""><div><b></b><small></small></div>${t.id === R.tabId ? '<svg class="i"><use href="#i-check"/></svg>' : ''}`;
    if (t.favIconUrl) b.querySelector('img').src = t.favIconUrl; else b.querySelector('img').remove();
    b.querySelector('b').textContent = t.title || t.url; b.querySelector('small').textContent = t.url;
    if (t.id) b.onclick = async () => { $('#picker').hidden = true; R.tabId = t.id; R.tabInfo = { title: t.title, url: t.url, fav: t.favIconUrl }; R.area = null; paintSrc(); await acquire(); if (R.mode === 'area') pickArea(); };
    return b;
  }));
  $('#picker').hidden = false;
}
$('#pcancel').onclick = () => $('#picker').hidden = true;
$('#srcbtn').onclick = async () => { if (R.state !== 'idle') return; if (R.mode === 'screen') acquire(); else if (R.mode === 'area' && R.stream && !R.area) pickArea(); else openPicker(); };
$$('#modes button').forEach(b => b.onclick = async () => {
  if (R.state !== 'idle' || b.dataset.m === R.mode) return; R.mode = b.dataset.m; R.area = null; paintModes(); paintSrc(); await acquire(); if (R.mode === 'area' && R.stream) pickArea();
});

/* ---------- mic and camera ---------- */
async function setMic(on) {
  try { A.micSrc && A.micSrc.disconnect(); } catch { } clearInterval(A.meterT); $('#micS').style.setProperty('--lvl', 0);
  if (R.mic) { R.mic.getTracks().forEach(t => t.stop()); R.mic = null; }
  R.micOn = false;
  if (on) {
    try {
      const a = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      try { R.mic = await gUM({ audio: R.devs.mic ? { ...a, deviceId: { exact: R.devs.mic } } : a }); } catch (e) { if (e.name === 'OverconstrainedError') R.mic = await gUM({ audio: a }); else throw e; }
      R.micOn = true; actx(); A.micSrc = A.ac.createMediaStreamSource(R.mic); A.an = A.ac.createAnalyser(); A.an.fftSize = 256; A.micSrc.connect(A.an);
      const buf = new Uint8Array(A.an.fftSize), el = $('#micS');
      A.meterT = setInterval(() => { if (document.hidden) return; A.an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); el.style.setProperty('--lvl', Math.min(1, m / 70).toFixed(2)); }, 100);
    } catch (e) { toast('Microphone access was blocked. Allow it in the address bar and try again.'); }
  }
  paintToggles(); saveSettings(); devices();
}
async function setCam(on) {
  if (R.cam) { R.cam.getTracks().forEach(t => t.stop()); R.cam = null; } cvid.srcObject = null; R.camOn = false; bubble.hidden = true; if (R.eng) R.eng.camOn = false;
  if (on) {
    try {
      const v = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } };
      try { R.cam = await gUM({ video: R.devs.cam ? { ...v, deviceId: { exact: R.devs.cam } } : v }); } catch (e) { if (e.name === 'OverconstrainedError') R.cam = await gUM({ video: v }); else throw e; }
      R.camOn = true; cvid.srcObject = R.cam; cvid.play().catch(() => { }); bubble.hidden = false; positionBubble();
    } catch (e) { toast('Camera access was blocked. Allow it in the address bar and try again.'); }
  }
  paintToggles(); saveSettings(); devices();
}
$('#micB').onclick = () => setMic(!R.micOn); $('#camB').onclick = () => setCam(!R.camOn);
$('#sndB').onclick = async () => { R.sound = !R.sound; paintToggles(); saveSettings(); if (R.state === 'idle' && R.stream && R.mode !== 'screen') acquire(); };
let DEV = [];
async function devices() { try { DEV = await navigator.mediaDevices.enumerateDevices(); } catch { DEV = []; } }
navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener('devicechange', devices);
function menu(id, build) {
  const m = $(id); const open = !m.hidden; $$('.menu').forEach(x => x.hidden = true); if (open) return;
  m.replaceChildren(...build()); m.hidden = false;
}
const mi = (text, on, fn) => { const b = document.createElement('button'); b.className = 'mi' + (on ? ' on' : ''); b.innerHTML = '<span></span><svg class="i"><use href="#i-check"/></svg>'; b.firstChild.textContent = text; b.onclick = fn; return b; };
const h4 = t => Object.assign(document.createElement('h4'), { textContent: t });
$('#micD').onclick = async e => { e.stopPropagation(); await devices(); menu('#micM', () => { const l = DEV.filter(d => d.kind === 'audioinput' && d.deviceId); return [h4('Microphone'), mi('System default', !R.devs.mic, () => pickDev('mic', '')), ...l.map((d, i) => mi(d.label || 'Microphone ' + (i + 1), R.devs.mic === d.deviceId, () => pickDev('mic', d.deviceId)))]; }); };
$('#camD').onclick = async e => {
  e.stopPropagation(); await devices();
  menu('#camM', () => {
    const l = DEV.filter(d => d.kind === 'videoinput' && d.deviceId), row = (opts, cur, fn) => { const r = document.createElement('div'); r.className = 'mrow'; opts.forEach(([v, t]) => r.append(Object.assign(document.createElement('button'), { className: v === cur ? 'on' : '', textContent: t, onclick: ev => { ev.stopPropagation(); fn(v); r.querySelectorAll('button').forEach(b => b.classList.remove('on')); ev.target.classList.add('on'); } }))); return r; };
    return [h4('Camera'), mi('System default', !R.devs.cam, () => pickDev('cam', '')), ...l.map((d, i) => mi(d.label || 'Camera ' + (i + 1), R.devs.cam === d.deviceId, () => pickDev('cam', d.deviceId))),
      h4('Bubble size'), row([['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], R.bubble.size, v => { R.bubble.size = v; positionBubble(); saveSettings(); }),
      h4('Corner'), row([['tl', '↖'], ['tr', '↗'], ['bl', '↙'], ['br', '↘']], '', v => { R.bubble.x = v[1] === 'l' ? .12 : .88; R.bubble.y = v[0] === 't' ? .18 : .82; positionBubble(); saveSettings(); })];
  });
};
function pickDev(kind, id) { R.devs[kind] = id; $$('.menu').forEach(x => x.hidden = true); saveSettings(); if (kind === 'mic' && R.micOn) setMic(true); if (kind === 'cam' && R.camOn) setCam(true); }
document.addEventListener('click', e => { if (!e.target.closest('.split')) $$('.menu').forEach(x => x.hidden = true); });
function positionBubble() {
  if (!R.camOn) return; const fw = frame.clientWidth, fh = frame.clientHeight, d = Math.min(fw, fh) * SZ[R.bubble.size];
  Object.assign(bubble.style, { width: d + 'px', height: d + 'px', left: R.bubble.x * fw + 'px', top: R.bubble.y * fh + 'px' });
}
bubble.addEventListener('pointerdown', e => {
  bubble.setPointerCapture(e.pointerId); const r = frame.getBoundingClientRect();
  const mv = ev => { R.bubble.x = clamp((ev.clientX - r.left) / r.width, .08, .92); R.bubble.y = clamp((ev.clientY - r.top) / r.height, .08, .92); positionBubble(); };
  const up = () => { bubble.removeEventListener('pointermove', mv); bubble.removeEventListener('pointerup', up); saveSettings(); };
  bubble.addEventListener('pointermove', mv); bubble.addEventListener('pointerup', up);
});

/* ---------- in-page tools ---------- */
const pushCfg = () => { if (R.tabId && R.state !== 'idle') chrome.tabs.sendMessage(R.tabId, { type: 'tools-config', cfg: { color: R.color, size: R.pen, speed: R.speed, privacy: R.privacy, log: R.mode !== 'screen' } }).catch(() => { }); };
async function injectTools() {
  if (!R.tabId) return;
  try { await chrome.scripting.executeScript({ target: { tabId: R.tabId }, files: ['tools.js'] }); await sleep(60); pushCfg(); } catch { }
} // the background page re-injects after the recorded tab navigates

/* ---------- recording (the engine saves it to disk as it goes) ---------- */
const fmt = s => { s = Math.floor(s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
async function countdown() {
  R.cancel = false; const c = $('#count'), b = $('#count b'); c.hidden = false;
  for (let i = 3; i > 0; i--) { if (R.cancel) { c.hidden = true; return false; } b.textContent = i; b.style.animation = 'none'; void b.offsetWidth; b.style.animation = ''; await sleep(1000); }
  c.hidden = true; return !R.cancel;
}
$('#count').onclick = () => R.cancel = true;
addEventListener('keydown', e => { if (e.key === 'Escape') { R.cancel = true; $('#picker').hidden = true; $$('.menu').forEach(x => x.hidden = true); } });
async function startRecord() {
  if (R.state !== 'idle') return; const btn = $('#rec'); btn.disabled = true;
  try {
    if (!R.stream) { await acquire(); if (!R.stream) return; }
    if (R.mode === 'area' && !R.area && !(await pickArea())) return;
    const at = R.sound ? R.stream.getAudioTracks()[0] || null : null;
    if ((at && A.tab) || R.micOn) await audioReady();
    R.state = 'countdown'; if (!(await countdown())) { R.state = 'idle'; return; }
    R.state = 'recording'; await injectTools();
    R.eng = { video: R.stream.getVideoTracks()[0], tabAudio: at, mic: R.micOn ? R.mic : null, cam: R.camOn ? R.cam : null, area: R.mode === 'area' ? R.area : null,
      bubble: R.bubble, quality: R.quality, fps: R.fps, monitor: false, tabId: R.mode !== 'screen' ? R.tabId : 0, host: 'page', mode: R.mode,
      page: R.mode !== 'screen' && R.tabInfo ? { url: R.tabInfo.url || '', title: R.tabInfo.title || '' } : null,
      onState: s => { if (s !== 'idle') R.state = s; ui(); }, onDone: done,
      name: makeName(((await chrome.storage.local.get('save')).save || {}).pattern, { url: R.mode !== 'screen' && R.tabInfo ? R.tabInfo.url : '', title: R.mode !== 'screen' && R.tabInfo ? R.tabInfo.title : '', kind: 'Recording' }) };
    await Engine.start(R.eng);
    if (R.mode !== 'screen' && R.tabId) focusTarget().catch(() => { });
  } catch (e) { console.error(e); R.state = 'idle'; R.eng = null; ui(); toast('Could not start recording: ' + e.message); }
  finally { btn.disabled = false; }
}
function ui() {
  const live = R.state === 'recording' || R.state === 'paused';
  frame.classList.toggle('live', live); $('#pill').hidden = !live; $('#pill').classList.toggle('paused', R.state === 'paused'); $('#pz').textContent = R.state === 'paused' ? 'Resume' : 'Pause';
  $('#rec').classList.toggle('on', live); $('#rec span').textContent = R.state === 'stopping' ? 'Saving…' : live ? 'Stop' : 'Record';
  $('#dock').classList.toggle('live', live);
}
setInterval(() => { if (R.state === 'recording' || R.state === 'paused') $('#tm').textContent = fmt(Engine.elapsed()); }, 500);
const togglePause = () => Engine.toggle(), stopRecord = () => Engine.stop();
async function done(id, writeErr) {
  R.state = 'idle'; R.eng = null; ui(); $('#tm').textContent = '00:00';
  if (R.tabId) chrome.tabs.sendMessage(R.tabId, { type: 'tools-destroy' }).catch(() => { });
  if (!id) { toast(writeErr ? 'The recording could not be saved: ' + writeErr.message : 'Nothing was recorded.'); return; }
  stopSource(); [R.cam, R.mic].forEach(m => m && m.getTracks().forEach(t => t.stop()));
  location.href = 'editor.html#' + id;
}
$('#rec').onclick = () => R.state === 'idle' ? startRecord() : stopRecord();
$('#pz').onclick = togglePause; $('#st').onclick = stopRecord;
addEventListener('beforeunload', e => { if (Engine.state !== 'idle') { e.preventDefault(); e.returnValue = ''; } });

/* ---------- boot ---------- */
(async () => {
  await loadSettings(); applyTheme(); buildDraw(); paintToggles(); hw(); keysInfo(); await new Promise(r => requestAnimationFrame(r)); paintModes();
  if (!R.tabId) { const t = (await chrome.tabs.query({})).filter(t => /^(https?|file):/.test(t.url || '')).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0]; if (t) R.tabId = t.id; }
  if (R.tabId) { try { const t = await chrome.tabs.get(R.tabId); R.tabInfo = { title: t.title, url: t.url, fav: t.favIconUrl }; } catch { R.tabId = 0; } }
  paintSrc(); devices(); RecStore.recover().then(ids => ids.length && toast(`Recovered ${ids.length} unfinished recording${ids.length > 1 ? 's' : ''}. Find ${ids.length > 1 ? 'them' : 'it'} in Recordings.`, 6000));
  if (H.get('why')) toast('One-click recording couldn’t start here (' + H.get('why') + '). Set it up below.', 7000);
  if (R.micWant) setMic(true); if (R.camWant) setCam(true);
  if (R.mode === 'screen') showEmpty('Choose what to share', 'Click Record, or Screen, and pick a screen or window.');
  else { showEmpty('Connecting…', 'Getting a live preview of the tab.'); await acquire(); if (R.mode === 'area' && R.stream && H.get('auto') !== '1') pickArea(); }
  if (H.get('auto') === '1' && (R.mode !== 'screen' || navigator.userActivation.isActive)) startRecord();
})();

/* ---------- command palette ---------- */
initPalette({
  trigger: '.ttl', triggerClass: 'icon-only',
  actions: () => {
    const go = document.querySelector('.recbtn');
    return go ? [{ id: 'recorder-go', title: go.textContent.trim() || 'Start recording', group: 'Recorder', icon: 'record', kw: 'start stop record', run: () => go.click() }] : [];
  },
});

// Hook for the engine benchmark (module scope is not global).
Object.assign(globalThis, { Engine });
