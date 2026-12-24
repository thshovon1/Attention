<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.webp">
    <img src="docs/images/banner-light.webp" alt="Attention 5. Capture it once, tell it six ways. Story Studio with a report being explained, a styled screenshot and a vertical video." width="100%">
  </picture>
</p>

<p align="center">
  <a href="#whats-new-in-5"><b>What's new</b></a> &nbsp;·&nbsp;
  <a href="#40-and-50-side-by-side"><b>4.0 and 5.0 side by side</b></a> &nbsp;·&nbsp;
  <a href="#speed"><b>Speed</b></a> &nbsp;·&nbsp;
  <a href="#try-it"><b>Try it</b></a> &nbsp;·&nbsp;
  <a href="docs/COMPARE.md"><b>Full comparison</b></a>
</p>

Attention is a Chrome extension that takes screenshots, records your screen and polishes both. Version 5 adds the step after that: put your captures in order, say what matters, and get a video, a vertical clip, a guide, a walkthrough, pictures and a cover from the same story.

Everything happens on your computer. There is no account, no upload and no tracking.

## See it move

<img src="docs/images/demo.webp" alt="The same story as a wide video and as a vertical video, playing next to each other. A pointer opens the export menu and sends a report." width="100%">

<p align="center"><sub>Two files from one export, playing side by side. Attention made both. Every company and person in these pictures is made up.</sub></p>

## What's new in 5

### One story, six files

<img src="docs/images/one-story-six-files.webp" alt="Six finished files from one story: tutorial video, vertical demo, illustrated guide, interactive walkthrough, promotional screenshots and a cover." width="100%">

Story Studio puts recordings, screenshots and title cards on one timeline. Stop the video for a moment, circle what matters and write one sentence. That sentence appears in the video, the guide and the walkthrough. Change it later, and Attention tells you which files are out of date.

### Six collections

<img src="docs/images/collections.webp" alt="Six screenshots, each in another collection: Eclipse, Prism, Glacier, Atelier, Blueprint and Gallery." width="100%">

One click gives a screenshot light, depth and a backdrop. Your marks stay editable, even on a tilted picture.

### Pages change. Your screenshots can follow.

<img src="docs/images/review-an-update.webp" alt="The review window: the new picture with changed areas outlined, and a list of marks that moved or need a decision." width="100%">

Update a screenshot from its page and Attention looks for the new place of every arrow, box and cover. You see before and after. Whatever it can't place for certain, it asks you about first.

### More to discover

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/first-cut.webp" alt="Story Studio with a suggested zoom"><br><b>Suggest first cut</b><br>Finds clicks, spoken steps and quiet moments, then proposes zooms and cuts. Play each one before you accept it.</td>
<td width="50%" valign="top"><img src="docs/images/compare-versions.webp" alt="Two versions of a story next to each other"><br><b>Versions and branches</b><br>Save a version, try something else on a branch, and compare the two side by side.</td>
</tr>
<tr>
<td valign="top"><img src="docs/images/check-before-sharing.webp" alt="A list with an email address and a card number that were found"><br><b>Check before sharing</b><br>Lists email addresses, card numbers and other details it could read. One click covers them for good.</td>
<td valign="top"><img src="docs/images/editor-dark.webp" alt="The video editor in the dark theme"><br><b>Sound you can shape</b><br>Microphone, tab sound and music stay on separate tracks, and music gets quieter while you speak.</td>
</tr>
</table>

## 4.0 and 5.0 side by side

The same capture and the same title, in both versions:

<img src="docs/images/studio-4-and-5.webp" alt="Studio in 4.0 with smart composition, and in 5.0 with the Eclipse collection." width="100%">

<img src="docs/images/editor-4-and-5.webp" alt="The video editor in 4.0 and in 5.0." width="100%">

