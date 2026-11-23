import './theme.js';
import { initPalette } from './palette.js';
import { REC, RecStore } from './db.js';
import { saveBlob } from './save.js';
import { GIFEncoder, quantize, applyPalette } from './gifenc.esm.js';
const g = document.getElementById('g'), fmt = s => { s = Math.round(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const mk = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); c.forEach(x => e.append(x)); return e; };
const ext = r => (r.mime || r.blob.type || '').includes('mp4') ? 'mp4' : 'webm';
const safe = n => n.replace(/[\\/:*?"<>|]/g, '-');
const save = (blob, name) => saveBlob(blob, name); // folder, name and Ask-where-to-save come from Settings
const SIZES = { s: [480, 8], m: [640, 10], l: [800, 15] };
function fixDur(v) { v.addEventListener('loadedmetadata', () => { if (v.duration === Infinity) { v.currentTime = 1e7; v.addEventListener('timeupdate', () => v.currentTime = 0, { once: true }); } }, { once: true }); }

async function makeGif(r, key, onProg) {
  const [maxW, fps] = SIZES[key], v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(r.blob);
  await new Promise(res => v.onloadedmetadata = res);
  if (v.duration === Infinity) { v.currentTime = 1e7; await new Promise(res => v.addEventListener('timeupdate', res, { once: true })); }
  const dur = Number.isFinite(v.duration) ? v.duration : r.duration, w = Math.min(maxW, v.videoWidth), h = Math.round(w * v.videoHeight / v.videoWidth);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
  const gif = GIFEncoder(), n = Math.min(Math.floor(dur * fps), 900);
  for (let i = 0; i < n; i++) {
    v.currentTime = i / fps; await new Promise(res => v.addEventListener('seeked', res, { once: true }));
    x.drawImage(v, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, pal = quantize(d, 256);
    gif.writeFrame(applyPalette(d, pal), w, h, { palette: pal, delay: Math.round(1000 / fps) });
    onProg(i + 1, n); if (i % 5 === 0) await new Promise(res => setTimeout(res));
  }
  gif.finish(); URL.revokeObjectURL(v.src);
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
async function load() {
  await RecStore.recover().catch(() => { });
  const all = (await REC.all()).sort((a, b) => b.created - a.created), id = location.hash.slice(1);
  const { store = {} } = await chrome.storage.local.get('store'), rk = store.recKeep || 'day';
  document.getElementById('ret').textContent = rk === 'never' ? 'Kept in this browser until you delete them.' : `Temporary copies, cleared after ${rk === 'day' ? '24 hours' : '7 days'}. Download the ones you want to keep, or tick Keep.`;
  document.getElementById('e').style.display = all.length ? 'none' : 'block';
  g.replaceChildren(...all.map(r => {
    const v = mk('video', { controls: true, preload: 'metadata', src: URL.createObjectURL(r.blob) }); fixDur(v);
    const n = mk('input', { type: 'text', value: r.name, onchange: () => { r.name = n.value; REC.put(r); } });
    const st = mk('div', { className: 'st' });
    const sel = mk('select', {}, ...[['s', 'Small GIF'], ['m', 'Medium GIF'], ['l', 'Large GIF']].map(([k, t]) => mk('option', { value: k, textContent: t })));
    sel.value = 'm';
    const gifBtn = mk('button', { textContent: 'Make GIF' });
    gifBtn.onclick = async () => {
      gifBtn.disabled = true; st.textContent = 'Preparing GIF…';
      try {
        const blob = await makeGif(r, sel.value, (i, t) => st.textContent = `Making GIF… ${Math.round(i / t * 100)}%`);
        st.replaceChildren(`GIF ready (${(blob.size / 1048576).toFixed(1)} MB). `,
          mk('button', { textContent: 'Download GIF', onclick: () => save(blob, safe(r.name) + '.gif') }));
      } catch (e) { st.textContent = 'GIF failed: ' + e.message; }
      gifBtn.disabled = false;
    };
    const keep = mk('input', { type: 'checkbox', checked: !!r.keep, onchange: () => { r.keep = keep.checked; REC.put(r); } });
    const bar = mk('div', { className: 'bar' },
      mk('button', { textContent: 'Edit', onclick: () => window.open('editor.html#' + r.id) }),
      mk('button', { textContent: 'Download', onclick: () => save(r.blob, safe(r.name) + '.' + ext(r)) }), gifBtn, sel,
      mk('button', { textContent: 'Delete', onclick: async () => { if (confirm('Delete this recording?')) { await REC.del(r.id); await chrome.storage.local.remove('edit_' + r.id); load(); } } }),
      mk('label', { className: 'k' }, keep, 'Keep'));
    const b = mk('div', { className: 'b' }, n, mk('div', { className: 'm', textContent: `${fmt(r.duration)} · ${r.w}×${r.h} · ${(r.size / 1048576).toFixed(1)} MB${r.recovered ? ' · recovered after a crash' : ''}${(r.events || []).some(e => e.k === 'click') ? ' · clicks recorded' : ''}` }), bar, st);
    const card = mk('div', { className: 'c' + (r.id === id ? ' on' : '') }, v, b);
    return card;
  }));
}
load();

// Hooks for the end-to-end tests (module scope is not global).
Object.assign(globalThis, { REC });

initPalette({ trigger: 'header > span', triggerClass: 'icon-only' });
