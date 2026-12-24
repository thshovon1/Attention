// Screenshots and recordings as one newest-first list, read a page at a time. Nothing beyond the asked page is read,
// so a picker over 100,000 captures opens as fast as one over twenty.
import { DB, REC } from './db.js';
const newer = (a, b) => b.created - a.created || (a.id < b.id ? 1 : -1);
export function pager({ only = null, kinds = ['image', 'video'], size = 60 } = {}) {
  const streams = [['image', DB], ['video', REC]].filter(([k]) => kinds.includes(k)).map(([kind, store]) => ({ kind, store, rows: [], after: null, done: false }));
  let reads = 0;
  async function fill(s) {
    if (s.rows.length || s.done) return;
    const { items, next } = await s.store.page({ after: s.after, limit: size, only });
    reads++; s.rows = items.map(r => ({ ...r, kind: s.kind })); s.after = next; s.done = !next;
  }
  return {
    get reads() { return reads; },
    async next(n = size) {
      const out = [];
      while (out.length < n) {
        await Promise.all(streams.map(fill));
        const s = streams.filter(x => x.rows.length).sort((a, b) => newer(a.rows[0], b.rows[0]))[0]; if (!s) break;
        out.push(s.rows.shift());
      }
      return { items: out, done: streams.every(s => s.done && !s.rows.length) };
    },
  };
}
// Mounts only the rows near the viewport of a scrolling element. `make(item, index)` builds a node; `drop(node)` lets go of it.
export function windowed({ scroller, sheet, rows, make, drop = () => {}, margin = 340 }) {
  const live = new Map(); let frame = 0, last = 0;
  const paint = () => {
    frame = 0;
    const list = rows(), box = scroller.getBoundingClientRect(), top = box.top - sheet.getBoundingClientRect().top, ahead = scroller.scrollTop - last; last = scroller.scrollTop;
    const lo = top - margin - (ahead < 0 ? margin : 0), hi = top + box.height + margin + (ahead > 0 ? margin : 0), want = new Set();
    sheet.style.height = (list.height || 0) + 'px';
    let a = 0, b = list.items.length; while (a < b) { const m = (a + b) >>> 1; list.items[m].top + list.items[m].height < lo ? a = m + 1 : b = m; }
    for (let i = a; i < list.items.length && list.items[i].top < hi; i++) want.add(list.items[i].key);
    const focus = document.activeElement?.closest?.('[data-row]')?.dataset.row;
    for (const [key, node] of live) if (!want.has(key) && key !== focus) { drop(node); node.remove(); live.delete(key); }
    for (let i = a, prev = null; i < list.items.length && list.items[i].top < hi; i++) {
      const it = list.items[i]; let node = live.get(it.key);
      if (!node) { node = make(it, i); node.dataset.row = it.key; live.set(it.key, node); prev ? prev.after(node) : sheet.prepend(node); }
      Object.assign(node.style, { position: 'absolute', top: it.top + 'px', left: (it.left || 0) + 'px', width: it.width ? it.width + 'px' : '100%' }); prev = node;
    }
  };
  const soon = () => { frame ||= requestAnimationFrame(paint); };
  const reset = () => { for (const n of live.values()) { drop(n); n.remove(); } live.clear(); paint(); };
  scroller.addEventListener('scroll', soon, { passive: true }); const size = new ResizeObserver(soon); size.observe(scroller);
  return { paint, soon, reset, get mounted() { return live.size; }, stop() { cancelAnimationFrame(frame); scroller.removeEventListener('scroll', soon); size.disconnect(); for (const n of live.values()) drop(n); live.clear(); } };
}
