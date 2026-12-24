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
      for (let i = here; i < here + n; i++) mono[i] = channels === 1 ? ring[0][i] : (ring[0][i] + ring[1][i]) * .5;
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
