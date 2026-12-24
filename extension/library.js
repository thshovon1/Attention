// The Library keeps display metadata in memory and mounts full cards around the
// viewport. Source files are fetched only for preview, editing and downloading.
import { $, $$, h, icon, keys, menu, dialog, toast, unsaved, settled, keep, clock, ago, MOD } from './ui.js';
import { initPalette } from './palette.js';
import { getProjectIds, expandAssets } from './project-data.js';
import { onProjectChange } from './project-store.js';
import { projectActions } from './projects.js';
import { safeLines, needsMask } from './library-privacy.js';
import { searchClient, matchesTerms } from './library-query.js';
import { layoutRows, windowAt, neighbor } from './library-window.js';
import { CORE, DB, REC, RecStore, makeThumb, ensureSafeIndex } from './db.js';
import { saveBlob } from './save.js';

const DAY = 864e5, HOUR = 36e5, PREFS = 'attn-library';
const grid = $('#grid'), q = $('#q');
// items: id → { id, kind: 'shot' | 'rec', r: the stored record, el: its card, url: thumbnail object URL, head: search metadata }
const S = { items: new Map(), view: [], show: 'all', site: '', terms: [], re: null, sel: new Set(), last: null, cur: null, packing: false,
  keep: {}, fmt: 'png', keys: {}, sort: 'newest', layout: 'grid', density: 'regular', folder: '', smart: '', projects: { folders: [], labels: {} } };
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
const site = it => it.host;
const siteLabel = s => s === 'Screen' ? 'Screen recordings' : s;
let protectedIds = new Set(), results = new Map(), unfinished = false; // unfinished: the search has filled the window and is still looking further down
const searcher = searchClient(() => toast('Text search is unavailable. Search by name or site instead.', {tone:'err'}));
const original = async it => {
  const item = await store(it).get(it.id);
  if (!item) throw new Error('This capture is no longer available.');
  return item;
};
const nameOf = it => it.r.name || (isRec(it) ? 'Recording' : 'Screenshot');
const bytes = it => it.r.size + (it.r.camSize || 0) + (it.r.micSize || 0) + (it.r.thumb?.size || 0);
const mb = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const pinWord = on => on ? 'Unpin' : 'Pin';

// A site's letter mark, tinted by a hue taken from its name so each site keeps its colour.
function fav(s) {
  if (s === 'Screen') return h('i', { class: 'fav scr' }, icon('monitor'));
  let hue = 0; for (const c of s) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return h('i', { class: 'fav', style: `--fh:${hue}` }, s[0].toUpperCase());
}
const dayStart = t => new Date(t).setHours(0, 0, 0, 0);
// Making a formatter takes far longer than using one, and every card shows a date.
const formatters = new Map(), dated = (t, o, k = JSON.stringify(o)) => { let f = formatters.get(k); if (!f) formatters.set(k, f = new Intl.DateTimeFormat(undefined, o)); return f.format(t); };
const time = t => dated(t, { hour: '2-digit', minute: '2-digit' });
// "2 min ago" today, "Yesterday, 18:20", "Fri, 15:30" this week, then the date.
function when(t) {
  const d = Math.round((dayStart(Date.now()) - dayStart(t)) / DAY), dt = new Date(t);
  if (d === 0) return Date.now() - t < 6 * HOUR ? ago(t) : time(t);
  if (d === 1) return `Yesterday, ${time(t)}`;
  return `${dated(t, d < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short', ...(dt.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })}, ${time(t)}`;
}

// When the hourly clean-up removes an item, from the retention chosen in Settings; null for pinned items.
function expiry(it) {
  const k = (isRec(it) ? S.keep.recKeep : S.keep.imgKeep) || 'day';
  if (kept(it) || protectedIds.has(it.id) || k === 'never') return null;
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
      h('span', { class: 'stamp on-pic', hidden: true }),
      h('span', { class: 'badge-pin on-pic' }, icon('pin'))),
    h('input', { type: 'checkbox', class: 'ck', tabIndex: -1, 'aria-label': 'Select' }),
    h('div', { class: 'qa' }, qa('peek', 'Quick Look', 'expand', 'Q'), !isRec(it) && qa('copy', 'Copy', 'copy', `${MOD} C`), qa('download', isRec(it) ? 'Download original' : 'Download', 'download'),
      qa('pin', 'Pin', 'pin', 'P'), qa('more', 'More', 'ellipsis')),
    h('div', { class: 'meta' }, h('div', { class: 'l1' }, icon('pin', 'i np'), h('b', { class: 'name' })),
      h('div', { class: 'l2' }, s && [fav(s), h('span', { class: 'site' }, siteLabel(s)), h('em', {}, '·')], h('span', { class: 'when' }), h('span', { class: 'exp' })),
      h('small', { class: 'hit' })),
    h('div', { class: 'facts tnum' }, h('span', {}, isRec(it) ? clock(it.r.duration || 0) : `${it.r.w} × ${it.r.h}`), h('span', {}, mb(bytes(it)))));
}
// Words of the name that match the search, marked.
const marked = text => S.re ? text.split(S.re).map((p, i) => i % 2 ? h('mark', {}, p) : p) : [text];
// Results further down the list arrive without the words around the match. They are asked for once their cards are there.
let toQuote=null;
function quoteSoon(it) {
  if (!toQuote) { const mine=toQuote={items:new Set()}; mine.done=new Promise(r=>setTimeout(r)).then(async()=>{
    toQuote=null; const from=results, terms=S.terms, list=[...mine.items], words=await searcher.quote(list.map(itemKey),terms); if (results!==from) return;
    for (const x of list) if (results.has(x.id)) { results.set(x.id,words.get(x.id) || {}); if (x.mounted) paint(x); }
  }); }
  toQuote.items.add(it); return toQuote.done;
}
// The words around the first match in the screenshot's text or the recording's transcript, when the name doesn't explain the match.
function hit(it) {
  it.where = '';
  if (!S.terms.length || S.terms.every(t => it.head.includes(t))) return [];
  const result=results.get(it.id);
  if (!result?.snippet) { if (result===null) quoteSoon(it); return []; }
  const {snippet,t0,term}=result;
  it.where=t0!=null ? '?time='+t0 : '?text='+encodeURIComponent(term);
  return [...(t0!=null ? [h('span',{class:'at'},clock(t0))] : []), ...marked(snippet)];
}
function paint(it) {
  if (!it.mounted) return;
  const { el } = it, x = expiry(it), on = kept(it), pb = $('[data-act=pin]', el), word = pinWord(on), ex = $('.exp', el);
  el.classList.toggle('kept', on);
  const label = S.smart === 'duplicates' ? 'Group ' + duplicates.get(it.id) : folderById(S.projects.labels[it.id])?.name;
  const stamp = $('.stamp', el), project=protectedIds.has(it.id);
  stamp.hidden = !label && !project; stamp.textContent = label || (project ? 'In project' : '');
  if(project) stamp.dataset.tip='Protected by a project'; else delete stamp.dataset.tip;
  $('.name', el)?.replaceChildren(...marked(nameOf(it)));
  const excerpt = $('.hit', el); excerpt.replaceChildren(...hit(it));
  if (it.where) excerpt.dataset.tip = isRec(it) ? 'Jump to this moment' : 'Show matching lines in Quick Look';
  else delete excerpt.dataset.tip;
  $('.when', el).textContent = when(it.r.created);
  ex.hidden = !x; ex.classList.toggle('soon', !!x?.soon);
  if (x) { ex.replaceChildren(icon('hourglass'), x.short); ex.dataset.tip = `${x.tip}. Pin it to keep it.`; }
  pb.dataset.tip = word; pb.setAttribute('aria-label', word); pb.setAttribute('aria-pressed', String(on));
}
let thumbnails = Promise.resolve();
function setThumb(it) {
  if (!it.mounted) return;
  const b = it.r.thumb, img = $('img', it.el);
  if (it.url) URL.revokeObjectURL(it.url);
  it.url = b && URL.createObjectURL(b); img.hidden = !b;
  if (b) img.src = it.url;
  else {
    img.removeAttribute('src');
    if (isRec(it)) posters.observe(it.el);
    else thumbnails = thumbnails.then(async()=>{
      if (!it.mounted || it.url || !img.isConnected) return;
      const f=await original(it);
      if(!f.src || !img.isConnected) return;
      const blob=needsMask(f) || it.r.masked
        ? await (await import('./library-preview.js')).protectedThumb(f,await look()) : f.src;
      if (it.mounted && !it.url && img.isConnected) { img.src = it.url = URL.createObjectURL(blob); img.hidden=false; }
    }).catch(()=>{});
  }
}
function index(it) {
  it.head = [nameOf(it), titleOf(it), urlOf(it)].join('\n').toLowerCase(); sorted=null;
  it.day=dayStart(it.r.created); it.host=hostOf(urlOf(it)) || (isRec(it) && it.r.mode === 'screen' ? 'Screen' : '');
}
function add(kind, r) {
  const it = { id: r.id, kind, r };
  index(it); return it;
}
function paintCheck(it) {
  const on = S.sel.has(it.id);
  it.el.classList.toggle('on', on); it.el.setAttribute('aria-selected', String(on));
  if (it.mounted) $('.ck', it.el).checked = on;
}
function mount(it) {
  if (it.mounted) return;
  it.mounted=true; it.el=card(it);
  it.el.draggable=true; it.el.tabIndex=it===S.cur ? 0 : -1;
  it.el.setAttribute('aria-label',nameOf(it));
  it.el.setAttribute('aria-posinset',it.pos+1); it.el.setAttribute('aria-setsize',S.view.length);
  setThumb(it); paint(it); paintCheck(it);
}
function unmount(it) {
  if (!it.mounted) return;
  posters.unobserve(it.el); it.mounted = false;
  if (it.url) URL.revokeObjectURL(it.url);
  it.url = null; it.cleanup?.();
  it.el.remove(); it.el=null;
}
function forget(it) {unmount(it); S.items.delete(it.id); S.sel.delete(it.id); sorted=null;}
async function update(it, change) {
  const cur = await store(it).get(it.id);
  if (!cur || change(cur) === false) return false;
  try { await store(it).put(cur); } catch (e) { console.warn(e); unsaved(`Couldn’t save changes to ${nameOf(it)}.`, () => update(it, change)); return false; }
  settled(`Couldn’t save changes to ${nameOf(it)}.`); it.r = store(it).summary(cur);
  it.el?.setAttribute('aria-label', nameOf(it)); index(it); paint(it); return true;
}

