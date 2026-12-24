// A single native capture can be 80 MP. Keep just one decoded tile, a small
// scanline buffer and two previews. The two PNGs share all unchanged scanlines.
// A custom Studio style is still rendered by the exact same export path as before.
import { pngRows, pngStrip, pngWriter } from './capture-png.js';

function preview(width, height, w, h, radius = 0) {
  const scale = w / width, count = Math.max(1, Math.min(h, Math.round(height * scale)));
  const c = new OffscreenCanvas(w, count), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  if (radius) {
    g.beginPath(); g.roundRect(0, 0, w, height * scale, radius * scale); g.clip();
  }
  return {
    add(image, y, rows) {
      const top = Math.round(y * scale), end = Math.min(count, Math.round((y + rows) * scale));
      if (top >= end) return;
      const used = Math.min(1, (end / scale - y) / rows);
      g.drawImage(image, 0, 0, image.width, image.height * used, 0, top, w, end - top);
    },
    async blob(type) {
      try { return await c.convertToBlob({type, quality: .82}); }
      catch { return null; } // The original is always more important than a thumbnail.
      finally { c.width = c.height = 1; }
    }
  };
}

// null radius requests the original only. 0 means the clipboard is identical
// to the original. Positive radii are the existing default corner-only style.
export async function captureStrips({ width, height, cssHeight, scale, read, radius = null }) {
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isSafeInteger(cssHeight) || cssHeight <= 0 ||
      Math.max(1, Math.round(cssHeight * scale)) !== height) throw new Error('Invalid capture dimensions');
  const r = Math.max(0, Math.min(radius || 0, width / 2, height / 2));
  const step = Math.max(1, Math.floor(Math.min(4096, 4194304 / width) / scale));
  const tw = Math.min(320, width), rows = pngRows(width);
  const thumb = preview(width, height, tw, Math.round(tw * 1.25));
  const card = radius === null ? null : preview(width, height, 352, 224, r);
  const c = new OffscreenCanvas(width, rows);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const source = pngWriter(width, height);
  let rounded;
  try {
    if (r) rounded = pngWriter(width, height);
    for (let offset = 0; offset < cssHeight; offset += step) {
      const cssRows = Math.min(step, cssHeight - offset);
      // Round the shared edge, never each tile's height independently.
      const y = Math.round(offset * scale), end = offset + cssRows === cssHeight ? height : Math.round((offset + cssRows) * scale);
      const dh = end - y;
      if (dh < 1) continue;
      const bmp = await read(offset, cssRows);
      try {
        if (!bmp?.width || !bmp.height) throw new Error('Empty capture tile');
        thumb.add(bmp, y, dh); card?.add(bmp, y, dh);
        for (let i = 0; i < dh; i += rows) {
          const n = Math.min(rows, dh - i), top = i + y;
          function pixels(mask) {
            ctx.clearRect(0, 0, width, n);
            ctx.save();
            if (mask) { ctx.beginPath(); ctx.roundRect(0, -top, width, height, r); ctx.clip(); }
            ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, 0, -i, width, dh);
            ctx.restore();
            return pngStrip(width, n, (x, w) => ctx.getImageData(x, 0, w, n).data);
          }
          const data = pixels(false);
          if (rounded) {
            const styled = top < r || top + n > height - r ? pixels(true) : data;
            await Promise.all([source.write(data), rounded.write(styled)]);
          } else await source.write(data);
        }
      } finally { bmp?.close?.(); }
    }
    const [blob, styled, thumbnail, cardThumb] = await Promise.all([
      source.finish(), rounded?.finish(), thumb.blob('image/jpeg'), card?.blob('image/png')
    ]);
    return { blob, thumb: thumbnail, cardThumb, png: radius === null ? null : styled || blob };
  } catch (e) {
    await Promise.all([source.abort(e), rounded?.abort(e)]);
    throw e;
  } finally { c.width = c.height = 1; }
}
