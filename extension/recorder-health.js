// Recorder telemetry never leaves this extension page. No media streams are sent to the floating controls.
import { $, $$, clock, toast } from './ui.js';
import { Engine } from './engine.js';
import { recStatus, bytes, span } from './rec-status.js';

const pill = $('#pill'), wave = $('#wave');
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const active = () => ['paused', 'recording'].includes(Engine.state);
let pip = null, hideTimer, clockTimer, stamp = -Infinity, low = false;
function wake() {
  pill.classList.remove('quiet');
  clearTimeout(hideTimer);
  if (Engine.state === 'recording') hideTimer = setTimeout(() => pill.classList.add('quiet'), 2800);
}
pill.addEventListener('pointerenter', wake);
pill.addEventListener('pointerleave', wake);
pill.addEventListener('focusin', wake);
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

async function storage() {
  if (active() && Engine.session?.left != null) return; // while recording, the engine says how long is left
  if (performance.now() - stamp < 8000 || !navigator.storage?.estimate) return;
  stamp = performance.now();
  try {
    const {usage, quota} = await navigator.storage.estimate(); if (!quota) return;
    const left = Math.max(0, quota - (usage || 0));
    low = left < 256 * 2 ** 20;
    $('#storage').classList.toggle('low', low);
    setText($('#freeSpace'), (low ? 'Low storage · ' : '') + 'About ' + bytes(left) + ' available locally');
  } catch { /* Storage estimates are optional. */ }
}
storage();
export function signal(text, state = '') {
  $('#signal').className = state;
  setText($('#signalText'), text);
}
function tick() {
  const now = clock(Engine.elapsed());
  setText($('#tm'), now); setText($('#elapsed'), now);
  if (pip && !pip.closed) setText(pip.document.getElementById('tm'), now);
}
function syncFloat() {
  if (!pip || pip.closed) return;
  const said = pip.document.getElementById('pstat'); said.className = $('#pstat').className; setText(said.querySelector('span'), $('#pstat span').textContent);
  for (const id of ['pz','pmic','pcam','st']) {
    const button = $('#' + id), clone = pip.document.getElementById(id);
    clone.hidden = button.hidden; clone.className = button.className;
    clone.setAttribute('aria-label', button.ariaLabel); clone.title = button.ariaLabel;
    const use = button.querySelector('use');
    if (use) clone.querySelector('use').setAttribute('href', new URL(use.getAttribute('href'), location.href));
  }
  pip.document.getElementById('pill').classList.toggle('paused', Engine.state === 'paused');
  tick();
}
$('#pop').hidden = !window.documentPictureInPicture?.requestWindow;
$('#pop').onclick = async () => {
  if (pip && !pip.closed) { pip.close(); return; }
  try {
    const w = await window.documentPictureInPicture.requestWindow({width: 380, height: 62});
    if (!active()) { w.close(); return; }
    pip = w;
    w.addEventListener('pagehide', () => { if (pip === w) pip = null; }, {once:true});
    const d = w.document;
    d.title = 'Attention · Recording';
    d.documentElement.dataset.theme = document.documentElement.dataset.theme || 'auto';
    for (const sheet of document.querySelectorAll('link[rel=stylesheet]')) {
      const link = d.createElement('link'); link.rel = 'stylesheet'; link.href = sheet.href; d.head.append(link);
    }
    const bar = d.createElement('div'); bar.id = 'pill'; bar.className = 'hud';
    const said = $('#pstat').cloneNode(true); for (const a of ['aria-expanded', 'aria-controls', 'title']) said.removeAttribute(a); said.disabled = true; bar.append($('.clock', pill).cloneNode(true), said);
    for (const id of ['pz','pmic','pcam','st']) {
      const node = $('#' + id).cloneNode(true);
      node.onclick = () => { if (active()) $('#' + id).click(); };
      bar.append(node);
    }
    d.body.className = 'compact-remote'; d.body.append($('#icons').cloneNode(true), bar); syncFloat();
  } catch { toast('Floating controls are unavailable. Use the recorder controls or shortcuts.'); }
};
// The details behind the short status: where it is saved, its sound and its frames.
const stat = $('#pstat'), more = $('#healthBox'); const open = on => { more.hidden = !on; stat.setAttribute('aria-expanded', String(on)); };
stat.onclick = () => { open(more.hidden); wake(); }; pill.addEventListener('keydown', e => { if (e.key === 'Escape' && !more.hidden) { e.stopPropagation(); open(false); stat.focus(); } }); document.addEventListener('pointerdown', e => { if (!more.hidden && !more.contains(e.target) && !stat.contains(e.target)) open(false); });
export function health(data = {}) {
  if (!active()) return;
  const live = Engine.live, now = recStatus(data, live, Engine.state), paused = Engine.state === 'paused'; low = now.storage.warn;
  setText($('#written'), data.bytes ? bytes(data.bytes) : 'Waiting…'); setText($('#rate'), now.frames.text);
  if (data.left != null) { $('#storage').classList.toggle('low', low); setText($('#freeSpace'), now.storage.text); }
  setText($('#room'), data.left != null ? span(Math.min(data.left, 359940)) : 'Measuring…'); $('#room').classList.toggle('warn', low);
  const msg = $('#healthMsg'); msg.classList.toggle('warn', now.warn); setText(msg, now.message);
  stat.classList.toggle('warn', now.warn); setText($('span', stat), now.warn ? now.short : 'Good'); stat.setAttribute('aria-label', 'Recording health: ' + now.message);
  for (const k of ['storage', 'sound', 'frames']) { const row = $(`[data-health=${k}]`, more); row.classList.toggle('warn', now[k].warn); setText($('b', row), now[k].text.replace(/^Room for about (.*) more$/, '$1 left')); setText($('small', row), now[k].detail); }
  signal(paused ? 'Paused' : now.warn ? 'Recording · ' + now.short : 'Recording', paused || now.warn ? 'warn' : 'recording');
  storage(); tick(); if (pip) syncFloat();
}
export function session(name, isScreen) {
  const on = active(), state = Engine.live;
  $('#session').hidden = !on; pill.classList.toggle('paused', Engine.state === 'paused');
  clearInterval(clockTimer); clearTimeout(hideTimer);
  if (!on) { open(false); if (pip && !pip.closed) pip.close(); return; }
  $('#sessionName').textContent = name; $('#session .shortcuts').hidden = isScreen;
  $$('[data-channel]').forEach(e => e.hidden = e.dataset.channel === 'mic' ? !state.hasMic : !state.hasCam);
  $('#liveCam').textContent = !state.cam ? 'Hidden' : state.editable ? 'Editable' :
    state.layout === 'bubble' ? 'Bubble' : state.layout === 'side' ? 'Side by side' : 'Camera only';
  $('#liveMic').textContent = state.micLost != null ? 'Disconnected' : state.mic ? 'On' : 'Muted';
  $('#play').hidden = !state.hasCam || state.editable;
  health(Engine.session?.health); wake(); syncFloat();
  if (Engine.state === 'recording') clockTimer = setInterval(tick, 500);
}
export function meter(audio) {
  const analyser = audio.an, buf = new Uint8Array(analyser.fftSize), bar = $('#lvl'), ctx = wave.getContext('2d');
  const peaks = new Float32Array(19);
  let level = 0, last = -Infinity;
  const step = t => {
    if (audio.an !== analyser) return;
    requestAnimationFrame(step);
    if (t - last < 50) return;
    last = t;
    const on = !active() || Engine.live?.mic;
    let m = 0;
    if (on) {
      analyser.getByteTimeDomainData(buf);
      for (const v of buf) m = Math.max(m, Math.abs(v - 128));
    }
    level = Math.max(m / 128, level * .8);
    const dB = m ? Math.round(20 * Math.log10(m / 128)) : -Infinity;
    const label = !on ? 'Muted' : (Number.isFinite(dB) ? dB : '−∞') + ' dB';
    bar.style.transform = 'scaleX(' + Math.max(0, 1 + 20 * Math.log10(level || .0001) / 54) + ')';
    const out = active() ? $('#liveMic') : $('#db');
    setText(out, label); out.classList.toggle('hot', dB > -3);
    if (!active()) return;
    peaks.copyWithin(0,1); peaks[18] = level;
    ctx.clearRect(0,0,112,44);
    ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.beginPath();
    ctx.strokeStyle = getComputedStyle(out).color;
    peaks.forEach((v,i) => { const y = 1 + 18 * Math.sqrt(v); ctx.moveTo(2 + 6*i,22-y); ctx.lineTo(2 + 6*i,22+y); });
    ctx.stroke();
  };
  requestAnimationFrame(step);
}
