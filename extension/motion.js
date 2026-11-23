// Shared motion for Studio, the video editor and the popup.
// transition(update): runs a UI change inside a View Transition (the rail pill slides, the panel cross-fades), or plainly when
// the person prefers reduced motion, the browser lacks the API, or the page is hidden.
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
export function transition(update) {
  if (!document.startViewTransition || reduce.matches || document.hidden) { update(); return; }
  document.startViewTransition(update);
}

// Range sliders fill with the accent up to their value (--p), wherever they are and however often panels are rebuilt.
const fill = r => r.style.setProperty('--p', ((r.value - r.min) / ((r.max - r.min) || 1) * 100) + '%');
const fillAll = root => root.querySelectorAll?.('input[type=range]').forEach(fill);
addEventListener('input', e => { if (e.target.type === 'range') fill(e.target); }, true);
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.type === 'range') fill(n); else fillAll(n); } })
  .observe(document.documentElement, { childList: true, subtree: true });
fillAll(document);
