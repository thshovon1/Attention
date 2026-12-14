// Library: every screenshot and recording in one place, grouped by day, with search, filters, multi-select and bulk actions.
// Each item's card is built once and moved between views, so typing in the search box never rebuilds hundreds of thumbnails.
import { $, $$, h, icon, keys, menu, toast, clock, MOD } from './ui.js';
import { initPalette } from './palette.js';
import { DB, REC, RecStore, makeThumb } from './db.js';
import { saveBlob } from './save.js';

const DAY = 864e5, HOUR = 36e5;
const grid = $('#grid'), q = $('#q');
// items: id → { id, kind: 'shot' | 'rec', r: the stored record, el: its card, url: thumbnail object URL, head, hay: search text }
const S = { items: new Map(), view: [], kind: 'all', pinned: false, site: '', terms: [], re: null, sel: new Set(), last: null, cur: null, packing: false, keep: {}, fmt: 'png', keys: {} };

/* ---------- what an item is ---------- */
const isRec = it => it.kind === 'rec';
const store = it => isRec(it) ? REC : DB;
const kept = it => !!(isRec(it) ? it.r.keep : it.r.pinned);
const urlOf = it => (isRec(it) ? it.r.page?.url : it.r.url) || '';
const titleOf = it => (isRec(it) ? it.r.page?.title : it.r.title) || '';
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const site = it => hostOf(urlOf(it)) || (isRec(it) && it.r.mode === 'screen' ? 'Screen' : '');
const words = it => isRec(it) ? (it.r.transcript || []).map(p => p.text).join(' ') : (it.r.text || []).map(l => l.s).join(' ');
const nameOf = it => it.r.name || (isRec(it) ? 'Recording' : 'Screenshot');
const bytes = it => isRec(it) ? it.r.size || it.r.blob?.size || 0 : (it.r.src?.size || 0) + (it.r.thumb?.size || 0);
const mb = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const pinWord = (list, on) => list.every(isRec) ? (on ? 'Don’t keep' : 'Keep') : (on ? 'Unpin' : 'Pin');

// When the hourly clean-up removes an item, from the retention chosen in Settings; null for pinned and kept items.
function expiry(it) {
  const k = (isRec(it) ? S.keep.recKeep : S.keep.imgKeep) || 'day';
  if (kept(it) || k === 'never') return null;
  if (k === 'close') return { text: 'Clears when Studio closes' };
  const left = it.r.created + (k === 'week' ? 7 : 1) * DAY - Date.now();
  return left < HOUR ? { text: 'Clears soon', soon: true } : { text: left < DAY ? `Clears in ${Math.round(left / HOUR)} h` : `Clears in ${Math.round(left / DAY)} d` };
}