| | 4.0 | 5.0 |
|---|---|---|
| **From captures to a result** | One export per capture | One story, up to six files |
| **Projects** | Share one edit of each capture | Each has its own edits, versions and branches |
| **Updating a screenshot** | Replaces the picture at once | Shows before and after, and moves your marks |
| **First edit of a recording** | You find the moments | Attention suggests them, you decide |
| **Looks** | Backgrounds and smart composition | Also six collections and five arrangements |
| **Motion** | Zooms and focus paths | Also three styles, dimming and a magnifier |
| **Sound** | Microphone and tab in one track | Separate tracks |
| **Private details** | Blur and a preview before sharing | Also covers that replace the picture, silenced sound and a list of findings |
| **A stopped export** | Starts again from the beginning | Carries on after the last finished part |
| **Permissions** | | The same as 4.0 |

[**Read the full comparison →**](docs/COMPARE.md) It covers all 17 upgrades, and what got slower. You can also [see every changed line](https://github.com/thshovon1/Attention/compare/aa741b0c25591ffd5ca59da82659e246061e2205...bc22e793c61614ebd5a9b7ec4eb977c12bfe02ad).

## Speed

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/speed-dark.webp">
  <img src="docs/images/speed-light.webp" alt="Bar charts, 4.0 against 5.0. Search in 100,000 captures: 2,260 ms and 67 ms. Dragging through 45 minutes of 4K video: 1,642 ms and 68 ms. Opening the popup: 572 ms and 98 ms. Selecting a mark: 107 ms and 28 ms. Extra memory on a tall page: 361 MiB and 170 MiB. Exporting three video shapes: 28.0 s and 16.4 s." width="100%">
</picture>

[How this was measured, and what the numbers don't show →](docs/PERFORMANCE.md)

## Try it

> [!IMPORTANT]
> Coming from version 4? Read [Upgrading safely](docs/UPGRADING.md) first. Version 5 changes the local database, and version 4 can't open it afterwards. **Never remove the extension to start clean.** Chrome deletes all its captures with it.

You need Chrome 135 or newer, and [Node](https://nodejs.org) 22.13 or newer to build it. Nothing else has to be installed.

```bash
git clone https://github.com/thshovon1/Attention.git
```

```bash
cd Attention && node scripts/offline.mjs
```

Then open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the new `dist` folder.

| Shortcut | What it does |
|---|---|
| <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>V</kbd> | Capture what you see |
| <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>F</kbd> | Capture the whole page |
| <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>R</kbd> | Select an area |
| <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>Q</kbd> | Stop the recording |

## How it got here

| Version | The big step |
|---|---|
| **5** | Stories, versions, collections, updates you review, separate sound |
| **4** | Projects, backups, export recovery, tall native screenshots |
| **3** | Folders, Quick Look, Quick Edit, brand kits, artboards |
| **2** | A new design, the Library, your own capture style, a timeline with lanes |
| **1** | Screenshots, full pages, recording and a simple editor |

The [changelog](extension/public/CHANGELOG.md) has every detail.

## Where 5.0 stands

5.0.0 is a **release candidate**.

- **Tested:** 69 of 70 test suites pass, more than half of them in a real browser: Chrome 153 and 159 on Linux, with made-up data. A profile filled by 4.0 upgraded without losing anything. [See the test runs](https://github.com/thshovon1/Attention/actions).
- **Known fault:** the last suite, for recorded sound, fails some of the time. If a microphone only starts to deliver sound after the recording has begun, its track can be up to about 40 ms out of step. A microphone that is already on isn't affected.
- **Not tested yet:** real microphones, cameras and whole screens, and Windows.

If something looks wrong on your computer, please [open an issue](https://github.com/thshovon1/Attention/issues).

## For developers

Plain JavaScript modules, no framework, Manifest V3. Start with [Developing](docs/DEVELOPING.md) for the build, the tests and a map of the source, and [DESIGN.md](DESIGN.md) for the reasons behind it. Other people's work in here is listed in [THIRD_PARTY.txt](extension/public/THIRD_PARTY.txt).
