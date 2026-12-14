// Library: every screenshot and recording in one place, grouped by day, as a grid or a list, with search, views, sites,
// multi-select and bulk actions. Each item's card is built once and moved between views, so typing in the search box never
// rebuilds hundreds of thumbnails.
import { $, $$, h, icon, keys, menu, toast, clock, ago, MOD } from './ui.js';
import { initPalette } from './palette.js';
import { DB, REC, RecStore, makeThumb } from './db.js';
import { saveBlob } from './save.js';

const DAY = 864e5, HOUR = 36e5, PREFS = 'attn-library';
const grid = $('#grid'), q = $('#q');
// items: id → { id, kind: 'shot' | 'rec', r: the stored record, el: its card, url: thumbnail object URL, head, hay: search text }
const S = { items: new Map(), view: [], show: 'all', site: '', terms: [], re: null, sel: new Set(), last: null, cur: null, packing: false,
  keep: {}, fmt: 'png', keys: {}, sort: 'newest', layout: 'grid' };
try { Object.assign(S, JSON.parse(localStorage.getItem(PREFS))); } catch { }
// Hooks for the end-to-end tests (module scope is not global).
Object.assign(globalThis, { DB, REC, S });

/* ---------- what an item is ---------- */
const isRec = it => it.kind === 'rec';
const store = it => isRec(it) ? REC : DB;
const kept = it => !!(isRec(it) ? it.r.keep : it.r.pinned);
const urlOf = it => (isRec(it) ? it.r.page?.url : it.r.url) || '';
const titleOf = it => (isRec(it) ? it.r.page?.title : it.r.title) || '';
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const site = it => hostOf(urlOf(it)) || (isRec(it) && it.r.mode === 'screen' ? 'Screen' : '');
const siteLabel = s => s === 'Screen' ? 'Screen recordings' : s;
const words = it => isRec(it) ? (it.r.transcript || []).map(p => p.text).join(' ') : (it.r.text || []).map(l => l.s).join(' ');
const nameOf = it => it.r.name || (isRec(it) ? 'Recording' : 'Screenshot');
const bytes = it => isRec(it) ? it.r.size || it.r.blob?.size || 0 : (it.r.src?.size || 0) + (it.r.thumb?.size || 0);
const mb = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const pinWord = (list, on) => list.every(isRec) ? (on ? 'Don’t keep' : 'Keep') : (on ? 'Unpin' : 'Pin');

// A site's letter mark, tinted by a hue taken from its name so each site keeps its colour.
function fav(s) {
  if (s === 'Screen') return h('i', { class: 'fav scr' }, icon('monitor'));
  let hue = 0; for (const c of s) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return h('i', { class: 'fav', style: `--fh:${hue}` }, s[0].toUpperCase());
}
const dayStart = t => new Date(t).setHours(0, 0, 0, 0);
const time = t => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
// "2 min ago" today, "Yesterday, 18:20", "Fri, 15:30" this week, then the date.
function when(t) {
  const d = Math.round((dayStart(Date.now()) - dayStart(t)) / DAY), dt = new Date(t);
  if (d === 0) return Date.now() - t < 6 * HOUR ? ago(t) : time(t);
  if (d === 1) return `Yesterday, ${time(t)}`;
  return `${dt.toLocaleDateString(undefined, d < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short', ...(dt.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })}, ${time(t)}`;
}

// When the hourly clean-up removes an item, from the retention chosen in Settings; null for pinned and kept items.
function expiry(it) {
  const k = (isRec(it) ? S.keep.recKeep : S.keep.imgKeep) || 'day';
  if (kept(it) || k === 'never') return null;
  if (k === 'close') return { short: 'On close', tip: 'Clears when Studio closes' };
  const left = it.r.created + (k === 'week' ? 7 : 1) * DAY - Date.now();
  if (left < HOUR) return { short: 'Soon', tip: 'Clears within the hour', soon: true };
  const short = left < DAY ? `${Math.round(left / HOUR)} h` : `${Math.round(left / DAY)} d`;
  return { short, tip: `Clears in ${short}` };
}

