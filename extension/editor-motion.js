// Video composition shared by the preview and the export queue.
// Camera geometry stays relative to the output frame when changing aspect ratio.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function cameraDefaults(rec) {
  if (!rec?.camBlob?.size) return null;
  const b = rec.camera?.bubble || {};
  return { show: true, x: b.x ?? .12, y: b.y ?? .8, size: ({ s: 18, m: 25, l: 34 })[b.size] || 25,
    shape: 'circle', mirror: true, rim: 2 };
}

export function cameraRect(camera, W, H) {
  const h = clamp(camera.size, 10, 65) / 100 * Math.min(W, H);
  const w = Math.min(W - 4, camera.shape === 'wide' ? h * 4 / 3 : h);
  const rim = Math.min(h / 15, camera.rim * Math.min(W, H) / 600);
  const x = clamp(camera.x * W - w / 2, rim, W - w - rim);
  const y = clamp(camera.y * H - h / 2, rim, H - h - rim);
  return { x, y, w, h, r: h * (camera.shape === 'circle' ? .5 : .14), rim };
}

export function cameraVisible(camera, layouts, src) {
  if (!camera?.show || src == null) return false;
  let lo = 0, hi = layouts.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (layouts[m].t <= src) lo = m + 1; else hi = m; }
  return !lo || layouts[lo - 1].layout !== 'none';
}

export function paintCamera(c, camera, W, H, img) {
  const iw = img?.displayWidth || img?.videoWidth || img?.width;
  const ih = img?.displayHeight || img?.videoHeight || img?.height;
  if (!iw || !ih || img.readyState < 2) return null;
  const b = cameraRect(camera, W, H), { x, y, w, h, r, rim } = b;
  const z = Math.max(w / iw, h / ih), sw = w / z, sh = h / z;
  c.save(); c.beginPath(); c.roundRect(x, y, w, h, r);
  c.shadowColor = 'rgba(0,0,0,.36)'; c.shadowBlur = .07 * h; c.shadowOffsetY = .024 * h;
  c.fillStyle = '#101114'; c.fill(); c.shadowColor = 'transparent';
  c.save(); c.clip(); c.translate(x, y);
  if (camera.mirror) { c.translate(w, 0); c.scale(-1, 1); }
  c.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, w, h);
  c.restore();
  if (rim > 0) { c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = rim; c.stroke(); }
  c.restore();
  return b;
}

export function curve(t, kind) {
  const u = clamp(t, 0, 1);
  if (kind === 'linear') return u;
  if (kind === 'cinema') return u ** 3 * (10 + u * (6 * u - 15));
  if (kind === 'swift') return 1 - (1 - u) ** 3;
  return u * u * (3 - 2 * u);
}

// Keep the first position as an anchor when adding a keyframe to a fixed zoom.
export function putPoint(z, t, x, y, fps) {
  const tol = .5 / fps, time = clamp(t, z.t0, z.t1);
  if (!z.pts?.length) z.pts = [{ t: z.t0, x: z.fx, y: z.fy }];
  const old = z.pts.find(p => Math.abs(p.t - time) <= tol);
  const point = { t: time, x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
  if (old) Object.assign(old, point);
  else { z.pts.push(point); z.pts.sort((a, b) => a.t - b.t); }
  z.auto = false;
}

export function focusOf(z, t, fallback = 'smooth') {
  const p = z.pts;
  if (!p?.length) return [z.fx, z.fy];
  if (t <= p[0].t) return [p[0].x, p[0].y];
  let lo = 0, hi = p.length;
  while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (p[m].t <= t) lo = m; else hi = m; }
  const a = p[lo], b = p[hi];
  if (!b) return [a.x, a.y];
  const d = Math.min(z.glide ?? .7, b.t - a.t), start = b.t - d;
  if (t <= start) return [a.x, a.y];
  const u = curve((t - start) / d, z.ease || fallback);
  return [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
}

// Bound decoded pixel memory, including very wide and portrait recordings. Map order is LRU.
export class FrameCache {
  constructor(maxBytes = 28 * 1024 * 1024) {
    this.img = new Map(); this.t = []; this.maxBytes = maxBytes; this.bytes = 0;
  }
  lower(time) {
    let lo = 0, hi = this.t.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.t[m] < time) lo = m + 1; else hi = m; }
    return lo;
  }
  near(time, tolerance) {
    const i = this.lower(time);
    const a = this.t[i - 1], b = this.t[i];
    const best = a != null && (b == null || time - a < b - time) ? a : b;
    if (best == null || Math.abs(best - time) > tolerance) return null;
    const img = this.img.get(best);
    this.img.delete(best); this.img.set(best, img);
    return img;
  }
  drop(time) {
    const img = this.img.get(time);
    if (!img) return;
    this.bytes -= img.width * img.height * 4;
    this.t.splice(this.lower(time), 1); this.img.delete(time); img.close();
  }
  put(time, img) {
    this.drop(time); this.img.set(time, img); this.bytes += img.width * img.height * 4;
    this.t.splice(this.lower(time), 0, time);
    while (this.img.size > 1 && this.bytes > this.maxBytes) this.drop(this.img.keys().next().value);
  }
  clear() { for (const k of this.img.keys()) this.drop(k); }
}
