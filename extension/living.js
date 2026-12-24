// Living Captures: finds where the things a screenshot points at are in a newer capture of the same page. Nothing here draws or
// saves. Boxes are { x, y, w, h } in the pixels of the picture they belong to; everything is compared in CSS pixels, so a
// different screen density or zoom changes the size of the picture but not the answer.
//
// Evidence, strongest first: the element's own id, its name together with the row it sits in, its name alone, what the things
// around it did, and what it looks like. A guess is never reported as an answer: identical controls that can't be told apart
// are `ambiguous`, and something with no match is `missing`.
export const hashText = s => {
  s = String(s).replace(/\s+/g, ' ').trim().toLowerCase().replace(/\d+/g, '#').slice(0, 120); let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = (Math.imul(b, 33) ^ c) >>> 0; }
  return s && a.toString(36) + '-' + b.toString(36);
};
const cx = b => b.x + b.w / 2, cy = b => b.y + b.h / 2, area = b => Math.max(0, b.w) * Math.max(0, b.h), has = (b, x, y, m = 0) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;
export function overlap(a, b) { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), i = w > 0 && h > 0 ? w * h : 0; return i / (area(a) + area(b) - i || 1); }
const shift = (b, dx, dy) => ({ ...b, x: b.x + dx, y: b.y + dy }), scaled = (b, k) => ({ ...b, x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k });
const near = (a, b, t) => Math.abs(a.x - b.x) <= t && Math.abs(a.y - b.y) <= t && Math.abs(a.x + a.w - b.x - b.w) <= t && Math.abs(a.y + a.h - b.y - b.h) <= t;

// Everything known about one capture, in CSS pixels. Lines of text stand in for elements when a capture was made before
// elements were recorded; the text to their left on the same row tells repeated ones apart.
function itemsOf(f) {
  const k = 1 / (f.dpr || 1), out = (f.anchors || []).filter(a => a.w > 0 && a.h > 0).map(a => ({ ...a, ...scaled(a, k) })), lines = (f.text || []).filter(l => l.w > 0 && l.h > 0 && l.s?.trim()).map(l => ({ r: 'text', n: hashText(l.s), s: l.s, ...scaled({ x: l.x, y: l.y, w: l.w, h: l.h }, k) }));
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  for (let i = 0; i < lines.length; i++) { const l = lines[i]; let first = null; for (let j = i - 1; j >= 0 && l.y - lines[j].y < l.h; j--) if (lines[j].x < l.x && (!first || lines[j].x < first.x)) first = lines[j]; for (let j = i + 1; j < lines.length && lines[j].y - l.y < l.h / 2; j++) if (lines[j].x < l.x && (!first || lines[j].x < first.x)) first = lines[j]; if (first && first.n !== l.n) l.c = first.n; }
  return [...out, ...lines];
}
const NAMES = { id: a => a.k && 'k' + a.k + '|' + a.r, row: a => a.n && a.c && 'c' + a.r + '|' + a.n + '|' + a.c, name: a => a.n && 'n' + a.r + '|' + a.n };
function tables(items) { const m = new Map(); for (const a of items) for (const key of Object.values(NAMES)) { const s = key(a); if (s) { const l = m.get(s); l ? l.push(a) : m.set(s, [a]); } } return m; }

