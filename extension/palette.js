// Command palette entry point: Ctrl+K / ⌘K on every Attention page.
// Kept tiny on purpose: the palette UI (cmdk.js + its styles) loads when the page goes idle, off the critical path.
// Usage: initPalette({ actions: () => [...actions], trigger: '#element-to-put-the-button-after', small: true })
import { MOD, h, icon } from './ui.js';

let ui = null, actions = null;
const load = () => ui || (ui = import('./cmdk.js').then(m => { m.setPageActions(actions); return m; }));
export const openPalette = async (q = '') => (await load()).openPalette(q);

export function initPalette({ actions: fn, trigger, small = false } = {}) {
  actions = fn || null;
  addEventListener('keydown', async e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
    e.preventDefault(); e.stopPropagation();
    const m = await load(); m.isOpen() ? m.close() : m.openPalette();
  }, true);
  // Fetch the palette once the page is idle, so even the first Ctrl+K is instant without delaying first paint.
  (window.requestIdleCallback || setTimeout)(() => load().then(m => m.warm()), { timeout: 2500 });
  const at = trigger && document.querySelector(trigger);
  if (!at) return;
  // Every page has the same entry point: a ghost search button whose tooltip gives the keys.
  at.after(h('button', { type: 'button', class: 'btn ghost icon cmdk-trigger' + (small ? ' sm' : ''), 'aria-label': 'Search',
    dataset: { tip: 'Search', keys: `${MOD} K` }, onclick: () => openPalette(), onpointerenter: load }, icon('search')));
}
