# Attention design system

Attention should feel like a paid, professionally designed app from the first click: simple, calm, fast and exact.
Reference points: CleanShot X, Screen Studio, Linear, Raycast.

## Look (2.0)

The most balanced hybrid of **obsidian black**, **liquid glass** and **minimal pro**:

- **Neutrals** are a cool graphite (hue `--n` 262) independent of the accent: obsidian surfaces in dark, clean paper in light.
- **Primary actions use ink**: white on obsidian, black on paper (`.btn.primary`). Recording is the one red element (`.btn.rec`).
- **One accent, Glacier** (hue 238), used sparingly: focus, selection, the active tool, the playhead, progress. Never for large fills.
- **Liquid glass** only for floating chrome (`.glass`, `.hud`, menus, dialogs, toasts, the capture card): `--glass`, `--glass-blur`,
  `--glass-line`, `--glass-spec`. Panels and sidebars stay solid. Pictures and video sit on `--stage`; overlays on them use `--media-scrim`.
- **Type**: bundled Inter, set unlayered on `:root body` because Chrome injects its own font sheet into extension pages.
- **App icon**: a black "A" monogram whose crossbar is a Glacier dot, on a paper-white squircle (`npm run app-icon`).
- Every page has one search button (from `initPalette`) that opens the command palette with `Ctrl K` / `⌘ K`.

## Capture style

New screenshots get the saved capture style (`chrome.storage.local.capStyle`, a look settings object, see `capstyle.js`):
rounded corners (12 px) and no padding by default. It is applied to the clipboard copy, the capture card, saved files and the
shot's look in Studio. Change it in Settings > Capture style or with Studio's "Use as my capture style".

## Principles

- **Content first.** The screenshot or video is the hero. Controls sit on quiet surfaces and step back.
- **One primary action per view.** It uses `.btn.primary` (recording uses `.btn.rec`). Everything else is secondary or ghost.
- **Progressive disclosure.** Common settings visible, the rest one click away (menus, "Advanced", the command palette).
- **Every action has a keyboard path** and shows it: `data-keys` on tooltips, `keys` in menus, `<kbd>` hints.
- **Instant feedback.** Respond within 100 ms; show progress for anything slower, with cancel when it can take long.
- **Purposeful motion.** 120–320 ms, `--ease-out` for entrances, `--spring` for direct manipulation. Nothing loops except progress and the recording dot. `prefers-reduced-motion` is honoured globally.
- **Every state is designed:** empty, loading (skeletons), error (say what happened and what to do), success.
- **Copy:** short, sentence case, plain words, no "successfully", no exclamation marks. UK spelling ("colour"). Buttons are verbs.
- **Local and private.** Nothing is uploaded. On-device AI and speech recognition are optional extras that hide themselves when unavailable.

## Tokens (`extension/theme.css`, layer `tokens`)

| Group | Tokens |
|---|---|
| Surfaces | `--bg` window, `--stage` behind pictures/video, `--panel` sidebars/cards, `--raise` controls, `--hi` hover/pressed, `--field` inputs, `--glass` floating chrome |
| Lines | `--line`, `--line-hi` (alpha, so they adapt to any surface), `--edge` top highlight on dark surfaces |
| Text | `--text`, `--soft`, `--mute`, `--faint` (placeholder/disabled only) |
| Accent | `--acc`, `--acc-hi`, `--acc-lo`, `--acc-line`, `--acc-text`, `--on-acc` (hue `--h` and chroma `--c` set by theme.js) |
| Status | `--ok`, `--warn`, `--danger`, `--rec` (+ `-lo`, `-line`, `-text`) |
| Depth | `--sh-1` resting, `--sh-2` floating, `--sh-3` overlays, `--glow` accent focus |
| Shape | `--r-xs` 4, `--r-sm` 6, `--r` 8, `--r-md` 10, `--r-lg` 12, `--r-xl` 16, `--r-full` |
| Motion | `--d-1` .12s, `--d-2` .2s, `--d-3` .32s, `--ease`, `--ease-out`, `--spring` |
| Type | `--font` (bundled Inter, optical sizes), `--mono`. UI text is 13px; headings 14–16px in apps, up to 32px on pages |

Canvas code cannot read CSS variables: use `cssColor('--acc')` from `theme.js`. Never hard-code UI colours in page CSS; picture content (annotation colours, wallpapers) is the exception.

## Components (`theme.css`, layer `components`)

Page stylesheets stay **unlayered**, so they override components without `!important`. Do not restyle components per page; compose them.