export function matcher(before, after) {
  const A = itemsOf(before), B = itemsOf(after), TA = tables(A), TB = tables(B), known = new Map(), k0 = 1 / (before.dpr || 1), k1 = after.dpr || 1;
  // Where one recorded thing went: { to, by }, or { many } when several look the same, or null when it is gone.
  function pair(a) {
    if (known.has(a)) return known.get(a); let r = null, many = null, twins = null;
    for (const [by, key] of Object.entries(NAMES)) {
      const s = key(a), was = s && TA.get(s), now = s && TB.get(s); if (!s) continue; if (!now) { if (by === 'id') break; continue; } // its id is gone: a namesake is not the same thing
      if (was.length === 1 && now.length === 1) { r = { to: now[0], by, renamed: !!(a.n && now[0].n && a.n !== now[0].n) }; break; }
      many = now; twins = was; if (by === 'row') break; // even the row has twins, so the name alone can't settle it
    }
    if (!r && many) r = { many, twins }; known.set(a, r); return r;
  }
  const sure = A.map(a => [a, pair(a)]).filter(([, p]) => p?.to).map(([a, p]) => ({ at: a, dx: p.to.x - a.x, dy: p.to.y - a.y }));
  // The movement most of the closest known things agree on.
  function drift(b, skip) {
    const list = sure.filter(s => s.at !== skip && area(s.at) < 4e5).map(s => ({ ...s, d: Math.hypot(Math.max(s.at.x - b.x - b.w, b.x - s.at.x - s.at.w, 0), Math.max(s.at.y - b.y - b.h, b.y - s.at.y - s.at.h, 0)) })).filter(s => s.d < 420).sort((p, q) => p.d - q.d).slice(0, 8); let best = null;
    for (const s of list) { const same = list.filter(o => Math.abs(o.dx - s.dx) < 3 && Math.abs(o.dy - s.dy) < 3); if (!best || same.length > best.n) best = { n: same.length, dx: s.dx, dy: s.dy }; }
    return best && best.n >= 2 && best.n >= list.length * .6 ? { ...best, of: list.length } : null;
  }
  // The recorded thing a box or a point is about.
  function subject(b, point) {
    let best = null;
    for (const a of A) {
      const inside = point ? has(a, cx(b), cy(b), 10) : has(a, cx(b), cy(b)) || has(b, cx(a), cy(a)); if (!inside) continue; const big = area(a) / Math.max(1, area(b)); if (!point && (big > 8 || big < 1 / 12) || point && area(a) > 6e4) continue;
      const score = (point ? 1 / (1 + area(a) / 4e3) : overlap(a, b) * 2) + (a.k ? .35 : 0) + (a.r !== 'text' ? .15 : 0) + (a.n ? .1 : 0); if (!best || score > best.score) best = { a, score };
    }
    return best?.a || null;
  }
  // Keeps the distances to the edges of what it is about: a box around a button grows with the button, a point stays by its nearer sides.
  function follow(b, from, to, point) {
    if (!point && overlap(b, from) > .12) { const x = to.x + b.x - from.x, y = to.y + b.y - from.y, r = to.x + to.w + (b.x + b.w - from.x - from.w), e = to.y + to.h + (b.y + b.h - from.y - from.h); if (r - x > 4 && e - y > 4) return { x, y, w: r - x, h: e - y }; }
    const dx = cx(b) - from.x < from.w / 2 ? to.x - from.x : to.x + to.w - from.x - from.w, dy = cy(b) - from.y < from.h / 2 ? to.y - from.y : to.y + to.h - from.y - from.h; return shift(b, dx, dy);
  }
  // look(from, to): how alike two places are, 0 to 1, or null when there is nothing distinctive to compare. find(from): places that look the same.
  return async function match(target, { look = async () => null, find = async () => [] } = {}) {
    const b = scaled(target.box, k0), point = !!target.point, own = subject(b, point), p = own && pair(own), d = drift(b, own), out = o => ({ ...scaled(o, k1) }), page = { x: 0, y: 0, w: after.w / k1, h: after.h / k1 }, fits = o => overlap(o, page) > 0 && has(page, cx(o), cy(o));
    const done = (place, by, more) => ({ state: near(place, b, 1.5) ? 'unchanged' : 'moved', to: out(place), by, ...more }), stay = out(b), ask = (list, why, by = 'none') => ({ state: 'ambiguous', to: stay, options: list.filter(fits).slice(0, 6).map(out), why, by });
    if (target.kind === 'crop' && area(b) > before.w * before.h * k0 * k0 * .3) return { state: 'unchanged', to: stay, by: 'none', why: 'Check that it still frames the right part of the page.' }; // it frames the page, not one thing on it
    if (p?.to) {
      const place = follow(b, own, p.to, point);
      if (p.by === 'name' && own.r === 'text') { const v = await look(target.box, out(place)); if (v != null && v < .45) return ask([place], 'The same words are there, but it looks different.', 'name'); }
      return fits(place) ? done(place, p.by, { renamed: p.renamed }) : ask([], 'It is outside the new picture.');
    }
    if (p?.many) {
      // Namesakes only count as followed when all of them moved together with what is around them, none came or went, and it looks the same.
      const at = p.many.map(m => follow(b, own, m, point)), hit = d && d.n >= 3 && p.many.length === p.twins.length && p.twins.every(t => p.many.some(m => near(shift(t, d.dx, d.dy), m, 4))) ? at.filter(o => near(shift(b, d.dx, d.dy), o, 4)) : [];
      if (hit.length === 1) { const v = await look(target.box, out(hit[0])); if (v == null || v >= .8) return done(hit[0], 'around'); }
      return ask(at, `${p.many.length} things on the page have this name.`, 'name');
    }
    if (own && (own.k || own.n)) { // it had a name, and nothing has it now
      const dx = d?.dx || 0, dy = d?.dy || 0, other = B.find(o => o.r === own.r && overlap(o, shift(own, dx, dy)) > .5); if (other) return ask([follow(b, own, other, point)], 'Something else is in its place.', 'around');
      return { state: 'missing', to: stay, options: [], why: 'It isn’t on the page any more.', by: own.k ? 'id' : 'name' };
    }
    if (d) { const place = shift(b, d.dx, d.dy), v = fits(place) ? await look(target.box, out(place)) : 0; if (v == null || v >= .8) return done(place, 'around'); if (v >= .5) return ask([place], 'It looks different now.', 'around'); }
    const same = await look(target.box, stay); if (same != null && same > .97 && !d) return done(b, 'picture');
    const seen = await find(target.box); if (seen.length === 1) return done(scaled(seen[0], 1 / k1), 'picture'); if (seen.length) return { state: 'ambiguous', to: stay, options: seen.slice(0, 6), why: `${seen.length} places look like this.`, by: 'picture' };
    return same == null ? { state: 'ambiguous', to: stay, options: [], why: 'There is nothing distinctive here to follow.', by: 'none' } : { state: 'missing', to: stay, options: [], why: 'Nothing on the page looks like this.', by: 'picture' };
  };
}

