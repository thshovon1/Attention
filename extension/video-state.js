// A complete, independent edit state for one recording: what the video editor holds, without the editor. Used wherever an
// edit is drawn away from its page: comparisons, stories and batches of exports.
import { cameraDefaults } from './editor-motion.js';
export const LOOK_DEFAULT = { bg: 'gradient', c1: '#dfe7ef', c2: '#9fb3c8', angle: 155, color: '#101114', wall: 'aurora', pad: 6, radius: 12, shadow: 40, ratio: 'auto' };
export const FX_DEFAULT = { smooth: 50, blur: 0, ease: 'smooth', cursor: true, csize: 1.4, clicks: true, keys: true, zscale: 1.8 };
export const CAP_DEFAULT = { burn: false, pos: 'bottom', size: 'm', bg: 'dark' };
export function videoState(rec, edit = {}, { dur = rec.duration || 0, vw = rec.w || 1920, vh = rec.h || 1080, fps = rec.fps || 30 } = {}) {
  const e = structuredClone(edit);
  return { rec, dur, vw, vh, fps, segs: e.segs?.length ? e.segs : [{ s: 0, e: dur, rate: 1 }], zooms: e.zooms || [], texts: e.texts || [], marks: e.marks || [], tr: e.tr || rec.transcript || [], formats: e.formats || {}, view: e.view || 'o',
    look: { ...LOOK_DEFAULT, ...e.look }, fx: { ...FX_DEFAULT, ...e.fx }, cap: { ...CAP_DEFAULT, ...e.cap }, camera: e.camera || (rec.camBlob ? cameraDefaults(rec) : null), guide: { texts: {}, off: {}, title: '', ...e.guide },
    music: e.music || null, mix: e.mix || null, privacy: e.privacy || null, ver: 1, playing: false, sel: null, tab: '', ci: 0, t: 0, cancel: false, busy: false };
}
