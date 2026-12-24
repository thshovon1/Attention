// Appearance: theme (auto / light / dark / midnight), density and accent hue, stored in chrome.storage.local `appearance`
// and applied to every open extension page at once. public/boot.js applies the cached copy before first paint.
const KEY = 'attn-ui';
export const DEFAULT_UI = { theme: 'auto', accent: 238, compact: false };
// Chroma per hue, so every accent reads equally clear without leaving the screen's gamut. Graphite has none: a monochrome look.
export const ACCENTS = [
  { name: 'Glacier', h: 238, c: .12 }, { name: 'Azure', h: 255, c: .15 }, { name: 'Indigo', h: 278, c: .14 }, { name: 'Orchid', h: 312, c: .13 },
  { name: 'Mint', h: 168, c: .1 }, { name: 'Amber', h: 78, c: .13 }, { name: 'Coral', h: 35, c: .15 }, { name: 'Rose', h: 8, c: .15 },
  { name: 'Graphite', h: 262, c: 0 },
];
const chroma = h => ACCENTS.find(a => a.h === h)?.c ?? .12;

export function applyUI(u) {
  const d = document.documentElement;
  if (['light', 'dark', 'midnight'].includes(u.theme)) d.dataset.theme = u.theme; else delete d.dataset.theme;
  if (u.compact) d.dataset.compact = 'true'; else delete d.dataset.compact;
  d.style.setProperty('--h', u.accent); d.style.setProperty('--c', chroma(u.accent));
  try { localStorage.setItem(KEY, JSON.stringify({ ...u, c: chroma(u.accent) })); } catch { }
  dispatchEvent(new CustomEvent('attn-ui', { detail: u }));
}
export async function getUI() { const { appearance } = await chrome.storage.local.get('appearance'); return { ...DEFAULT_UI, ...appearance }; }
// Serialize read-modify-write across Settings, the palette and the popup. Without
// a lock, two near-simultaneous preference changes can clobber one another.
let pending = Promise.resolve();
export function setUI(patch) {
  async function save() {
    const u = { ...await getUI(), ...patch };
    await chrome.storage.local.set({ appearance: u });
    applyUI(u);
    return u;
  }
  if (globalThis.navigator?.locks?.request) return navigator.locks.request('attention-appearance', save);
  return pending = pending.then(save,save);
}
export const currentScheme = () => {
  const theme = document.documentElement.dataset.theme;
  return theme ? (theme === 'light' ? 'light' : 'dark') : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
};
export const toggleTheme = () => setUI({ theme: currentScheme() === 'dark' ? 'light' : 'dark' });

// A token's resolved colour, for canvas drawing (canvas can't read var() or light-dark()).
const probe = document.createElement('i');
export function cssColor(token) {
  probe.style.color = `var(${token})`; probe.hidden = true;
  if (!probe.isConnected) document.documentElement.append(probe);
  return getComputedStyle(probe).color;
}

getUI().then(applyUI);
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.appearance) applyUI({ ...DEFAULT_UI, ...c.appearance.newValue }); });
