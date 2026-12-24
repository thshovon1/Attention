import { safeLines, needsMask } from './library-privacy.js';
// Text panel: the text that was on the page when it was captured (DESIGN.md contract `text`), one line per entry. Click a line to copy
// it, or drag over the picture to select lines and copy them with Ctrl/⌘ C. Imported pictures can have their text read by on-device AI.
import { h, icon, toast, MOD } from './ui.js';
import { DB } from './db.js';
import { aiState, readText } from './ai.js';
import { S, toImg, buildPanel, drawSoon, head, sec, copyText } from './studio.js';

let picked = new Set(), drag = null, canRead = null;
const lines = () => safeLines(S.cur);
const boxes = () => lines().filter(t => t.w);
const copyLines = list => copyText(list.map(t => t.s).join('\n'), list.length > 1 ? `${list.length} lines` : 'the line');

// Drag over the picture: every line box the rectangle touches is selected.
export const mode = {
  cursor: 'text',
  down(e, p) { drag = { a: p, b: p }; picked = new Set(); drawSoon(); },
  move(e, p) { if (drag) { drag.b = p; pick(); drawSoon(); } },
  up() { if (!drag) return; drag = null; buildPanel(); drawSoon(); },
  overlay(ctx, L, px, acc) {
    const k = L.k, x0 = L.ix - L.cr.x * k, y0 = L.iy - L.cr.y * k;
    for (const t of boxes()) {
      const on = picked.has(t); ctx.fillStyle = on ? acc : 'rgba(120,140,170,.14)'; ctx.globalAlpha = on ? .28 : 1;
      ctx.fillRect(x0 + t.x * k, y0 + t.y * k, t.w * k, t.h * k);
    }
    ctx.globalAlpha = 1;
    if (drag) { ctx.strokeStyle = acc; ctx.lineWidth = px; ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(drag.a.x, drag.a.y, drag.b.x - drag.a.x, drag.b.y - drag.a.y); ctx.setLineDash([]); }
  },
  copy() { if (!picked.size) return false; copyLines(lines().filter(t => picked.has(t))); return true; },
};
function pick() {
  const a = toImg(drag.a), b = toImg(drag.b), x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
  picked = new Set(boxes().filter(t => t.x <= x2 && t.x + t.w >= x1 && t.y <= y2 && t.y + t.h >= y1));
}
async function read() {
  const f = S.cur, busy = toast('Reading the text…', { icon: 'scan-text', ms: 0 });
  const out = await readText(f.src); busy();
  if (!out?.trim()) { toast('No text found in this picture'); return; }
  f.text = out.split('\n').map(s => s.trim()).filter(Boolean).map(s => ({ s, x: 0, y: 0, w: 0, h: 0 })); // no positions: listed, not selectable
  await DB.put(f); buildPanel(); toast(`Read ${f.text.length} lines`, { tone: 'ok' });
}

export function panel() {
  const all = lines();
  if (!all.length) {
    if(needsMask(S.cur)) return [head('Text','No readable text in the visible area.'),sec('',h('p',{class:'hint'},'Text behind a blur, pixelation or crop is excluded.'))];
    if (canRead === null) aiState(true).then(s => { canRead = s === 'available'; buildPanel(); });
    return [head('Text', 'Text in the picture, to copy.'), sec('', h('p', { class: 'hint' }, 'This picture has no text saved with it. Captures of web pages keep the page’s text.'),
      canRead && h('button', { class: 'btn block', onclick: read }, icon('scan-text', 'i sm'), 'Read text'))];
  }
  const sel = all.filter(t => picked.has(t));
  return [head('Text', `${all.length} line${all.length > 1 ? 's' : ''}. Drag over the picture to select lines, ${MOD} C to copy them.`),
    sec('', h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => copyLines(all) }, icon('copy', 'i sm'), 'Copy all text'),
      sel.length > 0 && h('button', { class: 'btn ghost sm', onclick: () => copyLines(sel) }, `Copy ${sel.length} selected`))),
    sec('', h('div', { class: 'lines' }, all.map(t => h('button', { class: 'line', 'aria-pressed': String(picked.has(t)), dataset: { tip: 'Copy' }, onclick: () => copyLines([t]) }, t.s))))];
}

export function highlight(q) {
  const parts = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = lines().filter(l => parts.some(p => l.s.toLowerCase().includes(p)));
  picked = new Set(matches);
  return matches[0];
}
