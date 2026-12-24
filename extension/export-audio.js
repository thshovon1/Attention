import { Mixer, Cleaner, mixOf } from './mix-core.js';
import { silenced } from './privacy.js';
// Decode one clip in small blocks. An audio track can start late or have discontinuities.
// All offsets are measured from the same source timestamp to avoid accumulating rounding errors.
const zeros = (channels, n) => Array.from({ length: channels }, () => new Float32Array(n));
async function* sourceBlocks(sink, start, length, sr, channels, stopped) {
  let pos = 0;
  if (sink) for await (const { buffer, timestamp } of sink.buffers(start, start + length / sr)) {
    if (stopped() || pos >= length) return;
    const at = Math.round((timestamp - start) * sr);
    while (pos < Math.min(length, at)) {
      const n = Math.min(at - pos, length - pos, sr);
      yield zeros(channels, n); pos += n;
    }
    const a = Math.max(0, pos - at), z = Math.min(buffer.length, length - at);
    if (z > a) {
      yield Array.from({ length: channels }, (_, i) =>
        buffer.getChannelData(Math.min(i, buffer.numberOfChannels - 1)).subarray(a, z));
      pos = at + z;
    }
  }
  while (pos < length && !stopped()) { const n = Math.min(sr, length - pos); yield zeros(channels, n); pos += n; }
}

// Streaming WSOLA. Keep a short ring of input PCM, a half-window for crossfading,
// and one output block. The ring size is independent of a clip's duration or speed.
// Each new grain is aligned to the best waveform match near its ideal source time.
export async function* stretchBlocks(blocks, rate, sr, channels, count, stopped = () => false) {
  const H = sr > 32000 ? 1024 : 512, tolerance = Math.round(sr * .012);
  const capacity = 16 * H, mask = capacity - 1, ring = zeros(channels, capacity), mono = new Float32Array(capacity);
  const tail = zeros(channels, H), ref = new Float32Array(H), win = Float32Array.from({length: H}, (_, i) => .5 - .5 * Math.cos(Math.PI * i / H));
  const it = blocks[Symbol.asyncIterator]();
  let at = 0, block = null, offset = 0, ended = false;
  async function fill(end) {
    while (at < end && !ended) {
      if (!block || offset >= block[0].length) {
        const r = await it.next();
        if (r.done) { ended = true; break; }
        block = r.value; offset = 0;
      }
      const here = at & mask, n = Math.min(end - at, block[0].length - offset, capacity - here);
      for (let c = 0; c < channels; c++) ring[c].set(block[c].subarray(offset, offset + n), here);
      for (let i = here; i < here + n; i++) mono[i] = channels === 1 ? ring[0][i] : channels === 2 ? (ring[0][i] + ring[1][i]) * .5 : (ring[0][i] + ring[1][i]) * .5 + ring[2][i];
      at += n; offset += n;
    }
  }
  try {
    // An output block always starts at a hop boundary.
    for (let first = 0; first < count && !stopped(); first += H * 16) {
      const length = Math.min(H * 16, count - first), out = zeros(channels, length);
      for (let k = 0; k < length; k += H) {
        const pos = first + k, ideal = Math.round(pos * rate);
        await fill(ideal + 2 * H + tolerance);
        if (stopped()) return;
        const cap = Math.max(0, at - 2 * H), center = Math.min(ideal, cap);
        let best = center, score = -Infinity;
        // Evaluate normalised correlation coarsely, then refine the winner at sample resolution.
        if (pos > 0 && cap) {
          const lo = Math.max(0, center - tolerance), hi = Math.min(cap, center + tolerance);
          const search = (a, b, step) => {
            for (let p = a; p <= b; p += step) {
              let dot = 0, energy = 1e-12;
              for (let j = 0; j < H; j += 6) {
                const u = mono[(p + j) & mask];
                dot += ref[j] * u; energy += u * u;
              }
              const v = dot / Math.sqrt(energy) - Math.abs(p - center) * 1e-9;
              if (v > score) { best = p; score = v; }
            }
          };
          search(lo, hi, 6); search(Math.max(lo, best - 5), Math.min(hi, best + 5), 1);
        }
        for (let c = 0; c < channels; c++) {
          const src = ring[c], dst = out[c], prev = tail[c];
          for (let j = 0; j < H; j++) {
            const i = best + j, sample = i < at ? src[i & mask] : 0;
            if (k + j < length) dst[k + j] = pos ? prev[j] + (sample - prev[j]) * win[j] : sample;
            prev[j] = i + H < at ? src[(i + H) & mask] : 0;
          }
        }
        for (let j = 0; j < H; j++) ref[j] = mono[(best + H + j) & mask];
      }
      yield out;
    }
  } finally { await it.return?.(); }
}

