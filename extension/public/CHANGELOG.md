# Attention 5.0.1

- Share in Studio and in the Library now lists possible personal details, such as email addresses and card numbers, before a picture or video leaves. It also says when the text in a file could not be read. One click takes you to where you can cover them.
- A microphone that is still waking up when a recording begins is now placed where it was heard. In 5.0.0 it could be up to about 40 ms out of step. Recordings made with 5.0.0 stay as they are.
- Cancel during Update from the page counts until the review opens. In 5.0.0 a cancel in the last moment was ignored.

Coming from 5.0.0, nothing in the local database changes.

# Attention 5.0.0

## Stories, versions and branches

- Arrange captures as one story in Story Studio. The same scenes become a tutorial video, a vertical demo, an illustrated guide, an interactive walkthrough, promotional screenshots and a thumbnail. Change a step once and every output that uses it follows.
- Each project edits its own copy. Cutting a recording or marking up a screenshot in one project leaves the original and every other project alone.
- Save named versions, branch a project, compare two versions side by side and restore an older one. If two tabs change the same thing, both results are kept and you choose.
- Suggest first cut finds clicks, spoken steps and still moments in a recording, and proposes zooms, notes and cuts you can play before you apply them.

## Screenshots and recordings

- Update from the page captures a linked screenshot again and shows before and after. Marks and covers are placed on the new picture, and anything uncertain has to be settled before the update is used.
- Six collections, Gallery, Eclipse, Glacier, Prism, Atelier and Blueprint, add light, depth, tilt and texture. Five arrangements place one capture and its words for a page, a post, a phone, a document or a cover.
- Three motion styles, Professional, Presentation and Cinematic, with dimming, a magnifier and a choice of less movement in finished files.
- Microphone, tab sound and music are separate tracks with their own level, clean-up and quieter-while-speaking control.
- Quick Edit opens everything it did as editable marks in Studio.

## Sharing

- Cover for good replaces what is under a cover in the finished file. Sound can be silenced the same way.
- Before sharing lists what Attention could read in a story, video or screenshot, what looks personal and what it could not read. It is a help, not a guarantee.

## Speed and safety

- Very tall screenshots are drawn from tiles. Long, large recordings are edited through a small preview copy, and finished files always use the original.
- Exporting several sizes reads the recording once and draws the sizes side by side. A video export that stopped carries on after its last finished part when nothing it uses has changed.
- Project pages, their Studio and their stories read only their own captures. Studio lists a large Library a page at a time.
- Backups now hold branches, versions, stories and the exact pictures a version used. Restores are checked first and can be interrupted safely. Backups from Attention 4 can still be restored.

## Before you upgrade

- The local database moves from version 4 to 5 the first time it opens. Older versions of Attention cannot open it afterwards. Keep a copy of the Chrome profile from before the upgrade if you may want to go back.

# Attention 4.0.0

## Projects and recovery

- Open Projects from the popup or Library. Collect screenshots, recordings and reference images with notes, a shared kit and an aspect ratio. Membership protects the originals and linked artboard assets from automatic cleanup.
- Back up a project as a local .attention archive. Restore checks metadata and media integrity, remaps linked assets and creates separate copies. Archives include originals, hidden content, camera and music tracks. They are unencrypted and should be kept private.
- Video edits start saving on commit, with an additional local recovery attempt when a write fails or the page closes during a save. Studio keeps up to 32 history steps within a size budget.
- Reopen an interrupted export in Library → Export recovery. It restarts from the beginning within 24 hours when the matching recording and soundtrack are available. Keep the export tab open during normal use.

## Capture, Library and Studio

- Build tall native screenshots in strips where supported, including thumbnails and default rounded copies. Custom styles may still need a full render.
- The Library limits visible cards, indexes search text in a worker, excludes known cropped or blurred lines, and locates matches in Quick Look. Some OCR results have no coordinates.
- Smart composition samples colours from the visible crop. Add a title, group layers, pan an artboard and export six linked image variants with independent framing.
- A share preview shows the actual files. Library video sharing uses the original screen track. Use the editor to share a finished composition.

## Video and appearance

