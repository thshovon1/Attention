import { $, $$, h, icon, keys, dialog, toast, clock, clamp } from './ui.js';
import { cssColor, getUI } from './theme.js';
import { initPalette } from './palette.js';
import { RecStore, pageName } from './db.js';
import { signal, session, meter, health } from './recorder-health.js';
import { Engine } from './engine.js';

const H = new URLSearchParams(location.hash.slice(1)), sleep = ms => new Promise(r => setTimeout(r, ms));
const okUrl = u => /^(https?|file):/.test(u || '');
const host = u => { try { return new URL(u).host; } catch { return ''; } };
const gUM = c => navigator.mediaDevices.getUserMedia(c);
const { AUTOQ, QUAL, LAYOUTS } = Engine;
const LAYOUT = { bubble: ['Bubble', 'circle-user-round'], side: ['Side by side', 'columns-2'], full: ['Camera only', 'square-user-round'] };
const COLORS = ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#f5f5f7', '#1c1c1e'], PENS = [2, 4, 7, 11, 16]; // Studio's annotation colours
const WALLS = ['aurora', 'dusk', 'ocean', 'mountains', 'bokeh', 'silk', 'peach', 'forest'];
// Saved recorder settings (chrome.storage.local `rs`; the popup shares sound, mic and cam).
const C = { sound: true, devs: { mic: '', cam: '' }, bubble: { x: .12, y: .8, size: 'm' }, self: false, quality: 'auto', fps: 0, speed: 'off',
  color: COLORS[0], pen: 1, editable: false, mic: false, cam: false, layout: 'bubble', bg: 'none', wall: 'aurora' };
const R = { mode: H.get('mode') || 'tab', tabId: +H.get('tab') || 0, sid: H.get('sid') || '', tab: null, stream: null, via: '', label: '', area: null,
  src: 'none', W: 0, H: 0, mic: null, cam: null, fx: null, img: '', privacy: false, captions: true, speech: 'unavailable', state: 'idle', hue: 272, cd: null };
const A = {}, frame = $('#frame'), pv = $('#pv');
const save = () => chrome.storage.local.set({ rs: { ...C, mic: !!R.mic, cam: !!R.cam } });
const press = (box, v) => $$(':scope > button', box).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === String(v)));
const live = () => R.state === 'recording' || R.state === 'paused';

