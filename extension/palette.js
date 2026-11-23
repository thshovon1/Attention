// Command palette entry point: Ctrl+K / ⌘K on every Attention page.
// Kept tiny on purpose: the palette UI (cmdk.js + its styles) loads when the page goes idle, off the critical path.
// Usage: initPalette({ actions: () => [...actions], trigger: '#element-to-put-the-button-after', triggerClass: 'icon-only' })
export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform || navigator.platform) ? '⌘' : 'Ctrl';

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
  if (at) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'cmdk-trigger ' + triggerClass; b.title = `Search commands (${MOD}+K)`; b.setAttribute('aria-label', 'Search commands');
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4"/></svg><span>Search</span><kbd>${MOD} K</kbd>`;
    b.onclick = () => openPalette(); b.onpointerenter = load; // warm up on hover
    at.after(b);
  }
}
