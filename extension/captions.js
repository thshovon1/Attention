// Live captions from Chrome's on-device speech recognition. Server-based recognition is never used: where Chrome cannot
// recognise speech locally, captions are simply unavailable. Phrases are timed in seconds of recording time.
const SR = () => globalThis.SpeechRecognition;
const local = lang => ({ langs: [lang], processLocally: true });
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture']);
const LAG = .4; // the first partial result arrives a moment after the words start
const r3 = v => Math.round(v * 1000) / 1000;

// 'unavailable' | 'downloadable' | 'downloading' | 'available'
export async function speechState(lang = navigator.language) {
  const S = SR();
  if (!S?.available || !('processLocally' in S.prototype)) return 'unavailable';
  try { return await S.available(local(lang)); } catch { return 'unavailable'; }
}
// Downloads the on-device model for the language (call from a click).
export const installSpeech = (lang = navigator.language) => SR().install(local(lang));

// Recognises an audio track until stop(); each finished phrase is pushed to out as { t0, t1, text }, timed by now().
// Chrome ends a recognition session after a long silence, so a new one starts until stop() or pause().
export function listen(track, now, out, lang = navigator.language) {
  let r = null, on = true, ended = null;
  function begin() {
    const x = r = new (SR())(), start = new Map();
    Object.assign(x, { lang, continuous: true, interimResults: true, processLocally: true });
    x.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i], t = now();
        if (!start.has(i)) start.set(i, Math.max(0, t - LAG));
        if (!res.isFinal || start.get(i) === null) continue;
        const text = res[0].transcript.trim(), t0 = start.get(i);
        if (text) out.push({ t0: r3(t0), t1: r3(Math.max(t, t0 + .3)), text });
        start.set(i, null);
      }
    };
    x.onerror = e => { if (FATAL.has(e.error)) on = false; };
    x.onend = () => { if (r === x) r = null; ended?.(); if (on) setTimeout(() => on && !r && begin(), 250); };
    try { x.start(track); } catch { on = false; r = null; }
  }
  begin();
  return {
    pause() { on = false; r?.stop(); },
    resume() { if (!on) { on = true; if (!r) begin(); } },
    // Lets the last phrase finish (briefly) before the recording is saved.
    stop() { on = false; return r ? new Promise(res => { ended = res; r.stop(); setTimeout(res, 1500); }) : Promise.resolve(); },
  };
}
