// Recording comes first. While one is running, optional background work (search indexing, previews, thumbnails ahead of
// the viewport) waits. A browser lock says so to every page and worker, and disappears by itself if the recorder dies.
const NAME = 'attention-recording';
export function markRecording() {
  if (!globalThis.navigator?.locks) return () => {};
  let release; navigator.locks.request(NAME, { mode: 'shared' }, () => new Promise(r => { release = r; if (ended) r(); })).catch(() => {});
  let ended = false; return () => { ended = true; release?.(); };
}
export async function recordingNow() {
  try { return (await navigator.locks.query()).held.some(l => l.name === NAME); } catch { return false; }
}
// Resolves when background work may take its next small step.
export async function quiet({ stopped = () => false, every = 1500 } = {}) {
  while (!stopped() && await recordingNow()) await new Promise(r => setTimeout(r, every));
}