- Preview multi-format framing, adjust focus paths and camera poses, inspect overlap warnings, review pauses, adjust peak levels and lower music under speech. Highlighted caption words use estimated timing where needed.
- Export checks examine the result before download. Indexed video seeks have a sequential fallback.
- The popup includes compact mode, recent actions and an on-demand audio meter. Porcelain, Obsidian and Midnight share the same accent controls. Narrow editor windows retain save status and put secondary actions in More.

# Attention 3.0.0

## Capture and Library

- Use the redesigned capture tiles to start a screenshot. Open Quick Edit on the capture card to crop or mark up a copy while keeping the original.
- Full-page capture waits for dynamic content with a time limit. Large PNG exports use tiles to keep the original dimensions within the export limits.
- Recent captures and Library lists read an index of lightweight summaries. Search includes screenshot text and recording transcripts when available.
- Organize captures in folders, press Q for Quick Look, check for duplicates and download a selection as a ZIP.

## Studio and visual styles

- Try seven new looks, save your own brand kits and reuse them across screenshots and videos.
- Browse session history, compare versions with a draggable divider, align annotations with spacing guides and arrange screenshots on an artboard.
- Studio and the timeline limit cached images to control memory use. Focus controls and reduced-motion preferences keep the workspace calm.

## Recording and video

- Check recording health during a session. Local checkpoints support recovery after interruptions.
- Enable editable camera in Bubble mode before recording to save a separate camera track. Adjust it in the editor and use Export for the finished composite. The source download shows the screen alone. Existing recordings with camera pixels already merged into the screen cannot be separated.
- Refine focus keyframes and motion, check vertical framing and compare with the source. Queue exports while editing, follow progress or cancel jobs. Leave the export tab open until downloads finish.

## Updating

- The extension keeps its existing permissions and identity. Opening 3.0 upgrades the local Library database to version 4. Back up important captures first and test in a separate Chrome profile. Do not uninstall a working copy to upgrade it.

# Attention 2.0.0

## A new look
- **New icon and interface.** A monogram icon, and one calm design across every page: obsidian dark and clean paper light, frosted glass for floating panels, black or white main buttons, and a single cool accent (Glacier) for focus and selection.
- **Library.** Screenshots and recordings in one place, grouped by day, with search (including text inside screenshots), filters, grid and list views, and bulk download, pin and delete.
- **Welcome and Help** pages rebuilt, with a "What's new" section.

## Capture
- **Your capture style.** New screenshots copy to the clipboard with your saved style: rounded corners and no padding by default, with transparent corners and the picture's own size. Change corners, padding, background and shadow in Settings, use "Original pixels" to turn it off, or save any shot's look from Studio with "Use as my capture style".
- **Popup** rebuilt: Visible area, Full page and Select area in one row with their shortcuts, Element, Responsive and All tabs below, delay and privacy options, and your recent captures. It never scrolls.
- **Area and element pickers** restyled, and the capture card rebuilt with Annotate as the main action.

## Studio
- Rebuilt editor: a tool dock on the canvas, a screenshots sidebar with multi-select and Combine, zoom controls and minimap, and panels for Style, Annotate, Crop, Colours, Text and Layers. New tools: Callout, Pixelate and Emoji.

## Recorder and video editor
- **Recorder:** a calm setup screen with a live preview, camera layouts and background blur, microphone level, and every state designed (countdown, recording, paused, saving). While recording, a glass control pill.
- **Video editor:** a timeline with lanes, zoom and snapping, J/K/L playback, an export sheet with progress and a working Cancel, vertical 9:16 export, and on-device captions where Chrome supports them.

## Settings
- Rebuilt as a preferences page with sections for Appearance, Capture style, Capture, Saving, Shortcuts, On-device AI, Captions, Storage and Privacy.

# Attention 1.5.0

## Studio
- **Live screenshots.** Screenshots remember where they came from. **Update from the page** (under the picture, or in the command palette) captures the same element, the same view or the whole page again. A page you have open is used as it is, never reloaded, so nothing you typed is lost; otherwise it opens for a moment and closes again. The earlier picture is kept as a version (five at most), your marks stay, and **Compare with the previous version** shows what changed.
- **Colours.** A new Colours panel: a loupe shows the pixels under the pointer; a click picks the exact colour of the original screenshot; **Pick from anywhere on screen** uses Chrome's eyedropper. Every colour copies as HEX, RGB, HSL or OKLCH, and the two newest are checked for contrast against WCAG (text, large text, AAA, buttons and icons), with a swap button and a live preview.

