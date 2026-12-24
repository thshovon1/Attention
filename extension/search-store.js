// The Library's text index, kept on disk between visits. Text itself is never copied here: the index holds which
// pieces of one, two and three letters occur in which item, and every match is checked against the item's current visible text before it
// is shown. Deleting this database only means it is built again.
//
//   docs      { d, key, id, kind }               one number per indexed item; a changed item gets a new number
//   segments  { s, b, g, o, v }                  one bucket of one block of SIZE items: pieces, offsets, item positions
//   meta      { k: 'state', norm, cursor, next, sealed, build, dirty }    items numbered below `sealed` are in segments
import { CORE, DB, REC } from './db.js';
const NORM = 2, SIZE = 2048, LOOSE = 128 /* newer items read directly before their block is written again */, BUCKETS = 96, DENSE = SIZE / 6, TEXT_CACHE = 40e6, NAME = 'attention-index', SCREEN = 40 /* matches that fill a tall window */, NEAR = 3000 /* items at the top of the list whose text stays in memory */;
const STORES = { frames: DB, recordings: REC }, STORES_IN = ['docs', 'segments', 'meta'];
export const normal = s => s.toLowerCase();
const wordsOf = r => r.transcript ? r.transcript.map(t => t.text).join('\n') : r.words || '';
const bucketOf = g => (g.charCodeAt(0) * 7919 + g.charCodeAt(1) * 131 + g.charCodeAt(2)) % BUCKETS;
// Shorter pieces are filled up to three places, so that every piece takes the same room.
export function pieces(text) { const out = new Set(); for (let i = 0; i < text.length; i++) { out.add(text[i] + '\0\0'); if (i + 1 < text.length) out.add(text[i] + text[i + 1] + '\0'); if (i + 2 < text.length) out.add(text.slice(i, i + 3)); } return out; }
const asked = term => { if (term.length < 3) return [term.padEnd(3, '\0')]; const out = new Set(); for (let i = 0; i + 2 < term.length; i++) out.add(term.slice(i, i + 3)); return [...out]; };
export function excerpt(rec, term) {
  for (const line of rec.transcript || [{ text: rec.words || '' }]) {
    const p = line.text.toLowerCase().indexOf(term); if (p < 0) continue;
    const from = Math.max(0, p - 32), end = from + 132;
    return { snippet: (from ? '…' : '') + line.text.slice(from, end).replace(/\s+/g, ' ') + (line.text.length > end ? '…' : ''), t0: line.t0, term };
  }
  return {};
}
// One block of items as compact buckets, put together a little at a time so that a search never waits for it.
export function packer() {
  const lists = Array.from({ length: BUCKETS }, () => new Map());
  return {
    add(pos, text) { for (const g of pieces(text)) { const m = lists[bucketOf(g)], l = m.get(g); l ? l.push(pos) : m.set(g, [pos]); } },
    bucket(b) {
      const m = lists[b], g = [...m.keys()].sort(), o = new Uint32Array(g.length + 1), v = new Uint16Array(g.reduce((n, k) => n + (m.get(k).length > DENSE ? 0 : m.get(k).length), 0)); let at = 0;
      g.forEach((k, i) => { o[i] = at; const l = m.get(k); if (l.length > DENSE) o[i] = 0xffffffff; else { v.set(l, at); at += l.length; } }); o[g.length] = at;
      return { g: g.join(''), o, v };
    },
  };
}
// `texts` is [position in the block, normalised text].
export function packBlock(texts) { const p = packer(); for (const [pos, text] of texts) p.add(pos, text); return Array.from({ length: BUCKETS }, (_, b) => p.bucket(b)); }
// Positions for one piece: an array, null when it is too common to help, or an empty array when it does not occur.
export function lookup(bucket, piece) {
  if (!bucket) return [];
  let a = 0, b = bucket.g.length / 3 - 1;
  while (a <= b) {
    const m = (a + b) >> 1, k = bucket.g.slice(m * 3, m * 3 + 3);
    if (k === piece) { if (bucket.o[m] === 0xffffffff) return null; let e = m + 1; while (bucket.o[e] === 0xffffffff) e++; return bucket.v.subarray(bucket.o[m], bucket.o[e]); }
    k < piece ? a = m + 1 : b = m - 1;
  }
  return [];
}
// A pause that lets waiting messages in, without the 4 ms a timer costs each time.
const channel = new MessageChannel(), waiting = []; channel.port1.onmessage = () => waiting.shift()?.(); channel.port1.unref?.(); // `unref` lets a test in Node end
const letIn = () => new Promise(r => { waiting.push(r); channel.port2.postMessage(0); });
export function searchStore({ pause = async () => {}, yieldNow = () => new Promise(r => setTimeout(r)) } = {}) {
  let opening = null, state = null, texts = new Map(), held = 0, buckets = new Map(), docs = null, byKey = null, closed = false, working = null, reads = 0, shown = [], line = null, asking = 0;
  const open = () => opening ||= new Promise((ok, no) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'd' }); r.result.createObjectStore('segments', { keyPath: ['s', 'b'] }); r.result.createObjectStore('meta', { keyPath: 'k' }); };
    // An index without its stores is of no use. It holds nothing of its own, so it is made again.
    r.onsuccess = () => { if (!STORES_IN.every(n => r.result.objectStoreNames.contains(n))) { r.result.close(); opening = null; const d = indexedDB.deleteDatabase(NAME); d.onsuccess = () => open().then(ok, no); d.onerror = () => no(d.error); return; } r.result.onversionchange = () => { r.result.close(); opening = null; docs = null; state = null; }; ok(r.result); }; r.onerror = () => { opening = null; no(r.error); };
  });
  async function tx(names, mode, run) {
    const d = await open();
    return new Promise((ok, no) => { const t = d.transaction(names, mode); let out; t.oncomplete = () => ok(out?.result); t.onabort = () => no(t.error || Error('Search index write stopped')); try { out = run(t); } catch (e) { t.abort(); no(e); } });
  }
  const save = t => t.objectStore('meta').put({ k: 'state', ...state });
  const keyOf = (store, id) => store[0] + ':' + id;
  const drop = key => { const t = texts.get(key); if (t) { held -= t.size; texts.delete(key); } };
  async function reset() {
    const last = await CORE.lastChange();
    state = { norm: NORM, cursor: last, next: 0, sealed: 0, build: { store: 'frames', after: null }, dirty: [] };
    docs = new Map(); byKey = new Map(); line = null; buckets.clear(); texts.clear(); held = 0;
    await tx(['docs', 'segments', 'meta'], 'readwrite', t => { t.objectStore('docs').clear(); t.objectStore('segments').clear(); save(t); });
  }
  async function ready() {
    if (state && docs) return;
    const row = await tx('meta', 'readonly', t => t.objectStore('meta').get('state'));
    if (!row || row.norm !== NORM) return reset();
    const { k, ...rest } = row; state = rest;
    docs = new Map((await tx('docs', 'readonly', t => t.objectStore('docs').getAll())).map(r => [r.d, r])); byKey = new Map([...docs.values()].map(r => [r.key, r.d])); line = null;
  }
  // Brings the index up to the catalogue's change log. Items that changed or went lose their old entries at once.
  async function sync() {
    await ready();
    const { rows, last, gap } = await CORE.changesSince(state.cursor);
    if (gap || last < state.cursor) return reset();
    if (!rows.length) return;
    const latest = new Map(rows.map(r => [keyOf(r.store, r.id), r])), gone = [], added = [], dirty = new Set(state.dirty);
    for (const [key, r] of latest) {
      drop(key); const d = byKey.get(key);
      if (d != null) { gone.push(d); docs.delete(d); byKey.delete(key); if (d < state.sealed) dirty.add(Math.floor(d / SIZE)); }
      if (r.op === 'del' || !passed(r.store, r.id)) continue; // the first pass has not reached it yet and will read it then
      const row = { d: state.next++, key, id: r.id, store: r.store }; added.push(row); docs.set(row.d, row); byKey.set(key, row.d);
    }
    state.cursor = last; state.dirty = [...dirty]; line = null;
    await tx(['docs', 'meta'], 'readwrite', t => { const s = t.objectStore('docs'); for (const d of gone) s.delete(d); for (const r of added) s.put(r); save(t); });
  }
  const order = ['frames', 'recordings'];
  const passed = (store, id) => { const b = state.build; if (!b) return true; const a = order.indexOf(store), at = order.indexOf(b.store); return a < at || (a === at && b.after != null && id <= b.after); };
  const readPage = (store, after, n) => CORE.transaction(store + '-search', 'readonly', t => t.objectStore(store + '-search').getAll(after == null ? null : IDBKeyRange.lowerBound(after, true), n)).then(r => { reads += r.length; return r; });
  // `spare`: only while there is room. Reading the whole Library once must not push out the texts that are used all the time.
  function remember(key, rec, spare = false) {
    drop(key); const text = normal(wordsOf(rec)), row = { rec, text, size: text.length * 2 + 64 }; if (spare && held + row.size > TEXT_CACHE) return row; texts.set(key, row); held += row.size;
    for (const [k, r] of texts) { if (held <= TEXT_CACHE || k === key) break; texts.delete(k); held -= r.size; }
    return row;
  }
  async function textFor(rows, spare = false) {
    const out = new Map(), want = { frames: [], recordings: [] };
    for (const r of rows) { const t = texts.get(r.key); if (t) { texts.delete(r.key); texts.set(r.key, t); out.set(r.key, t); } else want[r.store].push(r.id); }
    for (const store of order) if (want[store].length) { const got = await STORES[store].textOf(want[store]); reads += got.size; for (const [id, rec] of got) { const key = keyOf(store, id); out.set(key, remember(key, rec, spare)); } }
    return out;
  }
  const turn = async () => { do await yieldNow(); while (asking && !closed); }; // searches go first
  // One bounded step of background work. Each step commits by itself, so stopping anywhere loses at most that step.
  async function step() {
    await sync();
    if (state.build) {
      const { store, after } = state.build, page = await readPage(store, after, 256), rows = [];
      for (const rec of page) { const key = keyOf(store, rec.id); if (byKey.has(key)) continue; const row = { d: state.next++, key, id: rec.id, store }; rows.push(row); docs.set(row.d, row); byKey.set(key, row.d); remember(key, rec, true); }
      line = null; state.build = page.length === 256 ? { store, after: page.at(-1).id } : store === 'frames' ? { store: 'recordings', after: null } : null;
      await tx(['docs', 'meta'], 'readwrite', t => { for (const r of rows) t.objectStore('docs').put(r); save(t); });
    }
    const open = Math.floor(state.sealed / SIZE), end = Math.min(state.next, (open + 1) * SIZE), due = end === (open + 1) * SIZE || (!state.build && state.next - state.sealed >= LOOSE);
    const block = due ? open : state.dirty.length ? state.dirty[0] : null, upto = block === open ? end : (block + 1) * SIZE;
    if (block == null) return !!state.build;
    const rows = []; for (let d = block * SIZE; d < upto; d++) { const r = docs.get(d); if (r) rows.push(r); }
    const pack = packer(), packed = []; let mark = performance.now(); const rest = async () => { if (performance.now() - mark > 12) { await turn(); mark = performance.now(); } };
    for (let i = 0; i < rows.length; i += 256) { const part = rows.slice(i, i + 256), got = await textFor(part, true); for (const r of part) { const t = got.get(r.key); if (t) pack.add(r.d - block * SIZE, t.text); await rest(); } await turn(); }
    for (let b = 0; b < BUCKETS; b++) { packed.push(pack.bucket(b)); await rest(); }
    // Something may have changed while the text was read. The change log says so, and the next step does this block again.
    const fresh = await CORE.changesSince(state.cursor), stale = fresh.rows.some(r => { const d = byKey.get(keyOf(r.store, r.id)); return d != null && Math.floor(d / SIZE) === block; });
    if (stale) return true;
    if (block === open) state.sealed = upto; state.dirty = state.dirty.filter(b => b !== block);
    await tx(['segments', 'meta'], 'readwrite', t => { const s = t.objectStore('segments'); packed.forEach((p, b) => p.g ? s.put({ s: block, b, ...p }) : s.delete([block, b])); save(t); });
    for (let b = 0; b < BUCKETS; b++) buckets.delete(block + ':' + b);
    return !!(state.build || state.dirty.length || state.next - state.sealed >= LOOSE);
  }
  const settle = () => working ||= (async () => { try { while (!closed) { await pause(); await turn(); if (closed || !await step()) break; } } finally { working = null; } })();
  async function bucketRows(b) {
    const need = []; for (let s = 0; s * SIZE < state.sealed; s++) if (!buckets.has(s + ':' + b)) need.push(s);
    if (need.length) await tx('segments', 'readonly', t => { for (const s of need) { const r = t.objectStore('segments').get([s, b]); r.onsuccess = () => { buckets.set(s + ':' + b, r.result || null); }; } });
    while (buckets.size > 6000) buckets.delete(buckets.keys().next().value);
  }
  // Which items may contain a term: a flag per item number, set for those the index narrows it to and for everything it does
  // not cover yet. Null means that any of them may.
  async function candidates(term) {
    const sealed = state.sealed, dirty = new Set(state.dirty), list = asked(term), step = Math.max(1, Math.floor(list.length / 5)), use = list.filter((_, i) => i % step === 0).slice(0, 6); if (!use.includes(list.at(-1))) use.push(list.at(-1));
    const wanted = [...new Set(use.map(bucketOf))]; await Promise.all(wanted.map(bucketRows));
    const flags = new Uint8Array(state.next).fill(1, sealed); let common = sealed > 0;
    for (let s = 0; s * SIZE < sealed; s++) {
      const from = s * SIZE, all = () => flags.fill(1, from, Math.min(sealed, from + SIZE)); if (dirty.has(s) || wanted.some(b => !buckets.has(s + ':' + b))) { all(); continue; }
      const lists = use.map(g => lookup(buckets.get(s + ':' + bucketOf(g)), g)).filter(l => l !== null).sort((a, b) => a.length - b.length); if (!lists.length) { all(); continue; }
      common = false; let best = [...lists[0]]; for (const l of lists.slice(1)) { if (!best.length) break; const set = new Set(l); best = best.filter(x => set.has(x)); }
      for (const p of best) if (from + p < sealed) flags[from + p] = 1;
    }
    return common ? null : flags;
  }
  // The order in which the Library shows its items, as keys like 'f:<id>' and 'r:<id>'. A search works down this list, so whatever it has
  // found so far is final for the part of the list it has passed, and a full window can be shown long before the end.
  function arrange(keys) { shown = keys; line = null; }
  function lineup() {
    if (line) return line; const rows = [], at = [], listed = new Set(shown);
    shown.forEach((key, i) => { const d = byKey.get(key); if (d != null) { rows.push(docs.get(d)); at.push(i); } else if (state.build) { rows.push({ d: -1, key, id: key.slice(2), store: key[0] === 'f' ? 'frames' : 'recordings' }); at.push(i); } });
    for (const r of [...docs.values()].reverse()) if (!listed.has(r.key)) { rows.push(r); at.push(-1); }
    return line = { rows, at };
  }
  // Reads the texts at the top of the list, so that the first key pressed is answered from memory.
  async function warm({ stopped = () => false } = {}) {
    await sync(); const top = lineup().rows.slice(0, NEAR);
    for (let i = 0; i < top.length && held < TEXT_CACHE / 2; i += 250) { await textFor(top.slice(i, i + 250)); if (stopped()) return; }
  }
  // Resolves Map(id → { hits: [term numbers], snippet, t0, term }). `more(part)` gets a full window of matches as soon as there is one, and
  // the others in parts after that. `heads` has a number for each item of the shown list, with a bit set for every term in its name or
  // address. With it, items the names already settle are passed over and only complete matches come back. Stops, resolving null, as soon
  // as `stopped()` is true.
  async function search(terms, opts = {}) { asking++; try { return await find(terms, opts); } finally { asking--; } }
  async function find(terms, { stopped = () => false, more = null, budget = 10, heads = null } = {}) {
    await sync(); if (stopped()) return null; const since = state.cursor, building = !!state.build, matches = new Map(), bits = terms.map((_, i) => i), full = heads ? 2 ** terms.length - 1 : 0, { rows, at } = lineup(); let mark = performance.now(), sure = 0, part = new Map(), sent = false, wait = 600 /* the rest can wait until nobody is typing */;
    const named = i => heads && i >= 0 ? heads[i] || 0 : 0;
    const check = (rec, r, text, head) => {
      if (heads && head === full) { sure++; return; } let m = null;
      for (const bit of bits) { if (head >> bit & 1 && heads) continue; if (text.includes(terms[bit])) { m ||= { hits: [], ...excerpt(rec, terms[bit]) }; m.hits.push(bit); } else if (heads) return; }
      if (m) { matches.set(r.id, m); part.set(r.id, m); if (heads || m.hits.length === terms.length) sure++; }
    };
    const tell = () => { if (!more) return; const now = performance.now(); if (sent ? now - mark > wait : sure >= SCREEN || now - mark > 200) { more(part); part = new Map(); mark = now; if (sent) wait = Math.min(2400, wait * 2); sent = true; } };
    let breath = performance.now(); const breathe = async () => { if (performance.now() - breath > budget) { await letIn(); breath = performance.now(); } };
    // The top of the list comes from memory: a common word fills the window here. For anything further down the index knows where to look.
    let from = 0; for (const top = Math.min(rows.length, NEAR); from < top && !(sent && from % 64 === 0); from++) { const head = named(at[from]); if (heads && head === full) sure++; else { const t = texts.get(rows[from].key); if (!t) break; check(t.rec, rows[from], t.text, head); } if (sure >= SCREEN || from % 64 === 0) tell(); }
    if (more) tell();
    const flags = await Promise.all(terms.map(candidates)); if (stopped()) return null;
    const may = (r, bit) => r.d < 0 || !flags[bit] || r.d >= flags[bit].length || flags[bit][r.d] === 1, open = (r, head) => heads ? head !== full && bits.every(b => head >> b & 1 || may(r, b)) : bits.some(b => may(r, b));
    const scan = async (rows, at, from) => {
      // Names alone may have settled the top of the list without a text being read.
      const left = [], head = []; let before = 0; for (let i = from; i < rows.length; i++) { const n = named(at ? at[i] : -1); if (open(rows[i], n)) { left.push(rows[i]); head.push(n); } else if (heads && n === full && left.length === 0) before++; } sure += before; tell();
      const spare = left.length > 2000;
      for (let i = 0, n = 50; i < left.length; i += n, n = Math.min(sent ? 150 : 400, n * 2)) { // short steps once the window is full: the next key must not have to wait for the rest
        const page = left.slice(i, i + n), got = await textFor(page, spare); if (stopped()) return false;
        page.forEach((r, k) => { const t = got.get(r.key); if (t) check(t.rec, r, t.text, head[i + k]); }); tell(); await breathe();
      }
      return true;
    };
    if (!await scan(rows, at, from)) return null;
    // Anything that neither the list nor the first pass over the Library has reached yet.
    if (building) {
      const had = new Set(rows.map(r => r.key)), rest = [];
      for (const store of order) for (const id of await CORE.transaction(store + '-search', 'readonly', t => t.objectStore(store + '-search').getAllKeys())) { const key = keyOf(store, id); if (!had.has(key)) rest.push({ d: -1, key, id, store }); }
      if (stopped() || !await scan(rest, null, 0)) return null;
    }
    // A capture hidden or deleted while this ran must not appear.
    const late = await CORE.changesSince(since); if (late.gap) return find(terms, { stopped, more, budget, heads });
    for (const r of late.rows) { matches.delete(r.id); part.delete(r.id); }
    return stopped() ? null : Object.assign(matches, { part, gone: late.rows.map(r => r.id) });
  }
  // The words around the match, for items further down once they come into view. Read afresh, so nothing hidden since then is quoted.
  async function quote(keys, terms) {
    const out = new Map(), want = { frames: [], recordings: [] }; for (const k of keys) want[k[0] === 'f' ? 'frames' : 'recordings'].push(k.slice(2));
    for (const store of order) if (want[store].length) for (const [id, rec] of await STORES[store].textOf(want[store])) { const text = normal(wordsOf(rec)), term = terms.find(t => text.includes(t)); if (term) out.set(id, excerpt(rec, term)); }
    return out;
  }
  return { search, quote, warm, arrange, settle, step, sync, reset, get stats() { return { reads, docs: docs?.size || 0, sealed: state?.sealed || 0, building: !!state?.build, dirty: state?.dirty.length || 0, held }; },
    async close() { closed = true; await working?.catch(() => {}); if (opening) (await opening).close(); opening = null; } };
}
