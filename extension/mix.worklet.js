// Live preview of the sound with exactly the rules a finished file uses (mix-core.js).
import { Mixer, Cleaner, mixOf } from './mix-core.js';
class AttentionMix extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super(); this.mixer = new Mixer(sampleRate, o.mix, { voice: o.voice }); this.role = o.role; this.clip = 1; this.music = 0; this.shown = 0; this.duck = false; this.cleaner = null; this.count = 0; this.apply(o.mix);
    this.port.onmessage = ({ data: m }) => { if (m.mix) this.apply(m.mix); if ('clip' in m) this.clip = m.clip; if ('music' in m) this.music = m.music; if ('duck' in m) this.duck = m.duck; if (m.cut) this.cleaner?.cut(); };
  }
  apply(mix) { this.mixer.set(mix); const a = mixOf(mix).mic.clean; if (!a) this.cleaner = null; else if (this.cleaner) this.cleaner.set(a); else this.cleaner = new Cleaner(sampleRate, a); }
  process([main, mic, music], [out]) {
    const n = out[0].length; let tab = main?.length ? main : null, voice = mic?.length ? mic[0] : null;
    if (this.role === 'mic') { voice = tab ? (tab[1] ? tab[0].map((v, i) => (v + tab[1][i]) / 2) : tab[0]) : null; tab = null; }
    if (voice && this.cleaner) voice = this.cleaner.process(voice, new Float32Array(n));
    const from = this.shown, to = this.shown += (this.music - this.shown) * Math.min(1, n / sampleRate / .02);
    this.mixer.process(tab, voice, music?.length ? music : null, out, n, { clip: this.clip, level: i => from + (to - from) * i / n, musicDuck: this.duck });
    if ((this.count += n) > sampleRate / 15) { this.count = 0; this.port.postMessage(this.mixer.takePeaks()); } return true;
  }
}
registerProcessor('attention-mix', AttentionMix);
