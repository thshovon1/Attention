// Renders the app icon (extension/public/icons/*.png) from the SVG below. Needs Playwright: `node scripts/app-icon.mjs`.
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = new URL('../extension/public/icons', import.meta.url).pathname;
// small: thicker brackets and a larger dot so the mark survives 16 and 32 px
const svg = (small) => {
  const sw = small ? 13 : 9, a = small ? 22 : 19, i = small ? 30 : 33, r = small ? 17 : 13;
  const e = 128 - i;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4b3fb0"/><stop offset=".55" stop-color="#2a2370"/><stop offset="1" stop-color="#16123d"/></linearGradient>
<radialGradient id="d" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#ff8a95"/><stop offset=".6" stop-color="#ff3d55"/><stop offset="1" stop-color="#e0213f"/></radialGradient>
<linearGradient id="hl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
<rect x="${small ? 2 : 6}" y="${small ? 2 : 6}" width="${small ? 124 : 116}" height="${small ? 124 : 116}" rx="${small ? 30 : 28}" fill="url(#g)"/>
<rect x="${small ? 2.5 : 6.5}" y="${small ? 2.5 : 6.5}" width="${small ? 123 : 115}" height="${small ? 123 : 115}" rx="${small ? 29.5 : 27.5}" fill="none" stroke="url(#hl)" stroke-width="${small ? 3 : 2}"/>
<g fill="none" stroke="#fff" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
<path d="M${i} ${i + a}V${i + 6}q0-6 6-6H${i + a}"/><path d="M${e - a} ${i}H${e - 6}q6 0 6 6V${i + a}"/>
<path d="M${e} ${e - a}V${e - 6}q0 6-6 6H${e - a}"/><path d="M${i + a} ${e}H${i + 6}q-6 0-6-6V${e - a}"/></g>
${small ? '' : '<circle cx="64" cy="64" r="24" fill="#ff3d55" opacity=".22"/>'}
<circle cx="64" cy="64" r="${r}" fill="url(#d)"/></svg>`;
};
const b = await chromium.launch(); const p = await b.newPage();
for (const s of [16, 32, 48, 128]) {
  await p.setViewportSize({ width: s, height: s });
  await p.setContent(`<style>html,body{margin:0;background:transparent}svg{width:${s}px;height:${s}px;display:block}</style>${svg(s <= 32)}`);
  await p.screenshot({ path: `${out}/${s}.png`, omitBackground: true });
}
await b.close();
