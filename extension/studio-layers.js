// Layers panel: the marks from top to bottom. Click selects, drag reorders, the eye hides a mark (hidden marks are not exported) and
// the lock keeps it from being selected or moved on the picture.
import { h, icon } from './ui.js';
import { S, TOOL, markLabel, selectMark, change, head, sec } from './studio.js';

let dragged = null;
function row(a) {
  const flip = (k, e) => { e.stopPropagation(); change(() => { a[k] = !a[k]; if (a[k] && S.sel === a) S.sel = null; }); };
  const el = h('div', { class: 'layer', role: 'option', draggable: true, 'aria-selected': String(S.sel === a), dataset: { id: a.id },
    onclick: () => selectMark(a.hidden ? null : a),
    ondragstart: e => { dragged = a; e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); },
    ondragend: () => { dragged = null; el.classList.remove('dragging'); },
    ondragover: e => { if (!dragged || dragged === a) return; e.preventDefault(); const r = el.getBoundingClientRect(); el.dataset.drop = e.clientY < r.top + r.height / 2 ? 'above' : 'below'; },
    ondragleave: () => { delete el.dataset.drop; },
    ondrop: e => { e.preventDefault(); const above = el.dataset.drop === 'above', moving = dragged; delete el.dataset.drop; if (moving) move(moving, a, above); } },
  icon('grip-vertical', 'i sm grip'), icon(TOOL[a.t]?.icon || 'square', 'i sm'), h('span', { class: 'grow' }, markLabel(a)),
  h('button', { class: 'btn ghost icon sm', 'aria-label': a.hidden ? 'Show' : 'Hide', 'aria-pressed': String(!!a.hidden), dataset: { tip: a.hidden ? 'Show' : 'Hide' }, onclick: e => flip('hidden', e) }, icon(a.hidden ? 'eye-off' : 'eye', 'i sm')),
  h('button', { class: 'btn ghost icon sm', 'aria-label': a.locked ? 'Unlock' : 'Lock', 'aria-pressed': String(!!a.locked), dataset: { tip: a.locked ? 'Unlock' : 'Lock' }, onclick: e => flip('locked', e) }, icon(a.locked ? 'lock' : 'lock-open', 'i sm')));
  return el;
}
// The list shows the top mark first; the picture draws the last mark on top.
function move(a, target, above) {
  change(() => { const list = S.cur.annotations.filter(x => x !== a); list.splice(list.indexOf(target) + (above ? 1 : 0), 0, a); S.cur.annotations = list; });
}
export function panel() {
  const marks = [...S.cur.annotations].reverse();
  return [head('Layers', marks.length ? 'The top of the list is drawn on top. Drag to reorder.' : 'Marks you draw on the picture are listed here.'),
    marks.length > 0 && sec('', h('div', { class: 'layers', role: 'listbox', 'aria-label': 'Marks' }, marks.map(row)))];
}
