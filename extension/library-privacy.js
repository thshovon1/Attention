// An old screenshot can contain the original page text and raw thumbnail even
// after its visible content changes. Apply the same policy to every read path.
const mask = a => !a.hidden && ['blur', 'pixelate', 'redact', 'mask'].includes(a.t);
const removed = f => Array.isArray(f.privacy?.regions) ? f.privacy.regions : [];
export const needsMask = f => !!(f.masked || f.settings?.crop || f.annotations?.some(mask) || removed(f).length);

export function safeLines(f) {
  if (!Array.isArray(f.text)) return [];
  const crop = f.settings?.crop;
  const covers = (f.annotations || []).filter(mask).map(({x1,y1,x2,y2}) => [
    Math.min(x1,x2), Math.min(y1,y2), Math.max(x1,x2), Math.max(y1,y2)
  ]).concat(removed(f).map(r => [Math.min(r.x,r.x+r.w), Math.min(r.y,r.y+r.h), Math.max(r.x,r.x+r.w), Math.max(r.y,r.y+r.h)]));
  if (!crop && !covers.length) return f.masked ? [] : f.text;
  if (covers.some(c => !c.every(Number.isFinite))) return [];
  if (crop && ![crop.x,crop.y,crop.w,crop.h].every(Number.isFinite)) return [];
  // OCR imported without coordinates cannot be safely attributed to a region.
  return f.text.filter(({x,y,w,h}) => {
    if (![x,y,w,h].every(Number.isFinite) || w <= 0 || h <= 0) return false;
    if (crop && (x < crop.x || y < crop.y || x+w > crop.x+crop.w || y+h > crop.y+crop.h)) return false;
    return !covers.some(([l,t,r,b]) => x <= r && x+w >= l && y <= b && y+h >= t);
  });
}

// L is the layout returned by LOOK.render. All four values are fractions of
// the final image, so the same line works at 100%, fit and scaled export sizes.
export function lineMatches(f, terms, L) {
  if (!terms.length || !L) return [];
  const out = [];
  for (const line of safeLines(f)) {
    if (!(line.w > 0 && line.h > 0) || !terms.some(t => line.s.toLowerCase().includes(t))) continue;
    const x = (L.ix + (line.x - L.cr.x) * L.k) / L.W;
    const y = (L.iy + (line.y - L.cr.y) * L.k) / L.H;
    const w = line.w * L.k / L.W, h = line.h * L.k / L.H;
    if (x >= 0 && y >= 0 && x+w < 1.000001 && y+h < 1.000001) out.push({x,y,w,h});
  }
  return out.sort((a,b) => a.y-b.y || a.x-b.x);
}
