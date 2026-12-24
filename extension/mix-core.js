// The sound rules shared by the live preview (mix.worklet.js) and finished files (export-audio.js): source levels, mute and
// solo, noise reduction on the voice, lowering other sound while someone speaks, and a limiter for sums that would clip.
// Everything keeps its state between blocks, so block sizes never change the result. No browser features are used here.
export const MIX = { tab: { gain: 1, mute: false, solo: false }, mic: { gain: 1, mute: false, solo: false, clean: 0 }, duck: false, fades: true };
export function mixOf(m) { return { ...MIX, ...m, tab: { ...MIX.tab, ...m?.tab }, mic: { ...MIX.mic, ...m?.mic } }; }
const SOURCES = ['tab', 'mic'];
export const levelOf = (m, name) => m[name].mute || (SOURCES.some(k => m[k].solo) && !m[name].solo) ? 0 : Math.max(0, Math.min(2, m[name].gain));
export const plainMix = m => { const x = mixOf(m); return SOURCES.every(k => levelOf(x, k) === 1) && !x.mic.clean && !x.duck; };

// Follows how loud the voice is and answers with a gain: down in about 25 ms when someone speaks, back in about 300 ms.
export class Ducker {
  constructor(sr, depth = .22) { this.depth = depth; this.step = 1 - Math.exp(-1 / (.010 * sr)); this.attack = 1 - Math.exp(-1 / (.025 * sr)); this.release = 1 - Math.exp(-1 / (.300 * sr)); this.stay = Math.round(sr * .12); this.power = 0; this.hold = 0; this.gain = 1; }
  next(square) {
    this.power += (square - this.power) * this.step; if (this.power >= .025 ** 2) this.hold = this.stay; else if (this.hold) this.hold--;
    this.gain += this.hold ? this.attack * (this.depth - this.gain) : this.release * (1 - this.gain); return this.gain;
  }
}

