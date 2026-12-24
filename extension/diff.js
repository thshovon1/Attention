// Where two screenshots differ. `after` is compared with `before` scaled to the same width and aligned at the top (pages grow and
// shrink at the bottom). Differences smaller than `tol` per colour channel are ignored (anti-aliasing, compression), and a 16 px cell
// only counts as changed when several of its pixels changed. Nearby changed cells are grouped into regions.
// Returns { regions: [{ x, y, w, h }] in `after` pixels, grown: true when `after` is taller than `before` (that part is all new) }.
import { paint, complete } from './tile-image.js';
export async function findChanges(before, after, { tol = 40, cell = 16, minPx = 6, join = 2, cancelled } = {}) {
  const W = after.width, k = W / before.width, H = Math.min(after.height, Math.floor(before.height * k));
  const cols = Math.ceil(W / cell), rows = Math.ceil(after.height / cell), grid = new Uint8Array(cols * rows);
  const STRIP = cell * 32, ca = new OffscreenCanvas(W, STRIP), cb = new OffscreenCanvas(W, STRIP);
  const ga = ca.getContext('2d', { willReadFrequently: true }), gb = cb.getContext('2d', { willReadFrequently: true });
  gb.imageSmoothingQuality = 'high';
  for (let y0 = 0; y0 < H; y0 += STRIP) {
    if (cancelled?.()) return { regions: [], grown: false };
    const h = Math.min(STRIP, H - y0), crow = Math.ceil(h / cell), counts = new Uint16Array(cols * crow);
    await complete([after, before], () => { ga.clearRect(0, 0, W, STRIP); paint(ga, after, 0, y0, W, h, 0, 0, W, h);
      gb.clearRect(0, 0, W, STRIP); paint(gb, before, 0, y0 / k, before.width, h / k, 0, 0, W, h); });
    const A = ga.getImageData(0, 0, W, h).data, B = gb.getImageData(0, 0, W, h).data;
    for (let y = 0; y < h; y++) {
      const rowCell = ((y / cell) | 0) * cols;
      for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
        if (Math.abs(A[i] - B[i]) > tol || Math.abs(A[i + 1] - B[i + 1]) > tol || Math.abs(A[i + 2] - B[i + 2]) > tol || Math.abs(A[i + 3] - B[i + 3]) > tol) counts[rowCell + ((x / cell) | 0)]++;
      }
    }
    for (let j = 0; j < counts.length; j++) if (counts[j] >= minPx) grid[(y0 / cell) * cols + j] = 1;
    await new Promise(r => setTimeout(r)); // stay responsive on very tall pictures
  }
  const grown = after.height > H + cell;
  if (grown) grid.fill(1, Math.floor(H / cell) * cols); // content below the old page's end is new

  // group changed cells that are at most `join` cells apart, then take each group's bounding box
  const seen = new Uint8Array(grid.length), regions = [];
  for (let s = 0; s < grid.length; s++) {
    if (!grid[s] || seen[s]) continue;
    let x0 = cols, y0 = rows, x1 = 0, y1 = 0; const stack = [s]; seen[s] = 1;
    while (stack.length) {
      const c = stack.pop(), cx = c % cols, cy = (c / cols) | 0;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      for (let dy = -join; dy <= join; dy++) for (let dx = -join; dx <= join; dx++) {
        const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const n = ny * cols + nx; if (grid[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
    }
    regions.push({ x: x0 * cell, y: y0 * cell, w: Math.min(W, (x1 + 1) * cell) - x0 * cell, h: Math.min(after.height, (y1 + 1) * cell) - y0 * cell });
  }
  return { regions, grown };
}
