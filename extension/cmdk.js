// Command palette UI, loaded on first use by palette.js.
// Global commands (pages, appearance, recent captures, recording controls) plus whatever the page registers.
// An action is { id, title, group, icon?, sub?, keys?, kw?, thumb?, swatch?, hidden?, keep?, transient?, run }.
// Titles are searched fuzzily; kw adds hidden synonyms; keep leaves the palette open after running (to compare looks).
import './cmdk.css';
import { DB, REC } from './db.js';
import { ACCENTS, setUI, toggleTheme, currentScheme } from './theme.js';
import { MOD } from './palette.js';

const PAGE = location.pathname.split('/').pop();
const IN_POPUP = PAGE === 'popup.html';
const RECENT_KEY = 'attn-cmdk-recent';

/* ---------- icons (24px stroke paths) ---------- */
const P = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  monitor: 'M3 5h18v11H3zM8 20h8M12 16v4', page: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  region: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4', tabs: 'M3 8h13v12H3zM8 8V4h13v13h-5',
  record: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', stop: 'M7 7h10v10H7z', pause: 'M8 5v14M16 5v14',
  studio: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3', film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h0', keyboard: 'M2 6h20v12H2zM6 10h0M10 10h0M14 10h0M18 10h0M7 14h10',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z', auto: 'M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18',
  pin: 'M12 16v5M8 3h8l-1 6 3 4H6l3-4z', import: 'M12 3v12M7 10l5 5 5-5M5 21h14', image: 'M3 4h18v16H3zM9 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM21 16l-5-5-8 9',
  play: 'M7 4l13 8-13 8z', scissors: 'M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14', download: 'M12 3v12M7 10l5 5 5-5M5 21h14', copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3', redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3', share: 'M4 12v8h16v-8M12 3v13M7 8l5-5 5 5',
  zip: 'M6 3h12v18H6zM12 3v2M12 7v2M12 11v2M11 15h2v3h-2z', tool: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z',
  look: 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.5-4-8.5-9-8.5z', panel: 'M3 4h18v16H3zM15 4v16',
  timer: 'M12 8v5l3 2M12 22a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 2h6', shield: 'M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z',
  arrow: 'M5 12h14M13 6l6 6-6 6',
};
const NS = 'http://www.w3.org/2000/svg';
function icon(name) {
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', P[name] || P.arrow); s.append(p); return s;
}
const h = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k != null && k !== '')); return e; };

