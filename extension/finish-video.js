// A recording as it should be seen by others: its edit applied, covers and silences included, made on this page without opening the
// editor. The untouched original is only ever handed out where someone asks for it by name.
import { videoState } from './video-state.js';
import { createComposer } from './video-compose.js';
import { renderSet } from './export-set.js';
import { verifyVideo } from './export-verify.js';
import { openQuestions } from './privacy.js';
import { readEdit } from './edit-guard.js';
export async function finishedVideo(rec, { edit = null, size = 1920, signal, progress = () => {}, view = 'o', state = () => {} } = {}) {
  const data = edit || (await readEdit(rec.id)).state || {}; if (openQuestions(data.privacy).length) throw Object.assign(new Error('A cover in this video needs checking first. Open it in the editor, under Protect.'), { name: 'Unsettled' });
  const m = await import('./mb.min.js'), M = m.Mediabunny || m, probe = new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(rec.blob) }); let more = {}; try { const v = await probe.getPrimaryVideoTrack(); more = { dur: rec.duration || await probe.computeDuration(), vw: await v.getDisplayWidth(), vh: await v.getDisplayHeight() }; } finally { probe.dispose(); }
  const S = { ...videoState(rec, data, more), cancel: false, musicFile: rec.music || null }; state(S); const C = createComposer(S); C.prepEvents(rec); await document.fonts.load('700 16px Inter'); const stop = () => { S.cancel = true; }; signal?.addEventListener('abort', stop); const E = { ...C, S, openInput: M => new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(rec.blob) }) }; let last = null;
  try { for (const kind of ['mp4', 'webm']) { const [r] = await renderSet(M, [{ E, kind, maxSide: size, view, report: progress }]); if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); if (r.ok && r.value) { await verifyVideo(r.value.blob, r.value.stats, M); return new File([r.value.blob], `${(rec.name || 'Recording').replace(/[\\/:*?"<>|]+/g, '-')}.${kind}`, { type: 'video/' + kind }); } last = r.error; } throw last || new Error('This video could not be made.'); } finally { signal?.removeEventListener('abort', stop); }
}
