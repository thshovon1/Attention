# Attention 5.0.0

A Chrome extension to capture, record and polish your screen.

## Try the 5.0 test build

Use Chrome 135 or newer. Extract the extension ZIP, go to `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select the directory containing `manifest.json`.

Test in a separate Chrome profile first. Export important captures before upgrading and do not uninstall the existing copy: uninstalling deletes its data. Attention 5 moves the local database `snapreel` from version 4 to 5 when it first opens. Attention 4 cannot open it afterwards, so the way back is a copy of the Chrome profile made before the upgrade together with the 4.0 build.

Open **Projects** to create a workspace, add existing captures and set a shared kit. Backups contain the editable originals and are unencrypted. Restore trusted .attention files only. Restore creates new copies and disables live page refresh links. An unfinished video export can be picked up for 24 hours. It carries on after the last finished part when the recording, edit and sound are unchanged, and otherwise starts from the beginning.

To regenerate the supplied build from this source archive, use Node 22.13 or newer in the project directory. No dependency installation is needed for this path.

```sh
node scripts/offline.mjs
node --experimental-vm-modules tests/package3.mjs
```

Load the resulting `dist/` folder. This build uses native ES modules and verifies the bundled camera worker and MediaPipe runtime from the supplied Attention 2.0.0 package. To rebuild the camera worker from source, use the Vite workflow below.

See [the changelog](extension/public/CHANGELOG.md) for features and camera and export limitations. Keep the export tab open until downloads finish.

## Verification

Use Node 22.13 or newer, Bash, Python 3, FFmpeg and the optional Node package `@napi-rs/canvas` for the full offline regression suite.

```sh
bash tests/offline4.sh
```

These checks exercise rendering and application logic with simulated browser APIs. The browser suites load the built extension into temporary Chromium profiles. Install Playwright with its matching Chromium first:

```sh
node tests/all5.mjs dist
```

`node tests/all4.mjs dist` runs the browser checks that came with 4.0. Five of them are known to end differently, three of those on an untouched 4.0 as well. The top of `tests/all4.mjs` says why. Before distributing this build, check the popup and keyboard shortcuts, upgrade a test Library, capture a dynamic page, record with a real camera and microphone, check synchronized MP4 and WebM playback, and run the Chromium performance suite.

## Develop with Vite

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
  public/             copied as-is: manifest.json, icons.js (made by scripts/icons.mjs), tools.js (injected into pages), boot.js
  *.html              one page each: popup, studio, editor, story, recorder, library, projects, options, help, welcome, offscreen
  background.js       service worker (ES module)
  theme.css           design tokens and shared base styles
  theme.js            appearance runtime: theme + accent, synced across pages
  palette.js          command palette entry (tiny); cmdk.js + cmdk.css hold the UI and load when idle
  ui.js               shared controls, dialogs, toasts, view transitions and slider fills
  kits.js kit-model.js kits.css   shared style and watermark controls
  db.js look.js wallpapers.js engine.js zip.js save.js   shared modules
  project-store.js    versions, branches and each project's own edits
  story-*.js          the story model, its stage, timeline and outputs
  tile-*.js proxy*.js cache-store.js   tall pictures in tiles, preview copies of long recordings
  search-store.js     the Library's text index on disk
  privacy*.js         covers for good and the check before sharing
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
