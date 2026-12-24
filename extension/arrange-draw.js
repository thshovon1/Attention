// Draws what arrange.js decided: panels with their pictures, the outline of a detail on the page above it, leaders and words. Used by
// stories and by Studio's formats, so an arrangement looks the same in both.
export const FONT = 'Inter,system-ui,sans-serif';
export const toneOf = hex => { const n = parseInt(String(hex || '#000000').slice(1), 16); return ((n >> 16 & 255) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) / 255; };
const box = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); }, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// The part that matters, from what the marks on a picture point at. w, h: the size the marks are measured in.
export function subjectOf(card, w, h) {
  if (card?.subject) return card.subject; const xs = [], ys = [];
  for (const a of card?.layers || []) { if (a.hidden || a.t === 'spot' && a.x1 === a.x2) continue; if (a.pts) for (const p of a.pts) { xs.push(p[0]); ys.push(p[1]); } else if (a.t === 'arrow' || a.t === 'line') { xs.push(a.x2); ys.push(a.y2); } else if (a.t === 'callout') { xs.push(a.tx); ys.push(a.ty); } else if (a.x2 != null) { xs.push(a.x1, a.x2); ys.push(a.y1, a.y2); } else if (a.x1 != null) { xs.push(a.x1); ys.push(a.y1); } }
  if (!xs.length) return null; const x0 = clamp(Math.min(...xs) / w, 0, 1), y0 = clamp(Math.min(...ys) / h, 0, 1), x1 = clamp(Math.max(...xs) / w, 0, 1), y1 = clamp(Math.max(...ys) / h, 0, 1), m = .03; const x = Math.max(0, x0 - m), y = Math.max(0, y0 - m); return { x, y, w: Math.min(1, x1 + m) - x, h: Math.min(1, y1 + m) - y };
}
// p: the plan. look: { radius, shadow } for a picture 700 across. light: whether the backdrop is light. panel(c, q) draws one picture into its clipped place.
export function drawArrangement(c, p, { look, light, accent, ink = light ? '#17191e' : '#ffffff', panel }) {
  const flat = p.kind === 'documentation';
  for (const q of p.panels) {
    const r = Math.min(look.radius * p.u / 700, q.w * .05); c.save();
    if (!flat && look.shadow) { c.save(); c.shadowColor = 'rgba(0,0,0,.4)'; c.shadowBlur = look.shadow * p.u / 700; c.shadowOffsetY = look.shadow * p.u / 2800; c.fillStyle = '#fff'; box(c, q.x, q.y, q.w, q.h, r); c.fill(); c.restore(); }
    box(c, q.x, q.y, q.w, q.h, r); c.clip(); panel(c, q); c.restore();
    if (q.window) { const b = q.window; c.save(); c.strokeStyle = accent || '#3b9bff'; c.lineWidth = Math.max(2, p.u * .004); box(c, q.x + b.x * q.w, q.y + b.y * q.h, b.w * q.w, b.h * q.h, p.u * .008); c.stroke(); c.restore(); }
    c.save(); c.strokeStyle = light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.18)'; c.lineWidth = Math.max(1, p.u * .0014); box(c, q.x, q.y, q.w, q.h, r); c.stroke(); c.restore();
  }
  c.save(); const acc = accent || (light ? '#1f6fc4' : '#6db8ff');
  for (const l of p.leaders) { c.lineWidth = Math.max(1.5, p.u * .0024); c.strokeStyle = acc; if (l.line) { c.beginPath(); c.moveTo(l.from[0], l.from[1]); c.lineTo(l.to[0], l.to[1]); c.stroke(); } for (const [x, y] of l.n != null ? [l.from, l.to] : [l.to]) { const r = l.r || p.u * .006; c.fillStyle = acc; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); if (l.n != null) { c.fillStyle = toneOf(acc) > .55 ? '#10131a' : '#fff'; c.font = `700 ${r * 1.15}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(l.n), x, y + r * .06); } } }
  c.fillStyle = ink; c.textBaseline = 'middle'; for (const t of p.text) { c.font = `${t.weight} ${t.size}px ${FONT}`; c.textAlign = t.align; c.globalAlpha = t.role === 'caption' ? .82 : 1; const x = t.align === 'center' ? t.x + t.w / 2 : t.x; t.lines.forEach((l, i) => c.fillText(l, x, t.y + (i + .5) * t.size * t.lead)); } c.restore();
}
