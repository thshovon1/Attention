// What a recording's health means, in words. The recorder, its floating controls and the popup all say the same thing.
// h: the engine's health. live: { mic, micLost, hasMic, cam, hasCam, sound }. state: 'recording' or 'paused'.
export const span = s => s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min' : s >= 60 ? Math.floor(s / 60) + ' min' : 'under a minute';
export const bytes = n => n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GB' : n >= 2 ** 20 ? (n / 2 ** 20).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
export function recStatus(h = {}, live = {}, state = 'recording') {
  const paused = state === 'paused', low = h.left != null && h.left < 300, lost = live.micLost != null, stuck = !paused && h.audio === 'interrupted', target = h.limit || h.target;
  const storage = { warn: low || !!h.error, text: h.left != null ? 'Room for about ' + span(Math.min(h.left, 359940)) + ' more' : h.bytes ? bytes(h.bytes) + ' saved' : 'Saving on this device', detail: h.bytes ? bytes(h.bytes) + ' saved' : '' };
  const sound = { warn: lost || stuck, text: stuck ? 'Chrome interrupted the sound' : lost ? 'Microphone disconnected' : live.hasMic ? live.mic ? 'Microphone on' : 'Microphone muted' : live.sound ? 'Tab sound on' : 'No sound recorded', detail: live.hasMic && live.sound ? 'Tab sound on' : '' };
  const frames = { warn: !paused && !!(h.adjusted || h.slow), text: paused ? 'Paused' : h.fps != null ? h.fps + ' fps' : target ? 'Up to ' + target + ' fps' : 'Measuring', detail: h.adjusted ? 'Lowered to ' + target + ' fps to keep up' : h.slow ? 'This computer is busy' : '' };
  // One sentence for the most important thing, and one or two words for tight places.
  const [message, short] = h.error ? [h.error, 'Check recording'] : low ? ['Storage is running low. Stop soon to save your work.', 'Low storage'] : stuck ? ['Chrome interrupted the sound. The picture is still recorded.', 'No sound'] : lost ? ['The microphone disconnected. The rest is recorded without it.', 'Mic disconnected'] : paused ? ['Recording paused', 'Paused'] : h.adjusted ? ['Auto reduced the frame rate to ' + target + ' fps.', 'Fewer frames'] : h.slow ? ['Recording under load. Close unused tabs if this continues.', 'Busy'] : ['Recording on this device', 'Good'];
  return { warn: storage.warn || sound.warn || frames.warn, storage, sound, frames, message, short };
}
