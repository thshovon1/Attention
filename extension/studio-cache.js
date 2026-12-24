import { openImage } from './tile-image.js';
// Decoded image budget. A foreground operation may have more pixels than the budget.
// Keep those images alive until its last consumer finishes, then close the oldest first.
export function imagePool(S, budget = 36e6, arrived = () => {}) {
  const lru = new Map(), pins = new Map(), jobs = new Map();
  const pixels = b => b ? b.cost ?? b.width * b.height : 0;
  function release(id) {
    for (const cache of [S.bmp, S.bgi]) { cache[id]?.close?.(); delete cache[id]; }
    lru.delete(id);
  }
  function prune(id) {
    if (id) { lru.delete(id); lru.set(id, pixels(S.bmp[id]) + pixels(S.bgi[id])); }
    let total = [...lru.values()].reduce((a, b) => a + b, 0);
    for (const [key, cost] of lru) {
      if (total <= budget && lru.size <= 12) break;
      if (key === S.cur?.id || key === id || pins.has(key)) continue;
      release(key); total -= cost;
    }
  }
  async function load(f) {
    const id = f.id;
    if (!jobs.has(id)) jobs.set(id, (async () => {
      if (!S.bmp[id]) { const img = S.bmp[id] = await openImage(f); img.listeners?.add(() => arrived(id)); }
      if (f.bgImg && !S.bgi[id]) S.bgi[id] = await createImageBitmap(await (await fetch(f.bgImg)).blob()).catch(() => null);
    })().finally(() => jobs.delete(id)));
    await jobs.get(id); prune(id);
  }
  async function use(f, run) {
    const id = f.id;
    pins.set(id, 1 + (pins.get(id) || 0));
    try { await load(f); return await run(S.bmp[id], S.bgi[id]); }
    finally {
      if (pins.get(id) === 1) pins.delete(id); else pins.set(id, pins.get(id) - 1);
      prune();
    }
  }
  return { use, load, prune, release };
}
