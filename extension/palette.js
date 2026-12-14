// Command palette entry point: Ctrl+K / ⌘K on every Attention page.
// Kept tiny on purpose: the palette UI (cmdk.js + its styles) loads when the page goes idle, off the critical path.
// Usage: initPalette({ actions: () => [...actions], trigger: '#element-to-put-the-button-after', triggerClass: 'icon-only' })
import { MOD, h, icon, keys } from './ui.js';
export { MOD };

let ui = null, actions = null;
const load = () => ui || (ui = import('./cmdk.js').then(m => { m.setPageActions(actions); return m; }));
export const openPalette = async (q = '') => (await load()).openPalette(q);

export function initPalette({ actions: fn, trigger, triggerClass = '' } = {}) {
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
  // Icon-only triggers show the ⌘ glyph, so they never read as a second search field next to a page's own.
  const only = triggerClass.includes('icon');
  at.after(h('button', { type: 'button', class: 'btn ghost cmdk-trigger' + (only ? ' icon' : ''), 'aria-label': 'Search commands',
    dataset: { tip: 'Search commands', keys: `${MOD} K` }, onclick: () => openPalette(), onpointerenter: load },
  icon(only ? 'command' : 'search'), !only && h('span', {}, 'Search'), !only && keys(MOD, 'K')));
}
