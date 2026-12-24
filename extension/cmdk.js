// Command palette UI, loaded on first use by palette.js.
// Global commands (pages, Library filters, appearance, recent captures, recording controls) plus whatever the page registers.
// An action is { id, title, group, icon?, sub?, keys?, kw?, thumb?, swatch?, hidden?, keep?, transient?, run }.
// icon is a Lucide name from the sprite. Titles are searched fuzzily; kw adds hidden synonyms; keep leaves the palette open
// after running (to compare looks and accents); transient leaves the action out of Recent.
const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('./cmdk.css', import.meta.url).href; document.head.append(css);
import { DB, REC } from './db.js';
import { ACCENTS, setUI, toggleTheme, currentScheme } from './theme.js';
import { h, icon, keys, ago } from './ui.js';

const PAGE = location.pathname.split('/').pop();
const IN_POPUP = PAGE === 'popup.html';
const RECENT_KEY = 'attn-cmdk-recent';
// Pages written for the earlier icon set still name these; they map onto the sprite.
const ALIAS = { tool: 'pen-line', look: 'palette', panel: 'panel-right', page: 'file-text', region: 'square-dashed-mouse-pointer', tabs: 'app-window',
  record: 'circle', stop: 'square', studio: 'pencil', gear: 'settings-2', help: 'circle-help', auto: 'sun-moon', import: 'upload', zip: 'archive',
  undo: 'undo-2', redo: 'redo-2', share: 'share-2', trash: 'trash-2', shield: 'shield-check', arrow: 'arrow-right' };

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
// Focuses the page's tab if one is open (tab URL queries ignore the #fragment, which is then updated), otherwise opens it.
async function openPage(path) {
  const url = chrome.runtime.getURL(path), [ex] = await chrome.tabs.query({ url: url.split('#')[0] });
  if (ex) { await chrome.tabs.update(ex.id, { url, active: true }); await chrome.windows.update(ex.windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
  done();
}
const studio = id => { chrome.runtime.sendMessage({ type: 'open', id }); done(); };

async function globalActions() {
  const A = [];
  const nav = (id, title, ic, path, run, kw = '') => { if (PAGE !== path) A.push({ id, title, group: 'Go to', icon: ic, kw, run }); };
  nav('go-projects', 'Open Projects', 'folder-open', 'projects.html', () => openPage('projects.html'), 'workspace backup restore');
  nav('go-library', 'Open Library', 'library-big', 'library.html', () => openPage('library.html'), 'screenshots recordings captures history gallery all');
  A.push({ id: 'go-shots', title: 'Library: Screenshots', group: 'Go to', icon: 'image', kw: 'images pictures captures', run: () => openPage('library.html#shots') });
  A.push({ id: 'go-recordings', title: 'Library: Recordings', group: 'Go to', icon: 'film', kw: 'videos', run: () => openPage('library.html#recordings') });
  A.push({ id: 'go-pinned', title: 'Library: Pinned', group: 'Go to', icon: 'pin', kw: 'saved starred favourites', run: () => openPage('library.html#pinned') });
  nav('go-studio', 'Open Studio', 'pencil', 'studio.html', () => studio(''), 'editor screenshots images photos');
  nav('go-import', 'Import a file', 'upload', '-', () => studio('import'), 'open upload image picture');
  nav('go-recorder', 'Open the recorder', 'circle', 'recorder.html', () => openPage('recorder.html'), 'record screen video camera');
  nav('go-settings', 'Open Settings', 'settings-2', 'options.html', () => openPage('options.html'), 'options preferences storage');
  nav('go-help', 'Open Help', 'circle-help', 'help.html', () => openPage('help.html'), 'guide docs how');
  A.push({ id: 'go-new', title: 'What’s new in Attention', group: 'Go to', icon: 'gift', kw: 'changes release notes update version', run: () => openPage('help.html#whats-new') });
  A.push({ id: 'go-keys', title: 'Change keyboard shortcuts', group: 'Go to', icon: 'keyboard', kw: 'hotkeys keys bindings', run: () => { chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); done(); } });

  const scheme = currentScheme(), compact = document.documentElement.dataset.compact === 'true';
  A.push({id:'ui-compact', title:compact?'Use full-size popup':'Use compact popup', group:'Appearance', icon:'unfold-vertical', kw:'density toolbar size spacing', run:()=>setUI({compact:!compact}),keep:true});
  A.push({ id: 'ui-toggle', title: scheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', group: 'Appearance', icon: scheme === 'dark' ? 'sun' : 'moon', kw: 'theme mode night day', run: toggleTheme, keep: true });
  for (const [theme, name] of [['light','Porcelain'],['dark','Obsidian'],['midnight','Midnight']]) {
    A.push({ id: 'ui-' + theme, title: 'Use ' + name, group: 'Appearance', icon: theme === 'light' ? 'sun' : 'moon', kw: 'theme colour appearance', run: () => setUI({ theme }), keep: true });
  }
  A.push({ id: 'ui-auto', title: 'Theme: follow system', group: 'Appearance', icon: 'sun-moon', kw: 'auto theme', run: () => setUI({ theme: 'auto' }), keep: true });
  for (const a of ACCENTS) A.push({ id: 'accent-' + a.h, title: `Accent: ${a.name}`, group: 'Appearance', swatch: a, kw: 'colour color theme', run: () => setUI({ accent: a.h }), keep: true });

  const { recState: r } = await chrome.storage.session.get('recState');
  if (r && r.s !== 'starting') {
    A.push({ id: 'rec-pause', title: r.s === 'paused' ? 'Resume recording' : 'Pause recording', group: 'Recording', icon: r.s === 'paused' ? 'play' : 'pause', run: () => chrome.runtime.sendMessage({ type: 'recctl', cmd: 'pause' }) });
    A.push({ id: 'rec-stop', title: 'Stop recording', group: 'Recording', icon: 'square', run: () => { chrome.runtime.sendMessage({ type: 'recctl', cmd: 'stop' }); done(); } });
  }

  const [frames, recs] = await Promise.all([DB.recent(8).catch(() => []), REC.recent(5).catch(() => [])]);
  frames.forEach(f => A.push({ id: 'shot-' + f.id, title: f.name || 'Screenshot', sub: `${f.w} × ${f.h} · ${ago(f.created)}${f.pinned ? ' · pinned' : ''}`,
    group: 'Screenshots', thumb: f.thumb || f.src, icon: 'image', kw: 'screenshot capture', run: () => studio(f.id), transient: true }));
  recs.forEach(v => A.push({ id: 'rec-' + v.id, title: v.name || 'Recording', sub: `${Math.round(v.duration || 0)} s · ${ago(v.created)}`,
    group: 'Recordings', thumb: v.thumb, icon: 'film', kw: 'video recording edit', run: () => openPage('editor.html#' + v.id), transient: true }));
  return A;
}

/* ---------- palette UI ---------- */
let dlg, input, list, state = { items: [], sel: 0, all: [] }, pageActions = () => [], urls = new Map();
// One object URL per thumbnail for as long as the palette is open, however often the list re-renders.
const thumbUrl = blob => { let u = urls.get(blob); if (!u) urls.set(blob, u = URL.createObjectURL(blob)); return u; };
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
const remember = id => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recent().filter(x => x !== id)].slice(0, 6))); } catch { } };