/* ---------- settings ---------- */
async function load() {
  const s = await chrome.storage.local.get(['rs', 'privacy', 'captions', 'camImage']);
  Object.assign(C, s.rs); R.privacy = !!s.privacy; R.captions = s.captions !== false; R.img = s.camImage || '';
  if (!LAYOUTS.includes(C.layout)) C.layout = 'bubble';
  if (!QUAL[C.quality]) C.quality = 'auto';
  R.hue = (await getUI()).accent;
}
function paintSetup() {
  press($('#mode'), R.mode); press($('#layout'), C.layout); press($('#size'), C.bubble.size); press($('#bg'), C.bg); press($('#quality'), C.quality); press($('#speed'), C.speed);
  $('#editableRow').hidden = C.layout !== 'bubble'; $('#editable').checked = !!C.editable;
  $('#size').hidden = C.layout !== 'bubble'; $('#walls').hidden = C.bg !== 'image';
  $('#micOn').checked = !!R.mic; $('#camOn').checked = !!R.cam; $('#micSec').classList.toggle('on', !!R.mic); $('#camSec').classList.toggle('on', !!R.cam);
  $('#sound').checked = C.sound; $('#sndLab').textContent = R.mode === 'screen' ? 'Computer sound' : 'Tab sound';
  $('#caps').checked = R.captions; $('#self').checked = C.self; $('#self').disabled = R.mode !== 'screen'; $('#priv').checked = R.privacy; $('#fps').value = C.fps;
  $$('#colors button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === C.color)); $$('#pens button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === C.pen));
  $$('#walls button[data-v]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === C.wall));
  hints();
}
// The lines that follow from the settings: the spec under the preview, the hardware note and the captions hint.
const hints = () => {
  const q = C.quality === 'auto' ? AUTOQ : C.quality, fps = C.fps || QUAL[q].fps, sp = $('#spec');
  $('#hw').textContent = `Auto starts at ${AUTOQ} quality and adapts the frame rate under load. Choose a fixed frame rate to override it.`;
  if (!live()) {
    const ready = R.src === 'live' && (R.mode !== 'area' || R.area);
    const text = { starting:'Connecting…', countdown:'Starting soon', stopping:'Saving…' }[R.state];
    signal(text || (ready ? 'Ready' : R.src === 'connecting' ? 'Connecting…' : 'Preview'), !text && ready ? 'ready' : '');
  }
  const screen = R.mode === 'screen';
  $('#priv').disabled = screen; $('#priv').checked = !screen && R.privacy;
  $('#screenNote').hidden = !(screen && R.privacy);
  $('#privHint').textContent = screen ? 'Only available on tabs. Screen recordings show everything you share.' : 'Covers detected private information on the tab';
  sp.hidden = !(R.src === 'live' && R.W);
  if (!sp.hidden) {
    const capture = Engine.session, rate = capture?.fps || fps;
    sp.replaceChildren(`${capture?.W || R.W} × ${capture?.H || R.H}`, h('b', {}, `Up to ${rate} fps · ${q[0].toUpperCase() + q.slice(1)}`));
  }
  const cap = R.speech === 'downloading' ? 'Downloading the speech model…' : R.speech === 'downloadable' ? 'Needs a one-time download' : 'On-device, from your microphone';
  $('#capHint').textContent = R.mic ? cap : 'Turn on the microphone to use them';
};
function build() {
  $('#layout').append(...LAYOUTS.map(l => h('button', { dataset: { v: l } }, icon(LAYOUT[l][1]), LAYOUT[l][0])));
  $('#play').append(...LAYOUTS.map(l => h('button', { dataset: { v: l, tip: LAYOUT[l][0], keys: 'Alt Shift L' }, 'aria-label': LAYOUT[l][0] }, icon(LAYOUT[l][1]))));
  $('#fps').append(...[0, 5, 10, 15, 24, 30, 60].map(v => h('option', { value: v }, v ? `${v} fps` : 'Auto')));
  $('#colors').append(...COLORS.map(c => h('button', { dataset: { v: c }, style: `--c:${c}`, 'aria-label': c })));
  $('#pens').append(...PENS.map((w, i) => h('button', { dataset: { v: i }, 'aria-label': `Stroke ${w} px` }, h('i', { style: `--w:${w + 1}px` }))));
  $$('.keys').forEach(k => k.append(...keys('Alt', 'Shift', k.dataset.k)));
}

/* ---------- the one message in the preview ---------- */
const NOTES = {
  tab: ['app-window', 'Choose a tab to record', 'Pick any open tab. You can turn its sound on or off below.', 'Choose tab', () => chooseTab()],
  screen: ['monitor', 'Choose a screen or window', 'Chrome asks what to share: your entire screen, a window or a tab.', 'Choose screen', () => acquire()],
  blocked: ['app-window', 'Pick the tab in Chrome', 'Chrome captures a tab directly only when you start from it. Pick it once in Chrome’s list instead.', 'Choose tab', () => pickViaChrome()],
  ended: ['circle-alert', 'Sharing stopped', 'The screen, window or tab is no longer shared.', 'Share again', () => R.mode === 'screen' ? acquire() : chooseTab()],
  area: ['scan', 'Select the area to record', 'Drag over the part of the page you want to keep.', 'Select area', () => pickArea()],
};
function note(kind) {
  const n = $('#note'), N = NOTES[kind];
  n.hidden = !kind; n.className = 'empty' + (kind === 'area' ? ' over' : '');
  if (!kind) return n.replaceChildren();
  if (!N) return n.replaceChildren(h('span', { class: 'spin' }), h('p', {}, kind === 'saving' ? 'Saving the recording…' : 'Connecting…'));
  n.replaceChildren(h('div', { class: 'art' }, icon(N[0])), h('h3', {}, N[1]), h('p', {}, N[2]), h('button', { class: 'btn primary', onclick: N[4] }, N[3]));
}
function srcState(k) {
  R.src = k; frame.classList.toggle('live', k === 'live');
  note(k === 'live' ? (R.mode === 'area' && !R.area ? 'area' : null) : k === 'none' ? (R.mode === 'screen' ? 'screen' : 'tab') : k);
  layoutPreview(); paintSrc();
}
function paintSrc() {
  const sc = R.mode === 'screen', t = R.tab, on = R.src === 'live';
  $('#stitle').textContent = sc ? (on ? R.label : 'Screen or window') : t ? t.title || t.url : 'No tab chosen';
  $('#ssub').textContent = sc ? (on ? 'Shared through Chrome' : 'Chosen when you record') : R.mode === 'area' ? (R.area && R.W ? `Area · ${R.W} × ${R.H}` : 'No area selected') : t ? host(t.url) : '';
  $('#fav').hidden = sc || !t?.fav; if (!sc && t?.fav) $('#fav').src = t.fav;
  $('#src .ico use').setAttribute('href', `/icons.svg#${sc ? 'monitor' : 'app-window'}`);
  $('#change').textContent = sc ? (on ? 'Change' : 'Choose') : R.mode === 'area' ? 'Select area' : 'Change';
  $('#retab').hidden = R.mode !== 'area'; hints();
}

/* ---------- preview: the source and the camera, placed exactly as they will be recorded ---------- */
const place = (el, b, r) => { el.hidden = !b; if (b) el.style.cssText = `left:${b[0]}px;top:${b[1]}px;width:${b[2]}px;height:${b[3]}px;border-radius:${r}px;--d:${b[2]}px`; };
function layoutPreview() {
  const vw = pv.videoWidth, vh = pv.videoHeight, on = R.src === 'live' && vw;
  const a = on && R.mode === 'area' && R.area, k = a ? vw / a.vw : 1, [sx, sy, sw, sh] = a ? [a.x * k, a.y * k, a.w * k, a.h * k] : [0, 0, vw, vh];
  if (on) { R.W = Math.round(sw); R.H = Math.round(sh); frame.style.setProperty('--ar', sw / sh); }
  const L = Engine.live, lay = !R.cam || (L && !L.cam) ? 'none' : L ? L.layout : C.layout, fw = frame.clientWidth, fh = frame.clientHeight;
  const B = Engine.boxes(on ? lay : 'none', fw, fh, on ? sw / sh : fw / fh, C.bubble);
  place($('#scr'), on && B.scr, lay === 'side' ? B.r : 0);
  if (on && B.scr) { const s = B.scr[2] / sw; pv.style.cssText = `width:${vw * s}px;height:${vh * s}px;left:${-sx * s}px;top:${-sy * s}px`; }
  place($('#cam'), on && B.cam, B.r); $('#cam').classList.toggle('bubble', lay === 'bubble');
  frame.dataset.layout = on ? lay : '';
}
new ResizeObserver(() => layoutPreview()).observe(frame);
const bubble = $('#cam');
function moveBubble(x, y) {
  C.bubble.x = clamp(x, 0, 1); C.bubble.y = clamp(y, 0, 1);
  layoutPreview(); Engine.session?.comp?.draw();
}
bubble.addEventListener('pointerdown', e => {
  if (!bubble.classList.contains('bubble') || e.button !== 0 || !e.isPrimary) return;
  const r = frame.getBoundingClientRect(), b = bubble.getBoundingClientRect();
  const dx = b.left + b.width/2 - e.clientX, dy = b.top + b.height/2 - e.clientY;
  bubble.setPointerCapture(e.pointerId); bubble.classList.add('drag');
  let pending, x, y;
  const flush = () => { pending = null; if (x != null) moveBubble(x,y); };
  const mv = ev => {
    x = (ev.clientX + dx - r.left) / r.width; y = (ev.clientY + dy - r.top) / r.height;
    pending ||= requestAnimationFrame(flush);
  };
  bubble.addEventListener('pointermove', mv);
  bubble.addEventListener('lostpointercapture', () => {
    bubble.removeEventListener('pointermove', mv); if (pending) { cancelAnimationFrame(pending); flush(); }
    bubble.classList.remove('drag'); save();
  }, {once:true});
});
bubble.addEventListener('keydown', e => {
  if (!bubble.classList.contains('bubble')) return;
  const direction = { ArrowUp:[0,-1], ArrowDown:[0,1], ArrowLeft:[-1,0], ArrowRight:[1,0] }[e.key];
  if (!direction) return;
  e.preventDefault(); const step = e.shiftKey ? .05 : .01;
  moveBubble(C.bubble.x + direction[0]*step, C.bubble.y + direction[1]*step); save();
});

/* ---------- audio: the tab's own sound plays here while it is captured, and the mic level meter ---------- */
function actx() { A.ac ||= new AudioContext(); if (A.ac.state === 'suspended') A.ac.resume().catch(() => { }); return A.ac; }
async function audioReady() {
  if (!A.ac || A.ac.state === 'running') return;
  if (!navigator.userActivation.isActive) {
    const close = toast('Click anywhere on this page to turn the sound on', { icon: 'volume-2', ms: 0 });
    await new Promise(r => addEventListener('pointerdown', r, { once: true, capture: true }));
    close();
  }
  await A.ac.resume().catch(() => { });
}
function routeTab(s) {
  try { A.tab?.disconnect(); } catch { } A.tab = null;
  const at = s.getAudioTracks(); if (!at.length || R.via !== 'tab') return; // tab capture mutes the tab, so play it back
  A.tab = actx().createMediaStreamSource(new MediaStream(at)); A.tab.connect(A.ac.destination);
}
/* ---------- sources ---------- */
function stopSource() {
  R.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); R.stream = null; pv.srcObject = null; R.W = R.H = 0;
}
async function acquire() {
  if (R.state !== 'idle') return;
  stopSource(); const mode = R.mode;
  if (mode !== 'screen' && !R.tabId) return srcState('none');
  srcState('connecting');
  try {
    let s;
    if (mode === 'screen') {
      s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60 } }, audio: C.sound ? { echoCancellation: false } : false, selfBrowserSurface: C.self ? 'include' : 'exclude',
        systemAudio: 'include', surfaceSwitching: 'include', monitorTypeSurfaces: 'include' });
      R.label = s.getVideoTracks()[0].label.replace(/^(screen|window):\d+:\d+/, '') || 'Screen or window';
    } else {
      const sid = R.sid || await chrome.tabCapture.getMediaStreamId({ targetTabId: R.tabId }); R.sid = '';
      const c = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: sid } };
      s = await gUM({ audio: C.sound ? c : false, video: { mandatory: { ...c.mandatory, maxFrameRate: 60 } } });
    }
    if (mode !== R.mode) return s.getTracks().forEach(t => t.stop());
    attach(s, mode === 'screen' ? 'screen' : 'tab');
  } catch (e) {
    if (mode !== R.mode) return;
    if (mode === 'screen') { srcState('none'); toast(e.name === 'NotAllowedError' ? 'Sharing was cancelled' : 'Chrome could not share the screen', { tone: e.name === 'NotAllowedError' ? '' : 'err' }); }
    else srcState('blocked');
  }
}
// Chrome's own tab picker works for any tab. Open tabs are tagged with a capture handle first (seen only by this page), so the
// chosen tab is known and the page tools can join in.
async function pickViaChrome() {
  const tabs = (await chrome.tabs.query({})).filter(t => okUrl(t.url));
  const tag = (id, origin) => navigator.mediaDevices.setCaptureHandleConfig?.({ handle: `attn:${id}`, permittedOrigins: [origin] });
  await Promise.race([Promise.all(tabs.map(t => chrome.scripting.executeScript({ target: { tabId: t.id }, func: tag, args: [t.id, location.origin] }).catch(() => { }))), sleep(800)]);
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: { ideal: 60 } }, audio: C.sound, preferCurrentTab: false, selfBrowserSurface: 'exclude' });
    const vt = s.getVideoTracks()[0], id = +(vt.getCaptureHandle?.()?.handle || '').slice(5), t = tabs.find(t => t.id === id) || tabs.find(t => t.title === vt.label);
    R.tabId = t?.id || 0; R.tab = t ? tabInfo(t) : { title: 'Shared tab', url: '' }; R.area = null;
    attach(s, 'picker');
    if (R.mode === 'area') pickArea();
  } catch { toast('Sharing was cancelled'); }
}
function attach(s, via) {
  R.stream = s; R.via = via; const vt = s.getVideoTracks()[0];
  pv.srcObject = new MediaStream([vt]); pv.play().catch(() => { });
  vt.onended = () => { if (live()) Engine.stop(); else { R.stream = null; pv.srcObject = null; srcState('ended'); } };
  vt.applyConstraints({ frameRate: { ideal: 10 } }).catch(() => { }); // keep the live preview cheap until recording starts
  routeTab(s);
  pv.onloadedmetadata = () => srcState('live');
  if (pv.videoWidth) srcState('live');
}
const tabInfo = t => ({ title: t.title, url: t.url, fav: t.favIconUrl });
async function chooseTab() {
  const tabs = (await chrome.tabs.query({})).filter(t => okUrl(t.url)).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  let pick = null;
  const list = tabs.length ? h('div', { class: 'tabs' }, tabs.map(t => h('button', { class: 'tabrow', 'aria-current': t.id === R.tabId ? 'true' : null,
    onclick: e => { pick = t; e.currentTarget.closest('dialog').close(); } },
    t.favIconUrl ? h('img', { src: t.favIconUrl, alt: '' }) : icon('globe'), h('span', { class: 'grow' }, h('b', {}, t.title || t.url), h('small', {}, host(t.url))), t.id === R.tabId && icon('check'))))
    : h('p', { class: 'muted' }, 'No tab can be recorded yet. Open the page you want in a tab, then come back.');
  const v = await dialog({ title: 'Choose a tab to record', body: list, actions: [{ label: 'Use Chrome’s list', value: 'chrome' }, { label: 'Cancel', value: null }] });
  if (v === 'chrome') return pickViaChrome();
  if (!pick) return;
  R.tabId = pick.id; R.tab = tabInfo(pick); R.area = null; paintSrc();
  await acquire(); if (R.mode === 'area' && R.src === 'live') pickArea();
}

