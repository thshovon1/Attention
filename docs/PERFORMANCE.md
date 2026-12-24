# Speed and memory

Both versions were driven by the same script with real mouse and keyboard input, on the same computer, with nothing else running. The numbers are from 5.0.0. Version 5.0.1 doesn't change any of the measured parts.

**Computer:** a cloud machine with 4 virtual cores (Intel Xeon, 2.1 GHz) and 15 GB of memory, without a graphics card. Drawing and video work run on the processor, so your numbers will differ. **Browser:** Chrome for Testing 159 on Linux, 1440 × 900.

| What | Measured | 4.0 | 5.0 | Goal |
|---|---|---|---|---|
| Popup opens, 180 times | 95th percentile until a working capture button shows | 572 ms | 98 ms | under 100 ms |
| Selecting in a 2880 × 1800 picture | 95th percentile until the picture changes | 107 ms | 28 ms | under 50 ms |
| Dragging a mark in it | the same | 19 ms | 7 ms | under 50 ms |
| Changing its style | the same | 12 ms | 16 ms | under 50 ms |
| Typing in it | the same | 19 ms | 19 ms | under 50 ms |
| Moving around a 24,000 px tall page | median frames per second | 60 | 60 | 59.5 or more |
| Search in 100,000 captures | 95th percentile from key press to correct results | 2,260 ms | 67 ms | under 100 ms |
| Dragging through 45 minutes of 4K video | 95th percentile until the right picture shows | 1,642 ms | 68 ms | under 100 ms |
| Editing a 24,000 px tall page | median of the highest extra memory | 361 MiB | 170 MiB | at least 50% less |
| Three shapes of a 20 s, 1080p recording | median time until all are done | 28.0 s | 16.4 s | at least 30% less |

95th percentile means that 95 of 100 tries were at least this fast.

## Picture and sound

A page that shows its own sound clock was recorded for one hour, with sound, a microphone and two pauses. The picture was at most 18 ms away from the sound with 5.0.0, and at most 24 ms with 5.0.1. One frame lasts 33 ms. Over the hour the distance moved by about 20 ms in all. In the hour with 5.0.0 the microphone stayed within 2 ms of the tab's sound.

**The start differs from recording to recording.** In 14 short recordings with 5.0.1 the picture lay between 1 ms before and 50 ms after the sound, so up to one and a half frames. Chrome's own recorder does the same without Attention (26 to 52 ms in 5 recordings), and so did 4.0 (13 to 53 ms in 4). Attention doesn't correct this yet.

This used Chrome's synthetic microphone, which was on before the recording began. A real one adds a delay of its own.

A microphone can also start late, after the recording has begun. Version 5.0.0 placed such a microphone up to 41 ms off, checked against Chrome's own clock. Version 5.0.1 notes when its first sound arrives. In 33 recordings, 32 were within 2 ms and one was 9 ms off.

## What the numbers don't show

- **The popup only just meets its goal.** Three runs gave 101, 96 and 96 ms. A slower computer can be over it. The popup's page was opened directly, because the toolbar button couldn't be clicked by a script.
- **Changing a style** takes 4 ms longer than in 4.0.
- **The first search** after opening the Library takes 1.2 s (4.0: 1.9 s). Building the index takes about 19 s for 100,000 captures, once, in the background.
- **The complete Library list** takes 3.1 s for 100,000 captures (4.0: 1.9 s). The first captures show after 0.12 s (4.0: 1.85 s).
- **The preview copy** for the 45 minutes of 4K took 27 minutes in the background. Until it is ready, dragging is as fast as in 4.0.
- **While you drag,** a picture within two frames counts as right. When you let go, the exact original shows.

## Measure it yourself

```bash
node scripts/offline.mjs
```

```bash
node tests/measure5.mjs dist popup popup.json --n 60
```

`edit`, `pan`, `memory`, `search`, `scrub` and `batch` work the same way. This needs Playwright with its Chromium.
