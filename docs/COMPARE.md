# 4.0 and 5.0 compared

> Version 5.0.1 has the same features as 5.0.0 and [fixes three faults](#what-501-fixes).

Version 5 has 17 upgrades. This page shows what each one changes, what behaves differently, and what costs more than before.

## Making something from your captures

| | 4.0 | 5.0 |
|---|---|---|
| **Story Studio** | Captures are collected in a project and exported one by one. | Recordings, screenshots and title cards share one timeline. One story gives a tutorial video, a vertical demo, a walkthrough, a guide, screenshots and a cover. |
| **Suggest first cut** | You remove pauses and place zooms. | Attention proposes chapters, zooms, notes and cuts from clicks, speech and quiet moments. You play, change, accept or dismiss each one. |
| **Updating a screenshot** | *Update from the page* replaces the picture at once. Marks stay where they were. | You review before and after. Marks and covers are looked for on the new page. Uncertain ones have to be settled first. |
| **Versions and branches** | One edit per capture, shared by every project. | Every project edits its own copy. Save versions, branch, compare and restore. If two tabs change the same thing, both results are kept. |
| **Private details** | Blur, pixelate and a preview of the files. | Also covers that replace what is underneath in the finished file, silenced sound, and a list of details Attention could read. |

![The Library with screenshots and recordings](images/library.webp)

## How it looks

| | 4.0 | 5.0 |
|---|---|---|
| **Workspace** | Studio and the video editor each have their own layout. | Studio, the video editor and Story Studio share one layout, with scenes, assets and layers on the left and a focus mode. |
| **Finish** | Three themes. | The same three themes, with one set of icons and clearer messages when saving fails. |
| **Collections** | Backgrounds, frames and smart composition. | Also Atelier, Blueprint, Eclipse, Gallery, Glacier and Prism, with light, depth, tilt and texture. |
| **Motion** | Zooms and focus paths. | Also Professional, Presentation and Cinematic styles, dimming, a magnifier, and less movement for people who prefer it. |
| **Arrangements** | Six image sizes, framed one by one. | Also five arrangements that place a capture and its words for a page, a post, a phone, a document or a cover. |
| **Quick Edit** | Makes a finished copy. | Everything you draw stays editable in Studio. |

## How it works underneath

| | 4.0 | 5.0 |
|---|---|---|
| **Very tall screenshots** | Drawn as one picture. | Drawn from tiles, with 53% less extra memory on a 24,000 px page. |
| **Long recordings** | Dragging searches the original. | A small preview copy answers while you drag. Finished files always use the original. |
| **Large Libraries** | Search goes through all text. | An index on disk finds results in 100,000 captures in 67 ms. |
| **Several shapes at once** | The recording is read again for every shape. | It is read once and the shapes are drawn side by side. |
| **Stopped exports** | Start again from the beginning. | Carry on after the last finished part, as long as nothing they use has changed. |
| **Sound** | Microphone and tab are mixed while recording. | They stay separate, each with its own level and clean-up. |

The [measurements](PERFORMANCE.md) say how these numbers came about.

## What behaves differently

- **Updating a screenshot waits for you.** 4.0 replaced the picture at once.
- **The database moves on.** 4.0 can't open it afterwards. [Upgrading safely](UPGRADING.md) explains how to keep a way back.
- **Backups hold more.** They now include branches, versions and stories. Backups from 4.0 can still be restored.

## What costs more

- With 100,000 captures, the complete Library list takes 3.1 seconds instead of 1.9. The first captures show after 0.12 seconds instead of 1.85.
- The preview copy of a long recording has to be made first. For 45 minutes of 4K that took 27 minutes in the background.
- The first search index takes about 19 seconds for 100,000 captures, once.

## What to know before you rely on it

- **Check before sharing** can miss things, so look at the finished file too.
- In a recorded tab the picture can come up to about 50 ms after the sound. That was the same in 4.0, and Chrome's own recorder does it too.
- Backups contain the originals, hidden parts included, and aren't encrypted.
- Captions need Chrome's own language pack.

## What 5.0.1 fixes

| | 5.0.0 | 5.0.1 |
|---|---|---|
| **Share** in Studio and the Library | Shows the finished file | Also lists possible personal details in it, and says when its text couldn't be read |
| **A microphone that starts late** | Up to 41 ms out of step | Usually within 2 ms, 9 ms at most in 33 recordings |
| **Cancel** while a screenshot is updated | Ignored in the last moment | Counts until the review opens |

## Unchanged

All features of 4.0 are still there, with the same permissions, shortcuts and smallest Chrome version.