/* ---------- loading ---------- */
let loading=null;
async function protection() {
  const ids=await getProjectIds();
  protectedIds=expandAssets(ids,[...S.items.values()].map(it=>it.r));
  return protectedIds;
}
function load() {
  if (loading) return loading;
  loading = refresh().finally(() => { loading = null; });
  return loading;
}
// The first page is on screen before the rest is read. After that only what the change log names is read again, so
// coming back to an unchanged Library reads no captures at all.
const FIRST=240, NEXT=2000;
let seen=null, filling=null;
function take(kind, list) {
  for (const r of list) {
    const it = S.items.get(r.id);
    if (!it) { S.items.set(r.id, add(kind, r)); continue; }
    it.r = r; it.el?.setAttribute('aria-label', nameOf(it)); index(it);
    if (it.mounted) unmount(it);
  }
}
async function fill(starts) {
  for (const [kind, st, next] of starts) for (let after = next; after;) {
    const page = await st.page({ after, limit: NEXT });
    take(kind, page.items.filter(r => !S.items.has(r.id))); after = page.next;
    await new Promise(r => setTimeout(r));
  }
}
async function readAll() {
  const last = await CORE.lastChange(), before = new Set(S.items.keys());
  const pages = await Promise.all([['shot', DB], ['rec', REC]].map(async ([kind, st]) => { const p = await st.page({ limit: FIRST }); take(kind, p.items); for (const r of p.items) before.delete(r.id); return [kind, st, p.next]; }));
  const rest = pages.filter(p => p[2]);
  if (before.size) { const keys = new Set((await Promise.all([DB.keys(), REC.keys()])).flat()); for (const id of before) if (!keys.has(id)) forget(S.items.get(id)); }
  seen = last;
  if (rest.length) { grid.setAttribute('aria-busy', 'true'); filling = fill(rest).then(async () => { filling = null; grid.removeAttribute('aria-busy'); await protection(); render(S.cur); }, () => { filling = null; seen = null; }); }
}
async function refresh() {
  const first = seen == null;
  if (first) await ensureSafeIndex();
  await RecStore.recover().catch(() => {});
  const st = await chrome.storage.local.get(['store', 'shotFmt', 'projectFolders']);
  S.keep = st.store || {}; S.fmt = st.shotFmt || 'png';
  S.projects = st.projectFolders || { folders: [], labels: {} };
  let touched = first;
  if (filling) await filling;
  const log = seen == null ? null : await CORE.changesSince(seen);
  if (!log || log.gap) { await readAll(); touched = true; }
  else if (log.rows.length) {
    touched = true; const ids = { frames: new Set(), recordings: new Set() };
    for (const r of log.rows) { ids[r.store]?.delete(r.id); if (r.op !== 'del') ids[r.store]?.add(r.id); else if (S.items.has(r.id) && !log.rows.some(x => x.id === r.id && x.n > r.n && x.op === 'put')) forget(S.items.get(r.id)); }
    take('shot', await DB.summariesOf([...ids.frames])); take('rec', await REC.summariesOf([...ids.recordings])); seen = log.last;
  }
  await protection();
  if (touched) {
    results=new Map(); unfinished=false; const terms=termsNow();
    if (terms.length) await new Promise(ok=>find(terms,()=>{S.terms=terms; S.re=matchPattern(terms); ok();}).then(ok,ok));
  }
}

