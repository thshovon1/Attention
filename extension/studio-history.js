import { needsMask } from './library-privacy.js';
import { h, icon, ago } from './ui.js';
import { LOOK } from './look.js';
import { S, head, sec, restore, review, restoreCapture, markLabel } from './studio.js';

const labels = { pad: 'Padding', radius: 'Corners', crop: 'Crop', shadow: 'Shadow', brand: 'Watermark', bg: 'Background', ratio: 'Aspect ratio',
  size: 'Picture size', border: 'Border', mockup: 'Frame', mockTitle: 'Frame title', shadowKind: 'Shadow style', bdRadius: 'Backdrop corners' };
function describe(at, prev) {
  if (!prev) return 'Opened in Studio';
  const a = at.a, b = prev.a;
  if (a.length !== b.length) {
    const more = a.length > b.length, [from, to] = more ? [a, b] : [b, a], first = from.find(m => !to.some(n => n.id === m.id));
    return Math.abs(a.length - b.length) === 1 && first ? (more ? 'Add ' : 'Remove ') + markLabel(first) : 'Change marks';
  }
  const diff = a.find((m, i) => JSON.stringify(m) !== JSON.stringify(b[i]));
  if (diff) return 'Edit ' + markLabel(diff);
  const changes = Object.keys(at.s).filter(k => JSON.stringify(at.s[k]) !== JSON.stringify(prev.s[k]));
  return changes.length === 1 && labels[changes[0]] || 'Change style';
}
function thumbnail(f, c, i) {
  (window.requestIdleCallback || setTimeout)(() => {
    if (!c.isConnected || f !== S.cur || !S.bmp[f.id] || !S.hist[i]) return;
    const { a, s } = JSON.parse(S.hist[i]);
    LOOK.render({ ...f, settings: s, annotations: a }, c, S.bmp[f.id], S.bgi[f.id], { fit: { w: 136, h: 92 } });
  });
}
export function panel() {
  const f = S.cur, versions = f.versions || [], edits = [];
  let prev;
  S.hist.forEach((raw, i) => {
    const at = JSON.parse(raw), c = h('canvas'), label = describe(at, prev);
    edits.unshift(h('button', { class: 'revision', 'aria-pressed': String(i === S.hi), onclick: () => restore(i) },
      h('span', {}, c), h('div', {}, h('b', {}, label), h('small', {}, i === S.hi ? 'Current' : i > S.hi ? 'Redo to this point' : 'Restore this edit')),
      i === S.hi && icon('check', 'i sm')));
    thumbnail(f, c, i);
    prev = at;
  });
  return [head('History', 'Revisit a capture or return to an edit.'),
    (versions.length > 0 || S.frames.length > 1) && sec('Compare', h('button', { class: 'btn block', onclick: () => review() }, icon('columns-2', 'i sm'), 'Before and after'),
      versions.map((v, i) => {
        const c = h('canvas');
        if (v.thumb && !needsMask(f)) createImageBitmap(v.thumb).then(b => {
          if (c.isConnected) { c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); }
          b.close();
        }).catch(() => {});
        const open = h('button', { class: 'revision', onclick: () => review(f.id + '~v' + i) },
          h('span', {}, c), h('div', {}, h('b', {}, i === 0 ? 'Previous capture' : ago(v.at)), h('small', {}, new Date(v.at).toLocaleString())), icon('chevron-right', 'i sm'));
        return v.edit && !f.project5 ? h('div', { class: 'capture-row' }, open, h('button', { class: 'btn ghost sm', 'aria-label': `Go back to the capture from ${ago(v.at)}`, onclick: () => restoreCapture(i) }, icon('undo-2', 'i sm'), 'Go back to this capture')) : open;
      })),
    sec('Recent edits', h('p', { class: 'hint' }, 'The most recent steps reopen with this screenshot. Restoring a step and editing replaces later changes.'), edits)];
}