export async function* editedAudio(E, sink, sr, channels) {
  const stopped = () => E.S.cancel;
  let elapsed = 0, written = 0;
  for (const clip of E.S.segs) {
    if (stopped()) return;
    elapsed += E.segLen(clip);
    const count = Math.round(elapsed * sr) - written;
    if (count < 1) continue;
    const gain = clip.card ? 0 : clip.vol ?? 1, rate = gain > 0 && sink ? clip.rate || 1 : 1;
    const length = rate === 1 ? count : Math.round((clip.e - clip.s) * sr);
    const raw = sourceBlocks(gain > 0 ? sink : null, clip.s || 0, length, sr, channels, stopped);
    const stream = rate === 1 ? raw : stretchBlocks(raw, rate, sr, channels, count, stopped);
    for await (const part of stream) {
      if (stopped()) return;
      const n = part[0].length, result = new AudioBuffer({ length: n, numberOfChannels: channels, sampleRate: sr });
      for (let i = 0; i < channels; i++) {
        if (gain === 1) result.copyToChannel(part[i], i);
        else if (gain > 0) {
          const data = result.getChannelData(i);
          for (let j = 0; j < n; j++) data[j] = Math.max(-1, Math.min(1, part[i][j] * gain));
        }
      }
      yield result; written += n;
    }
  }
}

// Smooth both channels with the same side-chain. A 10 ms running estimate of
// foreground power avoids opening the gate on individual silent samples. All
// state survives block boundaries, including across clip changes.
export async function* mixMusic(gen, sr, channels, music, volume, count, duck = false) {
  const left = music.getChannelData(0), right = music.getChannelData(Math.min(1, music.numberOfChannels - 1));
  const fade = 1.5 * sr, powerStep = 1 - Math.exp(-1 / (.010 * sr));
  const attack = 1 - Math.exp(-1 / (.025 * sr)), release = 1 - Math.exp(-1 / (.300 * sr));
  let pos = 0, gain = 1, power = 0, hold = 0;
  for await (const buffer of gen) {
    const a = buffer.getChannelData(0), b = channels === 2 ? buffer.getChannelData(1) : null;
    for (let i = 0; i < buffer.length; i++, pos++) {
      if (duck) {
        const sample = b ? (a[i] * a[i] + b[i] * b[i]) * .5 : a[i] * a[i];
        power += (sample - power) * powerStep;
        if (power >= .025 ** 2) hold = Math.round(sr * .12);
        else if (hold) hold--;
        gain += hold ? attack * (.22 - gain) : release * (1 - gain);
      }
      const k = pos % music.length, level = volume * gain * Math.max(0, Math.min(1, (count - pos) / fade));
      a[i] = Math.max(-1, Math.min(1, a[i] + level * (b ? left[k] : (left[k] + right[k]) * .5)));
      if (b) b[i] = Math.max(-1, Math.min(1, b[i] + level * right[k]));
    }
    yield buffer;
  }
}

