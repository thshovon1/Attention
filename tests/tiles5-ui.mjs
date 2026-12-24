// 5.0 tiled screenshots in real Chromium against the ordinary whole-picture path: preview pixels, exports, cache, privacy.
import assert from 'node:assert/strict';
import { launch, until } from './browser5.mjs';
const [dist = 'dist', shots = ''] = process.argv.slice(2), A = await launch(dist);
try {
  const page = await A.open('library.html');
  const made = await page.evaluate(async () => {
    const { DB } = await import('./db.js'); window.make = async (id, w, h) => {
      const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.fillStyle = '#f7f8fa'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 90) { g.fillStyle = `hsl(${y / 7 % 360} 60% 45%)`; g.fillRect(40 + y % 300, y + 10, 360, 50); g.fillStyle = '#20242c'; g.font = '600 26px sans-serif'; g.fillText('Row ' + y + ' quarterly report', 460, y + 44); g.strokeStyle = '#99a'; g.beginPath(); g.moveTo(0, y + .5); g.lineTo(w, y + .5); g.stroke(); }
      const src = await c.convertToBlob(); await DB.put({ id, name: id, src, thumb: null, w, h, dpr: 1, created: Date.now(), settings: null, annotations: [], title: '', url: '' }); return src.size; };
    return make('tall', 1440, 9100);
  }); assert(made > 0);
  const out = await page.evaluate(async () => {
    const { DB } = await import('./db.js'), { LOOK } = await import('./look.js'), { openImage, TileImage, redacted, complete } = await import('./tile-image.js'), { cacheItem, cacheParts, cacheUsage } = await import('./cache-store.js');
    const f = await DB.get('tall'), whole = await createImageBitmap(f.src), t0 = performance.now(), img = await openImage(f), first = performance.now() - t0; if (!img.tiles) throw Error('Not tiled');
    const res = { first, how: img.how, cases: [] };
    const marks = [{ id: 'a', t: 'blur', x1: 300, y1: 480, x2: 900, y2: 620, w: 8, color: '#000' }, { id: 'b', t: 'pixelate', x1: 420, y1: 980, x2: 1000, y2: 1100, w: 5, color: '#000' }, { id: 'c', t: 'mag', x1: 600, y1: 1030, x2: 760, y2: 1100, w: 4, color: '#ff453a', mag: 2.4 }, { id: 'd', t: 'arrow', x1: 100, y1: 500, x2: 700, y2: 540, w: 5, color: '#ff453a' }];
    const looks = [LOOK.norm(null), LOOK.norm({ ...LOOK.preset('gradient'), crop: { x: 111, y: 377, w: 1201, h: 7011 } }), LOOK.norm({ ...LOOK.preset('phone'), bg: { type: 'blur', blur: 30 } })];
    for (const [n, settings] of looks.entries()) for (const [s, ox, oy] of [[1, 0, -700], [.667, 13, -1033.4], [.41, 0, -210], [2.35, -900, -2311], [.093, 3, 2], [1.25, -20.5, -11000]]) {
      const m = { ...f, settings, annotations: structuredClone(marks.filter(a => a.t !== 'pixelate')) }, view = { w: 900, h: 700, s, ox, oy }, a = new OffscreenCanvas(1, 1), b = new OffscreenCanvas(1, 1);
      LOOK.render(m, a, whole, null, { view }); await LOOK.rendered(m, b, img, null, { view });
      const A = a.getContext('2d').getImageData(0, 0, 900, 700).data, B = b.getContext('2d').getImageData(0, 0, 900, 700).data; let max = 0, sum = 0, big = 0; for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); sum += d; if (d > max) max = d; if (d > 24) big++; }
      res.cases.push({ n, s, max, mean: sum / A.length, big: big / A.length });
    }
    // Pixelated blocks come out the same whichever way the picture was opened.
    { const o = { view: { w: 900, h: 700, s: 1, ox: 0, oy: -700 } }, a = new OffscreenCanvas(1, 1), b = new OffscreenCanvas(1, 1), m = () => ({ ...f, settings: LOOK.norm(null), annotations: [{ ...marks[1] }] }); LOOK.render(m(), a, whole, null, o); await LOOK.rendered(m(), b, img, null, o); const A = a.getContext('2d').getImageData(420, 280, 580, 120).data, B = b.getContext('2d').getImageData(420, 280, 580, 120).data; let sum = 0; for (let i = 0; i < A.length; i++) sum += Math.abs(A[i] - B[i]); res.blocks = sum / A.length; }
    // Panning to somewhere new shows a stand-in at once, never a hole, and settles to the exact picture.
    { const c = new OffscreenCanvas(1, 1), m = { ...f, settings: LOOK.norm(null) }; let arrived = 0; img.listeners.add(() => arrived++); LOOK.render(m, c, img, null, { view: { w: 1400, h: 800, s: 1, ox: 0, oy: -8000 } }); const d = c.getContext('2d').getImageData(0, 0, 1400, 800).data; let holes = 0; for (let i = 3; i < d.length; i += 4) if (!d[i]) holes++; res.holes = holes; await new Promise(r => setTimeout(r, 500)); res.arrived = arrived; }
    res.cost = img.cost; const same = async (x, y) => { const [p, q] = await Promise.all([x, y].map(async b => { const i = await createImageBitmap(b), c = new OffscreenCanvas(i.width, i.height), g = c.getContext('2d'); g.drawImage(i, 0, 0); return { w: i.width, h: i.height, d: g.getImageData(0, 0, i.width, i.height).data }; })); let max = 0; for (let i = 0; i < p.d.length; i++) max = Math.max(max, Math.abs(p.d[i] - q.d[i])); return { size: [p.w, p.h, q.w, q.h], max }; };
    const styled = { ...f, settings: LOOK.norm({ ...LOOK.preset('clean') }), annotations: marks.filter(a => a.t !== 'pixelate') }; res.exported = await same(await LOOK.exportBlob(structuredClone(styled), { img: whole }), await LOOK.exportBlob(structuredClone(styled), { img }));
    res.double = await same(await LOOK.exportBlob({ ...f, settings: { size: 100, crop: { x: 0, y: 500, w: 1440, h: 3400 } } }, { img: whole, scale: 2 }), await LOOK.exportBlob({ ...f, settings: { size: 100, crop: { x: 0, y: 500, w: 1440, h: 3400 } } }, { img, scale: 2 }));
    // Permanent removal: no trace beside, under a lens, in a blur, or in a coarse level.
    const secret = { ...f, settings: LOOK.norm(null), privacy: { regions: [{ x: 401, y: 903, w: 611, h: 133, fill: '#111318' }] }, annotations: structuredClone(marks) }, painted = new OffscreenCanvas(1440, 9100), pg = painted.getContext('2d'); pg.drawImage(whole, 0, 0); pg.fillStyle = '#e01bd0'; pg.fillRect(401, 903, 611, 133);
    // The same removal applied to a picture whose hidden pixels are different must give identical results.
    const other = new File([await painted.convertToBlob()], 'x.png'), of = { ...f, id: 'other', src: other }, oi = await openImage(of), ow = await createImageBitmap(other); res.leak = [];
    for (const [a, b] of [[img, oi], [whole, ow]]) for (const s of [1, .3, .1]) { const o = { view: { w: 700, h: 600, s, ox: -200 * s, oy: -700 * s } }, c = new OffscreenCanvas(1, 1), e = new OffscreenCanvas(1, 1); await LOOK.rendered(secret, c, a, null, o); await LOOK.rendered({ ...secret, annotations: structuredClone(marks) }, e, b, null, o); const A = c.getContext('2d').getImageData(0, 0, 700, 600).data, B = e.getContext('2d').getImageData(0, 0, 700, 600).data; let max = 0; for (let i = 0; i < A.length; i++) max = Math.max(max, Math.abs(A[i] - B[i])); res.leak.push(max); }
    const covered = await LOOK.exportBlob({ ...f, settings: null, privacy: secret.privacy }, {}); res.protectedPlain = covered !== f.src; const cb = await createImageBitmap(covered), px = new OffscreenCanvas(3, 3).getContext('2d'); px.drawImage(cb, 700, 950, 3, 3, 0, 0, 3, 3); res.pixel = [...px.getImageData(1, 1, 1, 1).data];
    oi.close(); img.close(); const t1 = performance.now(), again = await openImage(f); res.second = performance.now() - t1; res.againHow = again.how; again.close();
    // A replaced picture never shows old tiles, a damaged cache is made again, and deleting the capture empties it.
    const before = await cacheUsage(); await make('tall', 1440, 9101); const g = await DB.get('tall'), n = await openImage(g); res.replaced = [n.height, n.how]; n.close(); await DB.del('tall'); await new Promise(r => setTimeout(r, 400)); res.left = [before, (await cacheParts(img.key, ['0/0/0'])).size, !!await cacheItem(img.key)];
    return res;
  });
  console.log(JSON.stringify(out, null, 1));
  // The browser places enlarged samples on a grid of sixteenths. A position on the edge of two steps can round either way
  // depending on the origin it is measured from, which is worth at most 255 / 16 at a hard edge. Unscaled pixels must be identical.
  const STEP = 16; assert.equal(out.how, 'strips'); assert.equal(out.againHow, 'cache'); assert(out.second < out.first);
  for (const c of out.cases) { if (c.s === 1 && c.n === 0) assert(c.max <= 2, JSON.stringify(c)); else if (c.s >= 1) assert(c.mean < .1 && c.max <= STEP, JSON.stringify(c)); else assert(c.mean < 1.6 && c.big < .02, JSON.stringify(c)); }
  assert(out.blocks < .01, 'pixelated blocks ' + out.blocks); assert.equal(out.holes, 0); assert(out.arrived > 0); assert(out.cost < 40e6);
  assert.deepEqual([out.exported.size[0], out.exported.size[1]], [out.exported.size[2], out.exported.size[3]]); assert(out.exported.max <= STEP); assert(out.double.max <= 2, JSON.stringify(out.double));
  assert(out.leak.every(v => v === 0), 'hidden pixels leaked: ' + out.leak); assert(out.protectedPlain); assert.deepEqual(out.pixel, [17, 19, 24, 255]);
  assert.deepEqual(out.replaced, [9101, 'strips']); assert.deepEqual(out.left.slice(1), [0, false]);
  // Studio itself: opens a tall page, pans, zooms, survives a stopped reader.
  await page.evaluate(() => make('page', 1440, 24000)); const s = await A.open('studio.html#page', '#cv');
  await until(() => s.evaluate(async () => { const { S } = await import('./studio.js'); return S.bmp.page?.tiles; }), { what: 'tiled Studio' });
  await s.mouse.move(700, 450); for (let i = 0; i < 12; i++) await s.mouse.wheel(0, 900); await s.waitForTimeout(600); if (shots) await s.screenshot({ path: shots + '/studio-tiles.png' });
  const state = () => s.evaluate(async () => { const { S, V } = await import('./studio.js'), i = S.bmp.page; return { y: V.y, cost: i.cost, missing: [...i.sheets.values()].reduce((n, x) => n + x.missing.size, 0) }; }); await until(async () => !(await state()).missing, { ms: 15000, what: 'every tile in view' }); const st = await state(); console.log(JSON.stringify(st)); assert(st.y > 5000 && st.cost < 40e6); assert.equal(st.missing, 0);
  assert.deepEqual(A.errors, []); console.log('PASS 5.0 tiled screenshots in Chromium');
} finally { await A.close(); }
