// Places a capture, the part of it that matters, and its words on an output of any shape. The result is plain geometry: what to
// crop from the picture, where it goes and where the text sits. Previews, still files and video use the same answer.
//   arrange(kind, { W, H, w, h, subject, title, caption, steps, camera, tune, measure })
//   subject and steps are fractions of the picture; tune holds this output's own changes: { divide, x, y, zoom }.
//   → { kind, u, panels: [{ role, x, y, w, h, crop, k }], text: [{ role, x, y, w, h, size, weight, align, lines }], leaders, camera, issues }
// `issues` says what could not be satisfied, in words that name the thing to change. Nothing is ever silently cut off.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), inside = (a, b, e = .5) => a.x >= b.x - e && a.y >= b.y - e && a.x + a.w <= b.x + b.w + e && a.y + a.h <= b.y + b.h + e;
export const ARRANGEMENTS = [{ id: 'desktop', name: 'Desktop', hint: 'The whole capture with a note beside it' }, { id: 'social', name: 'Social', hint: 'The subject, large, under a short title' }, { id: 'vertical', name: 'Vertical', hint: 'The page above, a magnified detail below' }, { id: 'documentation', name: 'Documentation', hint: 'A flat capture with numbered notes' }, { id: 'presentation', name: 'Presentation', hint: 'A heading beside the detail' }];
export const natural = ratio => ratio < .8 ? 'vertical' : ratio < 1.25 ? 'social' : 'desktop';
const rough = (text, size) => text.length * size * .53;
export function wrapText(text, width, size, weight, measure = rough) {
  const lines = []; for (const para of String(text || '').split('\n')) { let line = ''; for (let word of para.split(/\s+/).filter(Boolean)) { // a word longer than the line is broken rather than cut off
    while (measure(word, size, weight) > width && word.length > 1) { let n = word.length - 1; while (n > 1 && measure(word.slice(0, n), size, weight) > width) n--; if (line) { lines.push(line); line = ''; } lines.push(word.slice(0, n)); word = word.slice(n); } const next = line ? line + ' ' + word : word; if (line && measure(next, size, weight) > width) { lines.push(line); line = word; } else line = next; } if (line) lines.push(line); } return lines;
}
// The largest size between hi and lo at which the text fits its box. Below lo it is reported, not shrunk further.
export function fitText(text, box, { hi, lo, weight = 600, lead = 1.25, measure }) {
  if (!text?.trim()) return { lines: [], size: lo, h: 0, ok: true }; for (let size = hi; ; size = Math.max(lo, size * .94)) { const lines = wrapText(text, box.w, size, weight, measure), h = lines.length * size * lead; if (h <= box.h) return { lines, size, h, ok: true }; if (size <= lo) { const n = Math.max(1, Math.floor(box.h / (size * lead))); return { lines: lines.slice(0, n).map((l, i) => i === n - 1 ? l.replace(/.?$/, '…') : l), size, h: n * size * lead, ok: false }; } }
}
const contain = (box, ratio) => { const w = Math.min(box.w, box.h * ratio), h = w / ratio; return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }; };
// A window on the picture with the shape of its panel, around the subject. It never goes past the picture's edge.
function windowOn(subject, ratio, w, h, { zoom = 1, x = 0, y = 0, most = 5, air = 1.35 } = {}) {
  const A = ratio * h / w, s = subject; let cw = Math.max(s.w * air, s.h * air * A, 1 / most) / zoom, ch = cw / A; if (cw > 1) { cw = 1; ch = cw / A; } if (ch > 1) { ch = 1; cw = ch * A; }
  return { x: clamp(s.x + s.w / 2 - cw / 2 + x * (1 - cw), 0, 1 - cw), y: clamp(s.y + s.h / 2 - ch / 2 + y * (1 - ch), 0, 1 - ch), w: cw, h: ch };
}
const holds = (crop, s) => crop.x <= s.x + .002 && crop.y <= s.y + .002 && crop.x + crop.w >= s.x + s.w - .002 && crop.y + crop.h >= s.y + s.h - .002;
const FULL = { x: 0, y: 0, w: 1, h: 1 };
export function arrange(kind, o) {
  const { W, H, w, h, title = '', caption = '', steps = [], measure, tune = {} } = o, u = Math.min(W, H), pad = Math.round(u * .055), gap = Math.round(u * .035), issues = [], panels = [], text = [], leaders = [], ratio = w / h, safe = { x: pad, y: pad, w: W - 2 * pad, h: H - 2 * pad };
  const given = o.subject && o.subject.w > 0 && o.subject.h > 0, subject = given ? { x: clamp(o.subject.x, 0, 1), y: clamp(o.subject.y, 0, 1), w: clamp(o.subject.w, .01, 1 - clamp(o.subject.x, 0, .99)), h: clamp(o.subject.h, .01, 1 - clamp(o.subject.y, 0, .99)) } : { x: .25, y: .25, w: .5, h: .5 };
  const write = (role, words, box, opt) => { const f = fitText(words, box, { measure, ...opt }); if (!f.ok) issues.push({ what: role, text: `The ${role} is too long for this shape` }); if (f.lines.length) text.push({ role, x: box.x, y: opt.bottom ? box.y + box.h - f.h : opt.middle ? box.y + (box.h - f.h) / 2 : box.y, w: box.w, h: f.h, size: f.size, weight: opt.weight || 600, lead: opt.lead || 1.25, align: opt.align || 'left', lines: f.lines }); return f; };
  const panel = (role, box, crop) => { const p = { role, ...box, crop, k: box.w / (crop.w * w) }; panels.push(p); return p; };
  const whole = (box, role = 'context') => panel(role, contain(box, ratio), FULL), detail = (box, opt = {}) => { const crop = windowOn(subject, box.w / box.h, w, h, { zoom: tune.zoom || 1, x: tune.x || 0, y: tune.y || 0, ...opt }); if (given && !holds(crop, subject)) issues.push({ what: 'subject', text: 'Part of the subject is outside the picture' }); return panel('detail', box, crop); };
  if (kind === 'vertical') {
    // The page for orientation, a divider that can be dragged, then the part to look at with its words underneath. The words take
    // only the height they need. With nothing in particular to look at, the page is shown once, as large as it fits.
    const T = { hi: u * .068, lo: u * .038, weight: 680, lead: 1.16 }, B = { hi: u * .052, lo: u * .032, weight: 560, lead: 1.3 }, most = clamp(H * .26, u * .22, u * .5), t = fitText(title, { w: safe.w, h: caption.trim() ? most * .5 : most }, { ...T, measure }), c = fitText(caption, { w: safe.w, h: most - t.h }, { ...B, measure }), between = t.h && c.h ? gap * .4 : 0, words = t.h + between + c.h, room = safe.h - (words ? words + gap : 0);
    let y; if (given) { const strip = Math.min(safe.w / ratio, room * clamp(tune.divide ?? .34, .15, .7)), ctx = whole({ x: safe.x, y: safe.y, w: safe.w, h: strip }); ctx.window = subject; detail({ x: safe.x, y: safe.y + strip + gap, w: safe.w, h: room - strip - gap }); y = safe.y + safe.h - words; }
    else { const tall = Math.min(room, safe.w / ratio), top = safe.y + (safe.h - tall - (words ? words + gap : 0)) / 2; whole({ x: safe.x, y: top, w: safe.w, h: tall }); y = top + tall + gap; }
    if (title.trim()) write('title', title, { x: safe.x, y, w: safe.w, h: t.h + 1 }, T); if (caption.trim()) write('caption', caption, { x: safe.x, y: y + t.h + between, w: safe.w, h: c.h + 1 }, B);
    if (!t.ok) issues.push({ what: 'title', text: 'The title is too long for this shape' }); if (!c.ok) issues.push({ what: 'caption', text: 'The caption is too long for this shape' });
  } else if (kind === 'social') {
    const head = title.trim() ? u * .2 : 0, foot = caption.trim() ? u * .15 : 0; if (head) write('title', title, { x: safe.x, y: safe.y, w: safe.w, h: head }, { hi: u * .075, lo: u * .042, weight: 700, lead: 1.12, align: 'center', middle: true });
    detail({ x: safe.x, y: safe.y + (head && head + gap), w: safe.w, h: safe.h - (head && head + gap) - (foot && foot + gap) }, { air: 1.7, most: 3.2 }); if (foot) write('caption', caption, { x: safe.x, y: safe.y + safe.h - foot, w: safe.w, h: foot }, { hi: u * .045, lo: u * .032, weight: 540, align: 'center', middle: true });
  } else if (kind === 'presentation') {
    const side = W / H > 1.15, col = side ? { x: safe.x, y: safe.y, w: safe.w * .34, h: safe.h } : { x: safe.x, y: safe.y, w: safe.w, h: safe.h * .28 }, box = side ? { x: safe.x + col.w + gap * 1.6, y: safe.y, w: safe.w - col.w - gap * 1.6, h: safe.h } : { x: safe.x, y: safe.y + col.h + gap, w: safe.w, h: safe.h - col.h - gap };
    const top = fitText(title, { w: col.w, h: col.h * .62 }, { hi: u * .085, lo: u * .045, weight: 700, lead: 1.1, measure }), low = fitText(caption, { w: col.w, h: col.h * .34 }, { hi: u * .042, lo: u * .03, weight: 480, lead: 1.4, measure }), y = side ? col.y + (col.h - top.h - (low.h && low.h + gap)) / 2 : col.y;
    if (title.trim()) write('title', title, { x: col.x, y, w: col.w, h: col.h * .62 }, { hi: u * .085, lo: u * .045, weight: 700, lead: 1.1 }); if (caption.trim()) write('caption', caption, { x: col.x, y: y + top.h + (top.h && gap), w: col.w, h: col.h * .34 }, { hi: u * .042, lo: u * .03, weight: 480, lead: 1.4 }); detail(box, { air: 1.9, most: 2.6 });
  } else if (kind === 'documentation') {
    const notes = steps.length ? steps : caption.trim() ? [{ n: 1, text: caption, x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 }] : [], side = W / H > 1.1 && notes.length, head = title.trim() ? u * .1 : 0; if (head) write('title', title, { x: safe.x, y: safe.y, w: safe.w, h: head }, { hi: u * .05, lo: u * .034, weight: 660, lead: 1.15 });
    const y = safe.y + (head && head + gap * .6), room = safe.h - (y - safe.y), col = side ? safe.w * .27 : safe.w, foot = side ? 0 : notes.length ? Math.min(room * .42, notes.length * u * .085 + gap) : 0, p = whole({ x: safe.x, y, w: safe.w - (side ? col + gap * 1.4 : 0), h: room - foot });
    // Notes are listed in the order their targets appear, so leaders never cross more than they must, and each gets an equal share of the height.
    const list = [...notes].sort((a, b) => a.n - b.n), area = side ? { x: safe.x + safe.w - col, y: p.y, w: col, h: p.h } : { x: safe.x, y: p.y + p.h + gap, w: col, h: safe.y + safe.h - p.y - p.h - gap }, each = area.h / Math.max(1, list.length), dot = u * .021;
    list.forEach((s, i) => { const box = { x: area.x + dot * 2.9, y: area.y + i * each, w: area.w - dot * 2.9, h: each - gap * .3 }; write('note ' + s.n, s.text, box, { hi: u * .034, lo: u * .024, weight: 520, lead: 1.32 }); leaders.push({ n: s.n, r: dot, from: [area.x + dot, box.y + u * .021], to: [p.x + clamp(s.x, 0, 1) * p.w, p.y + clamp(s.y, 0, 1) * p.h], line: side }); });
  } else {
    // Desktop: everything stays in view. With words and a wide output they sit beside the capture, otherwise below it.
    const said = [title, caption].some(t => t.trim()), side = said && W / H > 1.45 && ratio < 1.9, col = side ? safe.w * .25 : 0, foot = said && !side ? u * .17 : 0, p = whole({ x: safe.x, y: safe.y, w: safe.w - (col && col + gap * 1.4), h: safe.h - (foot && foot + gap) });
    if (side) { const x = safe.x + safe.w - col, mid = given ? p.y + (subject.y + subject.h / 2) * p.h : H / 2, t = fitText(title, { w: col, h: safe.h * .4 }, { hi: u * .055, lo: u * .034, weight: 680, lead: 1.15, measure }), c = fitText(caption, { w: col, h: safe.h * .5 }, { hi: u * .038, lo: u * .026, weight: 520, lead: 1.4, measure }), tall = t.h + (t.h && c.h && gap * .6) + c.h, y = clamp(mid - tall / 2, safe.y, safe.y + safe.h - tall);
      write('title', title, { x, y, w: col, h: safe.h * .4 }, { hi: u * .055, lo: u * .034, weight: 680, lead: 1.15 }); write('caption', caption, { x, y: y + t.h + (t.h && gap * .6), w: col, h: safe.h * .5 }, { hi: u * .038, lo: u * .026, weight: 520, lead: 1.4 }); if (given) leaders.push({ n: null, r: 0, from: [x - gap * .5, y + tall / 2], to: [p.x + Math.min(1, subject.x + subject.w) * p.w, p.y + (subject.y + subject.h / 2) * p.h], line: true });
    } else if (said) { const y = safe.y + safe.h - foot; const f = title.trim() ? write('title', title, { x: safe.x, y, w: safe.w, h: caption.trim() ? foot * .5 : foot }, { hi: u * .055, lo: u * .034, weight: 680, lead: 1.15, align: 'center' }) : { h: 0 }; write('caption', caption, { x: safe.x, y: y + f.h, w: safe.w, h: foot - f.h }, { hi: u * .042, lo: u * .028, weight: 540, align: 'center', middle: !f.h }); }
  }
  // The camera takes the free corner nearest to where it was. If every corner is taken it says so.
  let camera = null; if (o.camera) {
    const d = clamp(o.camera.size || .2, .08, .4) * u, main = panels.at(-1), s = subject, busy = [...text.map(t => ({ x: t.x, y: t.y, w: t.w, h: t.h })), ...panels.map(p => ({ x: p.x + (s.x - p.crop.x) / p.crop.w * p.w, y: p.y + (s.y - p.crop.y) / p.crop.h * p.h, w: s.w / p.crop.w * p.w, h: s.h / p.crop.h * p.h }))], hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, m = gap * .7, want = [(o.camera.x ?? .9) * W, (o.camera.y ?? .9) * H];
    const spots = [[main.x + m, main.y + m], [main.x + main.w - d - m, main.y + m], [main.x + m, main.y + main.h - d - m], [main.x + main.w - d - m, main.y + main.h - d - m]].map(([x, y]) => ({ x, y, w: d, h: d })).sort((a, b) => Math.hypot(a.x + d / 2 - want[0], a.y + d / 2 - want[1]) - Math.hypot(b.x + d / 2 - want[0], b.y + d / 2 - want[1])); camera = spots.find(c => !busy.some(b => hit(c, b))); if (!camera) { camera = spots[0]; issues.push({ what: 'camera', text: 'The camera covers the subject in this shape' }); }
  }
  for (const p of panels) if (!inside(p, { x: 0, y: 0, w: W, h: H }) || p.w < 40 || p.h < 30) issues.push({ what: 'layout', text: 'There is no room for the capture in this shape' });
  return { kind, W, H, u, pad, gap, panels, text, leaders, camera, issues };
}
