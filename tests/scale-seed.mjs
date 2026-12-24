// A large Library for the scale tests. Real rows are made once through the app's own write path and then repeated straight in the
// stores with their own ids, dates, names and words, so 100,000 of them take seconds. The repeated ones have no original picture. They are pinned,
// because the clean-up removes other screenshots after a week at the latest.
export const WORDS = 'invoice total report export customer renewal dashboard settings billing region pipeline quarterly forecast onboarding ticket resolved pending approval contract supplier delivery warehouse margin discount subscription workspace member access policy audit retention archive restore branch version release checkout payment refund address shipping calendar meeting summary agenda owner status priority backlog sprint roadmap feature request comment review approve reject schedule reminder notification email domain certificate renewal usage quota limit storage backup snapshot incident monitor alert latency uptime region cluster service endpoint request response error warning'.split(' ');
export async function fillLibrary(page, n, { sample, start = Date.UTC(2026, 0, 1), step = 60000, lines = 6 } = {}) {
  await page.evaluate(async ({ n, sample, start, step, lines, WORDS }) => {
    const { CORE = null, DB } = await import('./db.js'), names = ['frames', 'frames-index', 'frames-search'], open = () => new Promise((ok, no) => { const r = indexedDB.open('snapreel'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }), own = CORE ? null : await open(),
      transaction = CORE ? CORE.transaction : (n, mode, run) => new Promise((ok, no) => { const t = own.transaction(n, mode), out = run(t); t.oncomplete = () => ok(out?.result); t.onabort = () => no(t.error); }), // 4.0 has no such helper
      base = await transaction('frames-index', 'readonly', t => t.objectStore('frames-index').get(sample)), full = await DB.get(sample);
    const { src, thumb, versions, revisions, ...light } = full; let r = 7; const next = m => (r = (r * 1103515245 + 12345) & 0x7fffffff) % m;
    for (let from = 0; from < n; from += 2500) await transaction(names, 'readwrite', t => { for (let i = from; i < Math.min(n, from + 2500); i++) {
      const id = 'bulk-' + String(i).padStart(6, '0'), created = start + i * step, name = `Capture ${i} ${WORDS[next(WORDS.length)]}`, text = Array.from({ length: lines }, (_, k) => ({ s: Array.from({ length: 5 }, () => WORDS[next(WORDS.length)]).join(' ') + (k ? '' : ` ref${i}`), x: 40, y: 40 + k * 30, w: 400, h: 20 })), more = { id, name, created, updated: created, pinned: true };
      t.objectStore('frames').put({ ...light, ...more, text }); t.objectStore('frames-index').put({ ...base, ...more, thumb: null }); t.objectStore('frames-search').put({ id, visibleV4: true, words: text.map(l => l.s).join('\n') });
    } });
    own?.close();
  }, { n, sample, start, step, lines, WORDS });
}
// Counts what a page reads: rows out of every database, and pictures opened. Goes in before the page's own code.
export const counter = () => {
  const R = globalThis.__reads = { rows: {}, calls: {}, urls: 0, reset() { this.rows = {}; this.calls = {}; this.urls = 0; }, get total() { return Object.values(this.rows).reduce((a, b) => a + b, 0); } }, add = (o, k, n) => { o[k] = (o[k] || 0) + n; };
  const nameOf = s => { const store = s.objectStore || s; return store.transaction.db.name + '/' + store.name; };
  for (const C of [IDBObjectStore, IDBIndex]) for (const m of ['get', 'getAll', 'getAllKeys', 'getKey', 'count', 'openCursor', 'openKeyCursor']) { const was = C.prototype[m]; C.prototype[m] = function (...a) { const q = was.apply(this, a), k = nameOf(this); add(R.calls, k, 1); q.addEventListener('success', () => { const v = q.result; add(R.rows, k, Array.isArray(v) ? v.length : v && m !== 'count' ? 1 : 0); }); return q; }; }
  const url = URL.createObjectURL; URL.createObjectURL = function (...a) { R.urls++; return url.apply(this, a); };
};