- Buttons: `.btn` + `primary | ghost | danger | rec`, `icon` (square, icon only, needs `aria-label` and `data-tip`), `sm | lg`, `block`. Groups: `.group`, `.split` (action + menu arrow).
- Selection: `.seg` (`.seg.block` full width) with `aria-pressed` buttons; `.chip[aria-pressed]`; `.toggle` switch; `input.check`; `select.field` (Chrome's customizable select); `input[type=range]` (accent fill is automatic).
- Fields: `.field` for inputs, selects, textareas.
- Text: `kbd`, `.badge` (`acc`, `rec`), `.eyebrow`, `.muted`, `.tnum`.
- Surfaces: `.card`, `.glass`, `.row` (label left, control right; `<small>` for the hint), `.empty` (`.art` icon, `h3`, `p`, actions), `.skel`, `.spin`, `progress.bar`.
- App shell (Studio, video editor): `.topbar` with `.mark` and `.doc-name`, `.stage` (dotted backdrop), `.hud` floating glass toolbars (`.vr` divider), `.rail` of icon tabs (`aria-selected`), `.inspector` (sticky `header`, `.sec` blocks with an `.eyebrow`).

## Runtime (`extension/ui.js`)

Every page imports `ui.js` (it also applies the theme). It replaces `motion.js` and per-page element helpers.

```js
import { $, $$, h, icon, keys, menu, dialog, toast, transition, ago, clock, MOD } from './ui.js';
h('button', { class: 'btn icon', 'aria-label': 'Undo', dataset: { tip: 'Undo', keys: `${MOD} Z` }, onclick }, icon('undo-2'));
menu(button, [{ label: 'PNG', icon: 'file-image', checked: true, run }, 'sep', { heading: 'More' }], { end: true });
await dialog({ title, text, body, actions: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, danger: true }] });
toast('Copied', { tone: 'ok', action: { label: 'Undo', run } });
transition(() => switchPanel());   // view transition; the rail highlight slides, the inspector cross-fades
```

Tooltips are declarative: `data-tip="Label"` and optional `data-keys="Ctrl Shift S"`. Do not use `title` for controls that have a tooltip.

Icons come from one sprite of Lucide icons: `icon('name')` or `<svg class="i"><use href="#i-name"/></svg>`. To add one, append its Lucide name to `NAMES` in `scripts/icons.mjs` and run `npm run icons`. Content scripts injected into web pages cannot use the sprite; they inline the few paths they need.

On-device AI (`extension/ai.js`): `smartName({ title, url, text })`, `rewriteSteps(steps, { title })`, `readText(blob)`, `aiState()`, `aiOn()`, `aiDownload(onProgress)`. Every call resolves to `null` when unavailable; always keep the plain result.

## Code standards

- Vanilla ES modules, no frameworks. New runtime dependencies only when there is no reasonable alternative, and loaded on demand (`import()`).
- One job per module and per function. Reuse `ui.js`, `db.js`, `save.js`; never copy a helper.
- No dead code, commented-out code, unused CSS, debugging output or TODOs. Comments explain why, not what.
- Match the house style: 2-space indent, single quotes, semicolons, compact but readable lines.
- Heavy work stays off the main thread or is chunked; canvases draw at most once per frame.
- Stay inside `tests/perf-budget.json`. First paint must not wait for anything optional.
- Every feature ships with an end-to-end check in `tests/` that runs in `npm test`.

## Data contracts

Screenshots (`DB`, store `frames`): `{ id, name, src, thumb, w, h, dpr, title, url, created, pinned, settings, annotations, live?, versions? }` plus
- `text: [{ s, x, y, w, h }]`: text on the page at capture time, one entry per line box, in picture pixels. Absent for imported images until read.

Recordings (`REC`, store `recordings`): existing fields plus
- `transcript: [{ t0, t1, text }]`: phrases in seconds of source time, from on-device speech recognition.
- `camera: { layout: 'bubble' | 'side' | 'full', bg: 'none' | 'blur' | 'image' }`.

Names: `pageName(title, url)` in `db.js` gives the default ("Revenue dashboard", never "127.0.0.1 2026-12-14 14.19.36"); `smartName()` may improve it later when on-device AI is on and the name was not edited by hand (`named: true` marks hand-edited names).

Pages: `library.html` is the one place for screenshots and recordings (`#shots`, `#recordings`, `#pinned` filters). `welcome.html` opens on first install.

## How 5.0 keeps its promises

- **One place draws.** `video-compose.js` composes every video frame and `look.js` every screenshot, for the preview, the thumbnail and the finished file, on a page or in a worker. Pictures are drawn with `paint()` from `tile-image.js`, never with `drawImage` directly, so tall ones can come from tiles.
- **Covers come first.** `f.privacy.regions` is painted into the picture before a magnifier, blur or export reads from it. A cover that can't be drawn stops the export.
- **One way out for video.** `renderSet` in `export-set.js` decodes once and gives every output its own copy of the edit. With several outputs each is drawn by its own worker (`compose-pool.js`). Finished ten-second parts are only reused for the same source, edit, size and `RENDERER` (`export-parts.js`). Raise `RENDERER` when drawing changes.
- **Stories refer, they don't copy.** A step's words and marks live once in `story.steps`. Scenes, guide, captions and chapters point to them. Detaching a scene gives it its own step.
- **Projects have versions.** `project-store.js` writes a new revision with its parent. A save on an outdated parent is refused (`StaleHead`) and the person decides, for example to keep both by making a branch. Nothing is overwritten. A capture stays as long as any version uses it.
- **Derived data is expendable.** The search index (`attention-index`), tiles and preview copies (`attention-cache`) live in databases of their own and can be deleted at any time. Finished videos never read a preview copy. Tiles are exact, and a damaged one is made again from the original.
- **Sound is where the player puts it.** Chrome calls the first 80 ms of its MP4 sound a run-in, and its player skips them without moving the rest. Everything that reads recorded sound goes through `soundSources` in `export-audio.js`, which does the same (`runIn`). The microphone's place (`tracks.mic.start`) is read from the finished files in `db.js`, never from the recorders' events. Tab and microphone are recorded without a mixer in between, because a mixer loses or repeats 10 ms whenever the computer is busy and hides it. Chrome's recorder notes lost sound as a gap in the packets' times, its decoder ignores the gap, and `timedSink` puts it back. The preview uses Chrome's player and doesn't, so on a very busy computer it can run a few hundredths of a second ahead of the finished file. Check changes here with `heard5-ui` and `tabsync5`: made-up files don't show these faults.
- **The page stays live.** View transitions animate the panel and its marker only, with `:root{view-transition-name:none}`. Otherwise a press right after switching panels is swallowed.
