// Moving a video element to an exact moment, with an honest answer. Resolves once the element shows the frame for `t`.
// Rejects when it fails, takes too long, or was sent somewhere else meanwhile. It never resolves on a guess, so a caller that
// needs a picture of one moment can't be handed the previous one.
export class SeekFailed extends Error { constructor(message, kind) { super(message); this.kind = kind; } }
export function seeked(v, t, { limit = 12000 } = {}) {
  return new Promise((ok, no) => {
    const aim = Number.isFinite(v.duration) ? Math.min(Math.max(0, t), v.duration) : Math.max(0, t);
    const stop = () => { clearTimeout(timer); v.removeEventListener('seeked', check); v.removeEventListener('loadeddata', check); v.removeEventListener('error', bad); };
    const fail = (m, kind) => { stop(); no(new SeekFailed(m, kind)); }, bad = () => fail(v.error?.message || 'The recording could not be read', 'error');
    const check = () => { if (v.seeking || v.readyState < 2) return; if (Math.abs(v.currentTime - aim) > .02) return fail('Another moment was requested', 'moved'); stop(); ok(v.currentTime); };
    const timer = setTimeout(() => fail('This moment took too long to load', 'slow'), limit);
    v.addEventListener('seeked', check); v.addEventListener('loadeddata', check); v.addEventListener('error', bad); if (v.error) return bad();
    v.currentTime = t; if (!v.seeking) check();
  });
}
