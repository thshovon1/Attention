// The six collections on finished pictures: size, repeatability, covers, tilt geometry, and settings that must survive a change.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launch } from './browser5.mjs';
const [dist = 'dist', shots = ''] = process.argv.slice(2), A = await launch(dist); if (shots) mkdirSync(shots, { recursive: true });
try {
  const d = await A.ctx.newPage(); await d.setViewportSize({ width: 1440, height: 900 }); await d.goto(pathToFileURL(new URL('./pages/dashboard.html', import.meta.url).pathname).href); const png = (await d.screenshot()).toString('base64'); await d.close();
  const p = await A.open('options.html');
  await p.evaluate(async b64 => {
    const { LOOK } = await import('./look.js'), C = await import('./collections.js'); Object.assign(window, { LOOK, C });
    window.img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    window.shot = (more = {}) => ({ id: 's', w: img.width, h: img.height, dpr: 1, settings: { ...LOOK.norm({}), ...more.settings }, annotations: more.annotations || [], privacy: more.privacy });
    window.title = { id: 't', t: 'text', text: 'Quarterly numbers, one calm page', x1: 0, y1: 0, x2: 0, y2: 0, size: 30, w: 1, color: '#fff', presentationTitle: 'left' };
    window.made = (id, f, o) => { const r = C.applyCollection(f, id, img, o); return { ...f, ...r, annotations: r.annotations.map(a => a) }; };
    window.finish = async (f, o = {}) => { const c = new OffscreenCanvas(1, 1), L = await LOOK.rendered(f, c, img, null, o) || c._L; return { c, L: c._L || L }; };
    window.hash = async c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, h = await crypto.subtle.digest('SHA-256', d); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); };
  }, png);
  const ids = ['atelier', 'eclipse', 'glacier', 'gallery', 'prism', 'blueprint'];
  for (const id of ids) {
    const r = await p.evaluate(async id => {
      const steps = id === 'blueprint' ? [['Navigation', 120, 200], ['Weekly revenue', 520, 420], ['Recent activity', 1180, 560]].map(([label, x, y], i) => ({ id: 'n' + i, t: 'step', n: i + 1, x1: x, y1: y, x2: x, y2: y, size: 26, color: '#387CBE', label })) : [];
      const f = shot({ annotations: [{ ...title }, ...steps] }), own = o => JSON.stringify(o, (k, v) => k[0] === '_' ? undefined : v), before = own(f), d = C.pickDetail(f, img), g = made(id, f, { detail: C.collection(id).detail ? d : null }); g.annotations = g.annotations.map(a => a.presentationTitle ? C.readable(g, img) : a);
      const one = await finish(g), two = await finish(g), size = LOOK.size(g, img), small = await finish(g, { fit: { w: 480, h: 400 } }), b = await one.c.convertToBlob({ type: 'image/png' });
      const again = made(id, g, { detail: d }), t = g.annotations[0], buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768));
      return { same: await hash(one.c) === await hash(two.c), w: one.c.width, h: one.c.height, size: [size.W, size.H], small: [small.L.W, small.L.H], untouched: before === own(f), pads: [g.settings.pad, again.settings.pad], sizes: [t.size, again.annotations[0].size], title: one.L.title, card: [one.L.x, one.L.y, one.L.W, one.L.H, one.L.ih], details: one.L.details?.length || 0, back: !!t.bg, png: btoa(s) };
    }, id);
    if (shots) writeFileSync(`${shots}/${id}.png`, Buffer.from(r.png, 'base64')); delete r.png;
    assert(r.same, id + ' is not repeatable'); assert.deepEqual([r.w, r.h], r.size.map(Math.round), id + ' size'); assert.deepEqual(r.small, r.size, id + ' preview geometry'); assert(r.untouched, id + ' changed its input'); assert.deepEqual(r.pads[0], r.pads[1], id + ' is not stable when applied twice'); assert(Math.abs(r.sizes[0] - r.sizes[1]) < .01);
    assert(r.title[0] >= 0 && r.title[1] >= 0 && r.title[2] <= r.card[2] && r.title[3] <= r.card[3], id + ' title is cut off ' + r.title); const below = id === 'gallery'; assert(below ? r.title[1] >= r.card[1] + r.card[4] : r.title[3] <= r.card[1] + 1, id + ' title touches the picture'); assert.equal(r.details, id === 'glacier' ? 1 : 0); console.log(id, r.w, r.h, r.pads[0].join(' '), r.back ? 'backed title' : '');
  }
  // A mark's place on a tilted screenshot maps there and back exactly, and tiles match the whole picture.
  const tilt = await p.evaluate(async () => {
    const f = made('eclipse', shot({ annotations: [{ id: 'r', t: 'rect', x1: 200, y1: 200, x2: 520, y2: 380, color: '#ff00ff', fill: true, w: 3 }] })); f.settings.art.tilt = [6, -9]; const { c, L } = await finish(f), g = c.getContext('2d'); let worst = 0; for (const [x, y] of [[0, 0], [L.W, 0], [L.W, L.H], [0, L.H], [333, 777]]) { const [a, b] = L.p.to(x, y), [u, v] = L.p.from(a, b); worst = Math.max(worst, Math.abs(u - x), Math.abs(v - y)); }
    const at = (x, y) => { const [a, b] = L.p.to(L.ix + (x - L.cr.x) * L.k, L.iy + (y - L.cr.y) * L.k); return [...g.getImageData(Math.round(a), Math.round(b), 1, 1).data]; }, inside = [[210, 210], [510, 210], [510, 370], [210, 370]].map(q => at(...q)), outside = [[190, 190], [530, 190], [530, 390], [190, 390]].map(q => at(...q));
    const v = document.createElement('canvas'), whole = g.getImageData(300, 200, 400, 300).data; LOOK.render(f, v, img, null, { view: { w: 400, h: 300, s: 1, ox: -300, oy: -200 } }); const part = v.getContext('2d').getImageData(0, 0, 400, 300).data; let off = 0; for (let i = 0; i < part.length; i++) if (Math.abs(part[i] - whole[i]) > 24) off++; return { worst, inside, outside, off: off / part.length };
  });
  assert(tilt.worst < 1e-6); const pink = c => c[0] - c[1] > 40 && c[2] - c[1] > 40; // a filled box is tinted assert(tilt.inside.every(pink), JSON.stringify(tilt.inside)); assert(!tilt.outside.some(pink), JSON.stringify(tilt.outside)); assert(tilt.off < .01, 'a tile differs from the whole picture: ' + tilt.off);
  // (The planted colour is striped, so that pixelating changes it.) Covered and blurred places stay covered in raised details and in colour matching; kept parts survive; a look without art is as before.
  const safe = await p.evaluate(async () => {
    const c = new OffscreenCanvas(800, 500), g = c.getContext('2d'); g.fillStyle = '#eef'; g.fillRect(0, 0, 800, 500); g.fillStyle = '#ff00ff'; for (let y = 200; y < 280; y += 8) g.fillRect(300, y, 200, 4); const own = await createImageBitmap(c), keep = window.img; window.img = own; const count = async f => { const { c } = await finish(f), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] > 200) n++; return n; };
    const f = { ...shot(), w: 800, h: 500 }, detail = { x: 290, y: 190, w: 220, h: 100 }, open = await count(made('glacier', f, { detail })), covered = await count({ ...made('glacier', f, { detail }), privacy: { regions: [{ id: 'c', x: 295, y: 195, w: 210, h: 90, style: 'solid' }] } }); f.annotations = [{ id: 'b', t: 'pixelate', x1: 295, y1: 195, x2: 505, y2: 285, w: 24 }]; const blurred = await count({ ...made('glacier', { ...f, annotations: [...f.annotations, { id: 'z', t: 'rect', x1: 1, y1: 1, x2: 5, y2: 5, w: 1, color: '#000' }] }, { detail }) }); window.img = keep;
    const st = { ...LOOK.norm({}), mockup: 'browser-dark', lock: { frame: true, light: true }, mockTitle: 'kept.test', brand: { ...LOOK.norm({}).brand, text: 'Me' }, crop: { x: 0, y: 0, w: 1200, h: 800 } }, a = made('atelier', shot({ settings: st })), b = made('eclipse', { ...a, settings: { ...a.settings, art: { ...a.settings.art, lift: 11 } } });
    const plain = shot(), n1 = await hash((await finish(plain)).c); return { open, covered, blurred, frame: b.settings.mockup, lift: b.settings.art.lift, brand: b.settings.brand.text, crop: b.settings.crop.w, mock: b.settings.mockTitle, id: b.settings.art.id, n1 };
  });
  assert(safe.open > 9000, 'the raised detail does not show the picture'); assert.equal(safe.covered, 0); assert(safe.blurred < safe.open * .02, `blurred stripes show in the detail: ${safe.blurred} of ${safe.open}`); assert.deepEqual([safe.frame, safe.lift, safe.brand, safe.crop, safe.mock, safe.id], ['browser-dark', 11, 'Me', 1200, 'kept.test', 'eclipse']); console.log('tilt', tilt.worst, tilt.off, 'covers', safe.open, safe.covered, safe.blurred);
  assert.deepEqual(A.errors, []); console.log('collections: six finished pictures, repeatable, geometry, covers and kept settings');
} finally { await A.close(); }