/* ---------- cards ---------- */
const qa = (act, tip, ic, k) => h('button', { class: 'on-pic', type: 'button', 'aria-label': tip, tabIndex: -1, dataset: k ? { act, tip, keys: k } : { act, tip } }, icon(ic));
function card(it) {
  const s = site(it);
  return h('article', { class: 'item', tabIndex: -1, role: 'option', dataset: { id: it.id }, 'aria-selected': 'false' },
    h('div', { class: 'thumb' }, isRec(it) && icon('film', 'i ph'), h('img', { alt: '', loading: 'lazy', decoding: 'async' }),
      isRec(it) && h('span', { class: 'dur on-pic' }, icon('play'), h('span', {}, clock(it.r.duration || 0))),
      h('span', { class: 'badge-pin on-pic' }, icon('pin'))),
    h('input', { type: 'checkbox', class: 'ck', tabIndex: -1, 'aria-label': 'Select' }),
    h('div', { class: 'qa' }, !isRec(it) && qa('copy', 'Copy', 'copy', `${MOD} C`), qa('download', 'Download', 'download'),
      qa('pin', 'Pin', 'pin', 'P'), qa('more', 'More', 'ellipsis')),
    h('div', { class: 'meta' }, h('div', { class: 'l1' }, icon('pin', 'i np'), h('b', { class: 'name' })),
      h('div', { class: 'l2' }, s && [fav(s), h('span', { class: 'site' }, siteLabel(s)), h('em', {}, '·')], h('span', { class: 'when' }), h('span', { class: 'exp' })),
      h('small', { class: 'hit' })),
    h('div', { class: 'facts tnum' }, h('span', {}, isRec(it) ? clock(it.r.duration || 0) : `${it.r.w} × ${it.r.h}`), h('span', {}, mb(bytes(it)))));
}
// Words of the name that match the search, marked.
const marked = text => S.re ? text.split(S.re).map((p, i) => i % 2 ? h('mark', {}, p) : p) : [text];
// The words around the first match in the screenshot's text or the recording's transcript, when the name doesn't explain the match.
function hit(it) {
  if (!S.terms.length || S.terms.every(t => it.head.includes(t))) return [];
  const parts = isRec(it) ? (it.r.transcript || []).map(p => [p.text, p.t0]) : [[words(it)]];
  for (const [s, t0] of parts) {
    const at = Math.min(...S.terms.map(t => s.toLowerCase().indexOf(t)).filter(i => i >= 0));
    if (!Number.isFinite(at)) continue;
    const a = s.lastIndexOf(' ', at - 24) + 1;
    return [...t0 != null ? [h('span', { class: 'at' }, clock(t0))] : [], a ? '…' : '', ...marked(s.slice(a, a + 140))];
  }
  return [];
}
function paint(it) {
  const { el } = it, x = expiry(it), on = kept(it), pb = $('[data-act=pin]', el), word = pinWord([it], on), ex = $('.exp', el);
  el.classList.toggle('kept', on);
  $('.name', el).replaceChildren(...marked(nameOf(it)));
  $('.hit', el).replaceChildren(...hit(it));
  $('.when', el).textContent = when(it.r.created);
  ex.hidden = !x; ex.classList.toggle('soon', !!x?.soon);
  if (x) { ex.replaceChildren(icon('hourglass'), x.short); ex.dataset.tip = `${x.tip}. ${pinWord([it], false)} it to keep it.`; }
  pb.dataset.tip = word; pb.setAttribute('aria-label', word); pb.setAttribute('aria-pressed', String(on));
}
function setThumb(it) {
  const b = it.r.thumb || (isRec(it) ? null : it.r.src), img = $('img', it.el);
  if (it.url) URL.revokeObjectURL(it.url);
  it.url = b && URL.createObjectURL(b); img.hidden = !b;
  if (b) img.src = it.url; else { img.removeAttribute('src'); posters.observe(it.el); }
}
function index(it) {
  it.head = [nameOf(it), titleOf(it), urlOf(it)].join('\n').toLowerCase();
  it.hay = it.head + '\n' + words(it).toLowerCase();
}
function add(kind, r) { const it = { id: r.id, kind, r }; it.el = card(it); index(it); setThumb(it); paint(it); return it; }
function forget(it) { if (it.url) URL.revokeObjectURL(it.url); posters.unobserve(it.el); S.items.delete(it.id); S.sel.delete(it.id); }
// Saves a change to the newest copy of the record (Studio or the editor may have saved it meanwhile). change() returns false to skip.
async function update(it, change) {
  const cur = await store(it).get(it.id);
  if (!cur || change(cur) === false) return false;
  await store(it).put(cur); it.r = cur; index(it); paint(it); return true;
}

/* ---------- loading ---------- */
async function load() {
  await RecStore.recover().catch(() => { });
  const [shots, recs, st] = await Promise.all([DB.all(), REC.all(), chrome.storage.local.get(['store', 'shotFmt'])]);
  S.keep = st.store || {}; S.fmt = st.shotFmt || 'png';
  const next = [];
  for (const [kind, list] of [['shot', shots], ['rec', recs]]) for (const r of list) {
    const old = S.items.get(r.id);
    if (!old) { next.push(add(kind, r)); continue; }
    const pic = (r.thumb || r.src)?.size !== (old.r.thumb || old.r.src)?.size;
    old.r = r; index(old); if (pic) setThumb(old); paint(old); next.push(old);
  }
  const ids = new Set(next.map(it => it.id));
  for (const it of [...S.items.values()]) if (!ids.has(it.id)) forget(it);
  S.items = new Map(next.sort((a, b) => b.r.created - a.r.created).map(it => [it.id, it]));
  for (const id of S.sel) if (!S.items.has(id)) S.sel.delete(id);
}

