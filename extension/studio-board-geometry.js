// Positions are in the finished picture's pixel space, independent of display density.
export function bounds(items, margin = 40) {
  if (!items.length) return { x: 0, y: 0, w: 1, h: 1, scale: 1, width: 1, height: 1 };
  const x = Math.floor(Math.min(...items.map(b => b.x))) - margin;
  const y = Math.floor(Math.min(...items.map(b => b.y))) - margin;
  const w = Math.ceil(Math.max(...items.map(b => b.x + b.w))) - x + margin;
  const h = Math.ceil(Math.max(...items.map(b => b.y + b.h))) - y + margin;
  const scale = Math.min(1, 16000 / Math.max(w, h), Math.sqrt(40e6 / (w * h)));
  return { x, y, w, h, scale, width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export function arrange(items, mode, gap = 40) {
  const cols = mode === 'row' ? items.length : mode === 'column' ? 1 : Math.ceil(Math.sqrt(items.length));
  let x = 0, y = 0, row = 0;
  items.forEach((item, i) => {
    if (i && i % cols === 0) { y += row + gap; row = 0; x = 0; }
    item.x = x; item.y = y; row = Math.max(row, item.h); x += item.w + gap;
  });
}

export function snap(items, self, pos, key, threshold) {
  const key2 = key === 'x' ? 'w' : 'h';
  let dx = threshold, result = pos;
  for (const b of items) if (b !== self) {
    for (const a of [0, .5, 1]) for (const t of [0, .5, 1]) {
      const target = b[key] + b[key2] * t - self[key2] * a;
      if (Math.abs(pos - target) < dx) { dx = Math.abs(pos - target); result = target; }
    }
  }
  return Math.round(result);
}
