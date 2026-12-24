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

// Card, Library, and Studio use one renderer, including for corner-only PNGs.
export const finish = (f, type = 'image/png', opts = {}) => LOOK.exportBlob(f, { ...opts, type });

// Styles safe to produce in one pass during native capture. Keep all other
// styles on the regular renderer, including gradients, padding and branding.
export function streamRadius(settings, dpr) {
  if (!settings || !LOOK.isPlain({ ...settings, radius: 0 })) return null;
  const r = Number(settings.radius || 0) * dpr;
  return Number.isFinite(r) && r >= 0 ? r : null;
}
