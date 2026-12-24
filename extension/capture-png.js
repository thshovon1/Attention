// Lossless, non-interlaced RGBA PNG. Keep a shallow strip of rows in memory,
// even for 2× page exports that exceed the browser's single-canvas limits.
// IDAT is one continuous zlib stream, split into chunks as it is produced.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; ++k) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type, data = new Uint8Array(0)) {
  const a = new Uint8Array(12 + data.length), view = new DataView(a.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) a[4 + i] = type.charCodeAt(i);
  a.set(data, 8);
  let crc = -1;
  for (let i = 4; i < a.length - 4; ++i) crc = crcTable[(crc ^ a[i]) & 255] ^ (crc >>> 8);
  view.setUint32(a.length - 4, ~crc);
  return a;
}

// Streaming encoder shared by Studio exports and native page capture. The writer
// accepts already filtered scanlines and rejects incomplete results on close.
export function pngWriter(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 65536 || height > 65536 || width * height > 361e6) throw new RangeError('PNG dimensions are out of bounds');
  const ihdr = new Uint8Array(13), head = new DataView(ihdr.buffer);
  head.setUint32(0, width); head.setUint32(4, height); ihdr.set([8, 6], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('sRGB', Uint8Array.of(0))];
  const stream = new CompressionStream('deflate'), writer = stream.writable.getWriter();
  const drain = stream.readable.pipeTo(new WritableStream({
    write(data) { if (data.length) parts.push(new Blob([chunk('IDAT', data)])); }
  }));
  // Observe the read side immediately, including codec failures during an awaited write.
  drain.catch(() => {});
  let count = 0;
  return {
    write(filtered) {
      const rows = filtered.length / (width * 4 + 1);
      if (!Number.isInteger(rows) || !rows || count + rows > height) throw new Error('Invalid PNG strip');
      count += rows;
      return writer.write(filtered);
    },
    async finish() {
      if (count !== height) throw new Error('Missing PNG rows');
      await writer.close(); await drain;
      return new Blob([...parts, chunk('IEND')], { type: 'image/png' });
    },
    async abort(e) {
      await writer.abort(e).catch(() => {});
      await drain.catch(() => {});
      parts.length = 0;
    }
  };
}

export const pngRows = width => Math.max(1, Math.min(1024, Math.floor(4194304 / (width * 4 + 1))));

// The first row of every independent strip stays unfiltered, so an unchanged
// strip can be submitted to two different writers even if earlier rows differ.
export function pngStrip(width, rows, read) {
  const stride = width * 4 + 1, buf = new Uint8Array(rows * stride);
  for (let x = 0; x < width; x += 4096) {
    const w = Math.min(4096, width - x), a = read(x, w);
    if (a.length !== rows * w * 4) throw new Error('Incomplete PNG pixels');
    for (let i = 0; i < rows; i++) buf.set(a.subarray(i * w * 4, (i + 1) * w * 4), i * stride + 1 + x * 4);
  }
  for (let i = rows - 1; i > 0; --i) {
    const off = i * stride; buf[off] = 2;
    for (let j = off + 1; j < off + stride; ++j) buf[j] -= buf[j - stride];
  }
  return buf;
}

// `ready` may wait for whatever a strip needs. It calls its argument, which paints that strip, and resolves when it is complete.
export async function tiledPng(width, height, paint, ready = async run => run()) {
  const rows = pngRows(width);
  const c = new OffscreenCanvas(1, 1), ctx = c.getContext('2d', { willReadFrequently: true });
  const png = pngWriter(width, height);
  try {
    for (let y = 0; y < height; y += rows) {
      const h = Math.min(rows, height - y);
      const parts = [];
      for (let x = 0; x < width; x += 4096) {
        const w = Math.min(4096, width - x);
        await ready(() => paint(c, x, y, w, h));
        parts.push(ctx.getImageData(0, 0, w, h).data);
      }
      await png.write(pngStrip(width, h, x => parts[x / 4096]));
    }
    return await png.finish();
  } catch (e) {
    await png.abort(e);
    throw e;
  } finally { c.width = c.height = 1; }
}