/* ---------- area: drawn on the page itself ---------- */
function pickRegion(acc) {
  return new Promise(res => {
    const host = document.createElement('attn-area'), root = host.attachShadow({ mode: 'closed' });
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647';
    root.innerHTML = `<style>
      .o{position:fixed;inset:0;cursor:crosshair;user-select:none;background:rgb(10 11 14/.42);font:500 13px/1 Inter,system-ui,sans-serif}
      .o.on{background:none}
      .b{position:fixed;display:none;border:1.5px solid ${acc};border-radius:3px;box-shadow:0 0 0 100vmax rgb(10 11 14/.42)}
      .d{position:absolute;right:-1px;top:calc(100% + 6px);padding:4px 7px;border-radius:6px;background:${acc};color:#fff;font:600 11.5px/1 Inter,system-ui,sans-serif;font-variant-numeric:tabular-nums}
      .t{position:fixed;left:50%;top:16px;translate:-50% 0;display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:10px;background:rgb(24 25 30/.88);color:#f2f2f4;
        box-shadow:0 8px 28px rgb(0 0 0/.3),inset 0 1px 0 rgb(255 255 255/.06);backdrop-filter:blur(16px);pointer-events:none}
      kbd{padding:3px 6px;border-radius:4px;background:rgb(255 255 255/.12);font:500 11px/1 Inter,system-ui,sans-serif}
    </style><div class="o"><div class="b"><span class="d"></span></div><div class="t">Drag over the area to record <kbd>Esc</kbd></div></div>`;
    const o = root.querySelector('.o'), b = root.querySelector('.b'), d = root.querySelector('.d');
    document.documentElement.append(host);
    let sx = null, sy, r = null;
    const done = v => { removeEventListener('keydown', key, true); host.remove(); setTimeout(() => res(v), 120); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
    addEventListener('keydown', key, true);
    o.onpointerdown = e => { sx = e.clientX; sy = e.clientY; o.setPointerCapture(e.pointerId); e.preventDefault(); };
    o.onpointermove = e => {
      if (sx == null) return;
      r = { x: Math.min(sx, e.clientX), y: Math.min(sy, e.clientY), w: Math.abs(e.clientX - sx), h: Math.abs(e.clientY - sy) };
      o.classList.add('on'); Object.assign(b.style, { display: 'block', left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
      d.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
    };
    o.onpointerup = () => done(r && r.w > 24 && r.h > 24 ? { ...r, vw: innerWidth, vh: innerHeight } : null);
  });
}
async function backHere() { const me = await chrome.tabs.getCurrent(); if (me) { await chrome.windows.update(me.windowId, { focused: true }); await chrome.tabs.update(me.id, { active: true }); } }
async function focusTarget() { const t = await chrome.tabs.get(R.tabId); await chrome.windows.update(t.windowId, { focused: true }); await chrome.tabs.update(R.tabId, { active: true }); }
async function pickArea() {
  if (!R.tabId) { toast('Choose a tab first'); return false; }
  try {
    await focusTarget(); const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: R.tabId }, func: pickRegion, args: [cssColor('--acc')] });
    await backHere(); if (!r) return false;
    R.area = r; srcState('live'); return true;
  } catch (e) { await backHere(); toast('This page can’t be selected: ' + e.message, { tone: 'err' }); return false; }
}

