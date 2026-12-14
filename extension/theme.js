// Appearance: theme (auto / light / dark) and accent hue, stored in chrome.storage.local `appearance`
// and applied to every open extension page at once. public/boot.js applies the cached copy before first paint.
const KEY = 'attn-ui';
export const DEFAULT_UI = { theme: 'auto', accent: 228 };
export const ACCENTS = [
  { name: 'Ocean', h: 228 }, { name: 'Lagoon', h: 195 }, { name: 'Emerald', h: 160 }, { name: 'Lime', h: 128 },
  { name: 'Amber', h: 70 }, { name: 'Coral', h: 35 }, { name: 'Rose', h: 0 }, { name: 'Orchid', h: 325 }, { name: 'Violet', h: 290 }, { name: 'Indigo', h: 262 },
];

export function applyUI(u) {
  const d = document.documentElement;
  if (u.theme === 'light' || u.theme === 'dark') d.dataset.theme = u.theme; else delete d.dataset.theme;
  d.style.setProperty('--h', u.accent);
  try { localStorage.setItem(KEY, JSON.stringify(u)); } catch { }
  dispatchEvent(new CustomEvent('attn-ui', { detail: u }));
}
export async function getUI() { const { appearance } = await chrome.storage.local.get('appearance'); return { ...DEFAULT_UI, ...appearance }; }
export async function setUI(patch) { const u = { ...await getUI(), ...patch }; applyUI(u); await chrome.storage.local.set({ appearance: u }); return u; }
export const currentScheme = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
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
