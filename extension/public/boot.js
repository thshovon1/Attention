// Runs before first paint: applies the saved theme and accent so pages never flash the wrong colours.
// theme.js keeps this localStorage copy in step with chrome.storage (all extension pages share one origin).
try {
  const u = JSON.parse(localStorage.getItem('attn-ui') || '{}'), d = document.documentElement;
  if (['light', 'dark', 'midnight'].includes(u.theme)) d.dataset.theme = u.theme;
  if (u.compact) d.dataset.compact = 'true';
  if (Number.isFinite(u.accent)) d.style.setProperty('--h', u.accent);
  if (Number.isFinite(u.c)) d.style.setProperty('--c', u.c);
} catch { }