/* ---------- several recorded sources (5.0) ---------- */
// Changes a stream of blocks to another sample rate. Positions are counted from the first sample, so rounding never adds up.
const TAPS = 16;
export async function* resampled(blocks, from, to, channels) {
  if (from === to) { yield* blocks; return; }
  const ratio = from / to, cut = Math.min(1, to / from) * .97, half = TAPS / 2, grid = 256, table = new Float32Array((grid + 1) * TAPS);
  for (let p = 0; p <= grid; p++) { let sum = 0; for (let k = 0; k < TAPS; k++) { const x = k - half + 1 - p / grid, y = x * cut * Math.PI, w = .5 + .5 * Math.cos(Math.PI * x / half); sum += table[p * TAPS + k] = (y ? Math.sin(y) / y : 1) * Math.max(0, w); } for (let k = 0; k < TAPS; k++) table[p * TAPS + k] /= sum; }
  let held = zeros(channels, half), base = -half, out = 0;
  const run = function* (end, last) {
    const total = held[0].length, count = Math.max(0, Math.min(last ? Math.ceil(end / ratio) : Infinity, Math.floor((base + total - half - 1) / ratio) + 1) - out); if (!count) return; const res = zeros(channels, count);
    for (let i = 0; i < count; i++) { const pos = (out + i) * ratio, at = Math.floor(pos), row = Math.round((pos - at) * grid) * TAPS, s = at - base - half + 1; for (let c = 0; c < channels; c++) { const d = held[c]; let v = 0; for (let k = 0; k < TAPS; k++) v += (d[s + k] || 0) * table[row + k]; res[c][i] = v; } }
    out += count; const keep = Math.max(0, Math.floor(out * ratio) - half - base); held = held.map(d => d.slice(keep)); base += keep; yield res;
  };
  let end = 0;
  for await (const b of blocks) { end += b[0].length; held = held.map((d, c) => { const n = new Float32Array(d.length + b[c].length); n.set(d); n.set(b[c], d.length); return n; }); yield* run(end, false); }
  held = held.map(d => { const n = new Float32Array(d.length + TAPS + 2); n.set(d); return n; }); yield* run(end, true);
}
// The same stretch of every recorded source on one clock, as [tab left, tab right, voice].
// sources: [{ role: 'tab' | 'mic', sink, start, rate, channels }]
async function* together(sources, start, length, sr, stopped) {
  const runs = sources.map(s => { const n = Math.ceil(length / sr * s.rate) + (s.rate === sr ? 0 : 4), ch = Math.min(2, s.channels || 1); return { s, ch, it: resampled(sourceBlocks(s.sink, start - (s.start || 0), s.rate === sr ? length : n, s.rate, ch, stopped), s.rate, sr, ch)[Symbol.asyncIterator](), b: null, at: 0 }; }); let pos = 0;
  try {
    while (pos < length && !stopped()) {
      let n = length - pos; for (const r of runs) { while (!r.done && (!r.b || r.at >= r.b[0].length)) { const x = await r.it.next(); if (x.done) { r.done = true; r.b = null; } else { r.b = x.value; r.at = 0; } } if (r.b) n = Math.min(n, r.b[0].length - r.at); } if (runs.every(r => r.done)) n = Math.min(n, sr);
      const out = zeros(3, n); for (const r of runs) if (r.b) { const a = r.b[0].subarray(r.at, r.at + n), b = r.b[Math.min(1, r.ch - 1)].subarray(r.at, r.at + n); if (r.s.role === 'mic') for (let i = 0; i < n; i++) out[2][i] = r.ch > 1 ? (a[i] + b[i]) * .5 : a[i]; else { out[0].set(a); out[1].set(b); } r.at += n; } pos += n; yield out;
    }
  } finally { for (const r of runs) await r.it.return?.(); }
}
// Noise reduction ahead of any speed change, without the delay it has live.
async function* cleaned(blocks, cleaner, length) {
  cleaner.cut(); let skip = cleaner.latency, held = [], got = 0, sent = 0;
  const emit = function* (voice) { let v = voice; if (skip) { const k = Math.min(skip, v.length); v = v.subarray(k); skip -= k; } let i = 0; while (i < v.length && held.length) { const [a, b, at] = held[0], n = Math.min(v.length - i, a.length - at); yield [a.subarray(at, at + n), b.subarray(at, at + n), v.subarray(i, i + n)]; i += n; sent += n; if (at + n >= a.length) held.shift(); else held[0][2] = at + n; } };
  for await (const [a, b, v] of blocks) { held.push([a, b, 0]); got += v.length; yield* emit(cleaner.process(v, new Float32Array(v.length))); }
  while (sent < got) yield* emit(cleaner.process(new Float32Array(cleaner.H), new Float32Array(cleaner.H)));
}
const FADE = .005;
// The whole edit's sound: levels, cuts, speed and mixing. music: an AudioBuffer or null.
// Joins get a 5 ms fade on both sides unless the recording simply runs on across them.
export async function* mixedAudio(E, sources, sr, channels, { music = null, count: whole = 0, from = 0 } = {}) {
  const S = E.S, stopped = () => S.cancel, mix = mixOf(S.mix), mixer = new Mixer(sr, S.mix, { voice: sources.some(s => s.role === 'mic') }), cleaner = mix.mic.clean && sources.some(s => s.role === 'mic') ? new Cleaner(sr, mix.mic.clean) : null, edge = Math.round(FADE * sr), segs = S.segs;
  let elapsed = 0, written = 0; const end = whole || Math.round(segs.reduce((n, g) => n + E.segLen(g), 0) * sr), tail = 1.5 * sr;
  for (const [k, clip] of segs.entries()) {
    if (stopped()) return; elapsed += E.segLen(clip); const count = Math.round(elapsed * sr) - written; if (count < 1) continue;
    const gain = clip.card ? 0 : clip.vol ?? 1, silent = !(gain > 0) || !sources.length, rate = silent ? 1 : clip.rate || 1, length = rate === 1 ? count : Math.round((clip.e - clip.s) * sr);
    let raw = silent ? sourceBlocks(null, 0, length, sr, 3, stopped) : silenced(together(sources, clip.s || 0, length, sr, stopped), S.privacy, clip.s || 0, sr); if (cleaner && !silent) raw = cleaned(raw, cleaner, length);
    const joined = (a, b) => a && b && !a.card && !b.card && Math.abs(a.e - b.s) < 1e-4 && (a.rate || 1) === 1 && (b.rate || 1) === 1, fadeIn = mix.fades && k > 0 && !joined(segs[k - 1], clip), fadeOut = mix.fades && k < segs.length - 1 && !joined(clip, segs[k + 1]);
    let at = 0; mixer.g = gain;
    for await (const part of rate === 1 ? raw : stretchBlocks(raw, rate, sr, 3, count, stopped)) {
      if (stopped()) return; const n = part[0].length; for (const d of part) for (let i = 0; i < n; i++) { const p = at + i; if (fadeIn && p < edge) d[i] *= .5 - .5 * Math.cos(Math.PI * p / edge); if (fadeOut && p >= count - edge) d[i] *= .5 - .5 * Math.cos(Math.PI * Math.max(0, count - 1 - p) / edge); }
      const buffer = new AudioBuffer({ length: n, numberOfChannels: channels, sampleRate: sr }), out = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i)); let mus = null;
      if (music) { const src = [music.getChannelData(0), music.getChannelData(Math.min(1, music.numberOfChannels - 1))]; mus = zeros(2, n); for (let c = 0; c < 2; c++) for (let i = 0, p = written % music.length; i < n; i++) { mus[c][i] = src[c][p]; if (++p >= music.length) p = 0; } }
      const base = written; mixer.process(part, part[2], mus, out, n, { clip: gain, level: music ? i => S.music.vol * Math.max(0, Math.min(1, (end - base - i) / tail)) : null, musicDuck: !!S.music?.duck });
      at += n; written += n; if (written > from) yield buffer;
    }
  }
}
// Chrome's recorder calls the first 80 ms of its MP4 sound a run-in. Chrome's player leaves them out without moving the rest, so everything is
// heard that much earlier than the times in the file say. What is exported has to sound like what was played, so the same is done here.
// Files that allow for their run-in themselves have a first packet before zero. In WebM the times already mean what is heard.
export async function runIn(M, input, track) {
  if (track.codec !== 'opus' || await input.getFormat() !== M.MP4) return 0;
  const first = await new M.EncodedPacketSink(track).getFirstPacket(), head = (await track.getDecoderConfig())?.description; if (!head || !(first?.timestamp >= 0)) return 0;
  const b = ArrayBuffer.isView(head) ? new Uint8Array(head.buffer, head.byteOffset, head.byteLength) : new Uint8Array(head); return (b[10] | b[11] << 8) / 48000;
}
// On a busy computer Chrome loses 10 ms of sound now and then. Its recorder leaves a gap in the packets' times, but its decoder counts on as
// if nothing were missing, and by the end of a long recording the sound runs ahead of the picture. A microphone's own clock can also run a
// little fast or slow. This works out where each packet belongs. Packets may be stamped late but never early, so what counts is the lower
// edge of the times: a step that lasts is lost sound (always whole blocks of 10 ms), a slope is a clock. Returns null when the times agree with counting, or say nothing useful.
export function placesOf(times, codec, rate) {
  const n = times.length, d = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b), mid = d[d.length >> 1], step = codec === 'opus' ? Math.round(mid / .0025) * .0025 : codec === 'aac' ? 1024 / rate : 0; if (!(step > 0) || n < 2 || Math.abs(mid - step) > step * .1) return null;
  const off = times.map((t, i) => t - times[0] - i * step), near = Math.max(4, Math.ceil(3 / step)), least = .0085, low = (a, b) => { let m = Infinity; for (let i = Math.max(0, a); i < Math.min(n, b); i++) if (off[i] < m) m = off[i]; return m; };
  const steps = [], base = low(0, near); let level = base, since = 0;
  for (let i = 1; i < n; i++) {
    if (i - since >= near) level = low(i - near, i); if (Math.abs(off[i] - level) <= least) continue;
    let after = low(i, i + near); if (off[i] > level ? after - level <= least : after - level >= -least) continue; // one late packet
    const next = i + 1 < n ? low(i + 1, i + near) : after; if (next > after && next - after < .005) after = next; // the packet at the step was itself stamped oddly
    steps.push([i, after - level]); level = after; since = i;
  }
  // what is left after the steps: a slope, measured in stretches of ten seconds
  let k = 0, sum = 0; const rest = off.map((o, i) => { while (k < steps.length && steps[k][0] <= i) sum += steps[k++][1]; return o - base - sum; }), wide = Math.ceil(10 / step), knots = []; for (let i = 0; i + wide / 2 < n || !i; i += wide) { let m = Infinity, at = i; for (let x = i; x < Math.min(n, i + wide); x++) if (rest[x] < m) { m = rest[x]; at = x; } knots.push([at, m]); }
  const span = Math.max(...knots.map(x => x[1])) - Math.min(...knots.map(x => x[1])), slope = span > .003 && knots.length > 2; if (!steps.length && !slope) return null; if (slope && span / (n * step) > .001) return null; // no clock is that far off
  k = 0; sum = 0; let q = 0; const drift = i => { if (!slope) return 0; while (q + 2 < knots.length && knots[q + 1][0] <= i) q++; const [a, u] = knots[q], [b, v] = knots[q + 1]; return u + (v - u) * Math.max(0, Math.min(b > a ? (i - a) / (b - a) : 0, 1.5)); };
  return { step, steps, slope, at: Float64Array.from(times, (_, i) => { while (k < steps.length && steps[k][0] <= i) sum += steps[k++][1]; return times[0] + base + i * step + sum + drift(i); }) };
}
// Decoded sound where it belongs. The decoder takes the time of the first packet it gets and counts from there.
export function timedSink(M, track) {
  const sink = new M.AudioBufferSink(track); let known = null;
  const places = () => known ||= (async () => { if (track.codec !== 'opus' && track.codec !== 'aac') return null; const times = []; for await (const p of new M.EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) times.push(p.timestamp); const r = placesOf(times, track.codec, track.sampleRate); return r && { ...r, times }; })();
  return { places, async *buffers(from, to) {
    const p = await places(); if (!p) { yield* sink.buffers(from, to); return; }
    let first = null, i0 = 0, inside = 0; const { step, at, times } = p;
    for await (const b of sink.buffers(from, to)) {
      if (first == null) { first = b.timestamp; let a = 0, z = times.length; while (a < z) { const m = a + z >> 1; if (times[m] <= first + .001) a = m + 1; else z = m; } i0 = Math.max(0, a - 1); inside = first - times[i0]; }
      const c = inside + b.timestamp - first, i = Math.min(at.length - 1, i0 + Math.floor(c / step + .25)), here = Math.max(0, c - (i - i0) * step), sr = b.buffer.sampleRate; if (!p.slope) { yield { ...b, timestamp: at[i] + here }; continue; }
      // a clock's slope is evened out by making each block at most a few samples longer or shorter, which can't be heard
      const lost = p.steps.find(x => x[0] === i + 1)?.[1] || 0, end = i + 1 < at.length ? at[i + 1] - lost + Math.max(0, here + b.buffer.length / sr - step) : at[i] + here + b.buffer.length / sr, x0 = Math.round((at[i] + here) * sr), n = Math.max(1, Math.round(end * sr) - x0), was = b.buffer;
      if (n === was.length || Math.abs(n - was.length) > 8) { yield { ...b, timestamp: x0 / sr }; continue; }
      const buffer = new AudioBuffer({ length: n, numberOfChannels: was.numberOfChannels, sampleRate: sr }); for (let c = 0; c < was.numberOfChannels; c++) { const a = was.getChannelData(c), z = buffer.getChannelData(c), f = n > 1 ? (was.length - 1) / (n - 1) : 0; for (let k = 0; k < n; k++) { const v = k * f, u = v | 0; z[k] = a[u] + ((a[u + 1] ?? a[u]) - a[u]) * (v - u); } }
      yield { ...b, buffer, timestamp: x0 / sr, duration: n / sr };
    }
  } };
}
// Every recorded sound source of a recording, opened from its original files. Whoever opens them closes the inputs. `start` is how much later
// than its own times a source is heard on the clock of the recording.
export async function soundSources(M, rec, input) {
  const out = [], main = await input.getPrimaryAudioTrack(), role = rec.tracks?.mic?.main ? 'mic' : 'tab', inputs = [];
  if (main && await main.canDecode()) out.push({ role, sink: timedSink(M, main), start: -await runIn(M, input, main), rate: main.sampleRate, channels: main.numberOfChannels, mixed: !rec.tracks || !!rec.tracks.mixed });
  if (rec.micBlob) { const i = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(rec.micBlob) }); inputs.push(i); const t = await i.getPrimaryAudioTrack(); if (t && await t.canDecode()) out.push({ role: 'mic', sink: timedSink(M, t), start: (rec.tracks?.mic?.start || 0) - await runIn(M, i, t), rate: t.sampleRate, channels: t.numberOfChannels }); }
  return { sources: out, close: () => inputs.forEach(i => i.dispose()) };
}