/* ---------- views ---------- */
const SHOWS = { all: ['All captures', ''], shots: ['Screenshots', '#shots'], recordings: ['Recordings', '#recordings'], pinned: ['Pinned', '#pinned'] };
const SORTS = {
  newest: ['Newest', (a, b) => b.r.created - a.r.created], oldest: ['Oldest', (a, b) => a.r.created - b.r.created],
  largest: ['Largest', (a, b) => bytes(b) - bytes(a)], name: ['Name', (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true })],
};
const inShow = (it, show) => show === 'all' || (show === 'pinned' ? kept(it) : (show === 'recordings') === isRec(it));
const fitsCollection = it => (!S.folder || S.projects.labels[it.id] === S.folder) && (!S.smart || SMART[S.smart].test(it));
const fits = it => fitsCollection(it) && inShow(it, S.show) && (!S.site || site(it) === S.site);
// Every capture in the chosen order. Sorting a large Library is slow, so it is only done after something in it has changed.
let sorted=null, sortedBy='';
const inOrder = () => { if (!sorted || sortedBy !== S.sort) { sorted = [...S.items.values()].sort(SORTS[S.sort][1]); sortedBy = S.sort; } return sorted; };
const termsNow = () => [...new Set(q.value.toLowerCase().split(/\s+/).filter(Boolean))];
// The search answers from the top of the list as it is shown, so it is told that order whenever it differs from the last time.
const itemKey = it => (isRec(it) ? 'r:' : 'f:') + it.id;
let mark=null;
function shownOrder() {
  const list=inOrder(), view=[S.show,S.site,S.folder,S.smart].join('|');
  if (mark?.list!==list || mark.view!==view) { const first=[], rest=[]; for (const it of list) (fits(it) ? first : rest).push(it); mark={list,view,items:first.concat(rest),heads:new Map()}; mark.items.forEach((it,i)=>{it.at=i;}); }
  return {mark, keys:()=>mark.items.map(itemKey).join('\n')};
}
// Which names and addresses have which words: a number for each capture in that order, with a bit for every word. Typing on narrows down what
// the word matched before. A search for more words than fit in a number goes the slow way.
const WORDS=30;
function headHits(terms) {
  if (terms.length>WORDS) return null; const {items,heads}=shownOrder().mark, out=new Uint32Array(items.length);
  terms.forEach((t,bit)=>{
    let hits=heads.get(t);
    if (!hits) { let from=null; for (const [k,v] of heads) if (t.startsWith(k) && !(from && from.length<v.length)) from=v; hits=[]; if (from) { for (const i of from) if (items[i].head.includes(t)) hits.push(i); } else for (let i=0;i<items.length;i++) if (items[i].head.includes(t)) hits.push(i); heads.set(t,hits); if (heads.size>40) heads.delete(heads.keys().next().value); }
    for (const i of hits) out[i]|=1<<bit;
  });
  return out;
}
function filtered() {
  const list=inOrder(), n=S.terms.length; if (!n) return list.filter(fits); const heads=headHits(S.terms), full=2**n-1;
  return heads ? list.filter(it=>(heads[it.at]===full || results.has(it.id)) && fits(it)) : list.filter(it=>fits(it) && matchesTerms(S.terms,it.head,results.get(it.id)));
}
// `first` runs once, as soon as the matches at the top of the list are known. The others are added below them as they are found.
async function find(terms, first) {
  const value=q.value, now=()=>q.value===value; let begun=false;
  const show=(hits,more)=>{ if (!hits || !now()) return; results=hits; unfinished=more; if (begun) return extend(); begun=true; first(); };
  show(terms.length ? await searcher.search(terms,hits=>show(hits,true),{order:shownOrder(),heads:headHits(terms)}) : new Map(),false);
}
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
// A single listbox owns the visible window. The enclosing spacer reserves the
// complete layout height without constructing an element for each result.
const sheet=h('div',{class:'window-sheet',role:'listbox','aria-label':'Library results','aria-multiselectable':'true'});
const activeRows=new Map();
let layout={rows:[],columns:1,height:0}, displayedWidth=0, scrollFrame;
function dropRow(i) {
  const row=activeRows.get(i);
  row.items.forEach(unmount); row.node.remove(); activeRows.delete(i);
}
function clearRows() {for(const i of activeRows.keys()) dropRow(i);}
function mountRow(i) {
  if(activeRows.has(i)) return;
  const row=layout.rows[i];
  if(!row) return;
  const items=S.view.slice(row.start,row.start+row.length);
  const cards=h('div',{class:'cards',role:'presentation'});
  const node=h('section',{class:'window-row',role:'presentation',style:'top:'+row.top+'px'},
    !!row.header && h('h2',{class:'grp',style:'height:'+row.header+'px'},dayLabel(row.day),h('small',{class:'tnum'},row.count)),cards);
  // Insert in logical order so browsing by accessibility tree follows the page.
  const after=[...activeRows.keys()].filter(n=>n>i).sort((a,b)=>a-b)[0];
  sheet.insertBefore(node,activeRows.get(after)?.node || null);
  for(const it of items) {mount(it); cards.append(it.el);}
  activeRows.set(i,{items,node});
}
function windowPaint() {
  if (!sheet.isConnected || !layout.rows.length) return;
  const wanted=new Set(windowAt(layout.rows,grid.scrollTop,grid.clientHeight));
  if(S.cur && S.view[S.cur.pos]===S.cur) wanted.add(S.cur.row);
  for(const [i,row] of activeRows) if(!wanted.has(i) && !row.node.contains(document.activeElement)) dropRow(i);
  for(const i of wanted) mountRow(i);
}
const shape = () => ({width:displayedWidth,list:S.layout==='list',size:S.density,searching:!!S.terms.length,
  grouped:S.smart!=='duplicates' && (S.sort==='newest'||S.sort==='oldest')});
function reshape() {
  if(!sheet.isConnected || !S.view.length) return;
  displayedWidth=Math.max(1,sheet.clientWidth);
  layout=layoutRows(S.view,shape());
  sheet.style.height=layout.height+'px';
  sheet.style.setProperty('--columns',layout.columns);
  windowPaint();
}
grid.addEventListener('scroll',()=>{
  if(!scrollFrame) scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;windowPaint();});
},{passive:true});
new ResizeObserver(()=>{
  if (!sheet.isConnected) return;
  if (sheet.clientWidth===displayedWidth) return windowPaint();
  const before=current(), anchor=layout.rows[windowAt(layout.rows,grid.scrollTop,1,0)[0]];
  const leading=anchor && S.view[anchor.start], offset=anchor ? grid.scrollTop-anchor.top : 0;
  clearRows(); reshape();
  if (leading && layout.rows[leading.row]) { grid.scrollTop=layout.rows[leading.row].top+offset; windowPaint(); }
  before?.el?.focus({preventScroll:true});
}).observe(grid);
const countText = () => S.view.length ? S.view.length + (unfinished ? '+' : '') : '';
// More matches were found further down. Everything on screen stays where it is, with its picture and its focus.
function extend() {
  if (!S.view.length || !sheet.isConnected) return render();
  const before=S.view, old=layout.rows; S.view=filtered(); $('#count').textContent=countText(); if (!S.view.length) return render();
  if (S.smart==='duplicates') S.view.sort((a,b) => duplicates.get(a.id) - duplicates.get(b.id));
  layout=layoutRows(S.view,shape()); sheet.style.height=layout.height+'px';
  for (const [i,row] of activeRows) {
    const was=old[i], is=layout.rows[i], same=is && was.top===is.top && was.header===is.header && was.day===is.day && was.length===is.length && row.items.every((it,k)=>S.view[is.start+k]===it);
    if (!same) { dropRow(i); continue; }
    const n=$('h2 small',row.node); if (n) n.textContent=is.count; for (const it of row.items) { it.el.setAttribute('aria-posinset',it.pos+1); it.el.setAttribute('aria-setsize',S.view.length); }
  }
  if (before.length!==S.view.length) paintSel(); windowPaint();
}
let passes=0;
function render(upto, sidebar=true) {
  const focused=current();
  clearRows();
  grid.dataset.density = S.density; $('#density').hidden = S.layout === 'list';
  if (S.smart === 'duplicates') {
    groupCounts.clear();
    for (const [id, group] of duplicates) if (S.items.has(id)) groupCounts.set(group, (groupCounts.get(group) || 0) + 1);
  }
  S.view = filtered();
  if (S.smart === 'duplicates') S.view.sort((a,b) => duplicates.get(a.id) - duplicates.get(b.id));
  const pass=++passes, visible=it=>it?.pass===pass; for (const it of S.view) { it.pass=pass; it.where=''; }
  for (const id of S.sel) if (!visible(S.items.get(id))) S.sel.delete(id);
  grid.removeAttribute('aria-busy');
  grid.classList.toggle('list', S.layout === 'list');
  $('#title').textContent = S.site ? siteLabel(S.site) : folderById(S.folder)?.name || SMART[S.smart]?.name || SHOWS[S.show][0];
  $('#count').textContent = countText();
  if (sidebar) side();
  if (!S.view.length) { grid.replaceChildren(empty()); paintSel(); return; }
  if (!visible(S.cur)) roving(S.view[0]);
  if (!sheet.isConnected) grid.replaceChildren(sheet);
  reshape();
  if (upto && visible(upto)) mountRow(upto.row);
  if (focused && visible(focused)) {mountRow(focused.row); focused.el.focus({preventScroll:true});}
  paintSel();
}
const EMPTY = {
  all: ['images', 'Your library is empty', 'Screenshots and recordings you take appear here, grouped by day.'],
  shots: ['image', 'No screenshots yet', 'Everything you capture is kept here for a while, ready to copy, download or polish in Studio.'],
  recordings: ['film', 'No recordings yet', 'Record a tab, a window or your whole screen. Recordings appear here.'],
  pinned: ['pin', 'Nothing pinned', 'Pin a screenshot or a recording and it stays here until you delete it.'],
};
function empty() {
  const searching = S.terms.length || S.site, [ic, title, text] = unfinished ? ['search', 'Searching…', 'Reading the text in your captures.'] : searching ? ['search', S.terms.length ? `No matches for “${q.value.trim()}”` : 'Nothing from this site here',
    'Search looks in names, page titles and addresses, the text in screenshots and what was said in recordings.'] : S.folder ? ['folder-open', 'No captures in this folder', 'Drag captures onto this folder, or choose Move to folder from a capture’s menu.']
    : S.smart ? SMART[S.smart].empty : EMPTY[S.show];
  const btn = (label, ic, run, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: run }, icon(ic), label);
  const capKeys = S.keys['capture-visible'] && h('p', {}, 'Press ', keys(S.keys['capture-visible'].split('+')), ' on any page to capture it.');
  return h('div', { class: 'empty' }, h('div', { class: 'art' }, icon(ic)), h('h3', {}, title), h('p', {}, text),
    !S.folder && !S.smart && !searching && (S.show === 'all' || S.show === 'shots') && capKeys,
    h('div', { class: 'go' }, searching ? btn('Clear search and filters', 'x', () => { q.value = ''; setFilter({ site: '', terms: [] }); })
      : S.folder || S.smart ? btn('All captures', 'layout-grid', () => setFilter({ show: 'all' })) : S.show === 'pinned' ? null
        : S.show === 'recordings' ? btn('Start recording', 'circle', recorder, 'btn rec')
          : [S.show === 'all' && btn('Record your screen', 'circle', recorder), btn('Import a picture', 'upload', () => studio('import'), 'btn ghost')]));
}

