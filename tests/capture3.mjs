// Renderer integration tests without Chromium. Run with Node 22+ and @napi-rs/canvas installed.
// Optional --large runs the exact original 1,440 × 24,000 regression in addition to smaller seam checks.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inflateSync, crc32 } from 'node:zlib';
import { LOOK } from '../extension/look.js';
import { CAP_DEFAULT, finish, isOriginal } from '../extension/capstyle.js';
import { tiledPng } from '../extension/capture-png.js';
const { createCanvas, loadImage } = createRequire(import.meta.url)('@napi-rs/canvas');
globalThis.OffscreenCanvas = function Canvas(w, h) { return createCanvas(w, h); };
globalThis.createImageBitmap = async b => loadImage(Buffer.from(await b.arrayBuffer()));

function image(w, h) {
  const c = createCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = '#102030'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ff0099'; g.fillRect(20, h - 24, w - 40, 16);
  g.clearRect(16, 20, 8, 8);
  return c;
}
async function probe(blob) {
  const img = await createImageBitmap(blob), c = createCanvas(img.width, img.height), g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return (x, y) => [...g.getImageData(x, y, 1, 1).data];
}
async function verifyTiles(blob, width, height, expected) {
  assert.equal(blob.type, 'image/png');
  const data = Buffer.from(await blob.arrayBuffer()), idat = [];
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(data.readUInt32BE(16), width);
  assert.equal(data.readUInt32BE(20), height);
  for (let i = 8; i < data.length;) {
    const len = data.readUInt32BE(i), type = data.toString('ascii', i + 4, i + 8);
    assert.equal(crc32(data.subarray(i + 4, i + 8 + len)), data.readUInt32BE(i + 8 + len), 'CRC ' + type);
    if (type === 'IDAT') idat.push(data.subarray(i + 8, i + 8 + len));
    i += 12 + len;
    if (i === data.length) assert.equal(type, 'IEND');
  }
  const rows = inflateSync(Buffer.concat(idat)), stride = width * 4 + 1;
  assert.equal(rows.length, height * stride);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    if (rows[row] === 2) for (let i = row + 1; i < row + stride; i++) rows[i] += rows[i - stride];
    else assert.equal(rows[row], 0);
    expected(y, x => rows.readUInt32BE(row + 1 + x * 4));
  }
}
const plain = LOOK.preset('plain'), img = image(100, 64), src = await img.convertToBlob({ type: 'image/png' });
assert(!isOriginal(CAP_DEFAULT)); assert(isOriginal(plain));
assert.equal(await finish({ settings: plain, src }), src);
const f = { settings: CAP_DEFAULT, src };
for (const result of [await finish(f), await LOOK.finished(f), await LOOK.exportBlob(f, { img })]) {
  const rgba = await probe(result);
  assert.equal(rgba(0, 0)[3], 0); assert.equal(rgba(18, 22)[3], 0);
  assert.deepEqual(rgba(40, 18), [16, 32, 48, 255]);
}
const styled = { settings: LOOK.norm({ radius: 6, pad: [8, 8, 8, 8] }), src };
const rgba = await probe(await LOOK.exportBlob(styled, { scale: 2 }));
assert.equal(rgba(10, 15)[3], 0); assert.deepEqual(rgba(100, 50), [16, 32, 48, 255]);
const long = { w: 1440, h: 24000, settings: CAP_DEFAULT };
assert.deepEqual(LOOK.exportSize(long), { w: 1440, h: 24000, s: 1, scaled: false });
assert.deepEqual(LOOK.exportSize(long, null, { scale: 2 }), { w: 2880, h: 48000, s: 2, scaled: false });
for (const type of ['image/jpeg', 'image/webp']) {
  const size = LOOK.exportSize(long, null, { type });
  assert.equal(size.w, 960); assert.equal(size.h, 16000); assert(size.scaled);
}
const width = process.argv.includes('--large') ? long.w : 120;
const full = await LOOK.exportBlob(long, { img: image(width, long.h) });
await verifyTiles(full, width, long.h, (y, sample) => {
  assert.equal(sample(width >> 1), y >= long.h - 24 && y < long.h - 8 ? 0xff0099ff : 0x102030ff, 'row ' + y);
  if (y === 0 || y === long.h - 1) assert.equal(sample(0), 0);
});
const wide = await tiledPng(4353, 740, (c, x, y, w, h) => {
  c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = '#040506'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#abcdea'; g.fillRect(4096 - x, 200 - y, 2, 290);
});
await verifyTiles(wide, 4353, 740, (y, sample) => {
  assert.equal(sample(4095), 0x040506ff);
  assert.equal(sample(4096), y >= 200 && y < 490 ? 0xabcdeaff : 0x040506ff);
  assert.equal(sample(4352), 0x040506ff);
});
console.log('Capture renderer passed. Shared corner styling, transparent elements, exact dimensions, PNG checksums, horizontal and vertical seams and ' + width + ' × ' + long.h + ' PNG.');