// Words that were covered and are now somewhere the proposed covers don't reach. Returned as boxes in the new picture.
export function uncovered(before, after, covers, places) {
  const B = before.dpr || 1, G = after.dpr || 1, inside = (l, r) => { const o = { w: Math.min(l.x + l.w, r.x + r.w) - Math.max(l.x, r.x), h: Math.min(l.y + l.h, r.y + r.h) - Math.max(l.y, r.y) }; return o.w > l.w * .3 && o.h > l.h * .3; }, secret = new Set();
  for (const l of before.text || []) if (l.w > 0 && l.s?.trim().length > 2 && covers.some(c => inside(l, c))) secret.add(l.s.replace(/\s+/g, ' ').trim().toLowerCase());
  if (!secret.size) return []; const pad = 4 * G; void B;
  return (after.text || []).filter(l => l.w > 0 && secret.has(l.s?.replace(/\s+/g, ' ').trim().toLowerCase()) && !places.some(p => p.x <= l.x + 1 && p.y <= l.y + 1 && p.x + p.w >= l.x + l.w - 1 && p.y + p.h >= l.y + l.h - 1)).map(l => ({ x: l.x - pad, y: l.y - pad, w: l.w + 2 * pad, h: l.h + 2 * pad }));
}

/* ---------- what a screenshot points at ---------- */
const COVERS = ['blur', 'pixelate', 'redact', 'mask'], BOXES = ['rect', 'ellipse', 'spot', 'hl', ...COVERS], WORDS = { rect: 'Box', ellipse: 'Ellipse', arrow: 'Arrow', line: 'Line', pen: 'Drawing', text: 'Text', callout: 'Callout', step: 'Step', emoji: 'Emoji', spot: 'Spotlight', hl: 'Highlight', blur: 'Blur', pixelate: 'Pixelate', redact: 'Cover', mask: 'Mask', mag: 'Magnifier' };
const boxOf = (...p) => { const xs = p.filter((_, i) => i % 2 === 0), ys = p.filter((_, i) => i % 2), x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; }, dot = (x, y, r) => ({ x: x - r, y: y - r, w: 2 * r, h: 2 * r });
function geometry(a, u) {
  if (a.t === 'callout' && a.tx != null) return { box: dot(a.tx, a.ty, 8 * u), point: true };
  if (a.t === 'mag') { const r = Math.max(12 * u, Math.hypot(a.x2 - a.x1, a.y2 - a.y1) / 2 || 0); return { box: dot(a.x1, a.y1, r), point: true }; } // what is under the lens
  if (a.t === 'arrow') return { box: dot(a.x2, a.y2, 8 * u), point: true };
  if (a.pts?.length) return { box: boxOf(...a.pts.flat()) };
  if (a.x2 == null || ['step', 'text', 'emoji'].includes(a.t)) return { box: dot(a.x1, a.y1, 10 * u), point: true };
  return { box: boxOf(a.x1, a.y1, a.x2, a.y2) };
}
// f: the screenshot with its marks. cards: { sceneCardId: { layers, subject, name } } for story scenes that show this picture.
export function targetsOf(f, cards = {}) {
  const out = [], u = f.dpr || 1, pic = { x: 0, y: 0, w: f.w, h: f.h };
  const layers = (list, owner, where) => { for (const a of list || []) { if (a.presentationTitle) continue; const g = geometry(a, u); if (!Object.values(g.box).every(Number.isFinite)) continue; const c = { x: cx(g.box), y: cy(g.box) }; out.push({ id: owner + ':' + a.id, owner, ref: a.id, kind: COVERS.includes(a.t) ? 'privacy' : 'mark', t: a.t, name: (WORDS[a.t] || 'Mark') + (a.text ? ' “' + a.text.replace(/\s+/g, ' ').slice(0, 40) + '”' : a.t === 'step' && a.n ? ' ' + a.n : ''), where, hidden: !!a.hidden, off: !has(pic, c.x, c.y), ...g }); } };
  layers(f.annotations, 'shot', ''); (f.privacy?.regions || []).forEach((r, i) => out.push({ id: 'region:' + (r.id || i), owner: 'region', ref: i, kind: 'privacy', t: 'region', name: 'Covered area ' + (i + 1), where: '', box: { x: r.x, y: r.y, w: r.w, h: r.h } }));
  const cr = f.settings?.crop; if (cr) out.push({ id: 'crop', owner: 'crop', kind: 'crop', t: 'crop', name: 'Crop', where: '', box: { x: cr.x, y: cr.y, w: cr.w, h: cr.h } });
  const focus = (s, owner, ref, where) => s?.w > 0 && s.h > 0 && out.push({ id: 'focus:' + owner + ':' + ref, owner, ref, kind: 'focus', t: 'focus', name: 'Focus area', where, box: { x: s.x * f.w, y: s.y * f.h, w: s.w * f.w, h: s.h * f.h } });
  focus(f.formats?.shared?.subject, 'formats', 'shared', 'All formats'); for (const [id, row] of Object.entries(f.formats || {})) if (id !== 'shared' && row?.subject) focus(row.subject, 'formats', id, row.name || 'One format');
  for (const [id, c] of Object.entries(cards)) { layers(c.layers, 'card/' + id, c.name); focus(c.subject, 'card/' + id, 'subject', c.name); for (const [view, t] of Object.entries(c.at || {})) if (t?.subject) focus(t.subject, 'card/' + id, 'at/' + view, c.name); }
  const alike = new Map(); for (const t of out) { const key = t.name + '|' + t.where; alike.set(key, [...alike.get(key) || [], t]); } for (const l of alike.values()) if (l.length > 1) l.forEach((t, i) => { t.name += ' ' + (i + 1); });
  return out;
}