/* ---------- microphone and camera ---------- */
let DEV = [];
async function devices() {
  DEV = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  for (const [k, kind, def] of [['mic', 'audioinput', 'Default microphone'], ['cam', 'videoinput', 'Default camera']]) {
    const l = DEV.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default');
    $(`#${k}Dev`).replaceChildren(h('option', { value: '' }, def), ...l.map((d, i) => h('option', { value: d.deviceId }, d.label || `${k === 'mic' ? 'Microphone' : 'Camera'} ${i + 1}`)));
    $(`#${k}Dev`).value = l.some(d => d.deviceId === C.devs[k]) ? C.devs[k] : '';
    const none = !DEV.some(d => d.kind === kind); // nothing connected at all (labels and ids may be hidden until access is granted)
    $(`#${k}Sec`).classList.toggle('none', none); $(`#${k}On`).disabled = none;
    $(`#${k}Sub`).hidden = !none; $(`#${k}Sub`).textContent = `No ${k === 'mic' ? 'microphone' : 'camera'} connected`;
  }
}
navigator.mediaDevices.addEventListener('devicechange', devices);
const why = (e, what) => e.name === 'NotAllowedError' || e.name === 'SecurityError' ? `${what} access is blocked. Allow it from the icon at the right of the address bar, then try again.`
  : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? `No ${what.toLowerCase()} found. Connect one and try again.`
  : e.name === 'NotReadableError' ? `The ${what.toLowerCase()} is busy in another app. Close it there and try again.` : `The ${what.toLowerCase()} could not start.`;
