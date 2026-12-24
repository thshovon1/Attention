// Answers Library searches from the index on disk, and keeps that index up to date in small steps while nothing is waiting.
import { searchStore } from './search-store.js';
import { quiet } from './busy.js';
let latest = 0;
const store = searchStore({ pause: () => quiet({ stopped: () => false }) }), AT_ONCE = 1500;
// Matches travel as bare names in small parts, so that taking them in never holds up a key press. Only those of the first window bring the
// words around the match along. `partial` ones are worth showing when `draw` is set.
function parts(seq, found, named, last, words) {
  const all = [...found], send = (list, more) => self.postMessage(named ? { seq, ids: list.map(([id]) => id).join('\n'), words: words ? new Map(list.slice(0, 60)) : null, ...more } : { seq, results: new Map(list), ...more });
  let i = 0; for (; i + AT_ONCE < all.length; i += AT_ONCE) send(all.slice(i, i + AT_ONCE), { partial: true }); send(all.slice(i), last);
}
self.onmessage = async ({ data: { seq, terms, order, heads, quote } }) => {
  if (quote) return self.postMessage({ quote, words: await store.quote(quote, terms).catch(() => new Map()) });
  latest = seq; let first = true; const stopped = () => latest !== seq;
  try {
    if (order != null) store.arrange(order ? order.split('\n') : []);
    if (terms?.length) {
      const found = await store.search(terms, { stopped, heads, more: part => { if (!stopped()) { parts(seq, part, !!heads, { partial: true, draw: true }, first); first = false; } } });
      if (found && !stopped()) parts(seq, found.part, !!heads, { gone: found.gone }, first);
    } else { self.postMessage({ seq, results: null }); await store.warm({ stopped }); }
    store.settle().catch(e => console.warn('Search indexing paused', e));
  } catch (e) { console.warn(e); if (!stopped()) self.postMessage({ seq, error: true }); }
};
