// 5.0 motion styles: strength, coalesced clicks, settling, cuts between unrelated scenes, manual zooms and what a style leaves alone.
import assert from 'node:assert/strict';
import { MOTION, applyMotion, planZooms, styleZooms, dimFor } from '../extension/motion.js';
import { focusOf } from '../extension/editor-motion.js';
import { FocusPath } from '../extension/editor-formats.js';
const near = (a, b, e = 1e-9) => assert(Math.abs(a - b) <= e, `${a} ≠ ${b}`), base = { zscale: 1.8, clicks: false, cursor: true, csize: 1.4, keys: true, clickColour: '#ff0000' };
for (const [id, scale, ramp] of [['subtle', 1.12, .24], ['professional', 1.35, .36], ['cinematic', 1.65, .52]]) { const f = applyMotion(base, id); near(f.zscale, scale); assert.equal(f.ramp, ramp); near(applyMotion(base, id, 0).zscale, 1); near(applyMotion(f, id, 50).zscale, 1 + (scale - 1) / 2); assert.equal(f.clickColour, '#ff0000'); assert.equal(f.csize, 1.4); assert.equal(f.dim, 0, 'dimming waits to be asked for'); }
assert.equal(applyMotion(base, 'subtle').ring, true); assert.equal(applyMotion(base, 'subtle').trail, 0); assert(applyMotion(base, 'cinematic').trail > 0); assert.equal(dimFor({ motion: 'professional' }), 18); assert.equal(dimFor({ motion: 'cinematic' }), 30); assert.equal(dimFor({ motion: 'cinematic', power: 50 }), 15);
{ const f = applyMotion({ ...applyMotion(base, 'professional'), dim: 18, clicks: false }, 'professional', 60); assert.equal(f.clicks, false, 'strength keeps what was switched off'); assert.equal(f.dim, 11); }
const plan = (pts, o = {}) => planZooms(pts.map(([t, x, y]) => ({ t, x, y })), { total: 60, scale: 1.65, ramp: .52, ...o });
{ // The picture is still when the click happens, at every click it moved for.
  const [z] = plan([[5, .2, .2], [7, .8, .7]]); assert(z.t0 + z.ramp <= 5 - .1); assert.equal(z.pts.length, 2); for (const [t, x, y] of [[5, .2, .2], [7, .8, .7]]) { const f = focusOf(z, t); near(f[0], x, 1e-6); near(f[1], y, 1e-6); }
  assert.equal(plan([[5, .5, .5], [5.4, .55, .52], [5.8, .5, .56]]).length, 1); assert.equal(plan([[5, .5, .5], [5.4, .55, .52]])[0].pts, undefined, 'clicks beside each other cause no pan');
  const [quick] = plan([[5, .1, .1], [5.2, .9, .9], [8, .9, .2]]); assert.equal(quick.pts.length, 2, 'two far clicks at once become one view of both'); near(quick.pts[0].x, .5); assert.equal(plan([[5, .1, .1], [20, .9, .9]]).length, 2);
  // Unrelated scenes: the view changes on the cut, with no pan across it.
  const cut = plan([[9.5, .1, .1], [10.4, .9, .9]], { edges: [10] }); assert.equal(cut.length, 2); assert.equal(cut[0].t1, 10); assert.equal(cut[1].t0, 10); assert(cut[0].cutOut && cut[1].cutIn); const far = plan([[5, .1, .1], [14, .9, .9]], { edges: [10] }); assert(!far[0].cutOut && !far[1].cutIn && far[0].t1 <= 10);
  for (const z of plan(Array.from({ length: 40 }, (_, i) => [1 + i * 1.3, (i * .37) % 1, (i * .61) % 1]), { edges: [12, 30] })) { assert(z.t1 > z.t0 && z.t0 >= 0 && z.t1 <= 60); if (z.pts) for (let i = 1; i < z.pts.length; i++) assert(z.pts[i].t > z.pts[i - 1].t); } }
{ const hand = { t0: 1, t1: 2, scale: 3, ramp: .1 }, auto = { t0: 3, t1: 4, scale: 1.8, auto: true }, out = styleZooms([hand, auto], applyMotion(base, 'professional')); assert.equal(out[0], hand); near(out[1].scale, 1.35); assert.equal(out[1].ramp, .36); assert.equal(auto.scale, 1.8); }
{ // Less movement in the cropped formats: the frame stands still, then jumps; the same however it is reached.
  const make = () => new FocusPath(30, .3, t => ({ x: t < 10 ? .2 : .8, y: .5, z: 1 })), a = make(), b = make(), seq = []; for (let t = 0; t < 30; t += .1) seq.push(a.steps(t)[0]); assert(new Set(seq).size <= 6, new Set(seq).size + ' positions'); near(b.steps(22)[0], a.steps(22)[0]); near(b.steps(4)[0], a.steps(4)[0]); }
assert.equal(MOTION.length, 3); console.log('PASS 5.0 motion styles: values, strength, settling, coalescing, cuts and hand-made zooms.');