/* ---------- views ---------- */
const SHOWS = { all: ['All captures', ''], shots: ['Screenshots', '#shots'], recordings: ['Recordings', '#recordings'], pinned: ['Pinned', '#pinned'] };
const SORTS = {
  newest: ['Newest', (a, b) => b.r.created - a.r.created], oldest: ['Oldest', (a, b) => a.r.created - b.r.created],
  largest: ['Largest', (a, b) => bytes(b) - bytes(a)], name: ['Name', (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true })],
};
const inShow = (it, show) => show === 'all' || (show === 'pinned' ? kept(it) : (show === 'recordings') === isRec(it));
const matches = it => inShow(it, S.show) && (!S.site || site(it) === S.site) && S.terms.every(t => it.hay.includes(t));
// Sites with how many captures each, most first.
function sites() {
  const n = new Map();
  for (const it of S.items.values()) { const s = site(it); if (s) n.set(s, (n.get(s) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]);
}
function dayLabel(k) {
  const d = Math.round((dayStart(Date.now()) - k) / DAY), dt = new Date(k);
  return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : dt.toLocaleDateString(undefined, d < 7 ? { weekday: 'long' }
    : { day: 'numeric', month: 'long', ...(dt.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
let pass = 0;
function render(upto) {
  const run = ++pass;
  S.view = [...S.items.values()].filter(matches).sort(SORTS[S.sort][1]);
  grid.removeAttribute('aria-busy');
  grid.classList.toggle('list', S.layout === 'list');
  $('#title').textContent = S.site ? siteLabel(S.site) : SHOWS[S.show][0];
  $('#count').textContent = S.view.length || '';
  side();
  if (!S.view.length) { grid.replaceChildren(empty()); paintSel(); return; }
  // Newest and oldest group by day; size and name read better as one run.
  const groups = new Map(), byDay = S.sort === 'newest' || S.sort === 'oldest';
  for (const it of S.view) { const k = byDay ? dayStart(it.r.created) : 0; groups.get(k)?.push(it) || groups.set(k, [it]); }
  const queue = [];
  grid.replaceChildren(...[...groups].map(([k, list]) => {
    const cards = h('div', { class: 'cards', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': byDay ? dayLabel(k) : SHOWS[S.show][0] });
    list.forEach(it => queue.push([cards, it]));
    return h('section', {}, byDay && h('h2', { class: 'grp' }, dayLabel(k), h('small', { class: 'tnum' }, list.length)), cards);
  }));
  if (!S.view.includes(S.cur)) roving(S.view[0]);
  // The first screenful (and the card asked for) at once, the rest a chunk per frame, so the page answers right away with hundreds of items.
  let n = 0;
  const step = () => {
    if (run !== pass) return;
    for (const end = Math.min(queue.length, n + (n ? 120 : Math.max(36, S.view.indexOf(upto) + 1))); n < end; n++) { const [cards, it] = queue[n]; paint(it); cards.append(it.el); }
    if (n < queue.length) requestAnimationFrame(step);
  };
  step(); paintSel();
}
const EMPTY = {
  all: ['images', 'Your library is empty', 'Screenshots and recordings you take appear here, grouped by day.'],
  shots: ['image', 'No screenshots yet', 'Everything you capture is kept here for a while, ready to copy, download or polish in Studio.'],
  recordings: ['film', 'No recordings yet', 'Record a tab, a window or your whole screen. Recordings appear here.'],
  pinned: ['pin', 'Nothing pinned', 'Pin a screenshot or keep a recording and it stays here until you delete it.'],
};
function empty() {
  const searching = S.terms.length || S.site, [ic, title, text] = searching ? ['search', S.terms.length ? `No matches for “${q.value.trim()}”` : 'Nothing from this site here',
    'Search looks in names, page titles and addresses, the text in screenshots and what was said in recordings.'] : EMPTY[S.show];
  const btn = (label, ic, run, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: run }, icon(ic), label);
  const capKeys = S.keys['capture-visible'] && h('p', {}, 'Press ', keys(S.keys['capture-visible'].split('+')), ' on any page to capture it.');
  return h('div', { class: 'empty' }, h('div', { class: 'art' }, icon(ic)), h('h3', {}, title), h('p', {}, text),
    !searching && (S.show === 'all' || S.show === 'shots') && capKeys,
    h('div', { class: 'go' }, searching ? btn('Clear search and filters', 'x', () => { q.value = ''; setFilter({ site: '', terms: [] }); })
      : S.show === 'pinned' ? null
        : S.show === 'recordings' ? btn('Start recording', 'circle', recorder, 'btn rec')
          : [S.show === 'all' && btn('Record your screen', 'circle', recorder), btn('Import a picture', 'upload', () => studio('import'), 'btn ghost')]));
}

/* ---------- sidebar and filters ---------- */
function setFilter(patch, upto) {
  Object.assign(S, patch);
  S.re = S.terms.length ? new RegExp(`(${S.terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi') : null;
  history.replaceState(null, '', SHOWS[S.show][1] || location.pathname);
  render(upto);
}
function fromHash() {
  const k = location.hash.slice(1), it = S.items.get(k);
  if (it) { q.value = ''; setFilter({ show: 'all', site: '', terms: [] }, it); focusItem(it); it.el.classList.add('flash'); return; }
  setFilter({ show: SHOWS[k] ? k : 'all' });
}
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ sort: S.sort, layout: S.layout })); } catch { } };
// Counts per view, the sites present, storage used, and the toolbar's sort and layout.
function side() {
  const all = [...S.items.values()], ranked = sites(), top = ranked.slice(0, 6), more = ranked.slice(6);
  for (const b of $$('#shows .it')) {
    b.setAttribute('aria-current', String(b.dataset.show === S.show));
    $('.n', b).textContent = all.filter(it => inShow(it, b.dataset.show)).length || '';
  }
  if (S.site && !top.some(([s]) => s === S.site)) top.push(ranked.find(([s]) => s === S.site) || [S.site, 0]);
  const row = ([s, n]) => h('button', { class: 'it', type: 'button', 'aria-current': String(S.site === s), onclick: () => setFilter({ site: S.site === s ? '' : s }) },
    fav(s), h('span', { class: 'lbl' }, siteLabel(s)), h('span', { class: 'n tnum' }, n));
  $('#sites-h').hidden = !top.length;
  $('#sites').replaceChildren(...top.map(row), ...more.length ? [h('button', { class: 'it', type: 'button', 'aria-haspopup': 'menu',
    onclick: e => menu(e.currentTarget, more.filter(([s]) => s !== S.site).map(([s, n]) => ({ label: siteLabel(s), sub: String(n), run: () => setFilter({ site: s }) }))) },
  icon('ellipsis'), h('span', { class: 'lbl' }, `${more.length} more`))] : []);
  meter(all);
  $('#sort span').textContent = SORTS[S.sort][0]; $('#sort').setAttribute('aria-label', `Sort: ${SORTS[S.sort][0]}`);
  $$('#layout button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.layout === S.layout)));
}
// How much the library takes in this browser, against the space Chrome allows the extension.
async function meter(all) {
  let shots = 0, recs = 0;
  for (const it of all) isRec(it) ? recs += bytes(it) : shots += bytes(it);
  const b = $('#store'), used = shots + recs;
  b.hidden = !used; if (!used) return;
  $('#used').textContent = mb(used);
  b.dataset.tip = `Screenshots ${mb(shots)} · Recordings ${mb(recs)}`;
  const { quota } = await navigator.storage.estimate().catch(() => ({}));
  if (quota) $('#quota').value = Math.max(.01, used / quota);
}
let typing = 0;
q.addEventListener('input', () => { cancelAnimationFrame(typing); typing = requestAnimationFrame(() => setFilter({ terms: q.value.toLowerCase().split(/\s+/).filter(Boolean) })); });
$('#shows').onclick = e => { const b = e.target.closest('[data-show]'); if (b) setFilter({ show: b.dataset.show, site: '' }); };
const setLayout = layout => { if (layout === S.layout) return; S.layout = layout; savePrefs(); render(S.cur); };
const setSort = sort => { S.sort = sort; savePrefs(); render(); };
$('#layout').onclick = e => { const b = e.target.closest('[data-layout]'); if (b) setLayout(b.dataset.layout); };
$('#sort').onclick = e => menu(e.currentTarget, Object.entries(SORTS).map(([k, [label]]) => ({ label, checked: S.sort === k, run: () => setSort(k) })));
$('#store').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#storage') });
addEventListener('hashchange', fromHash);

/* ---------- new captures ---------- */
const recorder = () => chrome.tabs.create({ url: chrome.runtime.getURL('recorder.html') });
const studio = id => chrome.runtime.sendMessage({ type: 'open', id });
// The Library is an extension page, so a capture is taken of the web page used most recently in this window, brought to the front.
async function capture(mode) {
  const [tab] = (await chrome.tabs.query({ currentWindow: true })).filter(t => /^(https?|file):/.test(t.url || '')).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!tab) return toast('Open a web page in this window first, then capture it from here.', { tone: 'err' });
  await chrome.tabs.update(tab.id, { active: true });
  chrome.runtime.sendMessage({ type: 'capture', mode });
}
const shortcut = name => S.keys[name]?.split('+').join(' ');
$('#new').onclick = () => capture('visible');
$('#new-more').onclick = e => menu(e.currentTarget, [
  { label: 'Visible area', icon: 'monitor', keys: shortcut('capture-visible'), run: () => capture('visible') },
  { label: 'Full page', icon: 'file-image', keys: shortcut('capture-full'), run: () => capture('full') },
  { label: 'Select an area', icon: 'square-dashed-mouse-pointer', keys: shortcut('capture-region'), run: () => capture('region') },
  { label: 'An element', icon: 'mouse-pointer-click', keys: shortcut('capture-element'), run: () => capture('element') },
  'sep', { label: 'Record the screen', icon: 'circle', run: recorder }, { label: 'Import a picture', icon: 'upload', run: () => studio('import') },
], { end: true });

/* ---------- focus and selection ---------- */
function roving(it) { if (S.cur?.el) S.cur.el.tabIndex = -1; S.cur = it || null; if (it) it.el.tabIndex = 0; }
function focusItem(it) { if (!it) return; roving(it); it.el.focus({ preventScroll: true }); it.el.scrollIntoView({ block: 'nearest' }); }
const current = () => S.items.get(document.activeElement?.closest?.('.item')?.dataset.id);
const selected = () => S.view.filter(it => S.sel.has(it.id));
// The card in the next row up or down that sits closest under this one.
function vertical(it, dir) {
  const a = it.el.getBoundingClientRect(), cx = a.left + a.width / 2;
  let best = null, score = Infinity;
  for (const o of S.view) {
    if (!o.el.isConnected) continue;
    const b = o.el.getBoundingClientRect(), dy = (b.top - a.top) * dir;
    if (dy < 4) continue;
    const s = Math.round(dy) * 1e4 + Math.abs(b.left + b.width / 2 - cx);
    if (s < score) { score = s; best = o; }
  }
  return best;
}
function select(it, range) {
  const a = S.view.indexOf(S.last), b = S.view.indexOf(it);
  if (range && a >= 0) S.view.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(o => S.sel.add(o.id));
  else if (!S.sel.delete(it.id)) S.sel.add(it.id);
  S.last = it; paintSel();
}
const selectAll = () => { S.view.forEach(o => S.sel.add(o.id)); paintSel(); };
function clearSel() { S.sel.clear(); paintSel(); }
// The system share sheet takes files on Windows, macOS and ChromeOS; elsewhere Share is left out.
const canShare = !!navigator.canShare?.({ files: [new File([], 'x.png', { type: 'image/png' })] });
function paintSel() {
  for (const it of S.items.values()) {
    const on = S.sel.has(it.id); it.el.classList.toggle('on', on); it.el.setAttribute('aria-selected', String(on)); $('.ck', it.el).checked = on;
  }
  grid.classList.toggle('selecting', S.sel.size > 0);
  const list = selected(), bar = $('#selbar'), on = list.length > 0 && list.every(kept);
  bar.hidden = !list.length;
  if (!list.length) return;
  const btn = (label, ic, run, cls = '') => h('button', { class: 'btn ghost sm ' + cls, type: 'button', onclick: run }, icon(ic, 'i sm'), label);
  bar.replaceChildren(...[h('span', { class: 'n tnum' }, `${list.length} selected`),
    h('button', { class: 'btn ghost icon sm', type: 'button', 'aria-label': 'Clear selection', dataset: { tip: 'Clear selection', keys: 'Esc' }, onclick: clearSel }, icon('x', 'i sm')),
    h('span', { class: 'vr' }),
    list.length === 1 && !isRec(list[0]) && btn('Copy', 'copy', () => copy(list[0])),
    S.packing ? h('span', { class: 'packing' }, h('span', { class: 'spin' }), 'Packing…') : btn(list.length > 1 ? 'Download ZIP' : 'Download', 'download', () => download(list)),
    btn(pinWord(list, on), on ? 'pin-off' : 'pin', () => pin(list, !on)),
    canShare && btn('Share', 'share-2', () => share(list)),
    h('span', { class: 'vr' }), btn('Delete', 'trash-2', () => remove(list), 'danger')].filter(Boolean));
}

/* ---------- actions ---------- */
const look = () => import('./look.js').then(m => m.LOOK);
const FMT = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] };
const open = it => isRec(it) ? chrome.tabs.create({ url: chrome.runtime.getURL('editor.html#' + it.id) }) : studio(it.id);
async function copy(it) {
  try {
    // The picture is passed as a promise so the copy keeps the click's permission while it is being made.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': look().then(L => L.finished(it.r, 'image/png')) })]);
    toast('Copied to the clipboard', { tone: 'ok' });
  } catch { toast('Couldn’t copy this picture. Download it instead.', { tone: 'err' }); }
}
async function copyTranscript(it) {
  await navigator.clipboard.writeText(it.r.transcript.map(p => `[${clock(p.t0)}] ${p.text}`).join('\n'));
  toast('Transcript copied', { tone: 'ok' });
}
// The file Download gives: the finished picture in the format chosen in Settings, or the recording as it was saved.
async function fileOf(it) {
  if (isRec(it)) return [it.r.blob, `${nameOf(it)}.${/mp4/.test(it.r.mime || it.r.blob.type) ? 'mp4' : 'webm'}`];
  const [type, ext] = FMT[S.fmt] || FMT.png;
  return [await (await look()).finished(it.r, type), `${nameOf(it)}.${ext}`];
}
// Files for a ZIP or the share sheet: names made safe for every system and unique within the set.
async function files(list) {
  const seen = new Map(), out = [];
  for (const it of list) {
    const [blob, name] = await fileOf(it), clean = name.replace(/[\\/:*?"<>|]+/g, '-'), n = (seen.get(clean.toLowerCase()) || 0) + 1;
    seen.set(clean.toLowerCase(), n);
    out.push([blob, n > 1 ? clean.replace(/(\.\w+)$/, ` (${n})$1`) : clean]);
  }
  return out;
}
async function download(list) {
  if (list.length === 1) { const [blob, name] = await fileOf(list[0]); return saveBlob(blob, name); }
  S.packing = true; paintSel();
  try {
    const { makeZip } = await import('./zip.js');
    const entries = await Promise.all((await files(list)).map(async ([blob, name]) => ({ name, data: new Uint8Array(await blob.arrayBuffer()) })));
    await saveBlob(makeZip(entries), `Attention ${new Date().toISOString().slice(0, 10)}.zip`);
  } finally { S.packing = false; paintSel(); }
}
async function share(list) {
  try { await navigator.share({ files: (await files(list)).map(([blob, name]) => new File([blob], name, { type: blob.type })) }); }
  catch (e) { if (e.name !== 'AbortError') toast('These files can’t be shared from here. Download them instead.', { tone: 'err' }); }
}
async function pin(list, on = !list.every(kept)) {
  await Promise.all(list.map(it => update(it, r => { if (isRec(it)) r.keep = on; else r.pinned = on; })));
  if (S.show === 'pinned') render(); else { side(); paintSel(); }
}
// Deleting is immediate; Undo puts the records back (their files stay readable while this page holds them).
async function remove(list) {
  const next = S.view.slice(S.view.indexOf(list.at(-1)) + 1).find(o => !list.includes(o)) || S.view.findLast(o => !list.includes(o));
  const edits = await chrome.storage.local.get(list.filter(isRec).map(it => 'edit_' + it.id));
  await Promise.all(list.map(it => store(it).del(it.id)));
  if (Object.keys(edits).length) await chrome.storage.local.remove(Object.keys(edits));
  list.forEach(forget); render();
  if (grid.contains(document.activeElement) || document.activeElement === document.body) focusItem(next);
  toast(list.length === 1 ? `Deleted “${nameOf(list[0])}”` : `Deleted ${list.length} items`, { icon: 'trash-2', ms: 6000, action: { label: 'Undo', run: async () => {
    await Promise.all(list.map(it => store(it).put(it.r))); await chrome.storage.local.set(edits);
    await load(); render(); focusItem(S.items.get(list[0].id));
  } } });
}
function rename(it) {
  const b = $('.name', it.el), field = h('input', { class: 'field rename', value: nameOf(it), 'aria-label': 'Name', onclick: e => e.stopPropagation() });
  const end = async save => {
    if (!field.isConnected) return;
    const v = field.value.trim(); field.replaceWith(b); focusItem(it);
    if (save && v && v !== it.r.name) await update(it, r => { r.name = v; r.named = true; });
  };
  field.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); };
  field.onblur = () => end(true);
  b.replaceWith(field); field.select();
}
function more(it) {
  menu($('[data-act=more]', it.el), [
    { label: isRec(it) ? 'Open in the video editor' : 'Open in Studio', icon: 'pencil', keys: 'Enter', run: () => open(it) },
    isRec(it) ? { label: 'Copy transcript', icon: 'captions', disabled: !it.r.transcript?.length, run: () => copyTranscript(it) } : { label: 'Copy', icon: 'copy', keys: `${MOD} C`, run: () => copy(it) },
    { label: 'Download', icon: 'download', run: () => download([it]) },
    { label: 'Rename', icon: 'text-cursor-input', keys: 'F2', run: () => rename(it) },
    { label: pinWord([it], kept(it)), icon: kept(it) ? 'pin-off' : 'pin', keys: 'P', run: () => pin([it]) },
    { label: 'Open the page', icon: 'external-link', disabled: !/^https?:/.test(urlOf(it)), run: () => chrome.tabs.create({ url: urlOf(it) }) },
    'sep', { label: 'Delete', icon: 'trash-2', keys: 'Del', danger: true, run: () => ACT.del(it) },
  ], { end: true });
}
const ACT = { open, copy, more, download: it => download([it]), pin: it => pin([it]), del: it => remove(S.sel.has(it.id) ? selected() : [it]) };

/* ---------- pointer ---------- */
grid.addEventListener('click', e => {
  const el = e.target.closest('.item'), it = el && S.items.get(el.dataset.id);
  if (!it) return;
  roving(it);
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a) ACT[a](it);
  else if (e.target.matches('.ck') || S.sel.size || e.shiftKey || e.ctrlKey || e.metaKey) select(it, e.shiftKey);
  else open(it);
});
grid.addEventListener('contextmenu', e => { const el = e.target.closest('.item'); if (!el || e.target.matches('input')) return; e.preventDefault(); const it = S.items.get(el.dataset.id); focusItem(it); more(it); });
// Recordings preview under the pointer: moving across the picture scrubs through the video.
grid.addEventListener('pointermove', e => {
  const t = e.target.closest('.item .thumb'), it = t && S.items.get(t.parentElement.dataset.id);
  if (!it || !isRec(it) || S.layout === 'list') return;
  let v = $('video', t);
  if (!v) {
    v = h('video', { muted: true, preload: 'auto', src: URL.createObjectURL(it.r.blob), onseeked: () => { v.classList.add('on'); if (v.want != null && Math.abs(v.currentTime - v.want) > .05) v.currentTime = v.want; } });
    t.append(v, h('i', { class: 'scrub' }));
    t.addEventListener('pointerleave', () => { URL.revokeObjectURL(v.src); v.remove(); $('.scrub', t)?.remove(); $('.dur span', t).textContent = clock(it.r.duration || 0); }, { once: true });
  }
  const x = Math.min(1, Math.max(0, (e.clientX - t.getBoundingClientRect().left) / t.clientWidth));
  v.want = x * (it.r.duration || 0); t.style.setProperty('--x', x); $('.dur span', t).textContent = clock(v.want);
  if (!v.seeking) v.currentTime = v.want;
});

/* ---------- keyboard ---------- */
addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey, k = e.key;
  if (mod && k.toLowerCase() === 'f') { e.preventDefault(); q.focus(); q.select(); return; }
  if (e.target === q) {
    if (k === 'ArrowDown' && S.view.length) { e.preventDefault(); focusItem(S.view[0]); }
    else if (k === 'Escape' && q.value) { e.preventDefault(); q.value = ''; setFilter({ terms: [] }); }
    return;
  }
  if (e.target.matches('input:not(.ck), textarea, select') || $('dialog[open], .menu:popover-open')) return;
  const it = current(), i = S.view.indexOf(it);
  if (k === '/') q.focus();
  else if (mod && k.toLowerCase() === 'a') selectAll();
  else if (k === 'Escape' && S.sel.size) clearSel();
  else if (!it) { if (!/^Arrow|^Home$|^End$/.test(k) || !S.view.length) return; focusItem(S.cur || S.view[0]); }
  else if (k === 'Enter') open(it);
  else if (k === ' ') select(it, e.shiftKey);
  else if (k === 'Delete' || k === 'Backspace') ACT.del(it);
  else if (k === 'ArrowRight' || k === 'ArrowLeft') focusItem(S.view[i + (k === 'ArrowRight' ? 1 : -1)]);
  else if (k === 'ArrowDown' || k === 'ArrowUp') focusItem(vertical(it, k === 'ArrowDown' ? 1 : -1));
  else if (k === 'Home' || k === 'End') focusItem(S.view.at(k === 'Home' ? 0 : -1));
  else if (mod && k.toLowerCase() === 'c' && !isRec(it)) copy(it);
  else if (!mod && k.toLowerCase() === 'p') pin([it]);
  else if (k === 'F2') rename(it);
  else if (k === 'ContextMenu' || (e.shiftKey && k === 'F10')) more(it);
  else return;
  e.preventDefault();
});

/* ---------- background work: recording stills and smart names ---------- */
// A recording gets a still the first time its card comes near the screen; it is saved with the recording.
let stills = Promise.resolve();
const posters = new IntersectionObserver(es => es.forEach(e => {
  const it = e.isIntersecting && S.items.get(e.target.dataset.id);
  if (!it) return;
  posters.unobserve(e.target);
  stills = stills.then(() => still(it)).catch(() => { });
}), { rootMargin: '600px' });
async function still(it) {
  if (!S.items.has(it.id) || !isRec(it) || it.r.thumb) return;
  const v = h('video', { muted: true, preload: 'auto', src: URL.createObjectURL(it.r.blob) });
  try {
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; });
    v.currentTime = Math.min(1, (it.r.duration || 0) / 3); await new Promise(ok => { v.onseeked = ok; });
    const thumb = await makeThumb(await createImageBitmap(v));
    if (await update(it, r => { r.thumb = thumb; })) setThumb(it);
  } finally { URL.revokeObjectURL(v.src); }
}
// With on-device AI on, names that came from a page title are improved quietly, newest first, one at a time.
// Names typed by hand (named) are never touched, and a name the model gave (aiNamed) is not asked for again.
async function smartNames() {
  const todo = [...S.items.values()].filter(it => !it.r.named && !it.r.aiNamed);
  if (!todo.length) return;
  const { aiOn, smartName } = await import('./ai.js');
  if (!await aiOn()) return;
  for (const it of todo) {
    if (!S.items.has(it.id)) continue;
    const name = await smartName({ title: titleOf(it), url: urlOf(it), text: words(it) });
    if (name && await update(it, r => { if (r.named) return false; r.name = name; r.aiNamed = true; })) $('.name', it.el).animate({ opacity: [0, 1] }, { duration: 320, easing: 'ease-out' });
  }
}

/* ---------- start ---------- */
chrome.commands.getAll().then(cs => { for (const c of cs) S.keys[c.name] = c.shortcut; }).catch(() => { });
Object.assign($('.search').dataset, { tip: 'Search', keys: `${MOD} F` });
initPalette({
  trigger: '#brand-end', triggerClass: 'icon-only',
  actions: () => {
    const list = selected(), on = list.length > 0 && list.every(kept);
    return [
      { id: 'lib-search', title: 'Search the library', group: 'Library', icon: 'search', keys: [MOD, 'F'], kw: 'find text transcript', run: () => q.focus() },
      { id: 'lib-all', title: 'Show everything', group: 'Library', icon: 'layout-grid', hidden: S.show === 'all' && !S.site && !S.terms.length,
        run: () => { q.value = ''; setFilter({ show: 'all', site: '', terms: [] }); } },
      { id: 'lib-layout', title: S.layout === 'grid' ? 'Show as a list' : 'Show as a grid', group: 'Library', icon: S.layout === 'grid' ? 'layout-list' : 'layout-grid',
        kw: 'view rows tiles layout', run: () => setLayout(S.layout === 'grid' ? 'list' : 'grid') },
      ...Object.entries(SORTS).filter(([k]) => k !== S.sort).map(([k, [label]]) => ({ id: 'lib-sort-' + k, title: `Sort by ${label.toLowerCase()}`, group: 'Library',
        icon: 'arrow-down-up', kw: 'order', run: () => setSort(k) })),
      { id: 'lib-select', title: 'Select all', group: 'Library', icon: 'square-stack', keys: [MOD, 'A'], hidden: !S.view.length, run: selectAll },
      { id: 'lib-dl', title: list.length > 1 ? `Download ${list.length} items as a ZIP` : 'Download the selected item', group: 'Library', icon: 'download', hidden: !list.length, run: () => download(list) },
      { id: 'lib-pin', title: `${pinWord(list, on)} ${list.length} selected`, group: 'Library', icon: 'pin', hidden: !list.length, run: () => pin(list, !on) },
      { id: 'lib-del', title: `Delete ${list.length} selected`, group: 'Library', icon: 'trash-2', hidden: !list.length, run: () => remove(list) },
      ...sites().slice(0, 8).map(([s]) => ({ id: 'lib-site-' + s, title: s === 'Screen' ? 'Show screen recordings' : `Show captures from ${s}`, group: 'Library',
        icon: s === 'Screen' ? 'monitor' : 'globe', kw: 'site domain filter', transient: true, run: () => setFilter({ site: s }) })),
    ];
  },
});
await load(); fromHash();
(window.requestIdleCallback || setTimeout)(() => smartNames().catch(() => { }), { timeout: 4000 });
// Captures taken in other tabs show up when you come back; times and expiry stay current.
addEventListener('visibilitychange', async () => { if (!document.hidden) { await load(); render(); } });
setInterval(() => S.view.forEach(it => it.el.isConnected && paint(it)), 60000);
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local') return;
  if (c.store) { S.keep = c.store.newValue || {}; S.view.forEach(paint); }
  if (c.shotFmt) S.fmt = c.shotFmt.newValue || 'png';
});
addEventListener('pagehide', () => S.items.forEach(it => it.url && URL.revokeObjectURL(it.url)));