/* ---------- fuzzy matching ---------- */
// Subsequence match with bonuses for word starts and runs; a contiguous match always ranks first. Returns { score, hits } or null.
export function fuzzy(query, text) {
  const q = query.toLowerCase().replace(/\s+/g, ''), t = text.toLowerCase();
  if (!q) return { score: 0, hits: [] };
  const exact = t.indexOf(q);
  if (exact >= 0) {
    const start = exact === 0 || /[\s:·\-_/.(]/.test(t[exact - 1]);
    return { score: 100 + q.length * 6 + (start ? 40 : 0) - exact * .5 - t.length * .05, hits: [...Array(q.length)].map((_, i) => exact + i) };
  }
  let qi = 0, score = 0, last = -2; const hits = [];
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue;
    const start = i === 0 || /[\s:·\-_/.(]/.test(t[i - 1]);
    score += 1 + (i === last + 1 ? 4 : 0) + (start ? 6 : 0); hits.push(i); last = i; qi++;
  }
  return qi === q.length ? { score: score - t.length * .05 - (hits[0] || 0) * .2, hits } : null;
}

/* ---------- global commands ---------- */
const done = () => { if (IN_POPUP) window.close(); };
async function openPage(path) {
  const url = chrome.runtime.getURL(path), [ex] = path.includes('#') ? [] : await chrome.tabs.query({ url });
  if (ex) { await chrome.tabs.update(ex.id, { active: true }); await chrome.windows.update(ex.windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
  done();
}
const studio = id => { chrome.runtime.sendMessage({ type: 'open', id }); done(); };
const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`; };

async function globalActions() {
  const A = [];
  const nav = (id, title, ic, path, run, kw = '') => { if (PAGE !== path) A.push({ id, title, group: 'Go to', icon: ic, kw, run }); };
  nav('go-studio', 'Open Studio', 'studio', 'studio.html', () => studio(''), 'editor screenshots images photos');
  nav('go-pinned', 'Open pinned screenshots', 'pin', '-', () => studio('pinned'), 'kept saved');
  nav('go-import', 'Import a file', 'import', '-', () => studio('import'), 'open upload image picture');
  nav('go-recordings', 'Open Recordings', 'film', 'recordings.html', () => openPage('recordings.html'), 'videos library');
  nav('go-recorder', 'Open the recorder', 'record', 'recorder.html', () => openPage('recorder.html'), 'record screen video camera');
  nav('go-settings', 'Open Settings', 'gear', 'options.html', () => openPage('options.html'), 'options preferences storage');
  nav('go-help', 'Open Help', 'help', 'help.html', () => openPage('help.html'), 'guide docs how');
  A.push({ id: 'go-keys', title: 'Change keyboard shortcuts', group: 'Go to', icon: 'keyboard', kw: 'hotkeys keys bindings', run: () => { chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); done(); } });

  const scheme = currentScheme();
  A.push({ id: 'ui-toggle', title: scheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', group: 'Appearance', icon: scheme === 'dark' ? 'sun' : 'moon', kw: 'theme mode night day', run: toggleTheme, keep: true });
  A.push({ id: 'ui-auto', title: 'Theme: follow system', group: 'Appearance', icon: 'auto', kw: 'auto theme', run: () => setUI({ theme: 'auto' }), keep: true });
  for (const a of ACCENTS) A.push({ id: 'accent-' + a.h, title: `Accent: ${a.name}`, group: 'Appearance', swatch: a.h, kw: 'colour color theme', run: () => setUI({ accent: a.h }), keep: true });

  const { recState: r } = await chrome.storage.session.get('recState');
  if (r && r.s !== 'starting') {
    A.push({ id: 'rec-pause', title: r.s === 'paused' ? 'Resume recording' : 'Pause recording', group: 'Recording', icon: r.s === 'paused' ? 'play' : 'pause', run: () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'pause' }) });
    A.push({ id: 'rec-stop', title: 'Stop recording', group: 'Recording', icon: 'stop', run: () => { chrome.runtime.sendMessage({ type: 'recctl', cmd: 'stop' }); done(); } });
  }

  const [frames, recs] = await Promise.all([DB.all().catch(() => []), REC.all().catch(() => [])]);
  frames.sort((a, b) => b.created - a.created).slice(0, 8).forEach(f => A.push({ id: 'shot-' + f.id, title: f.name || 'Screenshot', sub: `${f.w} × ${f.h} · ${ago(f.created)}${f.pinned ? ' · pinned' : ''}`,
    group: 'Screenshots', thumb: f.thumb || f.src, icon: 'image', kw: 'screenshot capture', run: () => studio(f.id), transient: true }));
  recs.sort((a, b) => b.created - a.created).slice(0, 5).forEach(v => A.push({ id: 'rec-' + v.id, title: v.name || 'Recording', sub: `${Math.round(v.duration || 0)} s · ${ago(v.created)}`,
    group: 'Recordings', icon: 'film', kw: 'video recording edit', run: () => openPage('editor.html#' + v.id), transient: true }));
  return A;
}

/* ---------- palette UI ---------- */
let dlg, input, list, state = { items: [], sel: 0, all: [] }, pageActions = () => [], urls = new Map();
// One object URL per thumbnail for as long as the palette is open, however often the list re-renders.
const thumbUrl = blob => { let u = urls.get(blob); if (!u) urls.set(blob, u = URL.createObjectURL(blob)); return u; };
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
const remember = id => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recent().filter(x => x !== id)].slice(0, 6))); } catch { } };

function build() {
  dlg = h('dialog', 'cmdk'); dlg.setAttribute('aria-label', 'Command palette');
  input = h('input'); Object.assign(input, { type: 'text', placeholder: 'Search commands, captures and settings…', spellcheck: false, autocomplete: 'off' });
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', 'cmdk-list'); input.setAttribute('aria-expanded', 'true');
  list = h('div', 'cmdk-list'); list.id = 'cmdk-list'; list.setAttribute('role', 'listbox');
  const foot = h('div', 'cmdk-foot', h('span', '', h('kbd', '', '↑'), h('kbd', '', '↓'), ' to move'), h('span', '', h('kbd', '', '↵'), ' to run'), h('span', '', h('kbd', '', 'Esc'), ' to close'));
  dlg.append(h('div', 'cmdk-box', h('label', 'cmdk-in', icon('search'), input, h('kbd', '', `${MOD} K`)), list, foot));
  document.body.append(dlg);
  input.addEventListener('input', () => { state.sel = 0; render(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) { e.preventDefault(); move(-1); }
    else if (e.key === 'PageDown') { e.preventDefault(); move(8); } else if (e.key === 'PageUp') { e.preventDefault(); move(-8); }
    else if (e.key === 'Enter') { e.preventDefault(); exec(state.items[state.sel]); }
  });
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); }); // a click on the backdrop
  dlg.addEventListener('close', () => { urls.forEach(u => URL.revokeObjectURL(u)); urls.clear(); });
}
function move(d) { if (!state.items.length) return; state.sel = Math.max(0, Math.min(state.items.length - 1, state.sel + d)); paintSel(true); }
function paintSel(scroll) {
  list.querySelectorAll('.cmdk-it').forEach((el, i) => {
    const on = i === state.sel; el.setAttribute('aria-selected', on);
    if (on) { input.setAttribute('aria-activedescendant', el.id); if (scroll) el.scrollIntoView({ block: 'nearest' }); }
  });
}
// Title with the matched letters marked.
function title(text, hits) {
  const s = h('b'); if (!hits?.length) { s.textContent = text; return s; }
  const set = new Set(hits); let run = '';
  const flush = on => { if (!run) return; s.append(on ? h('mark', '', run) : run); run = ''; };
  [...text].forEach((ch, i) => { const on = set.has(i), prev = set.has(i - 1); if (i && on !== prev) flush(prev); run += ch; });
  flush(set.has(text.length - 1)); return s;
}
function render() {
  const q = input.value.trim(); let items;
  if (q) {
    items = state.all.map(a => {
      const m = fuzzy(q, a.title), k = !m && a.kw ? fuzzy(q, a.kw) : null;
      return m ? { ...a, score: m.score + (a.boost || 0), hits: m.hits } : k ? { ...a, score: k.score * .5 + (a.boost || 0) - 20, hits: [] } : null;
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 60);
  } else {
    const rec = recent().map(id => state.all.find(a => a.id === id && !a.transient)).filter(Boolean).map(a => ({ ...a, group: 'Recent' }));
    const ids = new Set(rec.map(a => a.id));
    items = [...rec, ...state.all.filter(a => !ids.has(a.id))];
  }
  state.items = items; list.replaceChildren();
  if (!items.length) { list.append(h('div', 'cmdk-empty', `Nothing matches “${q}”`)); return; }
  let group = null;
  items.forEach((a, i) => {
    if (!q && a.group !== group) { group = a.group; list.append(h('div', 'cmdk-g', group)); }
    let lead;
    if (a.thumb) { const img = h('img'); img.src = thumbUrl(a.thumb); img.alt = ''; img.decoding = 'async'; lead = h('span', 'cmdk-ic thumb', img); }
    else if (a.swatch != null) { lead = h('span', 'cmdk-ic sw', h('i')); lead.style.setProperty('--ah', a.swatch); }
    else lead = h('span', 'cmdk-ic', icon(a.icon));
    const keys = a.keys ? h('span', 'cmdk-keys', ...[].concat(a.keys).map(k => h('kbd', '', k))) : null;
    const tag = q && a.group ? h('span', 'cmdk-tag', a.group) : null;
    const row = h('div', 'cmdk-it', lead, h('span', 'cmdk-t', title(a.title, a.hits), a.sub ? h('small', '', a.sub) : null), tag, keys);
    row.id = 'cmdk-o' + i; row.setAttribute('role', 'option');
    row.addEventListener('pointermove', () => { if (state.sel !== i) { state.sel = i; paintSel(false); } });
    row.addEventListener('click', () => exec(a));
    list.append(row);
  });
  paintSel(false); list.scrollTop = 0;
}
async function exec(a) {
  if (!a) return;
  remember(a.id);
  if (a.keep) { await a.run(); state.all = await gather(); render(); input.select(); return; }
  close(); await new Promise(r => requestAnimationFrame(r)); a.run();
}
async function gather() {
  let page = []; try { page = (await pageActions()) || []; } catch (e) { console.warn('Command palette: page actions failed', e); }
  return [...page.filter(a => !a.hidden).map(a => ({ boost: 4, ...a })), ...await globalActions()];
}
export async function openPalette(prefill = '') {
  if (!dlg) build();
  if (dlg.open) { input.select(); return; }
  state.all = await gather(); input.value = prefill; state.sel = 0; render();
  dlg.showModal(); input.focus();
}
export function close() { if (dlg?.open) dlg.close(); }
export const isOpen = () => !!dlg?.open;
export function setPageActions(fn) { if (fn) pageActions = fn; }
// Build the (closed) dialog ahead of time so the first open only has to fill it.
export function warm() { if (!dlg) build(); }
