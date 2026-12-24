// Colours panel: click the picture to pick a colour (the exact pixel of the original, not the scaled preview) while a loupe shows the
// pixels under the pointer. Picked colours are kept (12) across sessions; the two newest are checked for WCAG contrast.
import { $, h, icon, toast } from './ui.js';
import { LOOK } from './look.js';
import { S, pt, toImg, buildPanel, head, sec, copyText } from './studio.js';

const hex2 = n => n.toString(16).padStart(2, '0'), toHex = ([r, g, b]) => '#' + hex2(r) + hex2(g) + hex2(b);
const fromHex = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
const lin = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
const lum = rgb => { const [r, g, b] = rgb.map(lin); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
function formats(rgb) {
  const [r, g, b] = rgb.map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let hue = 0, sat = 0; if (d) { sat = d / (1 - Math.abs(2 * l - 1)); hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hue = Math.round(hue * 60 + 360) % 360; }
  const [R, G, B] = rgb.map(lin), L_ = Math.cbrt(.4122214708 * R + .5363325363 * G + .0514459929 * B), M_ = Math.cbrt(.2119034982 * R + .6806995451 * G + .1073969566 * B), S_ = Math.cbrt(.0883024619 * R + .2817188376 * G + .6299787005 * B);
  const OL = .2104542553 * L_ + .793617785 * M_ - .0040720468 * S_, OA = 1.9779984951 * L_ - 2.428592205 * M_ + .4505937099 * S_, OB = .0259040371 * L_ + .7827717662 * M_ - .808675766 * S_;
  const C = Math.hypot(OA, OB), H = C < 1e-4 ? 0 : (Math.atan2(OB, OA) * 180 / Math.PI + 360) % 360;
  return { HEX: toHex(rgb), RGB: `rgb(${rgb.join(', ')})`, HSL: `hsl(${hue} ${Math.round(sat * 100)}% ${Math.round(l * 100)}%)`, OKLCH: `oklch(${(OL * 100).toFixed(1)}% ${C.toFixed(3)} ${H.toFixed(0)})` };
}

let swatches = [];
chrome.storage.local.get('swatches').then(o => { swatches = o.swatches || []; if (S.tab === 'colors') buildPanel(); });
const keep = () => { chrome.storage.local.set({ swatches }); buildPanel(); };
function addSwatch(rgb) { const x = toHex(rgb); swatches = [x, ...swatches.filter(s => s !== x)].slice(0, 12); keep(); toast(`Picked ${x}`, { icon: 'pipette' }); }

// The colours under a client point: the original picture's pixels where there are some, otherwise what the stage shows there.
const probe = new OffscreenCanvas(11, 11), pg = probe.getContext('2d', { willReadFrequently: true });
function pixelsAt(e, n = 1) {
  const cv = $('#cv'), img = LOOK.redacted(S.bmp[S.cur.id], S.cur.privacy?.regions), p = toImg(pt(e)), x = Math.floor(p.x), y = Math.floor(p.y), m = n >> 1;
  pg.clearRect(0, 0, 11, 11); pg.imageSmoothingEnabled = false;
  if (x >= 0 && y >= 0 && x < img.width && y < img.height) LOOK.paint(pg, img, x - m, y - m, n, n, 0, 0, n, n);
  else { const r = cv.getBoundingClientRect(), k = cv.width / r.width; pg.drawImage(cv, Math.round((e.clientX - r.left) * k) - m, Math.round((e.clientY - r.top) * k) - m, n, n, 0, 0, n, n); }
  return pg.getImageData(0, 0, n, n).data;
}
const loupe = $('#loupe'), lg = $('canvas', loupe).getContext('2d');
export const mode = {
  cursor: 'crosshair',
  down(e) { const d = pixelsAt(e); addSwatch([d[0], d[1], d[2]]); },
  move(e) {
    if (e.target !== $('#cv')) { loupe.hidden = true; return; }
    const d = pixelsAt(e, 11); loupe.hidden = false;
    pg.putImageData(new ImageData(new Uint8ClampedArray(d), 11, 11), 0, 0); lg.imageSmoothingEnabled = false; lg.clearRect(0, 0, 110, 110); lg.drawImage(probe, 0, 0, 11, 11, 0, 0, 110, 110);
    lg.strokeStyle = '#fff'; lg.lineWidth = 2; lg.strokeRect(50, 50, 10, 10); lg.strokeStyle = '#000'; lg.lineWidth = 1; lg.strokeRect(48.5, 48.5, 13, 13);
    $('b', loupe).textContent = toHex([...d.subarray(240, 243)]);
    const r = $('#stage').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    loupe.style.transform = `translate(${Math.round(x + 140 > r.width ? x - 136 : x + 18)}px, ${Math.round(y + 150 > r.height ? y - 146 : y + 18)}px)`;
  },
  leave() { loupe.hidden = true; },
};
async function pickFromScreen() { try { addSwatch(fromHex((await new EyeDropper().open()).sRGBHex)); } catch { } }

export function panel() {
  const n = [head('Colours', 'Click the picture to pick a colour. The two newest are checked for contrast.')];
  if (window.EyeDropper) n.push(sec('', h('button', { class: 'btn block', onclick: pickFromScreen }, icon('pipette', 'i sm'), 'Pick from anywhere on screen')));
  if (swatches.length >= 2) {
    const r = contrast(fromHex(swatches[0]), fromHex(swatches[1]));
    const row = (label, t) => h('div', { class: 'wcr' }, h('span', { class: 'wc ' + (r >= t ? 'ok' : 'no') }, icon(r >= t ? 'check' : 'x', 'i sm')), label, h('small', {}, `${t} : 1`));
    n.push(sec('Contrast', h('div', { class: 'contrast' },
      h('div', { class: 'cprev', style: `color:${swatches[0]};background:${swatches[1]}` }, h('b', {}, 'Aa'), h('span', {}, 'The quick brown fox')),
      h('div', { class: 'cratio' }, h('b', { id: 'cratio', class: 'tnum' }, r.toFixed(2) + ' : 1'),
        h('button', { class: 'btn ghost icon sm cswap', 'aria-label': 'Swap text and background', dataset: { tip: 'Swap text and background' }, onclick: () => { [swatches[0], swatches[1]] = [swatches[1], swatches[0]]; keep(); } }, icon('arrow-up-down', 'i sm'))),
      row('Text (AA)', 4.5), row('Large text (AA)', 3), row('Text (AAA)', 7), row('Large text (AAA)', 4.5), row('Buttons, icons, borders', 3))));
  }
  n.push(sec(swatches.length ? 'Picked' : '', !swatches.length && h('p', { class: 'hint' }, 'Nothing picked yet.'),
    swatches.map(x => h('div', { class: 'swrow' }, h('i', { style: `background:${x}` }),
      h('div', { class: 'fmts' }, Object.entries(formats(fromHex(x))).map(([k, v]) => h('button', { dataset: { tip: 'Copy' }, onclick: () => copyText(v, v) }, h('small', {}, k), v))),
      h('button', { class: 'btn ghost icon sm', 'aria-label': 'Remove', dataset: { tip: 'Remove' }, onclick: () => { swatches = swatches.filter(s => s !== x); keep(); } }, icon('x', 'i sm')))),
    swatches.length > 1 && h('button', { class: 'btn ghost sm', onclick: () => { swatches = []; keep(); } }, 'Clear all')));
  return n;
}
