# Attention

A Chrome extension to capture, record and polish your screen.

## Develop

```bash
npm install
```

```bash
npm run build
```

Then open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick the `dist/` folder.
To rebuild on every save, run `npm run dev` and press the reload arrow on the extension card after each change.

| Command | What it does |
|---|---|
| `npm run build` | Production build into `dist/` |
| `npm run dev` | Unminified build with source maps, rebuilt on save |
| `npm test` | Build, then every end-to-end check (screenshots, UI, video, workflow, privacy, clipboard, command palette) |
| `npm run perf` | Build, then page and palette benchmarks checked against `tests/perf-budget.json` |
| `npm run bench` | Build, then engine benchmarks: a 1080p screen recording through the real recorder, MP4/WebM/GIF export speed, Studio on very tall captures (about 3 minutes) |
| `npm run zip` | Build and pack `attention.zip` for the Chrome Web Store |

Tests need Python 3 with Pillow and Playwright's Chromium. Set `PLAYWRIGHT_PATH` if Playwright isn't installed where `tests/pw.mjs` looks.

## Layout

```
extension/            source (Vite root)
  public/             copied as-is: manifest.json, icons, tools.js (injected into pages), boot.js
  *.html              one page each: popup, studio, editor, recorder, recordings, options, help, offscreen
  background.js       service worker (ES module)
  theme.css           design tokens and shared base styles
  theme.js            appearance runtime: theme + accent, synced across pages
  palette.js          command palette entry (tiny); cmdk.js + cmdk.css hold the UI and load when idle
  shell.css           shared look for Studio and the video editor (header, rail, panel, sliders, view transitions)
  motion.js           transition() for view transitions; keeps slider fills current
  db.js look.js wallpapers.js engine.js zip.js save.js   shared modules
tests/                Playwright end-to-end tests, benchmarks, test pages
```

## Design tokens

All colour comes from `extension/theme.css`. Each token is defined once with `light-dark()`, and `--h` is the accent hue the neutrals are tinted with. Use the semantic names in new CSS:

- **Surfaces:** `--bg`, `--panel`, `--raise`, `--hi`
- **Lines:** `--line`, `--line-hi`
- **Text:** `--text`, `--soft`, `--mute`
- **Headers:** `--chrome`, `--on-chrome`
- **Accent:** `--acc`, `--acc-lo`, `--acc-text`
- **Status:** `--ok`, `--warn`, `--danger`, plus their `-lo`, `-line` and `-text` variants

For translucency, use relative colour syntax, for example `oklch(from var(--acc) l c h / .2)`. Canvas code can't read CSS variables; use `cssColor('--acc')` from `theme.js`.

`<html data-theme="light|dark">` forces a theme, and no attribute means follow the system. `boot.js` applies the saved choice before first paint.

## Command palette

Pages register their own commands:

```js
import { initPalette, MOD } from './palette.js';
initPalette({
  trigger: '#name',               // optional: put a Search button after this element
  actions: () => [                 // called each time the palette opens
    { id: 'tool-arrow', title: 'Arrow tool', group: 'Annotate', icon: 'tool', keys: 'A', kw: 'draw', run: () => setTool('arrow') },
  ],
});
```

`hidden: true` leaves an action out for now. `keep: true` keeps the palette open after running, which suits commands like theme and accent where you want to compare. Global commands (navigation, appearance, recent captures, recording controls) live in `cmdk.js`.

## Export frame merging

`frameKey(t, sourceFrameTimestamp)` in `editor.js` describes everything an exported frame depends on that changes over time: the source frame, zoom, click ripples, cursor, key badge, marks and texts. While the key stays the same, the exporter makes the previous frame last longer instead of drawing and encoding a new one, refreshing at least once a second (`HOLD_MAX`). If you add anything to `drawFrame` that changes over time, add it to `frameKey` too. `tests/merge.mjs` renders every frame losslessly and fails if two frames with the same key differ.

## Studio viewport

Studio draws through a viewport `V` (`studio.js`): `V.z` is CSS pixels per picture pixel and `(V.x, V.y)` the picture point at the stage's top-left. `LOOK.render(..., { view })` draws only the visible part; `LOOK.size()` gives the picture's size without drawing. Pointer positions go through `pt()`, so new tools work at any zoom without extra code. `tests/viewport.mjs` checks zoom anchoring, exact annotation placement, the minimap and the keys.

## Phase 4 features, where they live

- Element and responsive capture: `pickElement`, `isolateEl`, `capElement`, `capResponsive` in `background.js`; tests in `tests/capture2.mjs` with `tests/pages/element.html` and `responsive.html`.
- Compare: `extension/diff.js` (loaded on demand) and `compareWith` in `studio.js`; `tests/diff.mjs`.
- Chapters, pauses and the interactive page: `chapters`, `findPauses`, `cutSource`, `exportInteractive` in `editor.js`, the page template in `extension/interactive.js` (loaded on demand); `tests/editor2.mjs`.

## Phase 5 features, where they live

- Permission log: `logUse` in `background.js` (recordings report it from `engine.js`), shown in `options.html`; `tests/ledger.mjs`.
- Colours: the `colors` panel, loupe and `contrast()` in `studio.js`; `tests/colors.mjs`.
- Live screenshots: `refreshShot`, `markElement`, `capElementAt` in `background.js`, `updateFromPage` / `compareVersion` in `studio.js`; `tests/live.mjs` with `tests/pages/live.html`.
- Marks that follow content: `trackAt` and `followMark` in `editor.js`, the tracker in `extension/track.js` (loaded on demand); `frameKey` includes the offsets; `tests/track.mjs`.
