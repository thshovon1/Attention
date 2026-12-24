// 5.0 Library data paths: paging, the change log, and the index on disk against an exhaustive reading of visible text.
import './idb.mjs';
import assert from 'node:assert/strict';
globalThis.chrome = { storage: { local: { get: async () => ({ safeIndex4: true }), set: async () => {}, remove: async () => {} } } };
const { DB, REC, CORE } = await import('../extension/db.js');
const { searchStore, packBlock, lookup, pieces } = await import('../extension/search-store.js');
const { pager } = await import('../extension/library-pages.js');
const N = 5200, png = new Blob(['x']), words = ['invoice', 'Übersicht', 'রিপোর্ট', 'dashboard', 'quarterly', 'export report', '数据表', 'café'];
const shot = i => ({ id: 's' + String(i).padStart(5, '0'), src: png, w: 10, h: 10, created: 1000 + Math.floor(i / 7), annotations: [], text: [{ s: `Item ${i} ${words[i % words.length]}`, x: 0, y: 0, w: 5, h: 5 }, { s: i % 977 === 0 ? 'rare needle ' + i : 'plain line', x: 0, y: 20, w: 5, h: 5 }] });
await CORE.transaction([...CORE.tables('frames'), 'changes'], 'readwrite', t => { for (let i = 0; i < N; i++) CORE.putMedia(t, 'frames', shot(i)); });
await REC.put({ id: 'long', blob: new Blob(['v']), w: 1, h: 1, created: 5, duration: 9000, transcript: Array.from({ length: 4000 }, (_, i) => ({ t0: i * 2, t1: i * 2 + 2, text: i === 3777 ? 'Then choose Export report' : 'talking about part ' + i })) });

/* paging: every item once, newest first, stable for equal times */
{
  const seen = []; let after = null, pages = 0; do { const p = await DB.page({ after, limit: 137 }); seen.push(...p.items); after = p.next; pages++; } while (after);
  assert.equal(seen.length, N); assert.equal(new Set(seen.map(r => r.id)).size, N); assert(pages >= 38);
  for (let i = 1; i < seen.length; i++) assert(seen[i - 1].created > seen[i].created || (seen[i - 1].created === seen[i].created && seen[i - 1].id > seen[i].id));
  const p = pager({ only: r => r.id.endsWith('00'), size: 50 }), first = await p.next(20); assert.equal(first.items.length, 20); assert(first.items.every(r => r.id.endsWith('00')));
}
const oracle = async terms => {
  const out = new Map(); for (const r of [...await DB.searchText(), ...await REC.searchText()]) { const t = (r.words || r.transcript.map(x => x.text).join('\n')).toLowerCase(); const hits = terms.flatMap((w, i) => t.includes(w) ? [i] : []); if (hits.length) out.set(r.id, hits); } return out;
};
const same = async (store, terms, why) => { const got = await store.search(terms), want = await oracle(terms); assert.deepEqual([...got].map(([id, m]) => [id, m.hits]).sort(), [...want].sort(), why + ': ' + terms); return got; };
const queries = [['invoice'], ['needle'], ['zz'], ['re'], ['export report', 'item 5'], ['übers'], ['রিপোর্ট'], ['数据'], ['数据表'], ['café', 'dash'], ['nothing here'], ['3777'], ['item 4999'], ['plain line'], ['a'], [' 97']];

/* correct at every stage of the first pass */
// An index database without its stores is made again instead of failing every search.
await new Promise((ok, no) => { const r = indexedDB.open('attention-index', 1); r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = no; });
let S = searchStore(); await S.sync(); assert(S.stats.building); for (const q of queries.slice(0, 6)) await same(S, q, 'before indexing');
await S.step(); await S.step(); for (const q of queries) await same(S, q, 'part way');
await S.close();
/* a stopped worker carries on where it was */
S = searchStore(); await S.sync(); const at = S.stats.docs; assert(at >= 256 && at < N, String(at));
await S.settle(); assert(!S.stats.building); assert(S.stats.sealed >= 4096); for (const q of queries) await same(S, q, 'indexed');
const jump = (await S.search(['export report'])).get('long'); assert.equal(jump.t0, 3777 * 2); assert.match(jump.snippet, /Export report/);