/* ---------- cards ---------- */
const act = (name, tip, ic, k) => h('button', { class: 'btn ghost icon sm', type: 'button', 'aria-label': tip, tabIndex: -1, dataset: k ? { act: name, tip, keys: k } : { act: name, tip } }, icon(ic));
function card(it) {
  return h('article', { class: 'item' + (isRec(it) ? ' rec' : ''), tabIndex: -1, dataset: { id: it.id }, 'aria-selected': 'false' },
    h('div', { class: 'thumb' }, isRec(it) && icon('film', 'i lg ph'), h('img', { alt: '', loading: 'lazy', decoding: 'async' }),
      h('input', { type: 'checkbox', class: 'check', tabIndex: -1, 'aria-label': 'Select' }),
      h('div', { class: 'acts glass' }, act('open', isRec(it) ? 'Open in the video editor' : 'Open in Studio', 'pencil', 'Enter'),
        !isRec(it) && act('copy', 'Copy', 'copy', `${MOD} C`), act('download', 'Download', 'download'), act('pin', 'Pin', 'pin', 'P'), act('del', 'Delete', 'trash-2', 'Del')),
      isRec(it) && h('span', { class: 'dur tnum' }, clock(it.r.duration || 0)),
      h('span', { class: 'exp' })),
    h('div', { class: 'cap' }, h('div', { class: 'title' }, icon('pin', 'i sm pin'), h('b', { class: 'name' })), h('small', { class: 'meta tnum' }), h('small', { class: 'hit' })));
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
    return [t0 != null && h('span', { class: 'at' }, clock(t0)), a ? '…' : '', ...marked(s.slice(a, a + 140))];
  }
  return [];
}
function paint(it) {
  const { el, r } = it, x = expiry(it), on = kept(it), pb = $('[data-act=pin]', el), word = pinWord([it], on);
  el.classList.toggle('kept', on);
  $('.name', el).replaceChildren(...marked(nameOf(it)));
  $('.hit', el).replaceChildren(...hit(it));
  $('.meta', el).textContent = [site(it), new Date(r.created).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    isRec(it) ? mb(bytes(it)) : `${r.w} × ${r.h}`].filter(Boolean).join(' · ');
  const ex = $('.exp', el); ex.hidden = !x; ex.classList.toggle('soon', !!x?.soon); if (x) ex.replaceChildren(icon('hourglass', 'i sm'), x.text);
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
const dayStart = t => new Date(t).setHours(0, 0, 0, 0);
function dayLabel(k) {
  const d = Math.round((dayStart(Date.now()) - k) / DAY), dt = new Date(k);
  return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : dt.toLocaleDateString(undefined, d < 7 ? { weekday: 'long' }
    : { day: 'numeric', month: 'long', ...(dt.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
const matches = it => (S.kind === 'all' || (S.kind === 'recordings') === isRec(it)) && (!S.pinned || kept(it)) && (!S.site || site(it) === S.site)
  && S.terms.every(t => it.hay.includes(t));
let pass = 0;
function render(upto) {
  const run = ++pass, all = [...S.items.values()];
  S.view = all.filter(matches);
  grid.removeAttribute('aria-busy');
  $('#count').textContent = S.view.length === all.length ? `${all.length} item${all.length === 1 ? '' : 's'}` : `${S.view.length} of ${all.length}`;
  chips(); meter();
  if (!S.view.length) { grid.replaceChildren(empty()); paintSel(); return; }
  const days = new Map();
  for (const it of S.view) { const k = dayStart(it.r.created); days.get(k)?.push(it) || days.set(k, [it]); }
  const queue = [];
  grid.replaceChildren(...[...days].map(([k, list]) => {
    const cards = h('div', { class: 'cards' });
    list.forEach(it => queue.push([cards, it]));
    return h('section', { class: 'day' }, h('h2', {}, dayLabel(k), h('small', { class: 'tnum' }, list.length)), cards);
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
    'Search looks in names, page titles and addresses, the text in screenshots and what was said in recordings.'] : EMPTY[S.pinned ? 'pinned' : S.kind];
  const capKeys = S.keys['capture-visible'] && h('p', { class: 'keys' }, 'Press ', keys(S.keys['capture-visible'].split('+')), ' on any page to capture it.');
  const btn = (label, ic, run, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: run }, icon(ic), label);
  const studio = id => chrome.runtime.sendMessage({ type: 'open', id }), recorder = () => chrome.tabs.create({ url: chrome.runtime.getURL('recorder.html') });
  return h('div', { class: 'empty' }, h('div', { class: 'art' }, icon(ic)), h('h3', {}, title), h('p', {}, text),
    !searching && !S.pinned && S.kind !== 'recordings' && capKeys,
    h('div', { class: 'go' }, searching ? btn('Clear search and filters', 'x', () => { q.value = ''; setFilter({ site: '', terms: [] }); })
      : S.pinned ? null
        : S.kind === 'recordings' ? btn('Start recording', 'circle', recorder, 'btn rec')
          : [S.kind === 'all' && btn('Record your screen', 'circle', recorder), btn('Import a picture', 'upload', () => studio('import'), 'btn ghost')]));
}

/* ---------- filters ---------- */
const HASH = { all: '', shots: '#shots', recordings: '#recordings' };
function setFilter(patch, upto) {
  Object.assign(S, patch);
  S.re = S.terms.length ? new RegExp(`(${S.terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi') : null;
  history.replaceState(null, '', (S.pinned && S.kind === 'all' ? '#pinned' : HASH[S.kind]) || location.pathname);
  $$('#kind button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === S.kind)));
  render(upto);
}
function fromHash() {
  const k = location.hash.slice(1), it = S.items.get(k);
  if (it) { q.value = ''; setFilter({ kind: 'all', pinned: false, site: '', terms: [] }, it); focusItem(it); it.el.classList.add('flash'); return; }
  setFilter({ kind: HASH[k] != null ? k : 'all', pinned: k === 'pinned' });
}
function chips() {
  const sites = new Map();
  for (const it of S.items.values()) { const s = site(it); if (s) sites.set(s, (sites.get(s) || 0) + 1); }
  const all = [...sites].sort((a, b) => b[1] - a[1]), top = all.slice(0, 4);
  if (S.site && !top.some(([s]) => s === S.site)) top.push([S.site, sites.get(S.site) || 0]);
  const chip = (label, on, run, ic, n) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(on), onclick: run }, ic && icon(ic), label, n != null && h('span', { class: 'n tnum' }, n));
  const nKept = [...S.items.values()].filter(kept).length, more = all.filter(([s]) => !top.some(t => t[0] === s));
  $('#chips').replaceChildren(...[S.items.size > 0 && chip(S.kind === 'recordings' ? 'Kept' : 'Pinned', S.pinned, () => setFilter({ pinned: !S.pinned }), 'pin', nKept),
    top.length > 0 && h('span', { class: 'vr' }),
    ...top.map(([s, n]) => chip(s, S.site === s, () => setFilter({ site: S.site === s ? '' : s }), s === 'Screen' ? 'monitor' : 'globe', n)),
    more.length > 0 && h('button', { class: 'chip', type: 'button', onclick: e => menu(e.currentTarget, more.map(([s, n]) => ({ label: s, sub: String(n), run: () => setFilter({ site: s }) }))) },
      `${more.length} more`, icon('chevron-down'))].filter(Boolean));
}
// How much the library takes in this browser, split between screenshots and recordings.
function meter() {
  let shots = 0, recs = 0;
  for (const it of S.items.values()) isRec(it) ? recs += bytes(it) : shots += bytes(it);
  const m = $('#meter'), all = shots + recs;
  m.hidden = !all; if (!all) return;
  m.style.setProperty('--a', shots / all); $('.tnum', m).textContent = mb(all);
  m.dataset.tip = `Screenshots ${mb(shots)} · Recordings ${mb(recs)}`; m.setAttribute('aria-label', `Storage used: ${mb(all)}. ${m.dataset.tip}`);
}
let typing = 0;
q.addEventListener('input', () => { cancelAnimationFrame(typing); typing = requestAnimationFrame(() => setFilter({ terms: q.value.toLowerCase().split(/\s+/).filter(Boolean) })); });
$('#kind').onclick = e => { const b = e.target.closest('button'); if (b) setFilter({ kind: b.dataset.k }); };
$('#meter').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#storage') });
addEventListener('hashchange', fromHash);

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
function clearSel() { S.sel.clear(); paintSel(); }
function paintSel() {
  for (const it of S.items.values()) {
    const on = S.sel.has(it.id); it.el.classList.toggle('on', on); it.el.setAttribute('aria-selected', String(on)); $('.check', it.el).checked = on;
  }
  grid.classList.toggle('selecting', S.sel.size > 0);
  const list = selected(), bar = $('#selbar'), on = list.length > 0 && list.every(kept);
  bar.hidden = !list.length;
  if (!list.length) return;
  const btn = (label, ic, run, cls = '') => h('button', { class: 'btn ghost sm ' + cls, type: 'button', onclick: run }, icon(ic), label);
  bar.replaceChildren(h('span', { class: 'n tnum' }, `${list.length} selected`), h('span', { class: 'vr' }),
    S.packing ? h('span', { class: 'packing' }, h('span', { class: 'spin' }), 'Packing…') : btn(list.length > 1 ? 'Download ZIP' : 'Download', 'download', () => download(list)),
    btn(pinWord(list, on), on ? 'pin-off' : 'pin', () => pin(list, !on)),
    btn('Delete', 'trash-2', () => remove(list), 'danger'), h('span', { class: 'vr' }),
    h('button', { class: 'btn ghost icon sm', type: 'button', 'aria-label': 'Clear selection', dataset: { tip: 'Clear selection', keys: 'Esc' }, onclick: clearSel }, icon('x')));
}

/* ---------- actions ---------- */
const look = () => import('./look.js').then(m => m.LOOK);
const FMT = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] };
const open = it => isRec(it) ? chrome.tabs.create({ url: chrome.runtime.getURL('editor.html#' + it.id) }) : chrome.runtime.sendMessage({ type: 'open', id: it.id });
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
async function download(list) {
  if (list.length === 1) { const [blob, name] = await fileOf(list[0]); return saveBlob(blob, name); }
  S.packing = true; paintSel();
  try {
    const { makeZip } = await import('./zip.js'), seen = new Map(), files = [];
    for (const it of list) {
      const [blob, name] = await fileOf(it), clean = name.replace(/[\\/:*?"<>|]+/g, '-'), n = (seen.get(clean.toLowerCase()) || 0) + 1;
      seen.set(clean.toLowerCase(), n);
      files.push({ name: n > 1 ? clean.replace(/(\.\w+)$/, ` (${n})$1`) : clean, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    await saveBlob(makeZip(files), `Attention ${new Date().toISOString().slice(0, 10)}.zip`);
  } finally { S.packing = false; paintSel(); }
}
async function pin(list, on = !list.every(kept)) {
  await Promise.all(list.map(it => update(it, r => { if (isRec(it)) r.keep = on; else r.pinned = on; })));
  if (S.pinned) render(); else { chips(); paintSel(); }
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
const ACT = { open, copy, download: it => download([it]), pin: it => pin([it]), del: it => remove(S.sel.has(it.id) ? selected() : [it]) };
function more(it) {
  menu($('.acts', it.el), [
    { label: isRec(it) ? 'Open in the video editor' : 'Open in Studio', icon: 'pencil', keys: 'Enter', run: () => open(it) },
    isRec(it) ? { label: 'Copy transcript', icon: 'captions', disabled: !it.r.transcript?.length, run: () => copyTranscript(it) } : { label: 'Copy', icon: 'copy', keys: `${MOD} C`, run: () => copy(it) },
    { label: 'Download', icon: 'download', run: () => download([it]) },
    { label: 'Rename', icon: 'text-cursor-input', keys: 'F2', run: () => rename(it) },
    { label: pinWord([it], kept(it)), icon: kept(it) ? 'pin-off' : 'pin', keys: 'P', run: () => pin([it]) },
    { label: 'Open the page', icon: 'external-link', disabled: !/^https?:/.test(urlOf(it)), run: () => chrome.tabs.create({ url: urlOf(it) }) },
    'sep', { label: 'Delete', icon: 'trash-2', keys: 'Del', danger: true, run: () => ACT.del(it) },
  ], { end: true });
}

/* ---------- pointer ---------- */
grid.addEventListener('click', e => {
  const el = e.target.closest('.item'), it = el && S.items.get(el.dataset.id);
  if (!it) return;
  roving(it);
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a) ACT[a](it);
  else if (e.target.matches('.check') || S.sel.size || e.shiftKey || e.ctrlKey || e.metaKey) select(it, e.shiftKey);
  else open(it);
});
grid.addEventListener('contextmenu', e => { const el = e.target.closest('.item'); if (!el || e.target.matches('input')) return; e.preventDefault(); const it = S.items.get(el.dataset.id); focusItem(it); more(it); });
// Recordings preview under the pointer: moving across the picture scrubs through the video.
grid.addEventListener('pointermove', e => {
  const t = e.target.closest('.item.rec .thumb'), it = t && S.items.get(t.parentElement.dataset.id);
  if (!it || e.target.closest('.acts, .check')) return;
  let v = $('video', t);
  if (!v) {
    v = h('video', { muted: true, preload: 'auto', src: URL.createObjectURL(it.r.blob), onseeked: () => { v.classList.add('on'); if (v.want != null && Math.abs(v.currentTime - v.want) > .05) v.currentTime = v.want; } });
    t.append(v, h('i', { class: 'scrub' }));
    t.addEventListener('pointerleave', () => { URL.revokeObjectURL(v.src); v.remove(); $('.scrub', t)?.remove(); $('.dur', t).textContent = clock(it.r.duration || 0); }, { once: true });
  }
  const x = Math.min(1, Math.max(0, (e.clientX - t.getBoundingClientRect().left) / t.clientWidth));
  v.want = x * (it.r.duration || 0); t.style.setProperty('--x', x); $('.dur', t).textContent = clock(v.want);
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
  if (e.target.matches('input:not(.check), textarea, select') || $('dialog[open], .menu:popover-open')) return;
  const it = current(), i = S.view.indexOf(it);
  if (k === '/') q.focus();
  else if (mod && k.toLowerCase() === 'a') { S.view.forEach(o => S.sel.add(o.id)); paintSel(); }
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
$('#qk').replaceChildren(...keys(MOD, 'F'));
initPalette({
  trigger: '#end', triggerClass: 'icon-only',
  actions: () => {
    const list = selected(), on = list.length > 0 && list.every(kept), n = new Map();
    for (const it of S.items.values()) if (site(it)) n.set(site(it), (n.get(site(it)) || 0) + 1);
    const sites = [...n.keys()].sort((a, b) => n.get(b) - n.get(a)).slice(0, 8);
    return [
      { id: 'lib-search', title: 'Search the library', group: 'Library', icon: 'search', keys: [MOD, 'F'], kw: 'find text transcript', run: () => q.focus() },
      { id: 'lib-all', title: 'Show everything', group: 'Library', icon: 'layout-grid', hidden: S.kind === 'all' && !S.pinned && !S.site && !S.terms.length,
        run: () => { q.value = ''; setFilter({ kind: 'all', pinned: false, site: '', terms: [] }); } },
      { id: 'lib-select', title: 'Select all', group: 'Library', icon: 'square-stack', keys: [MOD, 'A'], hidden: !S.view.length, run: () => { S.view.forEach(o => S.sel.add(o.id)); paintSel(); } },
      { id: 'lib-dl', title: list.length > 1 ? `Download ${list.length} items as a ZIP` : 'Download the selected item', group: 'Library', icon: 'download', hidden: !list.length, run: () => download(list) },
      { id: 'lib-pin', title: `${pinWord(list, on)} ${list.length} selected`, group: 'Library', icon: 'pin', hidden: !list.length, run: () => pin(list, !on) },
      { id: 'lib-del', title: `Delete ${list.length} selected`, group: 'Library', icon: 'trash-2', hidden: !list.length, run: () => remove(list) },
      ...sites.map(s => ({ id: 'lib-site-' + s, title: s === 'Screen' ? 'Show screen recordings' : `Show captures from ${s}`, group: 'Library', icon: s === 'Screen' ? 'monitor' : 'globe',
        kw: 'site domain filter', transient: true, run: () => setFilter({ site: s }) })),
    ];
  },
});
await load(); fromHash();
(window.requestIdleCallback || setTimeout)(() => smartNames().catch(() => { }), { timeout: 4000 });
// Captures taken in other tabs show up when you come back; expiry times stay current.
addEventListener('visibilitychange', async () => { if (!document.hidden) { await load(); render(); } });
setInterval(() => S.view.forEach(it => it.el.isConnected && paint(it)), 60000);
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local') return;
  if (c.store) { S.keep = c.store.newValue || {}; S.view.forEach(paint); }
  if (c.shotFmt) S.fmt = c.shotFmt.newValue || 'png';
});
addEventListener('pagehide', () => S.items.forEach(it => it.url && URL.revokeObjectURL(it.url)));

// Hooks for the end-to-end tests (module scope is not global).
Object.assign(globalThis, { DB, REC, S });
