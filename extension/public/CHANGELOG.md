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
