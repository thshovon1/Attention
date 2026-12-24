// Loudness of one recorded sound source: 100 peaks and mean powers a second, with coarser levels on top so an hour draws as
// quickly as a minute. Built a buffer at a time, so a waveform can be shown while the rest is still being read.
const HZ = 100, STEP = 8;
export class Peaks {
  constructor(dur) {
    const n = this.n = Math.ceil(dur * HZ) + 1; this.hz = HZ; this.pow = new Float32Array(n); this.cnt = new Uint32Array(n); this.levels = [new Float32Array(n)];
    while (this.levels.at(-1).length > 512) this.levels.push(new Float32Array(Math.ceil(this.levels.at(-1).length / STEP))); this.until = 0;
  }
  get peak() { return this.levels[0]; }
  add(channels, ts, sr) {
    const { n, pow, cnt } = this, peak = this.levels[0], len = channels[0].length, first = Math.max(0, Math.floor(ts * HZ)); let last = first;
    for (let i = 0; i < len;) {
      const k = Math.floor((ts + i / sr) * HZ + 1e-9), end = Math.min(len, Math.max(i + 1, Math.ceil(((k + 1) / HZ - ts) * sr)));
      if (k >= 0 && k < n) { let p = peak[k], s = 0; for (const d of channels) for (let j = i; j < end; j++) { const v = d[j]; s += v * v; if (v > p) p = v; else if (-v > p) p = -v; } peak[k] = p; pow[k] += s / channels.length; cnt[k] += end - i; last = k; } i = end;
    }
    for (let l = 1, a = first, b = last; l < this.levels.length; l++) { const from = this.levels[l - 1], to = this.levels[l]; a = Math.floor(a / STEP); b = Math.min(to.length - 1, Math.floor(b / STEP)); for (let k = a; k <= b; k++) { let m = 0; for (let j = k * STEP, e = Math.min(from.length, j + STEP); j < e; j++) if (from[j] > m) m = from[j]; to[k] = m; } }
    this.until = Math.max(this.until, ts + len / sr);
  }
  // The highest peak between two moments, read from the coarsest level that is fine enough.
  max(t0, t1) {
    let l = 0, unit = 1; const a = t0 * HZ, b = t1 * HZ; while (l < this.levels.length - 1 && b - a >= unit * STEP * 2) { l++; unit *= STEP; }
    const d = this.levels[l], i = Math.max(0, Math.floor(a / unit)), e = Math.min(d.length, Math.max(i + 1, Math.ceil(b / unit))); let m = 0; for (let k = i; k < e; k++) if (d[k] > m) m = d[k]; return m;
  }
  mean() { return Float32Array.from(this.pow, (p, k) => this.cnt[k] ? p / this.cnt[k] : 0); }
  pack() { return new Blob([this.levels[0], this.mean()]); }
  static async unpack(blob, dur) {
    const p = new Peaks(dur), all = new Float32Array(await blob.arrayBuffer()); if (all.length !== p.n * 2) throw new Error('Saved levels do not match.');
    p.levels[0].set(all.subarray(0, p.n)); p.pow.set(all.subarray(p.n)); p.cnt.fill(1); p.until = dur;
    for (let l = 1; l < p.levels.length; l++) { const from = p.levels[l - 1], to = p.levels[l]; for (let k = 0; k < from.length; k++) { const j = Math.floor(k / STEP); if (from[k] > to[j]) to[j] = from[k]; } } return p;
  }
}
// The recording as it is heard with these levels: used to find pauses, to normalise and to time captions.
// parts: [[Peaks, level]]. thr is what counts as speech, in dB; null when nothing stands out from the background.
export function statsOf(parts) {
  const n = parts[0][0].n, peak = new Float32Array(n), pow = new Float32Array(n);
  for (const [p, level] of parts) { const m = p.mean(), q = p.peak; for (let k = 0; k < n; k++) { peak[k] += q[k] * level; pow[k] += m[k] * level * level; } }
  const db = pow.map(p => 10 * Math.log10(p + 1e-12)), sorted = db.slice().sort(), floor = sorted[Math.floor(n * .1)], loud = sorted[Math.floor(n * .95)];
  return { hz: HZ, peak, db, thr: loud - floor < 12 ? null : Math.min(loud - 12, Math.max(floor + 10, -60)) }; // a hum or a fan doesn't count as speech
}