/* ---------- noise reduction ---------- */
function fft(re, im, inv) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), half = len >> 1;
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = i; k < i + half; k++) { const o = k + half, xr = re[o] * cr - im[o] * ci, xi = re[o] * ci + im[o] * cr; re[o] = re[k] - xr; im[o] = im[k] - xi; re[k] += xr; im[k] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
// Learns the steady background (a fan, hiss, hum) from the quietest recent moments of each frequency and turns only that down.
// The output is `latency` samples behind the input.
export class Cleaner {
  constructor(sr, amount = .5) {
    const N = this.N = sr > 32000 ? 1024 : 512; this.H = N / 4; this.latency = N; this.set(amount); this.win = Float32Array.from({ length: N }, (_, i) => Math.sqrt(.5 - .5 * Math.cos(2 * Math.PI * i / N)));
    this.input = new Float32Array(N); this.sum = new Float32Array(N); this.queue = new Float32Array(this.H); this.fill = 0; this.re = new Float32Array(N); this.im = new Float32Array(N); const B = N / 2 + 1; this.gain = new Float32Array(B).fill(1); this.smooth = null; this.low = null; this.now = new Float32Array(B); this.past = []; this.count = 0; this.span = Math.max(4, Math.round(.25 * sr / this.H));
  }
  set(amount) { this.amount = Math.max(0, Math.min(1, amount)); this.floor = 10 ** (-(4 + 20 * this.amount) / 20); this.over = 2.6 + 4 * this.amount; } // the quietest moment of steady noise is well under its average, and single frames swing far above it
  // Forgets the sound in flight but keeps what was learned about the background.
  cut() { this.input.fill(0); this.sum.fill(0); this.queue.fill(0); this.fill = 0; }
  frame() {
    const { N, H, re, im, win } = this, B = N / 2 + 1; for (let i = 0; i < N; i++) { re[i] = this.input[i] * win[i]; im[i] = 0; } fft(re, im);
    const first = !this.smooth; if (first) { this.smooth = new Float32Array(B); this.low = new Float32Array(B); this.now.fill(Infinity); }
    let energy = 0; for (let k = 0; k < B; k++) { const p = re[k] * re[k] + im[k] * im[k]; energy += p; this.smooth[k] = first ? p : this.smooth[k] * .8 + p * .2; }
    if (energy > 1e-9) {
      for (let k = 0; k < B; k++) if (this.smooth[k] < this.now[k]) this.now[k] = this.smooth[k];
      if (++this.count >= this.span) { this.count = 0; this.past.push(this.now.slice()); if (this.past.length > 8) this.past.shift(); this.now.fill(Infinity); }
      for (let k = 0; k < B; k++) { let m = this.now[k]; for (const p of this.past) if (p[k] < m) m = p[k]; this.low[k] = m === Infinity ? this.smooth[k] : m; }
    }
    // Until the background has been heard for a moment, nothing is changed.
    const known = this.past.length > 0; let prev = 1;
    for (let k = 0; k < B; k++) { const p = re[k] * re[k] + im[k] * im[k], noise = this.low[k] * this.over, want = known ? Math.max(this.floor, 1 - noise / (this.smooth[k] * .7 + p * .3 + 1e-20)) : 1; this.gain[k] += (want - this.gain[k]) * (want > this.gain[k] ? .6 : .25); const g = (this.gain[k] * 2 + prev) / 3; prev = this.gain[k]; re[k] *= g; im[k] *= g; if (k && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
    fft(re, im, true); for (let i = 0; i < N; i++) this.sum[i] += re[i] * win[i] * .5; this.queue.set(this.sum.subarray(0, H)); this.sum.copyWithin(0, H); this.sum.fill(0, N - H);
  }
  process(x, out = x) {
    const { N, H } = this; for (let i = 0; i < x.length; i++) { const v = x[i]; out[i] = this.queue[this.fill]; this.input[N - H + this.fill] = v; if (++this.fill === H) { this.frame(); this.input.copyWithin(0, H); this.fill = 0; } } return out;
  }
}

/* ---------- the mixer ---------- */
export class Mixer {
  constructor(sr, mix, { voice = true } = {}) { this.sr = sr; this.glide = 1 - Math.exp(-1 / (.008 * sr)); this.back = 1 - Math.exp(-1 / (.080 * sr)); this.voice = voice; this.tabDuck = new Ducker(sr, .32); this.musDuck = new Ducker(sr); this.limit = 1; this.peak = { tab: 0, mic: 0, out: 0 }; this.set(mix); this.t = this.want.tab; this.m = this.want.mic; this.g = 1; }
  set(mix) { this.mix = mixOf(mix); this.want = { tab: levelOf(this.mix, 'tab'), mic: levelOf(this.mix, 'mic') }; this.plain = plainMix(mix); }
  // tab: [left, right], mic: mono, music: [left, right] or null. Results are written to out: [left, right] or [mono].
  // clip: the level of the current clip. level(i): the music's level at sample i of this block. musicDuck: lower it for speech.
  process(tab, mic, music, out, n, { clip = 1, level = null, musicDuck = false } = {}) {
    const [L, R] = out, tl = tab?.[0], tr = tab?.[1] || tl, ml = music?.[0], mr = music?.[1] || ml, duckTab = this.mix.duck && this.voice; let { t, m, g } = this;
    for (let i = 0; i < n; i++) {
      t += (this.want.tab - t) * this.glide; m += (this.want.mic - m) * this.glide; g += (clip - g) * this.glide; if (Math.abs(this.want.tab - t) < 1e-5) t = this.want.tab; if (Math.abs(this.want.mic - m) < 1e-5) m = this.want.mic; if (Math.abs(clip - g) < 1e-5) g = clip;
      const v = mic ? mic[i] * m * g : 0; let a = tl ? tl[i] * t * g : 0, b = tr ? tr[i] * t * g : 0; const at = Math.abs(a) > Math.abs(b) ? Math.abs(a) : Math.abs(b); if (at > this.peak.tab) this.peak.tab = at; if (Math.abs(v) > this.peak.mic) this.peak.mic = Math.abs(v);
      if (duckTab) { const d = this.tabDuck.next(v * v); a *= d; b *= d; }
      a += v; b += v;
      if (ml) { const d = musicDuck ? this.musDuck.next(this.voice && mic ? v * v : R ? (a * a + b * b) * .5 : a * a) : 1, l = level ? level(i) * d : d; if (R) { a += ml[i] * l; b += mr[i] * l; } else { const s = (ml[i] + mr[i]) * .5 * l; a += s; b += s; } }
      const high = Math.max(Math.abs(a), Math.abs(b)); if (high > this.peak.out) this.peak.out = high;
      // Turns down at once where a sum would clip, and lets go slowly. Below full scale it does nothing.
      this.limit += (1 - this.limit) * this.back; if (high * this.limit > 1) this.limit = 1 / high; if (this.limit > .99999) this.limit = 1;
      if (R) { L[i] = a * this.limit; R[i] = b * this.limit; } else L[i] = (tr === tl ? a : (a + b) * .5) * this.limit;
    }
    this.t = t; this.m = m; this.g = g;
  }
  takePeaks() { const p = this.peak; this.peak = { tab: 0, mic: 0, out: 0 }; return p; }
}
