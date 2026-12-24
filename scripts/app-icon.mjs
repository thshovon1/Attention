// Renders the app icon (extension/public/icons/{16,32,48,128}.png and mark.svg): `npm run app-icon`.
// The mark is a monogram: a precise black "A" on a paper-white squircle, its crossbar replaced by a glacier focus dot.
// Small sizes use heavier strokes and a nearly full-bleed tile so they stay legible on light and dark toolbars.
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'fs';

const INK = '#121417', DOT = '#2f8fd8';

// Continuous-corner squircle (superellipse, n = 5) traced as a polygon.
const squircle = (x, s, n = 5, steps = 256) => {
  const h = s / 2, c = x + h, f = (v) => Math.sign(v) * Math.abs(v) ** (2 / n);
  let d = '';
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    d += `${i ? 'L' : 'M'}${(c + h * f(Math.cos(t))).toFixed(3)} ${(c + h * f(Math.sin(t))).toFixed(3)}`;
  }
  return d + 'Z';
};

// Drawn in a 128 unit space. big: store convention (96 px of art centred in 128, soft shadow).
const draw = (big, store = big) => {
  const [x, w] = store ? [16, 96] : [4, 120], p = squircle(x, w), k = store ? 1 : 120 / 96;
  // big: fine strokes scaled to the tile; small: heavier strokes for 16 and 32 px
  const sw = big ? 9 * k : 15, top = big ? 64 - 26 * k : 26, bot = big ? 64 + 26 * k : 104, half = big ? 25 * k : 34;
  const cy = big ? 64 + 10 * k : 80, r = big ? 7.5 * k : 11.5;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#eceef2"/></linearGradient>
<clipPath id="c"><path d="${p}"/></clipPath>
${store ? '<filter id="s" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dy="2" stdDeviation="2.5" flood-opacity=".28"/></filter>' : ''}
</defs>
<path d="${p}" fill="url(#g)"${store ? ' filter="url(#s)"' : ''}/>
<path d="${p}" fill="none" stroke="#0f1115" stroke-opacity="${big ? .14 : .22}" stroke-width="${big ? 2 : 5}" clip-path="url(#c)"/>
<path d="M${64 - half} ${bot}L64 ${top}L${64 + half} ${bot}" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="64" cy="${cy}" r="${r}" fill="${DOT}"/>
</svg>`;
};

const out = new URL('../extension/public/icons/', import.meta.url);
for (const size of [16, 32, 48, 128]) {
  const png = new Resvg(draw(size >= 48, size === 128), { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(new URL(`${size}.png`, out), png);
}
writeFileSync(new URL('mark.svg', out), draw(true));
console.log('icons written');
