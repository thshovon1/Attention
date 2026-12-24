// Builds extension/public/icons.svg, one <symbol> per Lucide icon (ISC) named below, and icons.js, which puts the same symbols in a page.
// Use: <script src="/icons.js"></script> at the start of the body, then <svg class="i"><use href="#i-camera"/></svg>
// Add a name, run `npm run icons`, commit the sprite.
import { readFileSync, writeFileSync } from 'fs';
const NAMES = `
app-window archive arrow-left arrow-left-right arrow-right arrow-up-down arrow-up-right audio-lines blend book-open camera captions check
chevron-down chevron-left chevron-right chevron-up circle circle-alert circle-check circle-help circle-pause circle-play clapperboard clock
command copy crop download ellipsis expand external-link eye eye-off file-image file-text film focus folder-open gauge gift git-compare
globe grid-2x2 grip-vertical hand hard-drive highlighter history image image-plus images info keyboard layers layout-grid layout-template
link list list-ordered lock maximize message-square-text mic mic-off minus monitor monitor-smartphone moon mouse-pointer-2
mouse-pointer-click move-up-right music palette panel-bottom panel-right pause pen-line pencil pipette pin pin-off play plus
rectangle-horizontal rectangle-vertical redo-2 refresh-cw rotate-ccw save scan scan-text scissors search settings-2 share-2 shield-check
skip-back skip-forward slash sliders-horizontal smartphone smile-plus sparkles square square-dashed-mouse-pointer square-stack sun sun-moon
tablet tag text-cursor-input timer trash-2 triangle-alert type undo-2 upload user-round video video-off volume-2 volume-x wand-sparkles
x zoom-in zoom-out
bring-to-front clipboard-paste columns-3 copy-plus droplet grid-3x3 lock-open paint-bucket panel-left-close panel-left-open rows-3 send-to-back text-select rewind fast-forward ban circle-user-round columns-2 square-user-round hourglass library-big puzzle text-search
unfold-vertical square-dashed lock-keyhole squircle a-arrow-down a-arrow-up scan-eye arrow-down-up layout-list
git-branch unlink link-2 lightbulb presentation flag ruler shield-alert headphones locate-fixed gallery-horizontal-end square-play file-code file-video notebook-text move replace circle-dot waves bookmark arrow-down-right arrow-down arrow-down-left`.trim().split(/\s+/);
const dir = new URL('../node_modules/lucide-static/icons/', import.meta.url);
const body = NAMES.map(n => {
  const inner = readFileSync(new URL(n + '.svg', dir), 'utf8').replace(/<!--.*?-->/s, '').replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, '').replace(/\s*\n\s*/g, '');
  return `<symbol id="${n}" viewBox="0 0 24 24">${inner}</symbol>`;
}).join('\n');
writeFileSync(new URL('../extension/public/icons.svg', import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide icons, ISC License (scripts/icons.mjs) -->\n${body}\n</svg>\n`);
writeFileSync(new URL('../extension/public/icons.js', import.meta.url), `// Built by scripts/icons.mjs. Puts the icons in the page itself, once. A <use> that points at another file makes Chrome load and lay out
// that whole file again for every icon, which was most of the time it took to open the popup.
{ const s = document.createElement('div'); s.innerHTML = '<svg id="icons" aria-hidden="true" style="display:none">${body.replaceAll('<symbol id="', '<symbol id="i-').replaceAll('\n', '')}</svg>'; document.body.append(s.firstChild); }
`);
console.log(`${NAMES.length} icons`);
