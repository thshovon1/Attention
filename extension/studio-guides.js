// Distance to the nearest non-overlapping edge on either side, measured in source pixels.
export function distances(box, targets) {
  const d = [null, null, null, null];
  for (const b of targets) {
    for (let axis = 0; axis < 2; axis++) {
      const k = 1 - axis, lo = Math.max(box[k], b[k]), hi = Math.min(box[k + 2], b[k + 2]);
      if (lo >= hi) continue;
      const neg = b[axis + 2] <= box[axis], pos = b[axis] >= box[axis + 2];
      if (!neg && !pos) continue;
      const i = 2 * axis + Number(pos), a = neg ? b[axis + 2] : box[axis + 2], z = neg ? box[axis] : b[axis];
      if (!d[i] || d[i].len > z - a) d[i] = { axis, len: z - a, a, z, cross: (hi + lo) / 2 };
    }
  }
  return d.filter(Boolean);
}

export function paintDistances(ctx, mark, marks, L, px, acc, text) {
  if (!mark?._cb) return;
  const list = marks.filter(m => m !== mark && !m.hidden && m._cb).map(m => m._cb);
  const x = L.ix, y = L.iy, x2 = x + L.iw, y2 = y + L.ih;
  list.push([x, y, x, y2], [x2, y, x2, y2], [x, y, x2, y], [x, y2, x2, y2]);
  ctx.save(); ctx.lineWidth = px; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.font = '550 ' + 11 * px + 'px Inter, sans-serif';
  for (const { axis, len, a, z, cross } of distances(mark._cb, list)) {
    if (len < 26 * px) continue;
    const line = (p, q) => axis ? [q, p] : [p, q], [cx, cy] = line((a + z) / 2, cross);
    ctx.strokeStyle = acc; ctx.beginPath(); ctx.moveTo(...line(a, cross)); ctx.lineTo(...line(z, cross));
    for (const p of [a, z]) { ctx.moveTo(...line(p, cross - 3 * px)); ctx.lineTo(...line(p, cross + 3 * px)); }
    ctx.stroke();
    const v = String(Math.round(len / L.k)), w = ctx.measureText(v).width + 10 * px;
    if (!axis && len < w) continue;
    ctx.beginPath(); ctx.roundRect(cx - w / 2, cy - 8 * px, w, 16 * px, 4 * px); ctx.fillStyle = acc; ctx.fill();
    ctx.fillStyle = text; ctx.fillText(v, cx, cy + .5 * px);
  }
  ctx.restore();
}