function msg(k, text, retry) {
  const m = $(`#${k}Msg`); m.hidden = !text;
  m.replaceChildren(...text ? [icon('triangle-alert'), h('span', {}, text), retry && h('button', { class: 'btn sm ghost', onclick: retry }, 'Try again')] : []);
}
async function device(k, base) {
  const want = C.devs[k], key = k === 'mic' ? 'audio' : 'video';
  try { return await gUM({ [key]: want ? { ...base, deviceId: { exact: want } } : base }); }
  catch (e) { if (want && e.name === 'OverconstrainedError') return gUM({ [key]: base }); throw e; }
}
async function setMic(on) {
  try { A.src?.disconnect(); } catch { } A.src = A.an = null;
  R.mic?.getTracks().forEach(t => t.stop()); R.mic = null; msg('mic', '');
  if (on) {
    try {
      R.mic = await device('mic', { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
      A.src = actx().createMediaStreamSource(R.mic); A.an = A.ac.createAnalyser(); A.an.fftSize = 512; A.src.connect(A.an); meter(A);
    } catch (e) { msg('mic', why(e, 'Microphone'), () => setMic(true)); }
  }
  paintSetup(); save(); devices();
}
async function setCam(on) {
  R.fx?.stop(); R.fx = null; R.cam?.getTracks().forEach(t => t.stop()); R.cam = null; msg('cam', '');
  if (on) {
    try { R.cam = await device('cam', { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }); }
    catch (e) { msg('cam', why(e, 'Camera'), () => setCam(true)); }
  }
  await camFx(); paintSetup(); save(); devices(); layoutPreview();
}
// Blur or a picture behind you: the effect (and MediaPipe) loads only when one is chosen.
async function camFx() {
  const cam = R.cam, want = cam && C.bg !== 'none', fx = { bg: C.bg, wall: C.wall, img: C.wall === 'custom' ? R.img : '' };
  if (!want) { if (R.fx) msg('cam', ''); R.fx?.stop(); R.fx = null; $('.thumb .spin').hidden = true; }
  else if (R.fx) R.fx.set(fx);
  else {
    const m = await import('./camfx.js'); if (R.cam !== cam || R.fx || C.bg === 'none') return;
    R.fx = m.camFx(cam.getVideoTracks()[0], fx); $('.thumb .spin').hidden = false;
    const effect = R.fx; R.fx.ready.then(ok => { if (effect !== R.fx) return; $('.thumb .spin').hidden = true; if (!ok && R.cam === cam) msg('cam', 'Camera effects are unavailable here. Choose None or turn off the camera.'); });
  }
  const s = R.fx?.stream || cam;
  for (const v of [$('#cv'), $('#ct')]) { v.srcObject = s; s && v.play().catch(() => { }); }
}
async function paintWalls() {
  const box = $('#walls'); if (box.childElementCount) return;
  const { WALL } = await import('./wallpapers.js'), names = Object.fromEntries(WALL.list().map(w => [w.id, w.name]));
  const tile = (v, label, draw) => {
    const c = h('canvas', { width: 104, height: 64 }); draw(c.getContext('2d'));
    return h('button', { dataset: { v, tip: label }, 'aria-label': label, onclick: () => { C.wall = v; paintSetup(); save(); camFx(); } }, c);
  };
  box.replaceChildren(...WALLS.map(id => tile(id, names[id], g => g.drawImage(WALL.render(id, 104, 64), 0, 0))),
    h('button', { class: 'add', dataset: { tip: 'Your own picture' }, 'aria-label': 'Your own picture', onclick: () => $('#file').click() }, icon('image-plus')));
  if (R.img) addCustom();
  paintSetup();
}
async function addCustom() {
  const img = await createImageBitmap(await (await fetch(R.img)).blob()), k = Math.max(104 / img.width, 64 / img.height), c = h('canvas', { width: 104, height: 64 });
  c.getContext('2d').drawImage(img, (104 - img.width * k) / 2, (64 - img.height * k) / 2, img.width * k, img.height * k);
  const old = $('#walls [data-v=custom]'), b = h('button', { dataset: { v: 'custom', tip: 'Your picture' }, 'aria-label': 'Your picture', onclick: () => { C.wall = 'custom'; paintSetup(); save(); camFx(); } }, c);
  old ? old.replaceWith(b) : $('#walls .add').before(b);
}
// Your own picture is kept small (it only fills the camera's background), as a JPEG in chrome.storage.local `camImage`.
$('#file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const img = await createImageBitmap(f), k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = new OffscreenCanvas(Math.round(img.width * k), Math.round(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await c.convertToBlob({ type: 'image/jpeg', quality: .86 });
    R.img = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
    await chrome.storage.local.set({ camImage: R.img }); C.wall = 'custom'; await addCustom(); paintSetup(); save(); camFx();
  } catch { toast('That picture could not be opened', { tone: 'err' }); }
};

/* ---------- captions: only with Chrome's on-device speech recognition ---------- */
async function speech() {
  const { speechState } = await import('./captions.js');
  R.speech = await speechState(); $('#capRow').hidden = R.speech === 'unavailable'; hints();
}
$('#caps').onchange = async e => {
  R.captions = e.target.checked; chrome.storage.local.set({ captions: R.captions });
  if (!R.captions || R.speech !== 'downloadable') return;
  const { installSpeech } = await import('./captions.js');
  R.speech = 'downloading'; hints();
  await installSpeech().catch(() => { }); speech();
};

/* ---------- in-page tools on the recorded tab ---------- */
const pushCfg = () => { if (R.tabId && R.via !== 'screen' && R.state !== 'idle') return chrome.tabs.sendMessage(R.tabId, { type: 'tools-config', cfg: { color: C.color, size: C.pen, speed: C.speed, privacy: R.privacy, log: R.mode !== 'screen', hue: R.hue } }).catch(() => false); };
async function injectTools() {
  if (R.via === 'screen') return;
  try {
    if (!R.tabId) throw new Error();
    await chrome.scripting.executeScript({ target: { tabId: R.tabId }, files: ['tools.js'] });
    const ready = await pushCfg();
    if (R.privacy && !ready?.protected) throw new Error();
    // Let the page present the covered frame before requesting screen pixels.
    await sleep(R.privacy ? 150 : 30);
  } catch {
    if (R.privacy) throw new Error('Private information could not be covered on this page.');
  }
} // the background page re-injects after the recorded tab navigates

/* ---------- recording ---------- */
function countdown() {
  return new Promise(res => {
    const c = $('#count'), num = $('#num'); let n = 3, iv = 0;
    const end = ok => { clearInterval(iv); removeEventListener('keydown', key, true); c.hidden = true; R.cd = null; res(ok); };
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); end(false); }
      else if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); end(true); }
    };
    const tick = () => { if (!n) return end(true); num.textContent = n--; num.classList.remove('tick'); void num.offsetWidth; num.classList.add('tick'); };
    $('#skip').onclick = () => end(true); $('#cancel').onclick = () => end(false);
    addEventListener('keydown', key, true); R.cd = end;
    c.classList.remove('go'); c.hidden = false; void c.offsetWidth; c.classList.add('go'); tick(); iv = setInterval(tick, 1000);
  });
}
const recName = () => R.mode === 'screen' ? 'Screen recording' : R.tab?.url ? pageName(R.tab.title, R.tab.url) : 'Tab recording';
async function startRecord() {
  if (R.state !== 'idle') return;
  if (R.src !== 'live') { if (R.mode !== 'screen' && !R.tabId) return chooseTab(); await acquire(); if (R.src !== 'live') return; }
  if (R.mode === 'area' && !R.area && !(await pickArea())) return;
  const at = C.sound ? R.stream.getAudioTracks()[0] || null : null;
  if (A.tab || R.mic) await audioReady();
  if (R.state !== 'idle') return;
  setState('countdown'); if (!(await countdown())) return setState('idle');
  setState('starting');
  try {
    if (!R.stream) throw new Error('Sharing ended. Choose a source and try again.');
    if (R.cam && C.bg !== 'none' && !R.fx) throw new Error('The camera effect is still loading. Try again in a moment.');
    if (R.fx && !await Promise.race([R.fx.ready, sleep(12000).then(() => false)])) {
      throw new Error('The camera effect is unavailable. Choose None or turn off the camera.');
    }
    await injectTools();
    await Engine.start({ video: R.stream.getVideoTracks()[0], tabAudio: at, mic: R.mic, cam: R.cam && (R.fx?.stream || R.cam), camera: R.cam && { layout: C.layout, bg: C.bg, editable: !!C.editable && C.layout === 'bubble' },
      captions: R.captions, area: R.mode === 'area' ? R.area : null, bubble: C.bubble, quality: C.quality, fps: C.fps, monitor: false, tabId: R.via === 'screen' ? 0 : R.tabId,
      host: 'page', mode: R.mode, page: R.via !== 'screen' && R.tab?.url ? { url: R.tab.url, title: R.tab.title || '' } : null, name: recName(),
      onHealth: health,
      onError: err => toast('Recording interrupted. ' + err.message, {tone:'err',ms:8000}),
      onState: s => { if (s !== 'idle') setState(s); }, onDone: done });
    if (R.via !== 'screen' && R.tabId) focusTarget().catch(() => { });
  } catch (e) {
    if (R.tabId && R.via !== 'screen') chrome.tabs.sendMessage(R.tabId, {type:'tools-destroy'}).catch(() => {});
    setState('idle'); toast('Could not start recording. ' + e.message, { tone: 'err' }); }
}
function setState(s) {
  R.state = s; const on = live(), L = Engine.live, idle = s === 'idle';
  if (L) C.layout = L.layout;
  frame.classList.toggle('rec', on); frame.classList.toggle('paused', s === 'paused');
  $('#opts').inert = !idle; document.querySelector('.setup').classList.toggle('busy', !idle);
  $('#pill').hidden = !on;
  if (on) {
    const p = s === 'paused';
    $('#pz use').setAttribute('href', `/icons.svg#${p ? 'play' : 'pause'}`); $('#pz').dataset.tip = $('#pz').ariaLabel = p ? 'Resume' : 'Pause';
    $('#pmic use').setAttribute('href', `/icons.svg#${L.mic ? 'mic' : 'mic-off'}`); $('#pmic').dataset.tip = $('#pmic').ariaLabel = L.mic ? 'Mute microphone' : 'Unmute microphone';
    $('#pcam use').setAttribute('href', `/icons.svg#${L.cam ? 'video' : 'video-off'}`); $('#pcam').dataset.tip = $('#pcam').ariaLabel = L.cam ? 'Hide camera' : 'Show camera';
    $('#pmic').classList.toggle('off', !L.mic); $('#pcam').classList.toggle('off', !L.cam);
    $$('#pill [data-mic]').forEach(e => e.hidden = !L.hasMic); $$('#pill [data-cam]').forEach(e => e.hidden = !L.hasCam);
    press($('#play'), L.layout); $('#play').classList.toggle('dim', !L.cam);
  }
  session(recName(), R.via === 'screen');
  const rec = $('#rec');
  rec.disabled = s === 'starting' || s === 'stopping';
  rec.classList.toggle('on', on); rec.classList.toggle('rec', s !== 'countdown'); $('#recLab').textContent = s === 'stopping' ? 'Saving…' : s === 'countdown' ? 'Cancel' : on ? 'Stop recording' : 'Record';
  if (s === 'stopping') note('saving');
  layoutPreview(); paintSetup();
}
async function done(id, writeErr) {
  R.state = 'idle'; setState('idle'); $('#tm').textContent = '0:00';
  if (R.tabId && R.via !== 'screen') chrome.tabs.sendMessage(R.tabId, { type: 'tools-destroy' }).catch(() => { });
  stopSource(); R.fx?.stop(); [R.cam, R.mic].forEach(m => m?.getTracks().forEach(t => t.stop()));
  R.fx = R.cam = R.mic = null; A.an = null; A.ac?.close().catch(() => {}); A.ac = null;
  if (!id) {
    srcState('none'); paintSetup();
    toast(writeErr ? 'Could not save recording. ' + writeErr.message : 'Nothing was recorded', {tone:'err',ms:8000}); return;
  }
  if (writeErr) await dialog({title:'Recording interrupted',text:'Part of the recording may be missing. ' + writeErr.message,actions:[{label:'Review recording',value:true,primary:true}]});
  location.href = 'editor.html#' + id;
}
const recordOrStop = () => R.state === 'countdown' ? R.cd?.(false) : R.state === 'idle' ? startRecord() : live() && Engine.stop();
const nextLayout = () => LAYOUTS[(LAYOUTS.indexOf(Engine.live?.layout || C.layout) + 1) % LAYOUTS.length];
function setLayout(l) { if (Engine.live?.editable) return; C.layout = l; save(); Engine.state === 'idle' ? (paintSetup(), layoutPreview()) : Engine.setLayout(l); }

