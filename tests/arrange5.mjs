// 5.0 arrangements: the same dashboard and subject in five layouts and seven shapes. Nothing is cut off, overlaps or is silently dropped.
import assert from 'node:assert/strict';
const { arrange, ARRANGEMENTS, wrapText, fitText, natural } = await import('../extension/arrange.js');
const base = { w: 1440, h: 900, subject: { x: .62, y: .2, w: .16, h: .08 }, title: 'Export a report', caption: 'Choose Export report to download this quarter as a spreadsheet.' }, shapes = [[1920, 1080], [1080, 1920], [1080, 1080], [1080, 1350], [1500, 1000], [1600, 1000], [2400, 700]];
const hit = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
for (const { id } of ARRANGEMENTS) for (const [W, H] of shapes) {
  const a = arrange(id, { ...base, W, H }), name = `${id} ${W}×${H}`; assert.deepEqual(a.issues, [], name); assert(a.panels.length, name); const boxes = [...a.panels, ...a.text];
  for (const b of boxes) assert(b.x >= 0 && b.y >= 0 && b.x + b.w <= W + 1 && b.y + b.h <= H + 1, name + ' inside'); for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) assert(!hit(boxes[i], boxes[j]), `${name}: ${boxes[i].role} over ${boxes[j].role}`);
  for (const p of a.panels) { const sx = p.w / (p.crop.w * base.w), sy = p.h / (p.crop.h * base.h); assert(Math.abs(sx / sy - 1) < .01, name + ' keeps its proportions'); assert(p.crop.x >= 0 && p.crop.y >= 0 && p.crop.x + p.crop.w <= 1.0001 && p.crop.y + p.crop.h <= 1.0001); if (p.role === 'detail') assert(p.crop.x <= base.subject.x + .002 && p.crop.x + p.crop.w >= base.subject.x + base.subject.w - .002, name + ' shows the subject'); }
  const said = a.text.flatMap(t => t.lines).join(' '); assert(said.includes('spreadsheet') && !said.includes('…'), name + ' says it all'); assert.deepEqual(arrange(id, { ...base, W, H }), a, 'the same input gives the same answer');
}
// Vertical: the page first, the detail larger than it, and a divider that moves both.
{ const o = { ...base, W: 1080, H: 1920 }, a = arrange('vertical', o), b = arrange('vertical', { ...o, tune: { divide: .2 } }); assert.deepEqual(a.panels.map(p => p.role), ['context', 'detail']); assert(a.panels[1].k > a.panels[0].k * 1.8); assert(b.panels[1].h > a.panels[1].h); assert(a.panels[1].y > a.panels[0].y + a.panels[0].h); }
// Words take the height they need: a short caption leaves no empty band, and without a subject the page is shown once and centred.
{ const o = { ...base, W: 1080, H: 1920, title: '', caption: 'Check it' }, a = arrange('vertical', o), end = Math.max(...a.text.map(t => t.y + t.h)); assert(1920 - end < 90 && a.text[0].y - a.panels[1].y - a.panels[1].h < 60); const b = arrange('vertical', { ...o, subject: null }); assert.deepEqual(b.panels.map(p => [p.role, p.window]), [['context', undefined]]); const above = b.panels[0].y, below = 1920 - Math.max(...b.text.map(t => t.y + t.h)); assert(Math.abs(above - below) < 6); }
// Documentation: every note has its own number, leader and place.
{ const steps = [1, 2, 3].map(n => ({ n, text: 'Step ' + n + ' explains one thing', x: n * .2, y: .3 })), a = arrange('documentation', { ...base, W: 1600, H: 1000, steps }); assert.deepEqual(a.leaders.map(l => l.n), [1, 2, 3]); assert.equal(a.text.filter(t => t.role.startsWith('note')).length, 3); }
// What can't be satisfied is named.
assert.deepEqual(arrange('social', { ...base, W: 600, H: 600, title: 'word '.repeat(80) }).issues.map(i => i.what), ['title']); assert(arrange('vertical', { ...base, W: 1080, H: 1920, subject: { x: 0, y: .4, w: 1, h: .1 } }).issues.some(i => i.what === 'subject'));
{ const free = arrange('desktop', { ...base, W: 1920, H: 1080, camera: { x: .1, y: .9, size: .2 } }); assert(free.camera && !free.issues.length); const full = arrange('social', { ...base, W: 1080, H: 1080, subject: { x: 0, y: 0, w: 1, h: 1 }, camera: { size: .3 } }); assert(full.issues.some(i => i.what === 'camera')); }
assert(wrapText('Donaudampfschifffahrtsgesellschaft', 60, 12).length > 1); assert.equal(fitText('', { w: 1, h: 1 }, { hi: 9, lo: 8 }).ok, true); assert.deepEqual([16 / 9, 1, 9 / 16].map(natural), ['desktop', 'social', 'vertical']);
console.log('PASS 5.0 arrangements: five layouts in seven shapes, divider, numbered notes, camera and named conflicts.');
