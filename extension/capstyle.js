// The capture style: how every new screenshot is finished before it reaches the clipboard, the capture card and a saved file.
// It is a Studio look (look.js settings) kept in chrome.storage.local `capStyle`, set in Settings → Capture style or by
// "Use as my capture style" in Studio. Each capture keeps its own copy as `settings`, so Studio can change one shot alone.
import { LOOK } from './look.js';

// Rounded corners and nothing else: the picture keeps its exact size and the corners become transparent.
export const CAP_DEFAULT = LOOK.norm({ radius: 12 });

// Any look is accepted; a crop and a window title belong to one picture, never to a style.
function tidy(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return LOOK.norm(CAP_DEFAULT);
  const { crop, mockTitle, ...s } = x;
  if (Number.isFinite(s.pad)) s.pad = [s.pad, s.pad, s.pad, s.pad];
  return LOOK.norm(s);
}
export const loadCapStyle = async () => tidy((await chrome.storage.local.get('capStyle')).capStyle);
export const saveCapStyle = s => chrome.storage.local.set({ capStyle: tidy(s) });
// True when the style leaves the captured pixels exactly as they are.
export const isOriginal = s => !s.radius && LOOK.isPlain(s);

// The finished picture of screenshot f as a file. LOOK.finished counts rounded corners alone as plain and its renderer caps very tall
// pictures, so corners without padding are cut out here, at full size.
export async function finish(f, type = 'image/png') {
  const st = LOOK.norm(f.settings);
  if (type !== 'image/png' || !st.radius || !LOOK.isPlain(st, f.annotations)) return LOOK.finished(f, type);
  const img = await createImageBitmap(f.src), c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d');
  g.beginPath(); g.roundRect(0, 0, img.width, img.height, Math.min(st.radius * (f.dpr || 1), img.width / 2, img.height / 2)); g.clip();
  g.drawImage(img, 0, 0); img.close();
  return c.convertToBlob({ type });
}