/* ---------- controls ---------- */
$('#rec').onclick = recordOrStop;
$('#pz').onclick = () => Engine.toggle(); $('#st').onclick = () => Engine.stop();
$('#pmic').onclick = () => Engine.setMic(!Engine.live.mic); $('#pcam').onclick = () => Engine.setCam(!Engine.live.cam);
$('#play').onclick = e => { const b = e.target.closest('button'); if (b) setLayout(b.dataset.v); };
$('#mode').onclick = async e => {
  const b = e.target.closest('button'); if (!b || b.dataset.v === R.mode || R.state !== 'idle') return;
  const was = R.mode; R.mode = b.dataset.v; R.area = null; paintSetup();
  if (R.mode === 'screen') { stopSource(); srcState('none'); }
  else if (was === 'screen' || R.src !== 'live') await acquire();
  else srcState('live');
  if (R.mode === 'area' && R.src === 'live') pickArea();
};
$('#change').onclick = () => R.mode === 'screen' ? acquire() : R.mode === 'area' && R.src === 'live' ? pickArea() : chooseTab();
$('#retab').onclick = () => chooseTab();
$('#micOn').onchange = e => setMic(e.target.checked);
$('#editable').onchange = e => { C.editable = e.target.checked; save(); };
$('#camOn').onchange = e => setCam(e.target.checked);
$('#micDev').onchange = e => { C.devs.mic = e.target.value; save(); if (R.mic) setMic(true); };
$('#camDev').onchange = e => { C.devs.cam = e.target.value; save(); if (R.cam) setCam(true); };
$('#layout').onclick = e => { const b = e.target.closest('button'); if (b) setLayout(b.dataset.v); };
$('#size').onclick = e => { const b = e.target.closest('button'); if (b) { C.bubble.size = b.dataset.v; save(); paintSetup(); layoutPreview(); } };
$('#bg').onclick = e => { const b = e.target.closest('button'); if (!b) return; C.bg = b.dataset.v; save(); paintSetup(); if (C.bg === 'image') paintWalls(); camFx(); };
$('#sound').onchange = e => { C.sound = e.target.checked; save(); if (R.via === 'tab' && R.state === 'idle') acquire(); };
$('#quality').onclick = e => { const b = e.target.closest('button'); if (b) { C.quality = b.dataset.v; save(); paintSetup(); } };
$('#fps').onchange = e => { C.fps = +e.target.value; save(); hints(); };
$('#speed').onclick = e => { const b = e.target.closest('button'); if (b) { C.speed = b.dataset.v; save(); paintSetup(); pushCfg(); } };
$('#colors').onclick = e => { const b = e.target.closest('button'); if (b) { C.color = b.dataset.v; save(); paintSetup(); pushCfg(); } };
$('#pens').onclick = e => { const b = e.target.closest('button'); if (b) { C.pen = +b.dataset.v; save(); paintSetup(); pushCfg(); } };
$('#self').onchange = e => { C.self = e.target.checked; save(); };
$('#priv').onchange = e => { R.privacy = e.target.checked; chrome.storage.local.set({ privacy: R.privacy }); pushCfg(); };
$('#help').onclick = () => showKeys();
addEventListener('keydown', e => {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
  const run = { KeyP: live() && (() => Engine.toggle()), KeyL: R.cam && (() => setLayout(nextLayout())),
    KeyM: live() && Engine.live.hasMic && (() => Engine.setMic(!Engine.live.mic)), KeyH: live() && Engine.live.hasCam && (() => Engine.setCam(!Engine.live.cam)) }[e.code];
  if (run) { e.preventDefault(); run(); }
});
// The global Start/Stop shortcut, pressed while this page is the active tab.
chrome.runtime.onMessage.addListener(async m => { if (m.type === 'recorder-go' && m.tabId === (await chrome.tabs.getCurrent())?.id) recordOrStop(); });
addEventListener('beforeunload', e => { if (Engine.state !== 'idle') e.preventDefault(); });

