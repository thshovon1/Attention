// Motion styles: how strongly the picture moves towards what is happening, and what clicks, the pointer and the surroundings do
// meanwhile. A style fills in the same settings a person can change one by one, so nothing here is a separate way of drawing.
// Moves made by hand are never touched by a style, by its strength or by the off switch.
export const MOTION = [
  { id: 'subtle', name: 'Subtle', text: 'Small, quick moves and one ring per click.', scale: 1.12, ease: 'smooth', ramp: .24, ring: true, ripple: 70, trail: 0, dimTo: 0, smooth: 45 },
  { id: 'professional', name: 'Professional', text: 'Calm moves that show the detail clearly.', scale: 1.35, ease: 'smooth', ramp: .36, ring: false, ripple: 80, trail: 0, dimTo: 18, smooth: 52 },
  { id: 'cinematic', name: 'Cinematic', text: 'Slow, wide moves with a short trail.', scale: 1.65, ease: 'cinema', ramp: .52, ring: false, ripple: 100, trail: 45, dimTo: 30, smooth: 70 }];
export const motionOf = id => MOTION.find(m => m.id === id) || null;
const part = v => Math.max(0, Math.min(100, v ?? 100)) / 100;
// The settings of a style at a strength from 0 to 100. What was switched on or off by hand stays that way.
export function applyMotion(fx, id = fx.motion, power = fx.power ?? 100) {
  const m = motionOf(id); if (!m) return { ...fx, motion: undefined }; const p = part(power), was = fx.motion === id;
  return { ...fx, motion: id, power: Math.round(p * 100), still: false, zscale: 1 + (m.scale - 1) * p, ramp: m.ramp, ease: m.ease, ring: m.ring, ripple: Math.round(50 + (m.ripple - 50) * p), clicks: was ? fx.clicks : true, smooth: was ? fx.smooth : m.smooth,
    trail: was && !fx.trail ? 0 : Math.round(m.trail * p), dim: fx.dim ? Math.round(m.dimTo * p) : 0, blur: 0, clear: was ? fx.clear : true };
}
// Dimming is offered by the two stronger styles and is off until someone asks for it.
export const dimFor = fx => Math.round((motionOf(fx.motion)?.dimTo ?? 30) * part(fx.power)) || 18;
// Suggested moves take on the style; the ones placed by hand keep every value they have.
export const styleZooms = (zooms, fx) => zooms.map(z => z.auto ? { ...z, scale: fx.zscale, ramp: fx.ramp, glide: fx.ramp && fx.ramp * 1.2, ease: undefined } : z);

const SETTLE = .15; // the picture stands still this long before the next action
// points: [{ t, x, y, part }] in timeline seconds, `part` being the clip they are in. edges: where one clip ends and the next, unrelated
// one begins. Clicks close to each other share one move, places already in view don't cause one, and an unrelated scene starts with a cut.
export function planZooms(points, { total, scale, ramp, edges = [] }) {
  const lead = ramp + SETTLE, glide = ramp * 1.2, reach = .36 / scale, edge = (a, b) => edges.find(e => e > a && e <= b), groups = [];
  for (const p of points) { const g = groups.at(-1); if (!g || p.t - g.last > 3 || edge(g.last, p.t) != null) groups.push({ last: p.t, pts: [p] }); else { g.last = p.t; g.pts.push(p); } }
  const out = [];
  for (const g of groups) {
    const kf = []; let t0 = Math.max(0, g.pts[0].t - lead), t1 = Math.min(total, g.last + 1.4 + ramp), cutIn = false;
    for (const p of g.pts) { const l = kf.at(-1), t = Math.max(t0, p.t - SETTLE); if (l && Math.abs(p.x - l.x) < reach && Math.abs(p.y - l.y) < reach) continue; if (l && t - l.t < glide * .6) { l.x = (l.x + p.x) / 2; l.y = (l.y + p.y) / 2; continue; } kf.push({ t, x: p.x, y: p.y }); }
    const prev = out.at(-1), at = prev && edge(prev.last, g.pts[0].t);
    if (at != null) { if (prev.t1 > at) { prev.t1 = at; prev.cutOut = t0 < at + ramp; } if (t0 < at) { t0 = at; cutIn = true; } } else if (prev && t0 < prev.t1) { prev.t1 = t1; prev.last = g.last; prev.pts.push(...kf); continue; }
    out.push({ t0, t1, last: g.last, scale, ramp, glide, fx: kf[0].x, fy: kf[0].y, pts: kf, auto: true, ...cutIn && { cutIn: true } });
  }
  return out.map(({ last, cutOut, ...z }) => { void last; if (z.pts.length < 2) delete z.pts; return { ...z, ...cutOut && { cutOut: true } }; });
}