function build() {
  input = h('input', { type: 'text', placeholder: IN_POPUP ? 'Search commands…' : 'Search commands, captures and settings…', autocomplete: 'off', role: 'combobox',
    'aria-controls': 'cmdk-list', 'aria-expanded': 'true', 'aria-label': 'Command', oninput: () => { state.sel = 0; render(); } });
  input.spellcheck = false;
  list = h('div', { class: 'cmdk-list', id: 'cmdk-list', role: 'listbox' });
  const hint = (k, t) => h('span', {}, keys(k), t);
  dlg = h('dialog', { class: 'cmdk', 'aria-label': 'Command palette' },
    h('div', { class: 'cmdk-box' },
      h('label', { class: 'cmdk-in' }, icon('search', 'i lg'), input),
      list,
      h('footer', { class: 'cmdk-foot' }, h('img', { src: '/icons/48.png', alt: '' }), h('b', {}, 'Attention'),
        h('span', { class: 'grow' }), hint(['Up', 'Down'], 'Move'), hint('Enter', 'Run'), hint('Esc', 'Close'))));
  document.body.append(dlg);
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
  const flush = on => { if (!run) return; s.append(on ? h('mark', {}, run) : run); run = ''; };
  [...text].forEach((ch, i) => { const on = set.has(i), prev = set.has(i - 1); if (i && on !== prev) flush(prev); run += ch; });
  flush(set.has(text.length - 1)); return s;
}
function lead(a) {
  if (a.thumb) return h('span', { class: 'cmdk-ic thumb' }, h('img', { src: thumbUrl(a.thumb), alt: '', decoding: 'async' }));
  if (a.swatch) return h('span', { class: 'cmdk-ic sw', style: `--sw-h:${a.swatch.h};--sw-c:${a.swatch.c}` }, h('i'));
  return h('span', { class: 'cmdk-ic' }, icon(ALIAS[a.icon] || a.icon || 'arrow-right'));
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
  if (!items.length) { list.append(h('div', { class: 'cmdk-empty' }, h('b', {}, `Nothing matches “${q}”`), h('small', {}, 'Try fewer letters, or a word like “record”, “dark” or “settings”.'))); return; }
  let group = null;
  items.forEach((a, i) => {
    if (!q && a.group !== group) { group = a.group; list.append(h('div', { class: 'cmdk-g eyebrow', role: 'presentation' }, group)); }
    list.append(h('div', { class: 'cmdk-it', id: 'cmdk-o' + i, role: 'option', onclick: () => exec(a),
      onpointermove: () => { if (state.sel !== i) { state.sel = i; paintSel(false); } } },
    lead(a), h('span', { class: 'cmdk-t' }, title(a.title, a.hits), a.sub && h('small', {}, a.sub)),
    q && a.group && h('span', { class: 'cmdk-tag' }, a.group), a.keys && h('span', { class: 'cmdk-keys' }, keys([].concat(a.keys)))));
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
  const shared = globalActions();
  let page = []; try { page = (await pageActions()) || []; } catch (e) { console.warn('Command palette: page actions failed', e); }
  return [...page.filter(a => !a.hidden).map(a => ({ boost: 4, ...a })), ...await shared];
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
