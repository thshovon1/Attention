import { Engine } from './engine.js';
// Hidden page that records a tab for one-click recording, so no recorder tab has to open.
let S = null; // { tab: MediaStream, mic, cam }
const release = () => { if (S) [S.tab, S.mic, S.cam].forEach(m => m && m.getTracks().forEach(t => t.stop())); S = null; };
async function acquire(m) {
  release();
  const c = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: m.sid } };
  const tab = await navigator.mediaDevices.getUserMedia({ audio: m.sound ? c : false, video: { mandatory: { ...c.mandatory, maxFrameRate: 60 } } });
  S = { tab, mic: null, cam: null };
  const dev = (id, base) => id ? { ...base, deviceId: { exact: id } } : base;
  if (m.mic) { const a = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }; S.mic = await navigator.mediaDevices.getUserMedia({ audio: dev(m.devs.mic, a) }).catch(() => navigator.mediaDevices.getUserMedia({ audio: a })); }
  if (m.cam) { const v = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } }; S.cam = await navigator.mediaDevices.getUserMedia({ video: dev(m.devs.cam, v) }).catch(() => navigator.mediaDevices.getUserMedia({ video: v })); }
  const st = tab.getVideoTracks()[0].getSettings();
  return { ok: true, w: st.width, h: st.height };
}
async function begin(m) {
  if (!S) throw new Error('Nothing to record');
  const own = S, tabId = m.tabId;
  await Engine.start({ video: own.tab.getVideoTracks()[0], tabAudio: own.tab.getAudioTracks()[0] || null, mic: own.mic, cam: own.cam, area: m.area || null,
    bubble: m.bubble, quality: m.quality, fps: m.fps, name: m.name, monitor: true, tabId, host: 'offscreen', page: m.page, mode: m.mode,
    onDone: id => { if (S === own) release(); chrome.runtime.sendMessage({ type: 'off-done', id, tabId }); } });
  return { ok: true };
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.target !== 'offscreen') return;
  const p = m.type === 'off-acquire' ? acquire(m) : m.type === 'off-start' ? begin(m) : m.type === 'off-release' ? Promise.resolve(release()).then(() => ({ ok: true })) : null;
  if (!p) return;
  p.then(r => reply(r || { ok: true }), e => reply({ error: e.message || String(e) }));
  return true;
});