/* ---------- keys ---------- */
let cmds = [];
const shortcut = n => cmds.find(c => c.name === n)?.shortcut || '';
const split = s => s.includes('+') ? s.split('+') : [...s];
async function recKeys() {
  cmds = await chrome.commands.getAll().catch(() => []);
  const k = shortcut('stop-recording'); $('#recKeys').replaceChildren(...k ? keys(split(k)) : []);
  $('#st').dataset.keys = k ? split(k).join(' ') : '';
}
function showKeys() {
  const row = (label, ks, sub) => h('div', { class: 'krow' }, h('span', { class: 'grow' }, label, sub && h('small', {}, sub)), h('span', { class: 'kk' }, ks.length ? keys(ks) : h('small', {}, 'Not set')));
  const alt = k => ['Alt', 'Shift', k], start = shortcut('stop-recording'), pause = shortcut('pause-recording');
  dialog({ title: 'Keyboard shortcuts', text: 'Drawing, blur and auto-scroll work on the recorded tab.', wide: true, body: h('div', { class: 'klist' },
    row('Start or stop recording', start ? split(start) : []), row('Pause or resume', pause ? split(pause) : alt('P')),
    row('Switch camera layout', alt('L')), row('Mute microphone', alt('M')), row('Hide camera', alt('H')),
    row('Draw with a pen', alt('A'), 'Each mark fades after a moment'), row('Draw an ellipse', alt('C')), row('Draw a rectangle', alt('X')),
    row('Blur something on the page', alt('B'), 'Then click it'), row('Auto-scroll', alt('S'), 'Press again or Esc to stop'),
    row('Start now during the countdown', ['Space']), row('Cancel the countdown', ['Esc'])),
  actions: [{ label: 'Change shortcuts', value: 'edit' }, { label: 'Done', value: null, primary: true }] })
    .then(v => v === 'edit' && chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}

/* ---------- boot ---------- */
(async () => {
  build(); await load(); paintSetup(); recKeys();
  if (!R.tabId) R.tabId = (await chrome.tabs.query({})).filter(t => okUrl(t.url)).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0]?.id || 0;
  if (R.tabId) { try { R.tab = tabInfo(await chrome.tabs.get(R.tabId)); } catch { R.tabId = 0; } }
  paintSrc(); speech(); await devices();
  if (C.bg === 'image') paintWalls();
  RecStore.recover().then(ids => ids.length && toast(`Recovered ${ids.length} unfinished recording${ids.length > 1 ? 's' : ''}. ${ids.length > 1 ? 'They are' : 'It is'} in Recordings.`, { ms: 6000 }));
  if (H.get('why')) toast(`One-click recording couldn’t start here (${H.get('why')}). Set it up and record from this page.`, { tone: 'err', ms: 7000 });
  const requested = {mic:C.mic, cam:C.cam};
  const ready = Promise.all([C.mic && !$('#micOn').disabled && setMic(true), C.cam && !$('#camOn').disabled && setCam(true)]);
  if (R.mode === 'screen') srcState('none');
  else { await acquire(); if (R.mode === 'area' && R.src === 'live' && H.get('auto') !== '1') pickArea(); }
  await ready;
  if (H.get('auto') === '1' && (R.mode !== 'screen' || (navigator.userActivation.isActive && !R.privacy)) &&
      (!requested.mic || R.mic) && (!requested.cam || R.cam)) startRecord();
})();

initPalette({
  trigger: '.topbar .grow',
  actions: () => [
    { id: 'recorder-go', title: R.state === 'idle' ? 'Start recording' : 'Stop recording', group: 'Recorder', icon: R.state === 'idle' ? 'circle' : 'square', kw: 'start stop record', run: recordOrStop },
    { id: 'recorder-layout', title: `Camera layout: ${LAYOUT[nextLayout()][0]}`, group: 'Recorder', icon: 'layout-template', kw: 'camera bubble side full', hidden: !R.cam || Engine.live?.editable, run: () => setLayout(nextLayout()) },
    { id: 'recorder-keys', title: 'Recorder shortcuts', group: 'Recorder', icon: 'keyboard', kw: 'keys help', run: showKeys },
  ],
});

// Hook for the engine benchmark and tests (module scope is not global).
Object.assign(globalThis, { Engine });
