// Searching a few thousand captures in the real Library: the first window at once, then every match, wherever it is in the list, with its own words.
// Usage: node tests/search5-ui.mjs [dist] [folder for pictures]
import assert from 'node:assert/strict';
import { launch, seed, until, wait } from './browser5.mjs';
import { fillLibrary } from './scale-seed.mjs';
const [dist = 'dist', shots = ''] = process.argv.slice(2), N = 6000, A = await launch(dist, { width: 1440, height: 900 }), faults = [];
try {
  const lib = await A.open('library.html'); await seed(lib, [{ id: 'one', name: 'Sample', w: 800, h: 500 }]); await fillLibrary(lib, N, { sample: 'one' }); await lib.close();
  const p = await A.open('library.html', '.item[data-id]'); p.on('pageerror', e => faults.push(e.message)); await until(async () => +await p.textContent('#count') === N + 1, { what: 'the whole Library' });
  // What each search must find, worked out from the stored rows.
  await p.evaluate(async () => { const { CORE } = await import('./db.js'), all = n => CORE.transaction(n, 'readonly', t => t.objectStore(n).getAll()), [idx, words] = [await all('frames-index'), await all('frames-search')], w = new Map(words.map(r => [r.id, r.words.toLowerCase()])); globalThis.rowsNow = idx.sort((a, b) => b.created - a.created).map(r => [r.id, [r.name, r.title, r.url].join('\n').toLowerCase(), w.get(r.id) || '']);
    globalThis.answer = q => { const terms = q.toLowerCase().split(/\s+/).filter(Boolean); return rowsNow.filter(([, head, text]) => terms.every(t => head.includes(t) || text.includes(t))).map(r => r[0]); }; });
  const type = async text => { await p.fill('#q', ''); await p.click('#q'); await p.keyboard.type(text, { delay: 25 }); }, count = () => p.textContent('#count');
  const top = () => p.$$eval('.item', l => { const g = document.querySelector('#grid').getBoundingClientRect(); return l.filter(e => { const r = e.getBoundingClientRect(); return r.bottom > g.top && r.top < g.bottom; }).map(e => e.dataset.id); });
  const check = async (q, why) => { const want = await p.evaluate(q => answer(q), q); await until(async () => await count() === String(want.length || ''), { what: `${why}: every match for “${q}”` }); assert.deepEqual(await top(), want.slice(0, (await top()).length), why + ': ' + q); assert.equal((await top()).length > 0, want.length > 0); return want; };
  // Typed at once on a Library that has never been searched: the index is still being built.
  for (const q of ['invoice', 'z', 'ref1', 'capture 59 warehouse', 'er']) { await type(q); await check(q, 'first visit'); }
  await until(() => p.evaluate(() => new Promise(ok => { const r = indexedDB.open('attention-index'); r.onsuccess = () => { const g = r.result.transaction('meta').objectStore('meta').get('state'); g.onsuccess = () => { r.result.close(); ok(!g.result.build && !g.result.dirty.length); }; }; })), { what: 'the index', ms: 30000 });
  for (const q of ['quarterly forecast', 'ref59', 'x', '4<', 'supplier 77', 'nothing here', 'Ref 31', 'on']) { await type(q); await check(q, 'indexed'); }
  // One word in the name, the other in the picture, and more words than fit in a number.
  const both = await p.evaluate(() => { const [id, head, text] = rowsNow.find(r => /billing/.test(r[1].split('\n')[0]) && /audit/.test(r[2]) && !/billing/.test(r[2])); return { id, n: id.slice(5) }; }); await type('billing audit ' + (+both.n)); assert((await check('billing audit ' + (+both.n), 'across name and picture')).includes(both.id));
  await type('invoice ' + 'a b c d e f g h i l m n o p r s t u v 1 in vo ic ce nv oi inv nvo voi oic ice invo'); await check('invoice ' + 'a b c d e f g h i l m n o p r s t u v 1 in vo ic ce nv oi inv nvo voi oic ice invo', 'forty words');
  // Far down the list, cards show the words around the match as soon as they are there, and staying put while more is found.
  await type('warehouse'); const all = await check('warehouse', 'a common word'); await p.$eval('#grid', g => { g.scrollTop = g.scrollHeight; }); await until(async () => (await top()).includes(all.at(-1)), { what: 'the last match' });
  await until(() => p.$$eval('.item', l => l.length > 0 && l.every(e => /warehouse/i.test(e.querySelector('.name').textContent) || e.querySelector('.hit mark')?.textContent.toLowerCase() === 'warehouse')), { what: 'the words around each match' }); if (shots) await p.screenshot({ path: shots + '/search-far-down.png' });
  await p.click('.item:last-child .thumb'); await p.keyboard.press('q'); await p.waitForSelector('dialog.peek[open]'); await p.keyboard.press('Escape');
  // A change while the results are up: a covered capture leaves them.
  await type('ref4321'); await check('ref4321', 'one capture'); await p.evaluate(async () => { const { DB } = await import('./db.js'), f = await DB.get('bulk-004321'); f.src = (await DB.get('one')).src; f.privacy = { regions: [{ id: 'r', x: 0, y: 0, w: f.w, h: f.h, fill: '#111318' }] }; await DB.put(f); new BroadcastChannel('attention-library-v4').postMessage({ id: f.id }); });
  await until(async () => (await count()) === '', { what: 'the covered capture to leave' }); assert.match(await p.textContent('#grid'), /No matches for “ref4321”/); if (shots) await p.screenshot({ path: shots + '/search-none.png' });
  await p.fill('#q', ''); await until(async () => +await count() === N + 1, { what: 'everything again' }); assert.deepEqual(faults, []);
  console.log('PASS Library search: every match in every state of the index, names and pictures together, words around matches far down, covered text gone.');
} finally { await A.close(); }