/* told what the names hold and in which order the Library shows its items, the search returns just what the names leave open, from the top of the list */
const order = async () => { const all = [...(await DB.keys()).map(id => 'f:' + id), ...(await REC.keys()).map(id => 'r:' + id)]; let r = 5; for (let i = all.length - 1; i > 0; i--) { r = (r * 1103515245 + 12345) & 0x7fffffff; const j = r % (i + 1); [all[i], all[j]] = [all[j], all[i]]; } return all; }, name = (key, i) => (i % 3 ? 'Capture ' : 'Note ') + key.slice(-2);
async function listed(store, why) {
  const keys = await order(), names = keys.map((k, i) => name(k, i).toLowerCase()); store.arrange(keys);
  for (const terms of [['needle'], ['re'], ['z'], ['ü'], ['item', 'note'], ['note', 'needle'], ['capture', 'line'], ['capture'], ['nothing here'], ['数据', '5'], ['item 4', 'plain', '9'], ['q', 'x']]) {
    const full = 2 ** terms.length - 1, heads = Uint32Array.from(names, n => terms.reduce((m, t, b) => m | (n.includes(t) ? 1 << b : 0), 0)), text = await oracle(terms);
    const want = keys.filter((k, i) => heads[i] !== full && terms.every((_, b) => heads[i] >> b & 1 || text.get(k.slice(2))?.includes(b))).map(k => k.slice(2)), seen = []; let screens = null;
    const got = await store.search(terms, { heads, budget: 0, more: part => { seen.push(...part.keys()); screens ??= seen.length; } }); assert.deepEqual([...got.keys()].sort(), [...want].sort(), why + ': ' + terms); seen.push(...got.part.keys());
    assert.deepEqual(seen, [...got.keys()], 'every match is reported once'); if (keys.length === store.stats.docs) assert.deepEqual(seen, want, 'in the order of the list: ' + terms);
    // Whatever was known when the window was first drawn is what belongs at the top of it.
    if (screens) { const next = want[screens], end = next ? keys.findIndex(k => k.slice(2) === next) : keys.length, top = keys.slice(0, end).filter((k, i) => heads[i] === full || want.includes(k.slice(2))).length; assert(top >= 40 || !want.length || screens === want.length, `${terms}: ${top} at first`); }
  }
  store.arrange([]);
}
await listed(S, 'indexed, as shown'); { const q = await S.quote(['r:long', 'f:s00977', 'f:s00001'], ['export report', 'needle']); assert.deepEqual([q.get('long').t0, /rare needle/.test(q.get('s00977').snippet), q.has('s00001')], [3777 * 2, true, false]); } await S.close();
{ const half = searchStore(); await half.reset(); await half.step(); await half.step(); assert(half.stats.building); await listed(half, 'part way, as shown'); await half.settle(); await half.close(); }

/* reopening reads almost nothing, and an unchanged Library nothing at all */
S = searchStore(); const r0 = (await S.search(['needle'])).size; assert.equal(r0, 6); assert(S.stats.reads < 40, 'read ' + S.stats.reads); const reads = S.stats.reads; await S.search(['needle']); await S.settle(); assert.equal(S.stats.reads, reads);

/* edits, masks, deletions and new captures while the index is open */
const f = await DB.get('s00977'); f.annotations = [{ t: 'blur', x1: 0, y1: 18, x2: 40, y2: 40 }]; await DB.put(f);
assert(!(await same(S, ['needle'], 'after masking')).has('s00977')); assert.equal((await S.search(['needle 977'])).size, 0);
await DB.del('s01954'); await DB.put({ ...shot(9), id: 'new', text: [{ s: 'brand new needle', x: 0, y: 0, w: 4, h: 4 }] });
const now = await same(S, ['needle'], 'after changes'); assert(now.has('new') && !now.has('s01954'));
await S.settle(); assert.equal(S.stats.dirty, 0); for (const q of queries) await same(S, q, 'after repair');
// The pieces of hidden text are gone from the disk, not only from the results.
const raw = await new Promise(ok => { const r = indexedDB.open('attention-index', 1); r.onsuccess = () => { const d = r.result, q = d.transaction('segments').objectStore('segments').getAll(); q.onsuccess = () => { d.close(); ok(q.result); }; }; });
const holds = piece => raw.some(b => lookup(b, piece)?.length); assert(holds('nee')); const g = await DB.get('s03908'); g.settings = { crop: { x: 0, y: 0, w: 9, h: 9 } }; await DB.put(g); await S.settle();

/* a change made during a search never leaves a stale result, and a newer search stops an older one */
{ let turn = 0; const p = S.search(['line'], { budget: 0, stopped: () => ++turn > 4 }); assert.equal(await p, null); }
{ const many = S.search(['item'], { budget: 0, more: async () => {} }); await DB.del('s05199'); assert(!(await many).has('s05199')); }
/* lost history means rebuilding, never guessing */
await CORE.transaction('changes', 'readwrite', t => t.objectStore('changes').clear()); for (let i = 0; i < 3; i++) await DB.put({ ...shot(20 + i), id: 'late' + i }); await same(S, ['needle'], 'after a gap'); await S.settle(); await same(S, ['late', 'needle'], 'rebuilt');
await S.close();
/* packed blocks */
const pack = packBlock([[0, 'abcabd'], [5, 'abd'], [2047, 'xyz']]), find = g => { for (const b of pack) { const l = lookup(b, g); if (l?.length) return [...l]; } return []; }; assert.deepEqual([find('abd'), find('xyz'), find('abc'), find('zzz')], [[0, 5], [2047], [0], []]); assert.deepEqual([find('c\0\0'), find('bd\0'), find('q\0\0')], [[0], [0, 5], []], 'one and two letters'); assert.deepEqual([...pieces('ab')], ['a\0\0', 'ab\0', 'b\0\0']);
console.log('PASS 5.0 Library: stable paging, resumable index, exact results against visible text, masking, deletion, gaps and cancellation.');
process.exit(0);