/* ---------- putting things in their new places ---------- */
// from: the box measured on the old picture. to: where it goes on the new one. k: how much denser the new picture is.
export function moveMark(a, from, to, k = 1, point = false) {
  const m = structuredClone(a), W = from.w * k, H = from.h * k, sx = point || !(W > 0) ? 1 : to.w / W, sy = point || !(H > 0) ? 1 : to.h / H, stretch = BOXES.includes(a.t) || !!a.pts;
  const dx = point || !stretch ? cx(to) - cx(from) * k : 0, dy = point || !stretch ? cy(to) - cy(from) * k : 0, X = v => stretch && !point ? to.x + (v * k - from.x * k) * sx : v * k + dx, Y = v => stretch && !point ? to.y + (v * k - from.y * k) * sy : v * k + dy;
  for (const n of ['x1', 'x2', 'cx', 'tx']) if (Number.isFinite(a[n])) m[n] = X(a[n]); for (const n of ['y1', 'y2', 'cy', 'ty']) if (Number.isFinite(a[n])) m[n] = Y(a[n]);
  if (a.pts) m.pts = a.pts.map(([x, y, ...r]) => [X(x), Y(y), ...r]); for (const n of Object.keys(m)) if (n[0] === '_') delete m[n]; return m;
}
export const stayPut = (t, k) => scaled(t.box, k);
const clampBox = (b, w, h) => { const x = Math.min(Math.max(0, b.x), Math.max(0, w - 1)), y = Math.min(Math.max(0, b.y), Math.max(0, h - 1)); return { x, y, w: Math.max(1, Math.min(b.w - (x - b.x), w - x)), h: Math.max(1, Math.min(b.h - (y - b.y), h - y)) }; };
// Writes the chosen places into copies of the screenshot's edit and the scene cards. places: target id -> box on the new picture,
// or 'remove'. extra: covers added because covered words turned up elsewhere.
export function place(f, cards, targets, places, next, extra = []) {
  const k = (next.dpr || 1) / (f.dpr || 1), edit = structuredClone({ annotations: f.annotations || [], settings: f.settings, privacy: f.privacy, formats: f.formats }), cs = structuredClone(cards), at = new Map(targets.map(t => [t.id, t]));
  const list = (l, owner) => l?.flatMap(a => { const t = at.get(owner + ':' + a.id), p = t && places.get(t.id); return p === 'remove' ? [] : [t ? moveMark(a, t.box, p || stayPut(t, k), k, t.point) : k === 1 ? a : moveMark(a, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: k, h: k }, k)]; });
  edit.annotations = list(edit.annotations, 'shot'); const get = id => { const t = at.get(id); return t && clampBox(places.get(id) || stayPut(t, k), next.w, next.h); }, frac = b => ({ x: b.x / next.w, y: b.y / next.h, w: b.w / next.w, h: b.h / next.h });
  if (edit.privacy?.regions) edit.privacy.regions = edit.privacy.regions.map((r, i) => ({ ...r, ...get('region:' + (r.id || i)) })); if (extra.length) edit.privacy = { ...edit.privacy, regions: [...edit.privacy?.regions || [], ...extra.map(b => ({ ...clampBox(b, next.w, next.h), id: 'l' + Math.random().toString(36).slice(2, 10), ...edit.privacy?.regions?.[0]?.fill && { fill: edit.privacy.regions[0].fill } }))] };
  if (edit.settings?.crop) edit.settings.crop = { ...edit.settings.crop, ...get('crop') };
  for (const [id, row] of Object.entries(edit.formats || {})) if (row?.subject) row.subject = { ...row.subject, ...frac(get('focus:formats:' + id)) };
  for (const [id, c] of Object.entries(cs)) { const o = 'card/' + id; c.layers = list(c.layers, o); if (c.subject) c.subject = { ...c.subject, ...frac(get(`focus:${o}:subject`)) }; for (const [v, t] of Object.entries(c.at || {})) if (t?.subject) t.subject = { ...t.subject, ...frac(get(`focus:${o}:at/${v}`)) }; }
  return { edit, cards: cs };
}

