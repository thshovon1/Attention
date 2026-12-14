// Appearance: theme (auto / light / dark) and accent hue, stored in chrome.storage.local `appearance`
// and applied to every open extension page at once. public/boot.js applies the cached copy before first paint.
const KEY = 'attn-ui';
export const DEFAULT_UI = { theme: 'auto', accent: 272 };
// Chroma per hue, so every accent reads equally vivid without leaving the screen's gamut.
export const ACCENTS = [
  { name: 'Iris', h: 272, c: .19 }, { name: 'Blue', h: 252, c: .17 }, { name: 'Sky', h: 228, c: .13 }, { name: 'Teal', h: 190, c: .11 },
  { name: 'Green', h: 152, c: .15 }, { name: 'Amber', h: 70, c: .15 }, { name: 'Orange', h: 45, c: .17 }, { name: 'Rose', h: 12, c: .19 },
  { name: 'Pink', h: 350, c: .18 }, { name: 'Violet', h: 300, c: .19 },
];
const chroma = h => ACCENTS.find(a => a.h === h)?.c ?? .15;

export function applyUI(u) {
  const d = document.documentElement;
  if (u.theme === 'light' || u.theme === 'dark') d.dataset.theme = u.theme; else delete d.dataset.theme;
  d.style.setProperty('--h', u.accent); d.style.setProperty('--c', chroma(u.accent));
  try { localStorage.setItem(KEY, JSON.stringify({ ...u, c: chroma(u.accent) })); } catch { }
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