## Video editor
- **Marks that follow what they cover.** Put the playhead where a mark covers the right thing and press **Follow what it covers**: a blur stays on a name or an email while the page scrolls under it. If what it covers leaves the picture, the mark stays where it was last seen instead of jumping somewhere wrong. Moving the mark afterwards switches following off for it until you follow again.

## Privacy
- **Permission log** in Settings: each time Attention used a power a web page doesn't have (Chrome's debugger for full-size rendering and device emulation, recording a tab or the screen, the microphone or camera), with when, why and which site. Kept only in this browser; can be switched off or cleared.

# Attention 1.4.0

## Capture
- **Element.** Hover any part of a page and click it: a button, a card, a chart. ↑ and ↓ step out to the parent or back in to the child, Esc cancels. It is captured at 2× (or your screen's density, if higher) with everything around it removed, so rounded corners come out transparent. An element with no background of its own keeps the colour it sits on, so white text stays readable. From the popup, the command palette, or a shortcut you set in Chrome.
- **Responsive.** One press captures the page as a phone (390 × 844), a tablet (820 × 1180) and a desktop (1440 × 900) would show it, using Chrome's device emulation: layout, media queries and touch. You get each size on its own and all three side by side. The tab is put back as it was. Sites that send different pages to phones based on the browser name are not emulated: this is the layout, not the user agent.

## Studio
- **Compare.** With two screenshots of the same page, Compare marks what changed: a new picture with everything that stayed the same dimmed and each change outlined. The marks are ordinary Studio marks, so you can move, recolour or delete them. New content at the bottom of a longer page counts as a change. From the Compare… button in the strip or "Compare with" in the command palette.

## Video editor
- **Chapters.** Every page you visited while recording becomes a chapter, flagged on the timeline ruler (click a flag to jump there). Redirects and quick hops are merged. "Split at page changes" cuts the video into one clip per page; the palette lists "Go to chapter".
- **Remove pauses.** Cuts every silence longer than 0.8 s, keeping 0.2 s either side so speech doesn't sound clipped. The quiet level is worked out from each recording's own background noise. Texts, zooms and marks after each cut move with the video; Undo brings everything back.
- **Interactive page.** A new export: one HTML file with the edited video, a contents list (a chapter per page with a picture, your guide's steps under each) that follows playback, Previous / Next and ← → between steps, and links to a moment (#t=42). Light and dark, in your accent colour; the video is inside the file, so it works offline and as an attachment.

# Attention 1.3.0

## Studio
- **Zoom and pan.** Ctrl/⌘ + scroll or a trackpad pinch zooms around the pointer; scroll moves around; hold Space (or the middle button) and drag to pan, or just drag in Looks, Layout, Frame and Brand. A floating control at the bottom offers − / + and Fit, Width and 1:1. Keys: Ctrl+0 fit, Ctrl+1 actual pixels, Ctrl+2 fill the width, Ctrl+= and Ctrl+− zoom.
- **Tall pages open readable.** A full-page capture now opens filling the width at the top, instead of as a thin strip, with a **minimap** down the side: the whole page with your view framed. Click or drag it to jump.
- Annotations land exactly where you draw at any zoom, and only what is on screen is drawn, so a 30,000 px page zooms as smoothly as a small one.
- **Floating toolbar** beside the selected mark: colour swatches and any colour, thickness (or size for text and steps), fill, duplicate (Ctrl+D), bring to front and send to back (Ctrl+] / Ctrl+[), delete.

## Everywhere
- Studio and the video editor share one refreshed shell: frosted header, lit primary buttons, a rail whose highlight slides to the panel you pick, panels that cross-fade, sliders that fill with your accent, a panel that widens with the window.
- The popup cross-fades between Screenshot and Record.
- **New capture card:** follows your theme and accent, springs in, shows a countdown line (paused while you point at it), and a visible-area shot flies from the screen into it.
- All motion is skipped when your system asks for reduced motion.

## Fixed
- Frame merging in exports now compares exact values, so a cursor still settling by a fraction of a pixel can never be merged into a frame where it sits elsewhere.

# Attention 1.2.0

## Faster
- **Video export is up to 3× faster on screen recordings.** Screen recordings are mostly still: a page you read, a form you fill. Export now spots frames that would come out identical and keeps the previous one on screen longer instead of drawing and encoding it again. In our benchmark a 1080p recording exported to MP4 in 4.5 s instead of 12.7 s, WebM in 6.7 s instead of 18.6 s. Files are smaller too (WebM 10.7 → 4.0 MB) and look exactly the same: a test renders every frame both ways and checks they match pixel for pixel.
- **GIFs** get the same treatment: identical frames become one longer frame. 2× faster and less than half the size in the same benchmark.
- **Studio stays smooth on huge screenshots.** The editing view now draws at the size it is shown instead of the full picture (which could be 16,000 px tall), and draws at most once per screen refresh. Dragging an arrow on a very tall capture went from 54 ms to 2 ms per step. Downloads and copies are still full resolution.

## Under the hood
- `npm run bench`: engine benchmarks (recording quality, export speed, Studio on tall captures) with regression limits.
- New end-to-end test proving frame merging never changes the picture.

# Attention 1.1.0

## New
- **Command palette.** Press Ctrl+K (⌘K on a Mac) on any Attention page and type: captures, recording, Studio tools and looks, video editor actions, settings, your latest screenshots and recordings, and Pause/Stop while recording. Fuzzy search ("arw" finds Arrow), recent commands first, fully keyboard driven. Opens in about 16 ms.
- **Light theme and accent colours.** Light, Dark or Auto (follows the system) and ten accent colours in Settings → Appearance or the palette. Every open page switches at once, with no flash of the wrong theme on load. The recorder's own theme switch now changes the whole app.

## Under the hood
- One design-token system (oklch colours, `light-dark()`) now drives every page, including the video editor and recorder, which used to carry their own palettes.
- Native ES modules throughout and a Vite build (`npm run build` → `dist/`). Heavier pages load less up front: Studio 72 → 63 KB, video editor 113 → 94 KB, background worker 72 → 47 KB.
- The palette loads while the page is idle, so it never delays the first paint.
- Performance benchmarks with budgets (`npm run perf`) and a combined end-to-end suite (`npm test`).

## Requirements
- Chrome 123 or later.

# Attention 1.0.0

## Screenshots
- Captures are direct: no padding, frame, shadow or backdrop is ever added automatically. Studio opens every shot plain; styles apply only to the picture you style.
- Every capture is copied to the clipboard straight away, and a small card offers **Open in Editor**, Download and Pin. The editor never opens by itself.
- Clipboard failures are reported honestly ("Saved, but not copied") with a Copy button; the popup also flags shots taken on pages that could not show the card.

## Full page
- Rebuilt on Chrome's own full-size renderer (the DevTools "Capture full size screenshot" path) instead of scrolling and stitching: no seams, repeated sticky headers or missing strips.
- Lazy-loaded images and scroll-triggered content are loaded before capture; the page returns to where you were.
- Very tall pages are rendered in large pieces and scaled to fit memory limits; endless feeds stop at 80,000 px.
- Select & scroll uses the same renderer for selections taller than the screen.
- Scrolling stitch remains as a fallback (DevTools open on the tab, inner scrolling panels).
- Fixed: pages whose `<body>` is the scroller captured only one screen.

## Removed
- Google Drive. It required each user to create their own Google Cloud OAuth client; without a published client ID it could not work end to end. All Drive UI, code and the `identity` permission are gone, and old Drive settings are cleared on update.
- "Open Studio after capture" and "don't copy" options, and the remembered look applied to new screenshots.

## Interface
- New "Watermelon Sorbet" design across popup, Studio, settings, help, recorder, recordings and video editor, plus new icons.

## Fixes
- Video editor: the timeline was collapsed to 1 px whenever the export bar was hidden.
- Recorder: invisible "Pick a tab with Chrome" button in light mode; stray black preview box before a source is chosen.
- A second capture shortcut pressed during a capture is ignored instead of starting a competing capture.

## Permissions
- Added `debugger` (full-size rendering). Removed `identity`.