/* ---------- what it looks like ---------- */
// read(which, box, w, h) returns a w×h grey picture (Float32Array, 0–255) of a box on the 'before' or 'after' picture.
export function eyes(read, before, after) {
  const k = (after.dpr || 1) / (before.dpr || 1), spread = v => { let s = 0, q = 0; for (const x of v) { s += x; q += x * x; } s /= v.length; return Math.sqrt(Math.max(0, q / v.length - s * s)); };
  const pad = b => { const m = 6 * (before.dpr || 1); return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m }; }, alike = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.min(96, Math.abs(a[i] - b[i])); return Math.max(0, 1 - d / a.length / 32); };
  const soft = (v, w, h) => { const t = new Float32Array(v.length), o = new Float32Array(v.length); for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) t[i] = (v[x ? i - 1 : i] + v[i] + v[x < w - 1 ? i + 1 : i]) / 3; for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) o[i] = (t[y ? i - w : i] + t[i] + t[y < h - 1 ? i + w : i]) / 3; return o; };
  const size = (b, of = 1400) => { const s = Math.min(1, Math.sqrt(of / Math.max(1, b.w * b.h))), w = Math.max(6, Math.round(b.w * s)), h = Math.max(6, Math.round(b.h * s)); return [w, h]; };
  return {
    async look(from, to) { const a = pad(from), m = { x: 6 * (after.dpr || 1) }, b = { x: to.x - m.x, y: to.y - m.x, w: to.w + 2 * m.x, h: to.h + 2 * m.x }, [w, h] = size(a), p = await read('before', a, w, h); if (spread(p) < 5) return null; return alike(p, await read('after', b, w, h)); },
    // Every place in the new picture that looks the same, best first, near enough to have come from here. A coarse, softened
    // search proposes places; each is then lined up in thirds of a cell, because fine detail only matches when it is aligned.
    async find(from) {
      const a = pad(from), [fw, fh] = size(a), fine = await read('before', a, fw, fh); if (spread(fine) < 7) return []; const [w, h] = size(a, 420), sx = a.w * k / w, sy = a.h * k / h, reach = 1600 * (after.dpr || 1);
      const y0 = Math.max(0, a.y * k - reach), y1 = Math.min(after.h, (a.y + a.h) * k + reach), W = Math.max(w, Math.round(after.w / sx)), H = Math.max(h, Math.round((y1 - y0) / sy)), gx = after.w / W, gy = (y1 - y0) / H, p = soft(await read('before', a, w, h), w, h), page = soft(await read('after', { x: 0, y: y0, w: after.w, h: y1 - y0 }, W, H), W, H), n = w * h, tried = [], hits = [];
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 40))) tried.push([i % w, i / w | 0, p[i]]); // a few samples rule out nearly every place at once
      for (let y = 0; y <= H - h; y++) for (let x = 0; x <= W - w; x++) { let d = 0; for (const [u, v, q] of tried) d += Math.abs(q - page[(y + v) * W + x + u]); if (d > tried.length * 22) continue; d = 0; for (let j = 0, i = 0; j < h; j++) for (let q = (y + j) * W + x, e = q + w; q < e; q++, i++) d += Math.abs(p[i] - page[q]); if (d < n * 20) hits.push({ x, y, d }); }
      hits.sort((q, r) => q.d - r.d); const near = []; for (const q of hits) if (!near.some(o => Math.abs(o.x - q.x) < Math.max(2, w * .3) && Math.abs(o.y - q.y) < Math.max(2, h * .3))) { near.push(q); if (near.length >= 24) break; }
      const cx = a.w * k / fw, cy = a.h * k / fh, mx = Math.ceil(gx * 1.5 / cx), my = Math.ceil(gy * 1.5 / cy), RW = (fw + 2 * mx) * 3, RH = (fh + 2 * my) * 3, out = [];
      for (const q of near) {
        const at = { x: q.x * gx - mx * cx, y: y0 + q.y * gy - my * cy, w: RW / 3 * cx, h: RH / 3 * cy }, r = soft(await read('after', at, RW, RH), RW, RH); let best = null;
        for (let oy = 0; oy <= 6 * my; oy++) for (let ox = 0; ox <= 6 * mx; ox++) { let d = 0; for (let j = 0, i = 0; j < fh; j++) for (let c = (oy + j * 3 + 1) * RW + ox + 1, e = c + fw * 3; c < e; c += 3, i++) d += Math.min(96, Math.abs(fine[i] - r[c])); const v = 1 - d / fine.length / 32; if (!best || v > best.v) best = { v, x: at.x + ox * cx / 3, y: at.y + oy * cy / 3 }; }
        if (best.v > .8 && !out.some(o => Math.abs(o.x - best.x) < a.w * k * .4 && Math.abs(o.y - best.y) < a.h * k * .4)) out.push(best);
      }
      out.sort((q, r) => r.v - q.v); const m = 6 * (after.dpr || 1); return out.filter(q => q.v > out[0].v - .08).map(q => ({ x: q.x + m, y: q.y + m, w: a.w * k - 2 * m, h: a.h * k - 2 * m }));
    },
  };
}
