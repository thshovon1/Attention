// What a selected mark looks like on the picture, in every editor: its outline, its handles and where its toolbar goes.
// An outline that reads on black and on white: dark outside, light inside. `px` is one screen pixel in the canvas's own units.
export function twoTone(c, px, path) { c.save(); c.setLineDash([]); c.lineJoin = 'round'; c.beginPath(); path(); c.lineWidth = 3.5 * px; c.strokeStyle = 'rgba(0,0,0,.6)'; c.stroke(); c.lineWidth = 1.5 * px; c.strokeStyle = '#fff'; c.stroke(); c.restore(); }
// Handles are 8 screen pixels at any zoom. They can be grabbed within 12 pixels of their middle.
export const GRIP = 8, REACH = 12;
export function grip(c, px, x, y, round = false) { const s = GRIP * px; c.save(); c.setLineDash([]); c.beginPath(); if (round) c.arc(x, y, s / 2, 0, 7); else c.roundRect(x - s / 2, y - s / 2, s, s, s * .25); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 1.25 * px; c.strokeStyle = 'rgba(0,0,0,.75)'; c.stroke(); c.restore(); }

const meets = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
// Above the selection when there is room, then below it, beside it, or against the nearest free edge of the stage. The first place
// that covers neither the selection nor anything in `avoid` (captions, the pointer, other tools) wins. Boxes are [x0, y0, x1, y1].
export function besides([w, h], target, [W, H], { gap = 14, inset = 8, avoid = [] } = {}) {
  const X = v => Math.max(inset, Math.min(W - w - inset, v)), Y = v => Math.max(inset, Math.min(H - h - inset, v)), mx = X((target[0] + target[2]) / 2 - w / 2), my = Y((target[1] + target[3]) / 2 - h / 2);
  const places = [['above', mx, target[1] - h - gap], ['below', mx, target[3] + gap], ['right', target[2] + gap, my], ['left', target[0] - w - gap, my], ['top', mx, inset], ['bottom', mx, H - h - inset], ['top', inset, inset], ['top', W - w - inset, inset], ['bottom', inset, H - h - inset], ['bottom', W - w - inset, H - h - inset]];
  let best = null; for (const [side, x, y] of places) { const fits = x >= inset - .5 && y >= inset - .5 && x + w <= W - inset + .5 && y + h <= H - inset + .5, at = [X(x), Y(y), X(x) + w, Y(y) + h], cost = meets(at, target) * 3 + avoid.reduce((s, b) => s + meets(at, b), 0); if (fits && !cost) return { side, x: at[0], y: at[1] }; if ((fits || /top|bottom/.test(side)) && (!best || cost < best.cost)) best = { side, x: at[0], y: at[1], cost }; } return best;
}
