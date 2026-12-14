// Renders the app icon (extension/public/icons/{16,32,48,128}.png) from the SVG below: `npm run app-icon`.
// The mark is a selection dragged corner to corner around a focus point, on an obsidian tile.
// Each size has its own geometry in output pixels: small sizes are redrawn on the pixel grid, not shrunk.
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'fs';

const INK = '#f4f6f9', GLACIER = '#5fb0f0';

// tile: [offset, size]; a/b: top-left/bottom-right bracket corners (stroke centre); l: arm; r: bend radius; w: stroke; d: dot radius
const SIZES = {
  // store convention: 96 px of art centred in 128, with a soft shadow in the padding
  128: { tile: [16, 96], edge: 1, a: 37, b: 91, l: 20, r: 7, w: 7, d: 8, glow: 20, shadow: true },
  48: { tile: [4, 40], edge: 0.75, a: 13.5, b: 34.5, l: 8.5, r: 3, w: 3, d: 3.25, glow: 8 },
  // stroke centres sit so every straight edge lands on a whole pixel
  32: { tile: [2, 28], edge: 0.75, a: 9, b: 23, l: 6, r: 2.5, w: 2, d: 2.5 },
  // 16 px: 1 px square-cornered strokes and a 2x2 dot read sharper than anything antialiased
  16: { tile: [1, 14], edge: 0.6, a: 3.5, b: 12.5, l: 3, r: 0, w: 1, pixelDot: true },
};

// Continuous-corner squircle (superellipse, n = 5) traced as a polygon, so corners ease in like Apple's tiles.
const squircle = (x, s, n = 5, steps = 256) => {
  const h = s / 2, c = x + h, f = (v) => Math.sign(v) * Math.abs(v) ** (2 / n);
  let d = '';
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    d += `${i ? 'L' : 'M'}${(c + h * f(Math.cos(t))).toFixed(3)} ${(c + h * f(Math.sin(t))).toFixed(3)}`;
  }
  return d + 'Z';
};

const svg = (size, g) => {
  const tile = squircle(...g.tile), m = size / 2, { a, b, l, r, w } = g;
  const bend = (sx, sy) => (r ? `a${r} ${r} 0 0 1 ${sx * r} ${sy * r}` : '');
  const brackets = `M${a} ${a + l}V${a + r}${bend(1, -1)}H${a + l}M${b} ${b - l}V${b - r}${bend(-1, 1)}H${b - l}`;
  const dot = g.pixelDot
    ? `<rect x="${m - 1}" y="${m - 1}" width="2" height="2" fill="${GLACIER}"/>`
    : `${g.glow ? `<circle cx="${m}" cy="${m}" r="${g.glow}" fill="url(#glow)"/>` : ''}<circle cx="${m}" cy="${m}" r="${g.d}" fill="${g.glow ? 'url(#lens)' : GLACIER}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<defs>
<filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dy="2" stdDeviation="2.5" flood-opacity=".35"/></filter>
<linearGradient id="body" x2="0" y2="1"><stop stop-color="#303238"/><stop offset="1" stop-color="#0f1013"/></linearGradient>
<linearGradient id="sheen" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".1"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="edge" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".34"/><stop offset=".4" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity=".1"/></linearGradient>
<radialGradient id="lens" cx=".35" cy=".3" r=".8"><stop stop-color="#9dd2fa"/><stop offset=".55" stop-color="${GLACIER}"/><stop offset="1" stop-color="#3d8fd6"/></radialGradient>
<radialGradient id="glow"><stop offset=".3" stop-color="${GLACIER}" stop-opacity=".16"/><stop offset="1" stop-color="${GLACIER}" stop-opacity="0"/></radialGradient>
<clipPath id="clip"><path d="${tile}"/></clipPath>
</defs>
<path d="${tile}" fill="url(#body)"${g.shadow ? ' filter="url(#shadow)"' : ''}/>
<path d="${tile}" fill="url(#sheen)"/>
<!-- clipped to the tile, only the stroke's inner half shows: a hairline that keeps the tile visible on dark toolbars -->
<path d="${tile}" fill="none" stroke="url(#edge)" stroke-width="${g.edge * 2}" clip-path="url(#clip)"/>
<path d="${brackets}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="${r ? 'round' : 'square'}" stroke-linejoin="${r ? 'round' : 'miter'}"${r ? '' : ' shape-rendering="crispEdges"'}/>
${dot}
</svg>`;
};

const out = new URL('../extension/public/icons/', import.meta.url);
for (const [size, g] of Object.entries(SIZES)) {
  writeFileSync(new URL(`${size}.png`, out), new Resvg(svg(+size, g)).render().asPng());
}