/* ---------- saved projects and smart collections ---------- */
const folderById = id => S.projects.folders.find(f => f.id === id);
const duplicates = new Map(), groupCounts = new Map();
let scan = null;
const SMART = {
  live: { name: 'Live screenshots', icon: 'refresh-cw', test: it => it.r.live,
    empty: ['refresh-cw', 'No live screenshots', 'Capture a page or element to refresh it later in Studio.'] },
  expiring: { name: 'Clearing today', icon: 'hourglass', test: it => {
    const span = ((isRec(it) ? S.keep.recKeep : S.keep.imgKeep) || 'day');
    return !kept(it) && !protectedIds.has(it.id) && !['never', 'close'].includes(span) && it.r.created + (span === 'week' ? 7 : 1) * DAY <= Date.now() + DAY;
  }, empty: ['hourglass', 'Nothing clearing soon', 'Captures set to clear in the next 24 hours appear here.'] },
  duplicates: { name: 'Duplicates', icon: 'copy-plus', test: it => groupCounts.get(duplicates.get(it.id)) > 1,
    empty: ['copy-plus', 'No duplicate originals', 'This check compares the original files, including any separate camera tracks.'] },
};
function projectButton(label, glyph, count, on, run) {
  return h('button', { class: 'it', type: 'button', 'aria-label': label, 'aria-current': String(on), onclick: run,
    dataset: { tip: label } }, icon(glyph), h('span', { class: 'lbl' }, label), h('span', { class: 'n tnum' }, count || ''));
}
function drawCollections(all) {
  $('#smart').replaceChildren(...Object.entries(SMART).map(([key, spec]) => {
    const b = projectButton(spec.name, spec.icon, key === 'duplicates' ? '' : all.filter(spec.test).length,
      S.smart === key, () => key === 'duplicates' ? findDuplicates() : setFilter({ smart: key }));
    b.dataset.smart = key;
    return b;
  }));
  const counts = new Map();
  for (const it of all) {
    const id = S.projects.labels[it.id];
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const rows = S.projects.folders.map(f => {
    const b = projectButton(f.name, 'folder-open', counts.get(f.id), S.folder === f.id, () => setFilter({ folder: f.id }));
    const options = h('button', { class: 'manage btn ghost icon sm', 'aria-label': 'Manage ' + f.name,
      onclick: e => manageFolder(e.currentTarget, f), 'aria-haspopup': 'menu' }, icon('ellipsis', 'i sm'));
    b.oncontextmenu = e => { e.preventDefault(); manageFolder(b, f); };
    b.onkeydown = e => { if (e.key === 'F2') editFolder(f); };
    return h('div', { class: 'folder-row', dataset: { folder: f.id } }, b, options);
  });
  $('#projects').replaceChildren(...(rows.length ? rows : [h('p', { class: 'folder-empty' }, 'Create a folder to group captures.')]));
  const note = $('#collection-note');
  note.hidden = !S.smart && !S.folder;
  if (S.smart === 'duplicates') note.replaceChildren(icon('copy-plus', 'i sm'), 'Original files match. Check each edit before deleting anything.',
    h('button', { class: 'btn ghost sm', onclick: findDuplicates }, 'Check again'));
  else if (S.smart === 'expiring') note.replaceChildren(icon('hourglass', 'i sm'), 'Due to clear within 24 hours. Pin captures to keep them.');
  else if (S.smart === 'live') note.replaceChildren(icon('refresh-cw', 'i sm'), 'Open a screenshot in Studio to update it or compare versions.');
  else if (S.folder) note.replaceChildren(icon('folder-open', 'i sm'), 'Your usual storage rules apply. Pin captures to keep them.',
    h('button', { class: 'btn ghost sm', onclick: e => manageFolder(e.currentTarget, folderById(S.folder)) }, 'Manage folder'));
}
// Use a lock across open Library tabs so simultaneous moves merge, including
// when a folder was renamed while another tab had its menu open.
const NOFOLDER = 'Couldn’t save the folder.';
async function editProjects(change) {
  try {
    return await navigator.locks.request('attention-library-projects', async () => {
      const { projectFolders: next = { folders: [], labels: {} } } = await chrome.storage.local.get('projectFolders');
      if (change(next) === false) return false;
      await chrome.storage.local.set({ projectFolders: next });
      S.projects = next;
      if (!folderById(S.folder)) S.folder = '';
      render(); return true;
    });
  } catch { unsaved(NOFOLDER, async () => { if (await editProjects(change)) settled(NOFOLDER); }); return false; }
}
function manageFolder(anchor, f) {
  if (!f) return;
  menu(anchor, [
    { label: 'Rename folder', icon: 'pencil', run: () => editFolder(f) },
    { label: 'Remove folder', danger: true, icon: 'trash-2', run: async () => {
      if (!await dialog({ title: 'Remove “' + f.name + '”?', text: 'All its captures stay in the Library.',
        actions: [{ label: 'Cancel', value: false }, { label: 'Remove folder', danger: true, value: true }] })) return;
      await editProjects(next => {
        next.folders = next.folders.filter(row => row.id !== f.id);
        for (const [id, key] of Object.entries(next.labels)) if (key === f.id) delete next.labels[id];
      });
    } },
  ]);
}
async function editFolder(f, list = []) {
  const field = h('input', { class: 'field folder-field', placeholder: 'Folder name', maxLength: 60, value: f?.name || '',
    'aria-label': 'Folder name', onkeydown: e => { if (e.key === 'Enter') $('.primary', e.target.closest('dialog')).click(); } });
  const choice = dialog({ title: f ? 'Rename folder' : 'New folder', body: field,
    actions: [{ label: 'Cancel', value: false }, { label: f ? 'Rename' : 'Create folder', primary: true, value: true }] });
  field.focus(); field.select();
  if (!await choice) return;
  const name = field.value.trim();
  if (!name) return toast('Enter a folder name.', { tone: 'err' });
  const key = f?.id || crypto.randomUUID();
  const saved = await editProjects(next => {
    if (next.folders.some(row => row.id !== key && row.name.toLowerCase() === name.toLowerCase())) {
      toast('That folder name is in use.', { tone: 'err' }); return false;
    }
    const existing = next.folders.find(row => row.id === key);
    if (existing) existing.name = name; else next.folders.push({ id: key, name });
    for (const it of list) next.labels[it.id] = key;
  });
  if (saved && list.length) { clearSel(); toast('Moved to ' + name, { icon: 'folder-open' }); }
}
async function moveTo(list, f) {
  if (!list.length) return;
  const saved = await editProjects(next => {
    if (f && !next.folders.some(row => row.id === f.id)) { toast('That folder has been removed.'); return false; }
    for (const it of list) {
      if (f) next.labels[it.id] = f.id;
      else delete next.labels[it.id];
    }
  });
  if (saved) { clearSel(); toast(f ? 'Moved to ' + f.name : 'Removed from folder', { icon: 'folder-open' }); }
}
function folderMenu(anchor, list, up = false) {
  menu(anchor, [
    { label: 'New folder…', icon: 'plus', run: () => editFolder(null, list) },
    ...S.projects.folders.map(f => ({ label: f.name, icon: 'folder-open', checked: list.every(it => S.projects.labels[it.id] === f.id), run: () => moveTo(list, f) })),
    ...list.some(it => S.projects.labels[it.id]) ? ['sep', { label: 'Remove from folder', icon: 'minus', run: () => moveTo(list, null) }] : [],
  ], { end: true, up });
}
$('#create-folder').onclick = () => editFolder(null);
let dragged = [];
const dropTarget = node => node.closest('.folder-row,#create-folder');
const endDrag = () => {
  for (const it of dragged) it.el?.classList.remove('dragging');
  $$('.side .target').forEach(e => e.classList.remove('target'));
  dragged = [];
};
grid.addEventListener('dragstart', e => {
  const it = S.items.get(e.target.closest('.item')?.dataset.id);
  if (!it || e.target.closest('input,button')) { e.preventDefault(); return; }
  dragged = S.sel.has(it.id) ? selected() : [it];
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('application/x-attention-items', String(dragged.length));
  requestAnimationFrame(() => dragged.forEach(item => item.el?.classList.add('dragging')));
});
document.addEventListener('dragend', endDrag);
$('.side').addEventListener('dragover', e => {
  const el = dropTarget(e.target);
  if (!dragged.length || !el) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('target');
});
$('.side').addEventListener('dragleave', e => {
  const el = dropTarget(e.target);
  if (el && !el.contains(e.relatedTarget)) el.classList.remove('target');
});
$('.side').addEventListener('drop', e => {
  const el = dropTarget(e.target);
  if (!dragged.length || !el) return;
  e.preventDefault();
  const list = dragged; endDrag();
  if (el.id === 'create-folder') editFolder(null, list); else moveTo(list, folderById(el.dataset.folder));
});
$('#density').onclick = e => menu(e.currentTarget, [{ heading: 'Thumbnail size' },
  ...['small', 'regular', 'large'].map(d => ({ label: d[0].toUpperCase() + d.slice(1), checked: S.density === d,
    run: () => { S.density = d; savePrefs(); render(S.cur); } }))], { end: true });

async function findDuplicates() {
  scan?.abort();
  const task = scan = new AbortController(), { signal } = task;
  const status = h('span', {}, 'Checking originals…');
  const hide = toast(status, { ms: 0, icon: 'copy-plus', action: { label: 'Cancel', run: () => task.abort() } });
  try {
    const { fingerprint } = await import('./library.duplicates.js');
    const candidates = new Map(), result = new Map();
    for (const it of S.items.values()) {
      if (!it.r.size) continue;
      const key = [it.kind, it.r.size, it.r.camSize, it.r.micSize || 0].join('/');
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(it);
    }
    const sets = [...candidates.values()].filter(list => list.length > 1);
    const total = sets.reduce((n, list) => n + list.length, 0);
    let done = 0, group = 0;
    for (const list of sets) {
      const seen = new Map();
      for (const it of list) {
        signal.throwIfAborted();
        status.textContent = 'Checking ' + (++done) + ' of ' + total + '…';
        const source = await original(it);
        const key = await fingerprint(source.src || source.blob, signal) + (source.camBlob ? '/' + await fingerprint(source.camBlob, signal) : '') + (source.micBlob ? '/mic ' + await fingerprint(source.micBlob, signal) : '');
        if (!seen.has(key)) seen.set(key, []);
        seen.get(key).push(it.id);
      }
      for (const ids of seen.values()) if (ids.length > 1) { group++; for (const id of ids) result.set(id, group); }
    }
    signal.throwIfAborted();
    duplicates.clear(); result.forEach((v, k) => duplicates.set(k, v));
    q.value = ''; setFilter({ smart: 'duplicates', terms: [] });
  } catch (e) { if (!signal.aborted) toast('Couldn’t finish checking files. Try again.', { tone: 'err' }); }
  finally { if (task === scan) scan = null; hide(); }
}

/* ---------- Quick Look ---------- */
// Only one source may occupy the viewer. Moving to the next capture revokes
// the previous object URL, even if its IndexedDB read is still in flight.
function peek(start) {
  const items = S.view.slice();
  let idx = items.indexOf(start), token = 0, url = null, navigation, unmic = null;
  const heading = h('h2', { id: 'peek-title' }), note = h('span', { class: 'note' }), counter = h('span', { class: 'counter' });
  const stage = h('div', { class: 'stage' });
  const control = (label, ic, fn) => h('button', { class: 'btn ghost icon', 'aria-label': label, dataset: { tip: label }, onclick: fn }, icon(ic));
  const zoom = control('Actual pixels', 'zoom-in', () => {
    const active = d.classList.toggle('zoomed');
    zoom.dataset.tip = active ? 'Fit to window' : 'Actual pixels';
    zoom.setAttribute('aria-label', zoom.dataset.tip); zoom.replaceChildren(icon(active ? 'zoom-out' : 'zoom-in'));
    stage.scrollTo(0, 0);
  });
  const prev = control('Previous capture', 'chevron-left', () => go(idx - 1));
  const next = control('Next capture', 'chevron-right', () => go(idx + 1));
  const edit = h('button', { class: 'btn primary', onclick: () => { d.close(); open(items[idx]); } });
  const d = h('dialog', { class: 'peek', 'aria-labelledby': 'peek-title' },
    h('header', {}, heading, h('span', { class: 'grow' }), prev, counter, next, zoom, control('Close', 'x', () => d.close())),
    stage, h('footer', {}, note, control(isRec(items[idx]) ? 'Download original' : 'Download', 'download', () => download([items[idx]])), edit));
  function release() {
    token++; navigation?.(); navigation=null; unmic?.(); unmic = null;
    const video = $('video', stage);
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
    if (url) URL.revokeObjectURL(url);
    url = null; stage.replaceChildren();
  }
  async function go(i) {
    const it = items[i];
    if (!it) return;
    release(); idx = i;
    d.dataset.previewId=it.id;
    const id = token;
    it.cleanup?.(); hit(it); if (results.get(it.id)===null) { await quoteSoon(it); if (id!==token) return; hit(it); }
    prev.disabled = i === 0; next.disabled = i === items.length - 1;
    heading.textContent = nameOf(it); counter.textContent = (idx + 1) + ' / ' + items.length;
    const rec = isRec(it);
    if (d.classList.contains('zoomed')) zoom.click();
    zoom.hidden = rec;
    edit.replaceChildren(icon('pencil', 'i sm'), rec ? 'Edit video' : 'Open in Studio');
    note.textContent = [rec ? 'Original video' + (it.r.camSize ? ' · screen track only' : '') : it.r.w + ' × ' + it.r.h,
      site(it), when(it.r.created), mb(bytes(it))].filter(Boolean).join(' · ');
    stage.append(h('span', { class: 'spin', role: 'status', 'aria-label': 'Loading preview' }));
    const fail = () => { if (id === token) stage.replaceChildren(h('p', {}, 'Preview unavailable. Open the editor to try again.')); };
    try {
      const f = await original(it);
      if (id !== token) return;
      const preview=rec ? null : await import('./library-preview.js');
      const {blob,lines}=rec ? {blob:f.blob} : await preview.finishedPreview(f,S.terms,await look());
      if (id !== token) return;
      url = URL.createObjectURL(blob);
      const media = rec ? h('video', { controls: true, preload: 'metadata', onloadedmetadata: e => {
        const at = Number(new URLSearchParams(it.where).get('time'));
        if (at > 0) e.currentTarget.currentTime = at;
      } }) : h('img', { alt: nameOf(it), decoding: 'async', onclick: () => zoom.click() });
      media.onerror = fail; media.src = url;
      // The microphone is a file of its own when page sound was recorded too.
      if (rec && f.micBlob) { const { attachMic } = await import('./rec-audio.js'); if (id !== token) return; unmic = attachMic(media, f); }
      if (lines?.length) navigation=preview.navigateMatches(stage,d,media,lines,zoom,h,icon);
      else {
        stage.replaceChildren(media);
        if (!rec && it.where && results.get(it.id)?.snippet)
          note.replaceChildren('No line positions · ',...marked(results.get(it.id).snippet));
      }
    } catch { fail(); }
  }
  d.onkeydown = e => {
    if (e.target.matches('video')) return;
    if (e.key === 'ArrowRight') go(idx + 1);
    else if (e.key === 'ArrowLeft') go(idx - 1);
    else if (e.key.toLowerCase() === 'q') d.close();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  d.onclick = e => { if (e.target === d) d.close(); };
  d.onclose = () => { release(); d.remove(); if (S.view.includes(items[idx])) focusItem(items[idx]); };
  document.body.append(d); d.showModal(); go(idx);
}
async function downloadMic(it) {
  try {
    const { micBlob } = await original(it); if (!micBlob) throw new Error('Missing microphone track');
    await saveBlob(micBlob, nameOf(it) + ' - microphone.' + (micBlob.type.includes('mp4') ? 'm4a' : 'webm'));
  } catch { toast('Couldn’t download the microphone track.', { tone: 'err' }); }
}
async function downloadCamera(it) {
  try {
    const { camBlob } = await original(it);
    if (!camBlob) throw new Error('Missing camera track');
    await saveBlob(camBlob, nameOf(it) + ' - camera.' + (camBlob.type.includes('mp4') ? 'mp4' : 'webm'));
  } catch { toast('Couldn’t download the camera track.', { tone: 'err' }); }
}

/* ---------- sidebar and filters ---------- */
const matchPattern=terms=>terms.length ? new RegExp(`(${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi') : null;
function setFilter(patch, upto, sidebar) {
  if ('show' in patch) { S.folder = ''; S.smart = ''; }
  if ('folder' in patch || 'smart' in patch) { S.show = 'all'; S.site = ''; S.folder = ''; S.smart = ''; }
  Object.assign(S, patch);
  if (!S.terms.length) { results=new Map(); unfinished=false; }
  grid.scrollTop = 0;
  S.re=matchPattern(S.terms);
  history.replaceState(null, '', SHOWS[S.show][1] || location.pathname);
  render(upto, sidebar);
}
function fromHash() {
  const k = location.hash.slice(1), it = S.items.get(k);
  if (it) { q.value = ''; setFilter({ show: 'all', site: '', terms: [] }, it); focusItem(it); it.el.classList.add('flash'); return; }
  setFilter({ show: SHOWS[k] ? k : 'all' });
}
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ sort: S.sort, layout: S.layout, density: S.density })); } catch { } };
// Counts per view, the sites present, storage used, and the toolbar's sort and layout.
function side() {
  const all = [...S.items.values()], ranked = sites(), top = ranked.slice(0, 6), more = ranked.slice(6);
  for (const b of $$('#shows .it')) {
    b.setAttribute('aria-current', String(b.dataset.show === S.show && !S.folder && !S.smart));
    $('.n', b).textContent = all.filter(it => inShow(it, b.dataset.show)).length || '';
  }
  if (S.site && !top.some(([s]) => s === S.site)) top.push(ranked.find(([s]) => s === S.site) || [S.site, 0]);
  const row = ([s, n]) => h('button', { class: 'it', type: 'button', 'aria-current': String(S.site === s), onclick: () => setFilter({ site: S.site === s ? '' : s }) },
    fav(s), h('span', { class: 'lbl' }, siteLabel(s)), h('span', { class: 'n tnum' }, n));
  $('#sites-h').hidden = !top.length;
  $('#sites').replaceChildren(...top.map(row), ...more.length ? [h('button', { class: 'it', type: 'button', 'aria-haspopup': 'menu',
    onclick: e => menu(e.currentTarget, more.filter(([s]) => s !== S.site).map(([s, n]) => ({ label: siteLabel(s), sub: String(n), run: () => setFilter({ site: s }) }))) },
  icon('ellipsis'), h('span', { class: 'lbl' }, `${more.length} more`))] : []);
  drawCollections(all); meter(all);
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
q.maxLength=256;
q.addEventListener('focus',()=>{if(!q.value) searcher.search([],null,{order:shownOrder()});});
q.addEventListener('input',()=>{ const terms=termsNow(); find(terms,()=>setFilter({terms},undefined,false)); }); // the sidebar counts everything, whatever is typed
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
function roving(it) {
  if (S.cur?.el) S.cur.el.tabIndex=-1;
  S.cur=it||null;
  if(it?.el) it.el.tabIndex=0;
}
function focusItem(it) {
  if (!it || S.view[it.pos]!==it) return;
  mountRow(it.row); roving(it);
  it.el.focus({preventScroll:true}); it.el.scrollIntoView({block:'nearest'});
  windowPaint();
}
const current = () => S.items.get(document.activeElement?.closest?.('.item')?.dataset.id);
const selected = () => S.sel.size ? S.view.filter(it => S.sel.has(it.id)) : [];
const vertical = (it,dir) => neighbor(S.view,layout.rows,it,dir);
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
  for (const {items} of activeRows.values()) for (const it of items) if (it.mounted) paintCheck(it);
  grid.classList.toggle('selecting', S.sel.size > 0);
  const list = selected(), bar = $('#selbar'), on = list.length > 0 && list.every(kept);
  bar.hidden = !list.length;
  if (!list.length) return;
  const btn = (label, ic, run, cls = '') => h('button', { class: 'btn ghost sm ' + cls, type: 'button', onclick: run }, icon(ic, 'i sm'), label);
  bar.replaceChildren(...[h('span', { class: 'n tnum' }, `${list.length} selected`),
    h('button', { class: 'btn ghost icon sm', type: 'button', 'aria-label': 'Clear selection', dataset: { tip: 'Clear selection', keys: 'Esc' }, onclick: clearSel }, icon('x', 'i sm')),
    h('span', { class: 'vr' }),
    list.length === 1 && !isRec(list[0]) && btn('Copy', 'copy', () => copy(list[0])),
    h('button', { class: 'btn ghost icon sm', 'aria-label': 'Move to folder', dataset: { tip: 'Move to folder' }, onclick: e => folderMenu(e.currentTarget, list, true) }, icon('folder-open', 'i sm')),
    h('button', { class:'btn ghost icon sm','aria-label':'Add to project',dataset:{tip:'Add to project'},
      onclick:e=>menu(e.currentTarget,projectActions(list.map(it=>it.id)),{up:true}) },icon('layers','i sm')),
    S.packing ? btn('Cancel', 'x', () => S.packing.abort()) : btn(list.length > 1 ? 'Download ZIP' : isRec(list[0]) ? 'Download original' : 'Download', 'download', () => download(list)),
    btn(pinWord(on), on ? 'pin-off' : 'pin', () => pin(list, !on)),
    canShare && btn('Share', 'share-2', () => share(list)),
    h('span', { class: 'vr' }), btn('Delete', 'trash-2', () => remove(list), 'danger')].filter(Boolean));
}

/* ---------- actions ---------- */
const look = () => import('./look.js').then(m => m.LOOK);
const FMT = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] };
const open = it => isRec(it) ? chrome.tabs.create({ url: chrome.runtime.getURL('editor.html#' + it.id + (it.where || '')) }) : studio(it.id + (it.where || ''));
async function copy(it) {
  try {
    // The picture is passed as a promise so the copy keeps the click's permission while it is being made.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': Promise.all([look(), original(it)]).then(([L, f]) => L.finished(f, 'image/png')) })]);
    toast('Copied to the clipboard', { tone: 'ok' });
  } catch { toast('Couldn’t copy this picture. Download it instead.', { tone: 'err' }); }
}
async function copyTranscript(it) {
  await navigator.clipboard.writeText((await original(it)).transcript.map(p => `[${clock(p.t0)}] ${p.text}`).join('\n'));
  toast('Transcript copied', { tone: 'ok' });
}
// The file Download gives: the finished picture in the format chosen in Settings, or the recording as it was saved.
async function fileOf(it) {
  const f = await original(it);
  if (isRec(it)) { const b = f.micBlob ? await (await import('./rec-audio.js')).wholeRecording(f) : f.blob; return [b, `${nameOf(it)}.${/mp4/.test(b.type || f.mime) ? 'mp4' : 'webm'}`]; }
  const [type, ext] = FMT[S.fmt] || FMT.png;
  return [await (await look()).finished(f, type), `${nameOf(it)}.${ext}`];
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
  if (S.packing) return;
  const task = new AbortController();
  let done;
  try {
    if (list.length === 1) {
      const [blob, name] = await fileOf(list[0]); return await saveBlob(blob, name);
    }
    const { saveZip } = await import('./zip.js');
    S.packing = task; paintSel();
    const status = h('span', {}, 'Preparing archive…');
    done = toast(status, { icon: 'archive', ms: 0, action: { label: 'Cancel', run: () => task.abort() } });
    async function* entries() {
      for (const it of list) { task.signal.throwIfAborted(); const [blob, name] = await fileOf(it); yield { name, blob }; }
    }
    await saveZip(entries(), `Attention ${new Date().toISOString().slice(0, 10)}.zip`,
      { signal: task.signal, progress: n => { status.textContent = `Packing ${n} of ${list.length}…`; } });
  } catch (e) { if (e.name !== 'AbortError') toast(e.message || 'Download failed', { tone: 'err' }); }
  finally { done?.(); if (S.packing === task) { S.packing = false; paintSel(); } }
}
// Sharing sends finished work: pictures with their marks and recordings with their edit. The raw recording can hold what was cut or
// covered, so it only leaves through “Download original”.
async function share(list) {
  if (S.packing) return; const task = new AbortController(); let done;
  try {
    const [{ reviewFiles }, { finishedVideo }, { lastLook, shotParts, videoParts }] = await Promise.all([import('./share-review.js'), import('./finish-video.js'), import('./sharing.js')]), out = [], notes = [], videos = list.filter(isRec); let n = 0;
    if (videos.length) { S.packing = task; paintSel(); const status = h('span', { class: 'tnum' }, 'Making the finished video…'); done = toast(status, { icon: 'film', ms: 0, action: { label: 'Cancel', run: () => task.abort() } });
      for (const it of videos) { const k = ++n; out.push(await finishedVideo(await original(it), { signal: task.signal, state: s => notes.push(lastLook(videoParts(s, { title: s.rec.name }), it.id, s.privacy?.review, 'Open', () => open(it))), progress: p => { status.textContent = `Making ${videos.length > 1 ? `video ${k} of ${videos.length}` : 'the finished video'}… ${Math.round(p * 100)}%`; } })); } done(); done = null; }
    const shots = list.filter(it => !isRec(it)); for (const [blob, name] of await files(shots)) out.push(new File([blob], name, { type: blob.type }));
    for (const it of shots) { const f = await original(it); notes.push(lastLook(shotParts(f), it.id, f.privacy?.review, 'Open', () => open(it))); }
    await reviewFiles(out, false, { notes });
  } catch (e) { if (e.name === 'Unsettled') toast(e.message, { tone: 'err', ms: 8000, action: { label: 'Open', run: () => open(list.find(isRec)) } }); else if (e.name !== 'AbortError') { console.warn(e); toast('These files can’t be shared from here. Download them instead.', { tone: 'err' }); } }
  finally { done?.(); if (S.packing === task) { S.packing = false; paintSel(); } }
}
async function pin(list, on = !list.every(kept)) {
  await Promise.all(list.map(it => update(it, r => { if (isRec(it)) r.keep = on; else r.pinned = on; })));
  if (S.show === 'pinned' || S.smart === 'expiring') render(); else { side(); paintSel(); }
}
// Deleting is immediate; Undo puts the records back (their files stay readable while this page holds them).
async function remove(list) {
  const ids=await protection();
  const linked=list.filter(it=>ids.has(it.id)).length;
  if(linked && !await dialog({title:'Delete project assets?',text:(linked===1?'One selected capture belongs':'Some selected captures belong')+
    ' to a project. Deleting them will remove their source files from every project that uses them.',
    actions:[{label:'Cancel',value:false},{label:'Delete from Library',danger:true,value:true}]})) return;
  const next = S.view.slice(S.view.indexOf(list.at(-1)) + 1).find(o => !list.includes(o)) || S.view.findLast(o => !list.includes(o));
  const originals = await Promise.all(list.map(original));
  const edits = await chrome.storage.local.get(list.filter(isRec).map(it => 'edit_' + it.id));
  await Promise.all(list.map(it => store(it).del(it.id)));
  if (Object.keys(edits).length) await chrome.storage.local.remove(Object.keys(edits));
  list.forEach(forget); render();
  if (grid.contains(document.activeElement) || document.activeElement === document.body) focusItem(next);
  toast(list.length === 1 ? `Deleted “${nameOf(list[0])}”` : `Deleted ${list.length} items`, { icon: 'trash-2', ms: 6000, action: { label: 'Undo', run: () => keep('Couldn’t bring back what was deleted.', async () => {
    await Promise.all(list.map((it, i) => store(it).put(originals[i]))); await chrome.storage.local.set(edits);
    await load(); render(); focusItem(S.items.get(list[0].id));
  }) } });
}
function rename(it) {
  const b = $('.name', it.el), field = h('input', { class: 'field rename', value: nameOf(it), 'aria-label': 'Name', onclick: e => e.stopPropagation() });
  let ended = false; // taking the field away blurs it, which would end it a second time
  const end = async save => {
    if (ended || !field.isConnected) return; ended = true;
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
    isRec(it) ? { label: 'Copy transcript', icon: 'captions', disabled: !it.r.hasTranscript, run: () => copyTranscript(it) } : { label: 'Copy', icon: 'copy', keys: `${MOD} C`, run: () => copy(it) },
    { label: isRec(it) ? (it.r.camSize ? 'Download original screen track' : 'Download original') : 'Download', icon: 'download', run: () => download([it]) },
    ...it.r.camSize ? [{ label: 'Download camera track', icon: 'camera', run: () => downloadCamera(it) }] : [],
    ...it.r.micSize ? [{ label: 'Download microphone track', icon: 'mic', run: () => downloadMic(it) }] : [],
    { label: 'Quick Look', icon: 'expand', keys: 'Q', run: () => peek(it) },
    ...projectActions([it.id]),
    { label: 'Move to folder…', icon: 'folder-open', run: () => folderMenu($('[data-act=more]', it.el), [it]) },
    { label: 'Rename', icon: 'text-cursor-input', keys: 'F2', run: () => rename(it) },
    { label: pinWord(kept(it)), icon: kept(it) ? 'pin-off' : 'pin', keys: 'P', run: () => pin([it]) },
    { label: 'Open the page', icon: 'external-link', disabled: !/^https?:/.test(urlOf(it)), run: () => chrome.tabs.create({ url: urlOf(it) }) },
    'sep', { label: 'Delete', icon: 'trash-2', keys: 'Del', danger: true, run: () => ACT.del(it) },
  ], { end: true });
}
const ACT = { open, copy, more, peek, download: it => download([it]), pin: it => pin([it]), del: it => remove(S.sel.has(it.id) ? selected() : [it]) };

/* ---------- pointer ---------- */
grid.addEventListener('click', e => {
  const el = e.target.closest('.item'), it = el && S.items.get(el.dataset.id);
  if (!it) return;
  mount(it); roving(it);
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a) ACT[a](it);
  else if (e.target.matches('.ck') || S.sel.size || e.shiftKey || e.ctrlKey || e.metaKey) select(it, e.shiftKey);
  else if (e.target.closest('.hit') && !isRec(it)) peek(it);
  else open(it);
});
grid.addEventListener('contextmenu', e => { const el = e.target.closest('.item'); if (!el || e.target.matches('input')) return; e.preventDefault(); const it = S.items.get(el.dataset.id); focusItem(it); more(it); });
// Recordings preview under the pointer: moving across the picture scrubs through the video.
grid.addEventListener('pointermove', e => {
  const t = e.target.closest('.item .thumb'), it = t && S.items.get(t.parentElement.dataset.id);
  if (!it || !isRec(it) || S.layout === 'list') return;
  let v = $('video', t);
  if (!v) {
    v = h('video', { muted: true, preload: 'auto', onloadedmetadata: () => { if (v.want != null) v.currentTime = v.want; },
      onseeked: () => { v.classList.add('on'); if (v.want != null && Math.abs(v.currentTime - v.want) > .05) v.currentTime = v.want; } });
    t.append(v, h('i', { class: 'scrub' }));
    const start = setTimeout(() => original(it).then(f => { if (v.isConnected) v.src = URL.createObjectURL(f.blob); }).catch(() => {}), 100);
    it.cleanup = () => {
      clearTimeout(start); if (v.src) URL.revokeObjectURL(v.src);
      v.remove(); $('.scrub', t)?.remove(); const label = $('.dur span', t);
      if (label) label.textContent = clock(it.r.duration || 0); it.cleanup = null;
    };
    t.addEventListener('pointerleave', it.cleanup, { once: true });
  }
  const x = Math.min(1, Math.max(0, (e.clientX - t.getBoundingClientRect().left) / t.clientWidth));
  v.want = x * (it.r.duration || 0); t.style.setProperty('--x', x); $('.dur span', t).textContent = clock(v.want);
  if (v.readyState && !v.seeking) v.currentTime = v.want;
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
  else if (!mod && k.toLowerCase() === 'q') peek(it);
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
  if (!S.items.has(it.id) || !it.mounted || !isRec(it) || it.r.thumb) return;
  const v = h('video', { muted: true, preload: 'auto', src: URL.createObjectURL((await original(it)).blob) });
  try {
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; });
    v.currentTime = Math.min(1, (it.r.duration || 0) / 3); await new Promise(ok => { v.onseeked = ok; });
    const bmp = await createImageBitmap(v), thumb = await makeThumb(bmp); bmp.close();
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
    if (document.hidden) break;
    if (!S.items.has(it.id)) continue;
    const f=await original(it);
    const text=(isRec(it) ? (f.transcript || []).map(p=>p.text) : safeLines(f).map(l=>l.s)).join(' ');
    const name = await smartName({title:titleOf(it),url:urlOf(it),text});
    if (name && await update(it, r => { if (r.named) return false; r.name = name; r.aiNamed = true; }) && it.mounted) $('.name', it.el)?.animate({ opacity: [0, 1] }, { duration: 320, easing: 'ease-out' });
  }
}

/* ---------- start ---------- */
chrome.commands.getAll().then(cs => { for (const c of cs) S.keys[c.name] = c.shortcut; }).catch(() => { });
Object.assign($('.search').dataset, { tip: 'Search', keys: `${MOD} F` });
initPalette({
  trigger: '#brand-end',
  actions: () => {
    const list = selected(), on = list.length > 0 && list.every(kept);
    return [
      { id: 'lib-folder', title: 'Create a project folder', group: 'Library', icon: 'folder-open', run: () => editFolder(null, list) },
      { id: 'lib-duplicates', title: 'Find duplicate originals', group: 'Library', icon: 'copy-plus', run: findDuplicates },
      { id: 'lib-search', title: 'Search the library', group: 'Library', icon: 'search', keys: [MOD, 'F'], kw: 'find text transcript', run: () => q.focus() },
      { id: 'lib-all', title: 'Show everything', group: 'Library', icon: 'layout-grid', hidden: S.show === 'all' && !S.folder && !S.smart && !S.site && !S.terms.length,
        run: () => { q.value = ''; setFilter({ show: 'all', site: '', terms: [] }); } },
      { id: 'lib-layout', title: S.layout === 'grid' ? 'Show as a list' : 'Show as a grid', group: 'Library', icon: S.layout === 'grid' ? 'layout-list' : 'layout-grid',
        kw: 'view rows tiles layout', run: () => setLayout(S.layout === 'grid' ? 'list' : 'grid') },
      ...Object.entries(SORTS).filter(([k]) => k !== S.sort).map(([k, [label]]) => ({ id: 'lib-sort-' + k, title: `Sort by ${label.toLowerCase()}`, group: 'Library',
        icon: 'arrow-down-up', kw: 'order', run: () => setSort(k) })),
      { id: 'lib-select', title: 'Select all', group: 'Library', icon: 'square-stack', keys: [MOD, 'A'], hidden: !S.view.length, run: selectAll },
      { id: 'lib-dl', title: list.length > 1 ? `Download ${list.length} items as a ZIP` : 'Download the selected item', group: 'Library', icon: 'download', hidden: !list.length, run: () => download(list) },
      { id: 'lib-pin', title: `${pinWord(on)} ${list.length} selected`, group: 'Library', icon: 'pin', hidden: !list.length, run: () => pin(list, !on) },
      { id: 'lib-del', title: `Delete ${list.length} selected`, group: 'Library', icon: 'trash-2', hidden: !list.length, run: () => remove(list) },
      ...sites().slice(0, 8).map(([s]) => ({ id: 'lib-site-' + s, title: s === 'Screen' ? 'Show screen recordings' : `Show captures from ${s}`, group: 'Library',
        icon: s === 'Screen' ? 'monitor' : 'globe', kw: 'site domain filter', transient: true, run: () => setFilter({ site: s }) })),
    ];
  },
});
try { await load(); fromHash(); }
catch {
  grid.removeAttribute('aria-busy');
  grid.replaceChildren(h('div', { class: 'empty' }, icon('circle-alert'), h('h3', {}, 'Couldn’t open the Library'),
    h('p', {}, 'Close other Attention tabs and check free space, then try again.'), h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')));
}
(window.requestIdleCallback || setTimeout)(() => smartNames().catch(() => { }), { timeout: 4000 });
// Captures taken in other tabs show up when you come back; times and expiry stay current.
// In split view, Studio may crop or obscure a line without ever hiding the
// Library tab. Hide the stale thumbnail/snippet immediately and refresh after
// the current burst of edits. Wait for a pending read to finish first.
let recheck=0;
const changes=new BroadcastChannel('attention-library-v4');
function recheckSoon(wait=0) {
  clearTimeout(recheck);
  recheck=setTimeout(async()=>{
    try { if(loading) await loading; await load(); render(); }
    catch {toast('Could not refresh. Reopen the Library.',{tone:'err'});}
  },wait);
}
changes.onmessage=({data})=>{
  const it=S.items.get(data?.id);
  if(!it) return;
  searcher.release(); results.delete(it.id);
  const preview=$('dialog.peek[open]');
  if(preview?.dataset.previewId===it.id) preview.close();
  it.r.thumb=null;it.r.masked=true;it.where='';
  if(it.mounted) {
    const img=$('img',it.el);
    img.hidden=true;img.removeAttribute('src');
    $('.hit',it.el).replaceChildren();
  }
  if(!document.hidden) recheckSoon(130);
};
addEventListener('visibilitychange',()=>{if(!document.hidden) recheckSoon();else searcher.release();});
setInterval(() => { if (!document.hidden) { if (S.smart === 'expiring') render(); else for (const {items} of activeRows.values()) items.forEach(paint); } }, 60000);
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local') return;
  if (c.projectFolders) { S.projects = c.projectFolders.newValue || { folders: [], labels: {} }; if (!folderById(S.folder)) S.folder = ''; render(); }
  if (c.store) { S.keep = c.store.newValue || {}; render(); }
  if (c.shotFmt) S.fmt = c.shotFmt.newValue || 'png';
});
onProjectChange(()=>{ if(!document.hidden) protection().then(()=>render()).catch(()=>{}); });
addEventListener('pagehide',e=>{searcher.release();if(!e.persisted){clearRows();changes.close();}});

// With only icons in the sidebar, their names are a hover away.
{ const small = matchMedia('(max-width:980px)'), name = () => { for (const b of $$('.side .it:not([data-show=pinned])')) small.matches ? b.dataset.tip = $('.lbl', b)?.textContent || '' : delete b.dataset.tip; }; small.addEventListener('change', name); name(); new MutationObserver(name).observe($('.side'), { childList: true, subtree: true }); }
