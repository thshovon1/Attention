import { stepText } from './director.js';
import { editGuard, readEdit, readProjectEdit, projectWriter, clearDraft } from './edit-guard.js';
import { parseContext, contextHash } from './context.js';
// Attention video editor: one recording, edited non-destructively (clips, zooms, texts, marks, captions, cards, music, look) and
// exported through vexport.js. Heavy or rare work loads on demand: exports (vexport.js), captions from speech (captions.js),
// marks that follow content (track.js) and the interactive page template (interactive.js).
import { $, h, icon, keys, menu, dialog, toast, transition, clamp, MOD } from './ui.js';
import { cssColor } from './theme.js';
import { initPalette } from './palette.js';
import { REC } from './db.js';
import { WALL } from './wallpapers.js';
import { createComposer, HOLD_MAX, rr } from './video-compose.js';
import { MOTION, motionOf, applyMotion, dimFor, planZooms } from './motion.js';
import { kitPicker } from './kits.js';
import { cameraDefaults, cameraRect, cameraVisible, curve, focusOf, putPoint, FrameCache } from './editor-motion.js';
import { seeked } from './seek.js';
import { openProxy, needsProxy, keyGap } from './proxy.js';
import { aiOn, smartName, rewriteSteps } from './ai.js';
import { panes as shellPanes, navTabs, navRow, rowKeys, keepFolds, focusView, focused, presentation, contextBar, REACH } from './shell.js';

import { createSound } from './editor-sound.js';
import { openQuestions, approvedCaptions, coversAt, coverPicture } from './privacy.js';
import { mixOf } from './mix-core.js';
import { formats, validView, formatTitle, aspect, cameraAt, setPose, issues, peakVolume, LAYOUTS, panes } from './editor-formats.js';
import { subjectMap, ownSettings } from './format-tools.js';

const rendering = location.search.startsWith('?render=');
if (!rendering) document.head.append(h('link',{rel:'stylesheet',href:new URL('./editor-formats.css', import.meta.url).href}));
const cv = $('#cv'), nameIn = $('#name'), panel = $('#panel'), scroller = $('#scroll'), inner = $('#inner');
const GRADS = [['#dfe7ef', '#9fb3c8'], ['#ff7e5f', '#feb47b'], ['#2193b0', '#6dd5ed'], ['#11998e', '#38ef7d'], ['#ee9ca7', '#ffdde1'], ['#0f2027', '#2c5364'],
  ['#42275a', '#734b6d'], ['#a8e063', '#56ab2f'], ['#232526', '#414345'], ['#fc5c7d', '#6a82fb'], ['#f7971e', '#ffd200'], ['#e0eafc', '#cfdef3']];
const vid = document.createElement('video'); vid.preload = 'auto'; vid.playsInline = true;
// Keep the source video in the DOM (invisible) so Chrome keeps presenting fresh frames for drawImage, even while exporting.
vid.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none'; document.body.append(vid);
const gvid = document.createElement('video'); gvid.preload = 'auto'; gvid.muted = true; // second decoder for thumbnails and guide pictures, so the playhead never jumps
const camVid = document.createElement('video'); camVid.preload = 'auto'; camVid.muted = true; camVid.playsInline = true;
const mus = new Audio(); mus.loop = true; // background music preview
const S = { rec: null, dur: 0, vw: 0, vh: 0, fps: 30, segs: [], zooms: [], texts: [], marks: [], tr: [], ci: 0, t: 0, playing: false, shuttle: 0,
  sel: { k: 'seg', i: 0 }, tab: 'clip', zoom: 1, pps: 40, mtool: 'arrow', view: 'o', ver: 0,
  look: { bg: 'gradient', c1: '#dfe7ef', c2: '#9fb3c8', angle: 155, color: '#101114', wall: 'aurora', pad: 6, radius: 12, shadow: 40, ratio: 'auto' },
  formats:{}, camera: null, fx: { smooth: 50, blur: 0, ease: 'smooth', cursor: true, csize: 1.4, clicks: true, keys: true, zscale: 1.8 }, cap: { burn: false, pos: 'bottom', size: 'm', bg: 'dark' },
  guide: { texts: {}, off: {}, title: '' }, music: null, mix: null, privacy: null, hist: [], hi: -1, drag: null, dirty: true, busy: false, cancel: false };

// m:ss.t for labels and m:ss.cc for the timecode, from whole tenths or hundredths so 59.99 never shows as 0:60.0
const stamp = (s, d) => { const k = 10 ** d, n = Math.floor(Math.max(0, s) * k + 1e-6), m = Math.floor(n / (60 * k)), r = n - m * 60 * k;
  return m + ':' + String(Math.floor(r / k)).padStart(2, '0') + (d ? '.' + String(r % k).padStart(d, '0') : ''); };
const fmtT = s => stamp(s, 1), tc = s => stamp(s, 2);
// The timeline maths and the picture itself (video-compose.js), working on this page's edit.
const C = createComposer(S, { video: vid, live: () => S.fixPps || controlDrag, noMerge: () => E.noMerge, accent: () => cssColor('--acc') });
const { segLen, total, startOf, locate, tlOf, tlNext, pieces, EV, prepEvents, fade, trackFresh, trackAt, wrap, capIndex, layout, follow, viewAt, drawFrame, frameKey } = C;
let raf = 0, mounted = false;
const requestFrame = () => { if (mounted && !raf) raf = requestAnimationFrame(frame); };
const redraw = () => { S.dirty = true; requestFrame(); };
const host = u => { try { return new URL(u).host; } catch { return u || ''; } };
const docName = () => nameIn.value.trim() || 'Recording';
const idle = () => new Promise(r => setTimeout(r));
let MB = null;
const loadMB = async () => MB || (MB = await import('./mb.min.js'));
const openInput = M => new M.Input({ formats: [M.MP4, M.WEBM, M.MATROSKA], source: new M.BlobSource(S.rec.blob) });

/* ---------- marks that follow what they cover ---------- */
// A mark can follow the content under it, so a blur stays on a name or an email while the page scrolls (track.js finds the
// offsets). Offsets are stored by recording time, so later cuts and speed changes don't disturb them.
async function trackMark(m) { const { trackMark: run } = await import('./track.js'); return run(E, m); }
async function followMark() {
  const m = S.sel?.k === 'mark' ? S.marks[S.sel.i] : null; if (!m || S.busy) return;
  try {
    if (!await task('Following the mark', () => trackMark(m))) return toast('Stopped following');
    commit(); renderAll();
    const moved = Math.max(...m.track.pts.map(p => Math.hypot(p.dx * S.vw, p.dy * S.vh)));
    toast(moved < 2 ? 'What this mark covers doesn’t move' : `The mark now follows what it covers (up to ${Math.round(moved)} px)`, { tone: 'ok' });
  } catch (e) { toast('Couldn’t follow: ' + e.message, { tone: 'err' }); }
}

/* ---------- playback ---------- */
// Heard through the same mixer an export uses (editor-sound.js).
const sound = createSound({ S, vid, mus, loadMB, openInput, segLen, total, redraw, strips: () => strips(), toast }), { A, monitor } = sound, audio = () => sound.start();
// Follow the edited source clock, including cuts, speed changes, pauses and reverse shuttle.
function previewCamera(src) {
  if (!cameraVisible(S.camera, EV.layouts, src) || camVid.readyState < 1 || camVid.error ||
      (Number.isFinite(camVid.duration) && src > camVid.duration + .05)) { camVid.pause(); return null; }
  const playing = S.playing && S.shuttle > 0;
  if (!playing) camVid.pause();
  if (!camVid.seeking && Math.abs(camVid.currentTime - src) > (playing ? .075 : .012)) camVid.currentTime = src;
  if (playing && !camVid.ended) {
    if (camVid.playbackRate !== vid.playbackRate) camVid.playbackRate = vid.playbackRate;
    if (camVid.paused) camVid.play().catch(() => {});
  }
  return camVid.seeking || camVid.readyState < 2 ? null : camVid;
}
camVid.onloadeddata = camVid.onseeked = redraw;
camVid.onerror = () => toast('The camera track could not be previewed. The screen recording is still available.', {tone:'err'});
let lastNow = 0;
const resetClock = () => { lastNow = performance.now(); };
const rateOf = g => Math.min(16, g.rate * Math.max(1, S.shuttle));
function enter(i) { // start playing clip i (a recording clip or a title card)
  S.ci = i; const g = S.segs[i];
  if (g.card) vid.pause();
  else { vid.currentTime = g.s; sound.cut(); vid.playbackRate = rateOf(g); if (S.playing) vid.play().catch(() => { }); }
  monitor();
}
function advance(now) {
  const dt = Math.min(.1, Math.max(0, (now - lastNow) / 1000)); lastNow = now;
  const g = S.segs[S.ci];
  if (g.card) {
    S.t += dt * Math.max(1, S.shuttle); const end = startOf(S.ci) + g.dur;
    if (S.t >= end - 1e-3) { if (S.ci < S.segs.length - 1) { S.t = end; enter(S.ci + 1); } else { S.t = total(); return false; } }
    return true;
  }
  if (vid.ended || vid.currentTime >= g.e - 0.03) {
    if (S.ci < S.segs.length - 1) { enter(S.ci + 1); S.t = startOf(S.ci); return true; }
    S.t = total(); return false;
  }
  S.t = startOf(S.ci) + Math.max(0, vid.currentTime - g.s) / g.rate; return true;
}
// Seeks are coalesced: while the video is still seeking, only the newest request is kept, so scrubbing stays smooth.
// Recordings that are slow to seek in show a small preview copy while you move (proxy.js). The original's exact frame replaces
// it as soon as you stop. S.exact says whether what is on screen is that frame.
let seekTo = null, seekP = null, proxy = null, quick = null, quickAsk = 0, settleT = 0, holdExact = 0;
const dropQuick = () => { quick?.frame.close(); quick = null; };
const timeBox = $('#time');
function exact(state, why = '') { if (S.exact === state) return; S.exact = state; timeBox.classList.toggle('settling', state === false); timeBox.classList.toggle('failed', state === null); timeBox.dataset.tip = state === null ? why : ''; }
async function settle() {
  while (seekTo != null) {
    const s = seekTo; seekTo = null;
    try { await seeked(vid, s); if (seekTo == null) { dropQuick(); exact(true); } }
    catch (e) {
      if (e.kind === 'moved' || seekTo != null) continue;
      exact(null, 'This frame hasn’t loaded'); toast('This frame hasn’t loaded. The preview shows an earlier one.', { tone: 'err', action: { label: 'Try again', run: () => seekTl(S.t) } });
    }
    redraw();
  }
  seekP = null;
}
async function quickFrame(s) {
  const n = ++quickAsk, r = await proxy.frame(s); if (!r) return; if (n !== quickAsk || S.exact === true || S.playing) { r.frame.close(); return; }
  dropQuick(); quick = { ...r, src: s }; redraw();
}
// Which picture stands for the recording right now: the element, or the preview copy while the element is catching up.
const shown = () => quick && S.exact !== true && !S.playing ? quick.frame : vid;
function seekTl(t) {
  t = clamp(t, 0, total()); const l = locate(t); S.ci = l.i; S.t = t;
  if (l.card) vid.pause();
  else {
    vid.playbackRate = rateOf(S.segs[l.i]); seekTo = l.src; exact(false);
    clearTimeout(settleT); const moving = inner.classList.contains('scrub') || performance.now() - holdExact < 140; holdExact = performance.now();
    // Decoding the original at every step of a drag would hold up the preview. It starts once the pointer rests or lets go.
    if (proxy?.have && moving) { quickFrame(l.src); settleT = setTimeout(() => { seekP ||= settle(); }, 130); }
    else { if (proxy?.have) quickFrame(l.src); seekP ||= settle(); }
  }
  monitor(); sound.cut(); sound.sync(l.card ? null : l.src); syncMusic(true); redraw();
  return seekP || Promise.resolve();
}
async function play(shuttle = 1) {
  if (!S.rec || S.busy) return;
  await audio(); if (S.t >= total() - .05) await seekTl(0);
  if (seekTo != null) { clearTimeout(settleT); seekP ||= settle(); await seekP; } proxy?.pause(true);
  const g = S.segs[S.ci]; S.playing = true; dropQuick(); exact(true); requestFrame(); S.shuttle = shuttle; resetClock(); monitor();
  if (!g.card) { vid.playbackRate = rateOf(g); await vid.play().catch(() => { }); }
  syncMusic(true); playIcon();
}
function pause() { proxy?.pause(false); camVid.pause(); vid.pause(); mus.pause(); S.playing = false; S.shuttle = 0; sound.sync(null); playIcon(); redraw(); thumbs.pump(); }
const toggle = () => S.playing ? pause() : play();
// J, K, L: shuttle back, stop, forward; pressing again doubles the speed (up to 8×). Backwards steps through frames, silently.
function shuttle(dir) {
  if (!S.rec) return;
  if (!dir) return pause();
  const next = Math.sign(S.shuttle) === dir && S.playing ? clamp(S.shuttle * 2, -8, 8) : dir;
  if (next > 0) { S.shuttle = next; if (S.playing && !vid.paused) { vid.playbackRate = rateOf(S.segs[S.ci]); syncMusic(true); } else play(next); return; }
  camVid.pause(); vid.pause(); mus.pause(); sound.sync(null); S.playing = true; requestFrame(); S.shuttle = next; resetClock(); playIcon();
}
// Background music follows the timeline, loops, and fades out over the last 1.5 seconds; it stays quiet while shuttling.
function syncMusic(force) {
  if (!S.music || !mus.src || !isFinite(mus.duration) || !mus.duration) { mus.pause(); return; }
  const T = total(), want = S.t % mus.duration;
  sound.setMusic(clamp(S.music.vol * Math.min(1, (T - S.t) / 1.5), 0, 1), !!S.music.duck);
  if (!S.playing || S.shuttle !== 1) { mus.pause(); return; }
  if (force || Math.abs(mus.currentTime - want) > .35) mus.currentTime = want;
  if (mus.paused) mus.play().catch(() => { });
}
let lastPaint = -Infinity, lastCost = 0, controlDrag = false, idleDrag;
function busyPreview() {
  clearTimeout(idleDrag); controlDrag = true;
  idleDrag = setTimeout(()=> { controlDrag = false; redraw(); },145);
}
const before = $('#before');
function previewSource(source) {
  if (before.hidden) return;
  if (before.width !== 720) { before.width = 720; before.height = Math.round(720 * S.vh / S.vw); }
  const c = before.getContext('2d');
  const pic = shown(); if (source != null && (pic !== vid || vid.readyState >= 2)) c.drawImage(pic, 0, 0, before.width, before.height);
  else { c.fillStyle = '#101114'; c.fillRect(0, 0, before.width, before.height); }
}
function frame(now) {
  raf = 0;
  if (S.playing && !S.busy) {
    if (S.shuttle < 0) { const dt = Math.min(.1, (now - lastNow) / 1000); lastNow = now; const t = S.t + S.shuttle * dt; if (t <= 0) pause(); seekTl(Math.max(0, t)); }
    else if (!advance(now)) pause(); else { syncMusic(false); sound.sync(S.segs[S.ci]?.card || vid.seeking ? null : vid.currentTime); }
  }
  if (!S.busy && (S.dirty || (S.playing && now - lastPaint >= 1000 / Math.min(60, Math.max(30, S.fps)) - 1.5))) {
    const start = performance.now(), g = S.segs[S.ci], src = S.playing && S.shuttle > 0 && !g?.card ? vid.currentTime : locate(S.t).src;
    const moving = inner.classList.contains('scrub') || S.fixPps || controlDrag || S.drag;
    const maxSide = moving ? (lastCost > 17 ? 640 : 960) : S.playing ? (lastCost > 13 ? 960 : 1280) : 1920;
    const camera=previewCamera(src);
    if (S.tab==='formats' && inspecting()) drawFormats(now,src,camera);
    drawFrame(cv, S.t, maxSide, true, 2, shown(), src, S.view, camera);
    previewSource(src); S.dirty = false; syncTime(); paintBar();
    lastPaint = now; lastCost = lastCost * .92 + (performance.now() - start) * .08;
  }
  if (S.playing && !S.busy) requestFrame();
}
// The toolbar beside the mark or text that is selected, while it is on the picture.
const ctxbar = rendering ? null : contextBar($('#stage'));
function paintBar() {
  const k = S.sel?.k, m = k === 'mark' ? S.marks[S.sel.i] : k === 'text' ? S.texts[S.sel.i] : null, on = m?._cb && S.t >= m.t0 && S.t <= m.t1 && !S.playing && !S.busy && !S.drag && !covering && !(k === 'mark' && locate(S.t).card); cv.tabIndex = on ? 0 : -1; if (!ctxbar) return; if (!on) return ctxbar.hide();
  const a = $('#stage').getBoundingClientRect(), b = cv.getBoundingClientRect(), z = b.width / cv.width, x = b.left - a.left, y = b.top - a.top, caps = cv._L?.boxes?.filter(q => q.name === 'Caption').map(q => [x + q.x * z, y + q.y * z, x + (q.x + q.w) * z, y + (q.y + q.h) * z]) || [];
  ctxbar.show(`${k}${S.sel.i}/${S.ver}`, [x + m._cb[0] * z - 6, y + m._cb[1] * z - 6, x + m._cb[2] * z + 6, y + m._cb[3] * z + 6], () => [
    { label: 'Properties', icon: 'sliders-horizontal', run: () => { S.tab = TAB_OF[k]; pane.set('side', true, { focus: true }); buildRail(); buildPanel(); } }, k === 'mark' && m.type !== 'step' && { label: m.track ? 'Stop following' : 'Follow what it covers', icon: 'scan-eye', run: () => { if (!m.track) return followMark(); delete m.track; commit(); renderAll(); } },
    '|', { label: 'Duplicate', icon: 'copy-plus', run: () => { const list = k === 'mark' ? S.marks : S.texts, { _cb, _of, track, ...copy } = m, d = .03; list.push(structuredClone(k === 'mark' ? { ...copy, x1: m.x1 + d, x2: m.x2 + d, y1: m.y1 + d, y2: m.y2 + d } : { ...copy, y: clamp(m.y + .08, 0, 1) })); S.sel = { k, i: list.length - 1 }; commit(); renderAll(); } }, { label: 'Delete', icon: 'trash-2', keys: 'Del', danger: true, run: delSel }], caps);
}
// The same without a pointer: arrows move the selected mark or text, Shift moves further, Alt resizes a mark.
cv.addEventListener('keydown', e => {
  const k = S.sel?.k, m = k === 'mark' ? S.marks[S.sel.i] : k === 'text' ? S.texts[S.sel.i] : null, d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!m || !d || e.ctrlKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); const n = (e.shiftKey ? .02 : .002), [dx, dy] = d.map(v => v * n);
  if (k === 'text') { m.x = clamp(m.x + dx, 0, 1); m.y = clamp(m.y + dy, 0, 1); } else { if (m.track) return toast('Stop following first, then move the mark.'); if (!e.altKey) { m.x1 += dx; m.y1 += dy; } m.x2 += dx; m.y2 += dy; } redraw(); clearTimeout(cv._nudge); cv._nudge = setTimeout(() => { commit(); buildTL(); }, 350);
});
let nowRow = -1;
const [timeNow, timeAll] = $('#time').children;
function syncTime() {
  timeNow.textContent = tc(S.t); timeAll.textContent = tc(total());
  const x = S.t * S.pps; $('#ph').style.translate = x + 'px';
  const sx = x + GUTTER; if (S.playing && (sx > scroller.scrollLeft + scroller.clientWidth - 30 || sx < scroller.scrollLeft)) scroller.scrollLeft = sx - 40;
  if (S.tab === 'camera' && S.camera) {
    const src=locate(S.t).src, valid=cameraVisible(S.camera,EV.layouts,src);
    for(const b of panel.querySelectorAll('.camera-moves button')) if(b.disabled===valid) b.disabled=!valid;
    if (src!=null && !S.drag && !controlDrag) {
      const size=panel.querySelector('.camera-size');
      const next=Math.round(cameraAt(S.camera,src).size);
      if (size && Number(size.querySelector('input').value)!==next) {
        const r=size.querySelector('input');
        r.value=next; r.style.setProperty('--p',((next-10)/55*100)+'%');
        size.querySelector('output').textContent=next+'%';
      }
    }
  }
  if (S.tab === 'zoom' && S.sel?.k === 'zoom') {
    const pts = S.zooms[S.sel.i]?.pts;
    if (pts) panel.querySelectorAll('.kstrip button').forEach((b,i) => {
      const value = String(Math.abs(S.t-pts[i]?.t) <= .5/S.fps);
      if (b.getAttribute('aria-pressed') !== value) b.setAttribute('aria-pressed', value);
    });
  }
  if (S.tab === 'captions') { // keep the phrase being spoken highlighted in the transcript
    const l = locate(S.t), i = l.card ? -1 : capIndex(l.src);
    if (i !== nowRow) { panel.querySelector('.ph.now')?.classList.remove('now'); panel.querySelector(`.ph[data-i="${i}"]`)?.classList.add('now'); nowRow = i; }
  }
}
const playIcon = () => { const b = $('#play'); if (!b) return; b.replaceChildren(icon(S.playing ? 'pause' : 'play')); b.dataset.tip = S.playing ? 'Pause' : 'Play'; b.setAttribute('aria-label', b.dataset.tip); };

/* ---------- history ---------- */
const snap = () => JSON.stringify({ segs: S.segs, zooms: S.zooms, texts: S.texts, marks: S.marks, tr: S.tr, formats:S.formats, camera: S.camera, look: S.look, fx: S.fx, cap: S.cap, guide: S.guide, music: S.music, mix: S.mix, privacy: S.privacy || undefined }, (k, v) => k[0] === '_' ? undefined : v);
const saveNote = $('#saved');
// Inside a project: which branch this edit belongs to and the version it is based on. Null for the Library edit.
let CTX = null, writer = null;
const openContext = c => { const hash = contextHash({ asset: S.rec.id, ...c }); if (location.hash === hash) location.reload(); else location.hash = hash; };
async function flushSave() { saveTyping(); if (guard.pending) await guard.retry(); }
// A first cut is put together in a story, out of clips, titles and held frames, so this recording and its edit stay as they are.
async function firstCut() {
  if (S.busy || !S.rec) return; if (!CTX && !await dialog({ title: 'Suggest first cut', text: 'This makes a story from the recording in a new project and suggests edits there. You can play each one before you apply it. The recording and its edit stay as they are.', actions: [{ label: 'Cancel', value: false }, { label: 'Make a story', value: true, primary: true }] })) return;
  try {
    await flushSave(); const PS = await import('./project-store.js'), SM = await import('./story-model.js'), id = S.rec.id; let ctx = CTX && { project: CTX.project, branch: CTX.branch }; if (!ctx) { const p = await PS.addProject(PS.newProject(docName(), [id])); ctx = { project: p.id, branch: (await PS.openBranch(p.id)).branch.id }; }
    const at = await PS.readAssetEdit(ctx, id), r = await PS.readStory(ctx), story = r.story ? SM.checkStory(r.story) : SM.emptyStory(docName()); if (!story.scenes.some(s => s.asset === id)) { const next = SM.insert(story, SM.clipsOf({ id, duration: S.dur }, at.source, S)); await PS.saveStory(ctx, next, { head: r.head, base: r.base, sources: SM.sourcesOf(next) }); }
    location.href = 'story.html' + contextHash(ctx) + '&cut=1';
  } catch (e) { console.warn(e); toast(e.message || 'The story couldn’t be made. Try again.', { tone: 'err' }); }
}
const guard = editGuard(message => {
  saveNote.textContent=message;
}, (copy,retry) => toast(copy ? 'Couldn’t save. A recovery copy is on this device.' : 'Storage full. Keep this tab open and free up space.',
  {tone:'err', ms:0, action:{label:'Retry',run:retry}}), {
  write: (id, state) => writer ? writer(id, state) : chrome.storage.local.set({['edit_'+id]: state}),
  slot: id => CTX?.slot || id, base: () => CTX?.base,
  conflict: async (draft, settle) => (await import('./project-bar.js')).resolveConflict(CTX, { asset: S.rec.id, kind: 'video', draft, source: CTX.source, settle, go: openContext })
});
saveNote.onclick=()=>guard.retry();
const persist = o => {
  if (rendering || !S.rec) return;
  return guard.save(S.rec.id,{ ...o, view:S.view });
};
// Text fields update the model before change/blur. Protect uncommitted typing too.
let typingTimer=0;
function saveTyping() {
  if (!typingTimer) return;
  clearTimeout(typingTimer); typingTimer=0;
  if (S.rec && !rendering) persist(JSON.parse(snap()));
}
if(!rendering) {
  panel.addEventListener('input', e=>{
    if(!e.target.matches('textarea,input[type="text"],input[type="number"]')) return;
    clearTimeout(typingTimer); typingTimer=setTimeout(saveTyping,220);
  });
  const onHide=()=>{saveTyping();guard.checkpoint();};
  addEventListener('pagehide',onHide);
  document.addEventListener('visibilitychange',()=>{if(document.hidden) onHide();});
}
function commit() {
  clearTimeout(typingTimer); typingTimer = 0;
  const s = snap(); S.ver++;
  if (S.hist[S.hi] !== s) { S.hist = S.hist.slice(0, S.hi + 1); S.hist.push(s); if (S.hist.length > 80) S.hist.shift(); S.hi = S.hist.length - 1; }
  persist(JSON.parse(s)); syncUndo();
}
const syncUndo = () => { $('#undo').disabled = S.hi <= 0; $('#redo').disabled = S.hi >= S.hist.length - 1; };
function restore(i) {
  if (i < 0 || i >= S.hist.length || S.busy) return; S.hi = i; S.ver++; const o = JSON.parse(S.hist[i]);
  Object.assign(S, { segs: o.segs, zooms: o.zooms, texts: o.texts, marks: o.marks, tr: o.tr, formats:o.formats || {}, camera: o.camera, look: o.look, fx: o.fx, cap: o.cap, guide: o.guide, music: o.music, mix: mixOf(o.mix), privacy: o.privacy || null }); sound.apply();
  prepEvents(S.rec); S.ci = clamp(S.ci, 0, S.segs.length - 1); S.sel = { k: 'seg', i: 0 }; seekTl(Math.min(S.t, total())); renderAll(); persist(o);
}
const undo = () => restore(S.hi - 1), redo = () => restore(S.hi + 1);
$('#undo').onclick = undo; $('#redo').onclick = redo;

/* ---------- editing ---------- */
const LISTS = ['zooms', 'texts', 'marks'];
// Removes [st, st+len) from the timeline: items inside go, items after move back.
function shiftItems(arr, st, len) {
  const en = st + len, out = [];
  for (const x of arr) {
    if (x.t0 >= st && x.t1 <= en) continue;
    if (x.t0 >= en) { x.t0 -= len; x.t1 -= len; }
    else if (x.t1 > st) { const a = x.t0 < st ? x.t0 : st, b = x.t1 > en ? x.t1 - len : st; x.t0 = a; x.t1 = b; if (b - a < .3) continue; }
    if (x.pts) { x.pts = x.pts.filter(p => p.t < st || p.t >= en).map(p => p.t >= en ? { ...p, t: p.t - len } : p); if (!x.pts.length) delete x.pts; }
    out.push(x);
  }
  return out;
}
// Opens a gap of len at time at: items from there on move later.
function insertShift(at, len) {
  for (const k of LISTS) for (const x of S[k]) { if (x.t0 >= at - 1e-6) { x.t0 += len; x.t1 += len; x.pts?.forEach(p => p.t += len); } else if (x.t1 > at) x.t1 += len; }
}
function splitHere() {
  const l = locate(S.t), g = S.segs[l.i]; if (g.card || l.src - g.s < .15 || g.e - l.src < .15) return;
  S.segs.splice(l.i, 1, { ...g, e: l.src }, { ...g, s: l.src }); S.sel = { k: 'seg', i: l.i + 1 }; commit(); renderAll();
}
function delSel() {
  const s = S.sel; if (!s || S.busy) return;
  if (s.k === 'cap') return cutPhrase(s.i);
  if (s.k === 'seg') {
    const g = S.segs[s.i]; if (!g || S.segs.length < 2) return;
    if (!g.card && S.segs.filter(x => !x.card).length < 2) return toast('Keep at least one clip of the recording');
    const st = startOf(s.i), len = segLen(g); S.segs.splice(s.i, 1);
    for (const k of LISTS) S[k] = shiftItems(S[k], st, len);
    S.sel = { k: 'seg', i: Math.max(0, s.i - 1) }; S.ci = clamp(S.ci, 0, S.segs.length - 1); seekTl(Math.min(S.t, total()));
  } else { S[{ zoom: 'zooms', text: 'texts', mark: 'marks' }[s.k]].splice(s.i, 1); S.sel = { k: 'seg', i: 0 }; }
  commit(); renderAll();
}
const at3 = () => { const T = total(), t0 = clamp(S.t, 0, Math.max(0, T - 1)); return [t0, Math.min(T, t0 + 3)]; };
function addZoom() { const [t0, t1] = at3(); S.zooms.push({ t0, t1, scale: 2, fx: .5, fy: .5 }); S.zooms.sort((a, b) => a.t0 - b.t0); S.sel = { k: 'zoom', i: S.zooms.findIndex(z => z.t0 === t0) }; S.tab = 'zoom'; commit(); renderAll(); }
function addText() {
  const [t0, t1] = at3(); S.texts.push({ text: 'Your text', t0, t1, x: .5, y: .85, size: 5, color: '#ffffff', bg: true }); S.sel = { k: 'text', i: S.texts.length - 1 }; S.tab = 'text'; commit(); renderAll();
  const f = panel.querySelector('textarea'); f?.focus(); f?.select();
}
// A title or colour card: 3 seconds at the playhead, at the start or at the end.
function addCard(where) {
  let idx;
  if (where === 'start') idx = 0; else if (where === 'end') idx = S.segs.length;
  else {
    const l = locate(S.t), g = S.segs[l.i];
    if (g.card) idx = l.i + 1;
    else if (l.src - g.s < .15) idx = l.i; else if (g.e - l.src < .15) idx = l.i + 1;
    else { S.segs.splice(l.i, 1, { ...g, e: l.src }, { ...g, s: l.src }); idx = l.i + 1; }
  }
  const at = startOf(idx), d = 3;
  S.segs.splice(idx, 0, { card: { text: idx === 0 ? docName() : 'Thanks for watching', sub: '', bg: 'look', wall: 'aurora', color: '#15171c', tc: '#ffffff', motion:'rise' }, dur: d, s: 0, e: 0, rate: 1 });
  insertShift(at, d); S.sel = { k: 'seg', i: idx }; S.tab = 'clip'; commit(); renderAll(); seekTl(at + .55);
}
function setCardDur(i, d) { const g = S.segs[i], old = g.dur, end = startOf(i) + old; d = clamp(d, .5, 30); if (d === old) return; g.dur = d; if (d > old) insertShift(end, d - old); else for (const k of LISTS) S[k] = shiftItems(S[k], end - (old - d), old - d); }
// Groups nearby clicks (and the typing that follows them) into zooms that glide from click to click.
function autoZoom() {
  const T = total(), pts = [];
  let lastClick = null;
  for (const e of EV.all) {
    if (e.k === 'click' && e.x != null) lastClick = e;
    if ((e.k === 'click' && e.x != null) || (e.k === 'type' && lastClick)) {
      const p = e.k === 'click' ? e : lastClick, t = tlOf(e.t);
      if (t != null && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) pts.push({ t, x: p.x, y: p.y });
    }
  }
  if (S.fx.motion) { let at = 0; const edges = []; for (const [i, g] of S.segs.entries()) { const n = S.segs[i + 1]; at += segLen(g); if (n && (g.card || n.card || Math.abs(n.s - g.e) > 1.5)) edges.push(at); } return placeZooms(planZooms(pts, { total: T, scale: S.fx.zscale, ramp: S.fx.ramp, edges })); }
  const groups = [];
  for (const p of pts) { const g = groups.at(-1); if (!g || p.t - g.last > 3) groups.push({ first: p.t, last: p.t, pts: [p] }); else { g.last = p.t; g.pts.push(p); } }
  const out = [];
  for (const g of groups) {
    const t0 = Math.max(0, g.first - .7), t1 = Math.min(T, g.last + 1.8), kf = [];
    for (const p of g.pts) { const l = kf.at(-1); if (l && Math.hypot(p.x - l.x, p.y - l.y) < .08) continue; kf.push({ t: Math.max(t0, p.t - .35), x: p.x, y: p.y }); }
    const prev = out.at(-1);
    if (prev && t0 < prev.t1) { prev.t1 = t1; prev.pts.push(...kf); continue; }
    out.push({ t0, t1, scale: S.fx.zscale, fx: kf[0].x, fy: kf[0].y, pts: kf, auto: true });
  }
  out.forEach(z => { if (z.pts.length < 2) delete z.pts; });
  return placeZooms(out);
}
// Suggested zooms fill the gaps between the ones placed by hand, never the other way round.
function placeZooms(out) {
  const manual = S.zooms.filter(z => !z.auto);
  const keep = out.filter(o => !manual.some(z => z.t0 < o.t1 && z.t1 > o.t0));
  S.zooms = manual.concat(keep).sort((a, b) => a.t0 - b.t0);
  if (S.sel?.k === 'zoom') S.sel = {k:'seg', i:S.ci};
  return keep.length;
}
function runAutoZoom() { const k = autoZoom(); commit(); renderAll(); toast(k ? `Added ${k} zoom${k > 1 ? 's' : ''} that follow your clicks` : 'No clicks to zoom on in the kept clips'); }
// Removes a stretch of the recording wherever the timeline uses it; zooms, texts and marks after it slide left with the video.
function cutSource(a, b) {
  let removed = 0;
  for (let i = S.segs.length - 1; i >= 0; i--) {
    const g = S.segs[i]; if (g.card) continue;
    const s = Math.max(a, g.s), e = Math.min(b, g.e); if (e - s < .05) continue;
    const parts = []; if (s - g.s > .05) parts.push({ ...g, e: s }); if (g.e - e > .05) parts.push({ ...g, s: e });
    if (!parts.length && S.segs.filter(x => !x.card).length < 2) continue; // never remove the last clip
    const st = startOf(i) + (s - g.s) / g.rate, len = (e - s) / g.rate;
    S.segs.splice(i, 1, ...parts); for (const k of LISTS) S[k] = shiftItems(S[k], st, len); removed += len;
  }
  return removed;
}
async function resetAll() {
  if (!await dialog({ title: 'Reset all edits?', text: 'Cuts, zooms, texts, marks and cards go back to the original recording. Undo can bring them back.', actions: [{ label: 'Cancel', value: false }, { label: 'Reset', value: true, danger: true }] })) return;
  S.segs = [{ s: 0, e: S.dur, rate: 1 }]; S.zooms = []; S.texts = []; S.marks = []; S.sel = { k: 'seg', i: 0 }; if (EV.clicks.length) autoZoom(); commit(); seekTl(0); renderAll();
}

/* ---------- step-by-step guide ---------- */
function steps() {
  const out = []; let lastUrl = null;
  EV.all.forEach((e, i) => {
    if (e.k === 'nav') {
      if (!e.url || e.url === lastUrl) return;
      const first = lastUrl === null; lastUrl = e.url;
      const t = Math.min(S.dur - .05, e.t + (first ? .3 : .9)); if (tlOf(t) == null) return;
      out.push({ i, t, kind: 'nav', text: first ? `Open ${e.title ? '“' + e.title + '”' : host(e.url)}` : `You are now on ${e.title ? '“' + e.title + '”' : host(e.url)}`, url: e.url });
      return;
    }
    if (e.k === 'pick' && e.x != null && tlOf(e.t) != null) {
      const prev = out.at(-1), from = prev?.kind === 'click' && prev.e.kind === 'select' && e.t - prev.t < 30 ? out.pop() : null;
      out.push({ i, t: Math.min(S.dur - .05, e.t + .3), kind: 'click', e, text: `Choose “${e.l}”${from?.e.l ? ` from “${from.e.l}”` : ''}` });
      return;
    }
    if (e.k !== 'click' || e.x == null || tlOf(e.t) == null) return;
    const prev = out.at(-1);
    if (prev?.kind === 'click' && prev.e.l === e.l && e.t - prev.e.t < .6) return; // double click
    let typed = false; for (let j = i + 1; j < EV.all.length; j++) { const n = EV.all[j]; if (n.k === 'type') { typed = true; break; } if (n.k === 'click' || n.k === 'nav') break; }
    out.push({ i, t: e.t, kind: 'click', e, text: stepText(e, typed) });
  });
  return out.map(s => ({ ...s, text: S.guide.texts[s.i] ?? s.text, off: !!S.guide.off[s.i] }));
}
// The second decoder serves one job at a time: timeline thumbnails and guide pictures queue up here.
let gReady = null, gQueue = Promise.resolve();
const onGvid = job => (gQueue = gQueue.then(async () => { gReady ||= new Promise(r => { gvid.onloadeddata = r; gvid.src = vid.src; }); await gReady; return job(); })).catch(() => null);
let stepPad = null;
const stepCanvas = (st, maxW = 1280) => onGvid(async () => {
  await seeked(gvid, clamp(st.kind === 'click' ? st.t - .12 : st.t, 0, Math.max(0, S.dur - .05)));
  const sc = Math.min(1, maxW / S.vw), W = Math.round(S.vw * sc), H = Math.round(S.vh * sc), c = h('canvas', { width: W, height: H }), g = c.getContext('2d');
  g.drawImage(coverPicture(gvid, coversAt(S.privacy, gvid.currentTime), stepPad ||= h('canvas')), 0, 0, W, H);
  if (st.kind === 'click') {
    const e = st.e, x = e.x * W, y = e.y * H, u = W / EV.cssW;
    if (e.r && e.r[2] > 0 && e.r[3] > 0) {
      const rx = e.r[0] * W - 6 * u, ry = e.r[1] * H - 6 * u, rw = e.r[2] * W + 12 * u, rh = e.r[3] * H + 12 * u;
      g.save(); g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.rect(0, 0, W, H); g.roundRect(rx, ry, rw, rh, 8 * u); g.fill('evenodd');
      g.strokeStyle = '#e0a33a'; g.lineWidth = 3 * u; rr(g, rx, ry, rw, rh, 8 * u); g.stroke(); g.restore();
    }
    g.save(); g.fillStyle = 'rgba(224,163,58,.35)'; g.strokeStyle = '#e0a33a'; g.lineWidth = 3 * u; g.beginPath(); g.arc(x, y, 14 * u, 0, 7); g.fill(); g.stroke(); g.restore();
  }
  return c;
});
const toBlob = (c, type = 'image/jpeg', q = .86) => new Promise(r => c.toBlob(r, type, q));
const stepPics = new Map();
async function stepPic(st, img) {
  if (!stepPics.has(st.i)) stepPics.set(st.i, stepCanvas(st, 360).then(async c => c && URL.createObjectURL(await toBlob(c, 'image/jpeg', .75))));
  const u = await stepPics.get(st.i); if (u) { img.src = u; img.classList.remove('skel'); }
}
async function improveSteps() {
  const list = steps().filter(s => !s.off); if (!list.length || S.busy) return;
  const out = await task('Improving the wording', () => rewriteSteps(list.map(s => s.text), { title: S.guide.title || docName() }));
  if (!out) return toast('The wording couldn’t be improved right now', { tone: 'err' });
  list.forEach((s, k) => { S.guide.texts[s.i] = out[k]; }); commit(); buildPanel();
  toast(`Reworded ${list.length} step${list.length > 1 ? 's' : ''}`, { tone: 'ok', action: { label: 'Undo', run: undo } });
}

/* ---------- chapters: one per page visited ---------- */
// From the recording's page changes, placed on the edited timeline (a page whose moment was cut is left out). The first starts at 0;
// pages less than 2 s apart (redirects, quick hops) become one chapter, named after where you ended up.
function chapters() {
  const out = []; let last = null;
  for (const e of EV.all) {
    if (e.k !== 'nav' || !e.url || e.url === last) continue; last = e.url;
    const t = tlOf(Math.min(S.dur, e.t)) ?? tlNext(e.t); if (t == null) continue; // a page change inside a cut starts where the video resumes
    const c = { t: out.length ? t : 0, src: e.t, title: e.title || host(e.url), url: e.url }, prev = out.at(-1);
    // quick hops are measured in recording time: a cut that brings two pages close together doesn't merge them
    if (prev && e.t - prev.src < 2) out[out.length - 1] = { ...c, t: prev.t }; else out.push(c);
  }
  return out;
}
function splitAtChapters() {
  const ch = chapters().slice(1); let n = 0;
  for (const c of ch.reverse()) { const l = locate(c.t), g = S.segs[l.i]; if (g.card || l.src - g.s < .15 || g.e - l.src < .15) continue; S.segs.splice(l.i, 1, { ...g, e: l.src }, { ...g, s: l.src }); n++; }
  if (!n) return toast('No page changes to split at');
  commit(); renderAll(); toast(`Split into ${n + 1} clips, one per page`);
}

/* ---------- the recording's sound: waveform, pauses ---------- */
// Read once, in the background, straight from the files (editor-sound.js): the peak and the mean power of every 10 ms, plus the
// loudness that counts as speech (thr, in dB; null when nothing stands out from the background). Null when there is no sound.
const audioStats = of => sound.stats(of);
// Quiet stretches, in recording seconds. Each pause keeps `pad` seconds at both ends.
async function findPauses(minLen = .8, pad = .2, of) {
  const st = await audioStats(of); if (!st) return null; if (st.thr == null) return [];
  const { db, hz, thr } = st, out = [];
  for (let w = 0; w < db.length;) {
    if (db[w] >= thr) { w++; continue; }
    let e = w; while (e < db.length && db[e] < thr) e++;
    const a = w / hz, b = Math.min(e / hz, S.dur); if (b - a >= minLen && b - a - 2 * pad >= .3) out.push([a + pad, b - pad]);
    w = e;
  }
  return out;
}
async function removePauses(review=false) {
  if (S.busy || !S.rec) return;
  const p = await task('Listening for pauses', () => findPauses());
  if (p === null) return toast('This recording has no sound, so there are no pauses to find');
  if (!p.length) return toast('No pauses longer than 0.8 s');
  let chosen=p;
  if (review===true) {
    const rows=p.map(([a,b])=>({a,b,at:pieces(a,b),check:h('input',{type:'checkbox',checked:true})})).filter(x=>x.at.length);
    if (!rows.length) return toast('The pauses are already cut.');
    const selection=h('p',{class:'hint',role:'status'});
    const update=()=>{
      const selected=rows.filter(x=>x.check.checked);
      const seconds=selected.reduce((sum,r)=>sum+r.at.reduce((n,[start,end])=>n+end-start,0),0);
      selection.textContent=selected.length+' selected · '+seconds.toFixed(1)+' s on the timeline';
    };
    const list=h('div',{class:'pause-list',onchange:update},rows.map(({at,check})=>
      h('label',{},check,h('span',{},tc(at[0][0])+' – '+tc(at[0][1])),h('small',{},at.length>1?'In '+at.length+' clips':(at[0][1]-at[0][0]).toFixed(1)+' s'))));
    const select=on=>{for(const row of rows) row.check.checked=on; update();}; update();
    const yes=await dialog({title:'Review pauses',text:'Select quiet stretches to trim. Each cut leaves 0.2 s at both ends. Duplicated clips share cuts.',
      body:h('div',{class:'stack'},selection,acts(btn('All',()=>select(true)),btn('None',()=>select(false))),list),
      actions:[{label:'Cancel',value:false},{label:'Remove selected',value:true,primary:true}]});
    if (!yes) return;
    chosen=rows.filter(x=>x.check.checked).map(({a,b})=>[a,b]);
    if(!chosen.length) return;
  }
  let removed = 0, count = 0; for (const [a, b] of [...chosen].reverse()) { const r = cutSource(a, b); if (r > 0) { removed += r; count++; } }
  if (!count) return toast('The pauses are already cut');
  S.sel = { k: 'seg', i: 0 }; commit(); renderAll(); await seekTl(Math.min(S.t, total()));
  E.lastPauses = { count, removed };
  toast(`Removed ${count} pause${count > 1 ? 's' : ''}, ${removed.toFixed(1)} s in all`, { tone: 'ok', action: { label: 'Undo', run: undo } });
}

/* ---------- captions and transcript ---------- */
// S.tr holds the phrases ([{ t0, t1, text }] in recording seconds), from the recording (`transcript`) or made here with on-device speech
// recognition (captions.js). Editing a phrase changes the edit; deleting one cuts its stretch from the video, like Remove pauses.
// What a subtitle file may contain, which is less than the list being edited when something is silenced.
const outCaptions = () => approvedCaptions(S.tr, S.privacy).map((p, i) => ({ ...p, i, at: pieces(p.t0, p.t1) })).filter(p => p.at.length);
const capList = () => S.tr.map((p, i) => ({ ...p, i, at: pieces(p.t0, p.t1) })).filter(p => p.at.length);
let capInfo = null;
const capState = () => capInfo ||= (async () => {
  const C = await import('./captions.js'), at = sound.both || await openInput(await loadMB()).getPrimaryAudioTrack().catch(() => null);
  return { sr: at ? await C.speechState() : 'unavailable', audio: !!at };
})();
// Plays the recording's sound, silently, into on-device speech recognition and keeps the phrases it hears, timed by the media clock.
async function transcribe(C) {
  // With a microphone track of its own, only the voice is listened to.
  const own = sound.both ? S.rec.tracks?.mic?.start || 0 : 0, el = new Audio(sound.both ? sound.mic.src : vid.src), ac = new AudioContext(), dest = ac.createMediaStreamDestination(), out = [];
  ac.createMediaElementSource(el).connect(dest);
  const ear = C.listen(dest.stream.getAudioTracks()[0], () => el.currentTime + own, out);
  try {
    await el.play();
    while (!el.ended && !S.cancel) { progress(clamp(el.currentTime / S.dur, 0, 1)); await new Promise(r => setTimeout(r, 200)); }
  } finally { el.pause(); await ear.stop(); ac.close(); }
  return S.cancel ? null : out.sort((a, b) => a.t0 - b.t0);
}
async function generateCaptions() {
  if (S.busy) return;
  const C = await import('./captions.js'), st = await capState();
  try {
    if (st.sr === 'unavailable') throw new Error('on-device speech recognition isn’t available in this browser');
    if (st.sr !== 'available' && !await task('Downloading the speech model', () => C.installSpeech())) throw new Error('the speech model didn’t download');
    capInfo = null;
    const out = await task('Generating captions', () => transcribe(C));
    if (!out) return toast('Stopped generating captions');
    S.tr = out; S.rec.transcript = out; await REC.put(S.rec); // speech belongs to the source; each project edits its own copy
     commit(); renderAll();
    toast(out.length ? `Made ${out.length} caption${out.length > 1 ? 's' : ''}` : 'No speech found in this recording', { tone: out.length ? 'ok' : '' });
    smartRename();
  } catch (e) { toast('Couldn’t make captions: ' + e.message, { tone: 'err' }); }
}
function cutPhrase(i) {
  const p = S.tr[i]; if (!p || S.busy) return;
  const r = cutSource(p.t0, p.t1); if (!r) return toast('That stretch can’t be cut: it’s the last of the recording');
  S.sel = { k: 'seg', i: 0 }; commit(); renderAll(); seekTl(Math.min(S.t, total()));
  toast(`Cut “${p.text.length > 32 ? p.text.slice(0, 30) + '…' : p.text}”`, { action: { label: 'Undo', run: undo } });
}

/* ---------- long tasks: a progress HUD with time left and Cancel ---------- */
const hud = $('#hud');
let hudT0 = 0;
async function task(label, run) {
  S.busy = true; S.cancel = false; proxy?.pause(true); hudT0 = performance.now();
  hud.replaceChildren(h('span', { class: 'spin' }), h('b', {}, label), h('progress', { class: 'bar', max: 1, value: 0, hidden: true }), h('span', { class: 'pct tnum' }),
    h('button', { class: 'btn sm', onclick: () => { S.cancel = true; hud.querySelector('.btn').disabled = true; } }, 'Cancel'));
  hud.hidden = false;
  try { return await run(); } finally { hud.hidden = true; S.busy = false; proxy?.pause(false); redraw(); thumbs.pump(); }
}
// p: 0…1 of the work done; the time left is estimated from the pace so far.
function progress(p) {
  const bar = hud.querySelector('progress'), pct = hud.querySelector('.pct'); if (!bar) return;
  bar.hidden = false; bar.value = p; const s = (performance.now() - hudT0) / 1000, left = p > .03 ? s * (1 - p) / p : null;
  pct.textContent = `${Math.round(p * 100)}%` + (left != null ? ` · ${left < 60 ? Math.ceil(left) + ' s' : Math.ceil(left / 60) + ' min'} left` : '');
}

/* ---------- inspector components ---------- */
const head = (title, text, ...acts) => h('header', {}, h('div', { class: 'hd' }, h('h2', {}, title), ...acts), text && h('p', {}, text));
const sec = (title, ...kids) => h('section', { class: 'sec' }, title && h('span', { class: 'eyebrow' }, title), ...kids);
const hint = text => h('p', { class: 'hint' }, text);
const btn = (label, run, { ic, cls = '', k, disabled } = {}) => h('button', { class: 'btn ' + cls, onclick: run, disabled }, ic && icon(ic), label, k && keys(k));
const acts = (...b) => h('div', { class: 'acts' }, b);
// A change from a control: saved to history, then the inspector, timeline and preview catch up.
const changed = () => { commit(); buildPanel(); buildTL(); redraw(); };
function slider(label, get, set, min, max, step = 1, unit = '') {
  const out = h('output', { class: 'tnum' }, get() + unit), r = h('input', { type: 'range', min, max, step, value: get(), 'aria-label': label || 'Value' });
  r.oninput = () => { busyPreview(); set(+r.value); out.textContent = r.value + unit; redraw(); buildTL(); }; r.onchange = commit;
  return h('label', { class: 'sl' }, h('span', {}, label, out), r);
}
const seg = (opts, cur, pick, label, cls = '') => h('div', { class: 'seg block ' + cls, role: 'group', 'aria-label': label },
  opts.map(([v, t, ic]) => h('button', { 'aria-pressed': String(cur === v), 'aria-label': ic && t, dataset: ic && { tip: t }, onclick: () => { pick(v); changed(); } }, ic ? icon(ic) : t)));
const toggleRow = (label, sub, get, set) => h('label', { class: 'row' }, h('span', { class: 'grow' }, label, sub && h('small', {}, sub)),
  h('span', { class: 'toggle' }, h('input', { type: 'checkbox', checked: get(), onchange: e => { set(e.target.checked); changed(); } }), h('i')));
const colorRow = (label, get, set) => h('label', { class: 'row' }, h('span', { class: 'grow' }, label), h('input', { type: 'color', value: get(), oninput: e => { set(e.target.value); redraw(); }, onchange: commit }));
const textField = (value, set, props = {}) => h('textarea', { class: 'field', rows: 1, value, oninput: e => { set(e.target.value); redraw(); buildTL(); }, onchange: commit, ...props });
const del = (label, run = delSel) => btn(label, run, { ic: 'trash-2', cls: 'ghost danger block', k: ['Del'] });
const note = text => h('div', { class: 'note' }, icon('info'), h('span', {}, text));
const noEvents = () => note('This recording has no click data. Record a tab or an area with this version of Attention to get automatic zoom, a smooth cursor, click effects and a step-by-step guide.');
const wallPick = (cur, pick) => h('div', { class: 'sws walls' }, WALL.list().map(w => {
  const c = h('canvas', { width: 96, height: 60 }); c.getContext('2d').drawImage(WALL.render(w.id, 192, 120), 0, 0, 96, 60);
  return h('button', { class: 'sw', 'aria-pressed': String(cur === w.id), 'aria-label': w.name, dataset: { tip: w.name }, onclick: () => { pick(w.id); changed(); } }, c);
}));
const MTOOLS = [['select', 'Select', 'mouse-pointer-2'], ['arrow', 'Arrow', 'move-up-right'], ['box', 'Box', 'square'], ['hl', 'Highlight', 'highlighter'], ['spot', 'Spotlight', 'focus'], ['blur', 'Blur', 'eye-off'], ['step', 'Step', 'list-ordered']];
const SPEEDS = [[.25, '¼×'], [.5, '½×'], [1, '1×'], [1.5, '1.5×'], [2, '2×'], [4, '4×']];
const selected = k => S.sel?.k === k ? S[{ zoom: 'zooms', text: 'texts', mark: 'marks' }[k]][S.sel.i] : null;
let aiReady = false, smoothTimer;

// Visual easing curves with numerical timing controls. Keep manual focus paths intact when regenerating click zooms.
function easings(z) {
  return h('div', { class:'ease-list', role:'group', 'aria-label':'Zoom easing' },
    [['smooth','Soft'],['cinema','Cinema'],['swift','Swift'],['linear','Linear']].map(([id, label]) => {
      const chart = h('canvas', {width:72, height:40, 'aria-hidden':'true'}), g = chart.getContext('2d');
      g.strokeStyle = cssColor('--acc-text'); g.lineWidth = 3; g.lineCap = 'round'; g.beginPath();
      for (let i = 0; i <= 56; i++) g.lineTo(5 + i * 62 / 56, 36 - 32 * curve(i / 56, id));
      g.stroke();
      return h('button', {'aria-pressed':String((z.ease || S.fx.ease) === id), onclick:() => {
        z.ease = id; z.auto = false; changed();
      }}, chart, label);
    }));
}
function motionControls(z) {
  return sec('Focus path', hint('Click to add a point. In Original, drag any point on the path or choose its time below.'),
    h('div', {class:'kstrip'}, (z.pts || []).map((p, i) => h('button', { class:'btn sm tnum',
      'aria-label':'Keyframe at ' + tc(p.t), 'aria-pressed':String(Math.abs(S.t - p.t) <= .5 / S.fps),
      onclick:() => { pause(); seekTl(p.t); buildPanel(); },
    }, tc(p.t)))),
    acts(btn('Add point', () => {
      const t = clamp(S.t, z.t0, z.t1), f = focusOf(z, t, S.fx.ease);
      pause(); seekTl(t); putPoint(z,t,...f,S.fps); changed();
    }, {ic:'plus', cls:'sm'}),
    btn('Remove point', () => {
      const i = z.pts?.findIndex(p => Math.abs(S.t - p.t) <= .5 / S.fps) ?? -1;
      if (i < 0) return toast('Choose a keyframe time first.');
      z.pts.splice(i,1); z.auto = false;
      if (z.pts.length === 1) { z.fx = z.pts[0].x; z.fy = z.pts[0].y; delete z.pts; }
      if (!z.pts?.length) delete z.pts;
      changed();
    }, {ic:'minus', cls:'sm', disabled:!z.pts?.length})),
    btn('Set point coordinates…',async()=>{
      pause();
      const t=clamp(S.t,z.t0,z.t1), pos=focusOf(z,t,S.fx.ease);
      const fields=['Horizontal','Vertical'].map((label,i)=>h('input',{class:'field',type:'number','aria-label':label+' percent',min:0,max:100,step:.1,value:Math.round(pos[i]*1000)/10}));
      if(!await dialog({title:'Focus point at '+tc(t),text:'Position on the original recording, measured from the top left in percent.',
        body:h('div',{class:'stack'},fields.map((field,i)=>h('label',{class:'row'},i?'Vertical':'Horizontal',field))),
        actions:[{label:'Cancel',value:false},{label:'Apply',primary:true,value:true}]})) return;
      if(fields.some(f=>!f.value || !f.checkValidity())) return toast('Both coordinates must be between 0 and 100.');
      putPoint(z,t,+fields[0].value/100,+fields[1].value/100,S.fps); seekTl(t); changed();
    },{cls:'sm ghost block'}),
    easings(z),
    slider('Zoom transition', () => z.ramp ?? .6, v => {z.ramp=v; z.auto=false;}, .1, 1.5, .1, ' s'),
    slider('Pan duration', () => z.glide ?? .7, v => {z.glide=v; z.auto=false;}, .1, 2, .1, ' s'));
}
// A style sets the same values as the controls below it. Zooms placed by hand are left alone.
function setMotion(id) {
  if (id === 'off') S.fx.still = true;
  else { S.fx = applyMotion({ ...S.fx, still: false }, id, S.fx.motion === id ? S.fx.power : 100); prepEvents(S.rec); C.refollow(); if (EV.clicks.length) autoZoom(); }
  changed(); toast(id === 'off' ? 'Suggested motion is off. Your own zooms stay.' : motionOf(id).name + ' motion', { action: { label: 'Undo', run: undo } });
}
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)'); let fullMotion = false;
const quietPreview = () => { S.calm = lessMotion.matches && !fullMotion ? true : undefined; C.refollow(); }; quietPreview(); lessMotion.onchange = () => { quietPreview(); if (mounted) { buildPanel(); redraw(); } };
function motionStyles() {
  const m = motionOf(S.fx.motion), on = !S.fx.still;
  return [sec('Motion style', h('div', { class: 'demo-list' }, MOTION.map(x => h('button', { class: 'demo', 'aria-pressed': String(on && S.fx.motion === x.id), onclick: () => setMotion(x.id) }, icon({ subtle: 'minus', professional: 'zoom-in', cinematic: 'clapperboard' }[x.id]), h('b', {}, x.name), h('small', {}, x.text)))),
      on && m && slider('Strength', () => S.fx.power ?? 100, v => { S.fx = applyMotion(S.fx, S.fx.motion, v); for (const z of S.zooms) if (z.auto) z.scale = S.fx.zscale; }, 0, 100, 5, '%'),
      toggleRow('Suggested motion', 'Zooms, click effects and trails from your clicks. Zooms you placed stay.', () => on, v => { S.fx.still = !v; C.refollow(); })),
    on && sec('Around the action', toggleRow('Dim the surroundings', 'Darkens around what a zoom looks at', () => !!S.fx.dim, v => { S.fx.dim = v ? dimFor(S.fx) : 0; }), S.fx.dim > 0 && slider('Dimming', () => S.fx.dim, v => { S.fx.dim = v; }, 5, 60, 1, '%'),
      toggleRow('Magnifier instead of zooming', 'The page stands still and the detail is enlarged beside itself', () => !!S.fx.lens, v => { S.fx.lens = v ? 2 : 0; C.refollow(); }), S.fx.lens > 0 && slider('Magnification', () => S.fx.lens, v => { S.fx.lens = v; }, 1.5, 4, .1, '×'),
      EV.hasCursor && slider('Pointer trail', () => S.fx.trail || 0, v => { S.fx.trail = v; }, 0, 100, 5, '%'), toggleRow('Make room', 'Captions and the camera move aside when they would cover what is shown', () => !!S.fx.clear, v => { S.fx.clear = v; })),
    sec('Less movement', toggleRow('In finished files', 'Jumps instead of gliding, for viewers who prefer it', () => !!S.fx.calm, v => { S.fx.calm = v; C.refollow(); }), lessMotion.matches && toggleRow('Full movement in this preview', 'Your system asks for less movement. Finished files are not affected.', () => fullMotion, v => { fullMotion = v; quietPreview(); }))];
}
function demoPresets() {
  const styles = [
    ['Walkthrough','Balanced zooms and clear click cues','mouse-pointer-click',1.7,'smooth',52,0,true,true],
    ['Showcase','Slow movement and a soft cursor trail','clapperboard',2.1,'cinema',78,32,false,false],
    ['Tutorial','Precise motion and shortcut labels','keyboard',1.4,'swift',24,0,true,true],
  ];
  return sec('Demo presets', h('div',{class:'demo-list'},styles.map(([label,desc,ic,zscale,ease,smooth,blur,clicks,keys]) =>
    h('button',{class:'demo',onclick:() => {
      Object.assign(S.fx, {zscale,ease,smooth,blur,clicks,keys,cursor:EV.hasCursor,motion:undefined,ramp:undefined,ring:false,still:false});
      prepEvents(S.rec); if (EV.clicks.length) autoZoom(); changed(); toast(label + ' applied', {action:{label:'Undo', run:undo}});
    }},icon(ic),h('b',{},label),h('small',{},desc)))));
}

/* ---------- inspector panels ---------- */
// Small canvases reuse the current decoded frames. Drawing them first ensures that
// all hit-testing coordinates are then populated by the full-size main preview.
let areaMap = null, areaPad = null;
let formatPreviews = [], lastFormats = -Infinity, warning;
function drawFormats(now, src, camera) {
  if (!formatPreviews.length || (S.playing && now-lastFormats < (lastCost>14?250:135))) return;
  lastFormats=now;
  const notes=[];
  for (const {id,canvas,tile} of formatPreviews) {
    drawFrame(canvas,S.t,240,false,2,vid,src,id,camera);
    const L=canvas._L, alerts=[...L.issues, ...issues(L.boxes,L.W,L.H)], own=ownFormat(id).length;
    tile.dataset.issue=String(alerts.length>0); tile.dataset.own=String(!!own);
    const label=formatTitle(id) + (own ? ' · Changed' : ' · Linked') + (alerts.length ? ' · '+alerts.join(', ') : '');
    tile.setAttribute('aria-label',label);
    tile.dataset.tip=label;
    if (alerts.length) notes.push({id, text:formatTitle(id)+' · '+alerts.join(', ')});
  }
  if (areaMap?.isConnected && !S.playing) areaMap.repaint();
  const msg=JSON.stringify(notes); if (warning.dataset.msg===msg) return; warning.dataset.msg=msg;
  warning.replaceChildren(...notes.map(n=>h('div',{class:'format-note'},h('span',{},n.text),S.view!==n.id && h('button',{class:'btn sm',onclick:()=>setView(n.id)},'Adjust framing')))); warning.hidden=!notes.length;
}
// What a format has of its own. Everything else follows the shared settings, and each can be put back alone.
const FORMAT_KEYS = [['layout','Layout'],['divide','Divider'],['title','Title'],['subject','Focus area'],['zoom','Zoom'],['x','Horizontal'],['y','Vertical'],['fixed','Follow focus']];
const ownFormat = id => FORMAT_KEYS.filter(([k]) => { const v = S.formats[id]?.[k]; return v !== undefined && v !== '' && v !== false && !(k==='zoom' && v===100) && !((k==='x'||k==='y') && !v); });
// The area that matters is shared by every format, unless a format has its own.
function focusArea(id) {
  const row=S.formats[id]||{}, area=()=>S.formats[id]?.subject||S.formats.subject, mine=()=>!!S.formats[id]?.subject, src=()=>locate(S.t).src;
  const put=r=>{ const old=area(), next=r && {...r, ...old?.t0!=null && {t0:old.t0}, ...old?.t1!=null && {t1:old.t1}}; if(mine()) S.formats[id].subject=next||undefined; else if(next) S.formats.subject=next; else delete S.formats.subject; };
  const map=areaMap=subjectMap({ratio:S.vw/S.vh, get:area, set:(r,done)=>{ const here=document.activeElement===map; put(r); if(!done) return redraw(); changed(); if(here) areaMap.focus({preventScroll:true}); }, paint:c=>{ c.width=480; c.height=Math.round(480*S.vh/S.vw); flatFrame(c); }});
  const a=area(), edge=(k,v)=>{ const x={...area(),[k]:v}; if(x.t0!=null && x.t1!=null && x.t1<=x.t0+.2) return toast('The end has to come after the start.'); put(null); if(mine()) S.formats[id].subject=x; else S.formats.subject=x; changed(); }, limited=a && (a.t0!=null || a.t1!=null);
  return sec('Focus area', map, hint(a ? 'Drag to move it, or draw a new one. Every linked format keeps it in view.' : 'Drag over the part that matters. Every linked format keeps it in view.'),
    a && toggleRow('Only part of the video','Follow the cursor and zooms for the rest',()=>!!limited,v=>{ const {t0,t1,...r}=area(); void t0; void t1; const s=src()||0, x=v?{...r,t0:s,t1:Math.min(S.dur,s+4)}:r; if(mine()) S.formats[id].subject=x; else S.formats.subject=x; }),
    limited && h('div',{class:'acts'},btn(`From ${fmtT(a.t0??0)}`,()=>edge('t0',src()??0)),btn(`To ${fmtT(a.t1??S.dur)}`,()=>edge('t1',src()??S.dur))), limited && hint('Press From or To to use the moment shown.'),
    a && toggleRow('Same in every format','Turn off to frame this format by itself',()=>!row.subject,v=>{ if(v) delete S.formats[id].subject; else (S.formats[id] ||= {}).subject={...S.formats.subject}; }),
    a && btn('Clear the area',()=>{put(null);changed();},{ic:'x',cls:'ghost block'}));
}
// The recording by itself, with its covers and marks: no zoom, backdrop or pointer.
function flatFrame(c) {
  const l=locate(S.t), g=c.getContext('2d'); if(l.card || !vid.videoWidth) { g.fillStyle='#22262e'; g.fillRect(0,0,c.width,c.height); return; }
  const clean=S.privacy?.regions?.length ? coverPicture(vid,coversAt(S.privacy,l.src),areaPad ||= h('canvas')) : vid; g.drawImage(clean,0,0,c.width,c.height); C.drawMarks(g,S.t,(x,y)=>[x*c.width,y*c.height],c.width/EV.cssW,clean,S.vw,S.vh,{W:c.width,H:c.height,cx:0,cy:0,cw:c.width,ch:c.height,u:c.height,boxes:[],keep:[]});
}
function formatPanel() {
  lastFormats = -Infinity;
  warning=h('div',{class:'format-details','aria-live':'off',hidden:true});
  formatPreviews=formats.map(([id,label])=>{
    const canvas=h('canvas',{'aria-hidden':'true'});
    const tile=h('button',{class:'format-tile','aria-pressed':id===S.view,onclick:()=>setView(id)},canvas,label);
    return {id,tile,canvas};
  });
  const id=S.view, row=S.formats[id] || {};
  const set=(key,value)=>{ (S.formats[id] ||= {})[key]=value; };
  const number=(key,v)=>h('input',{class:'field',type:'number',min:1,max:10000,step:1,value:row[key]||v,'aria-label':'Custom ratio '+key,
    onchange:e=>{set(key,clamp(Math.round(+e.target.value)||v,1,10000));changed();}});
  const ratio=aspect(id,S.formats), parts=panes(id,S.formats,S.vw/S.vh);
  const frame=id!=='o' && sec(formatTitle(id)+' framing',
    ownSettings(ownFormat(id),k=>{ delete S.formats[id][k]; changed(); }),
    h('div',{class:'seg block',role:'group','aria-label':'Layout'},LAYOUTS.filter(([v])=>v!=='context'||ratio<1.3).map(([v,label])=>h('button',{'aria-pressed':String((row.layout||'')===v),onclick:()=>{set('layout',v||undefined);changed();}},label))),
    parts?.strip>0 && slider('Page height',()=>Math.round((row.divide??.32)*100),v=>set('divide',v/100),12,Math.min(60,Math.max(13,Math.round(parts.natural*100))),1,'%'),
    parts?.strip>0 && hint('Drag the line in the picture to move the divider.'),
    parts?.head>0 && h('textarea',{class:'field',rows:2,maxLength:140,'aria-label':'Title above',placeholder:'A short title',value:row.title??S.formats.title??'',oninput:e=>{ if(row.title!=null) set('title',e.target.value); else S.formats.title=e.target.value; redraw(); },onchange:commit}),
    parts?.head>0 && toggleRow('Same title in every format','',()=>row.title==null,v=>{ if(v) delete S.formats[id].title; else set('title',S.formats.title||''); }),
    id==='custom' && h('div',{class:'ratio-inputs'},number('width',1200),'×',number('height',900)),
    id==='custom' && hint('These proportions control the crop. Ratios range from 1:5 to 5:1. Choose the output size at export.'),
    toggleRow('Follow focus','Track the cursor and zooms',()=>!row.fixed,v=>set('fixed',!v)),
    slider('Zoom',()=>row.zoom||100,v=>set('zoom',v),100,200,1,'%'),
    slider('Horizontal',()=>row.x||0,v=>set('x',v),-50,50,1,'%'),
    slider('Vertical',()=>row.y||0,v=>set('y',v),-50,50,1,'%'),
    btn('Reset this format',()=>{ const c=S.formats[id]; S.formats[id]=id==='custom' && c ? {width:c.width,height:c.height} : undefined; if(!S.formats[id]) delete S.formats[id]; changed();},{ic:'rotate-ccw',cls:'ghost block'}));
  return [head('Formats','Choose a crop to adjust it. All formats share one timeline.'),
    sec('Live previews',h('div',{class:'format-grid'},formatPreviews.map(t=>t.tile)),warning,
      hint('Warnings flag overlapping titles, camera or burned captions and elements near the edge at this frame.')),
    frame, id!=='o' && focusArea(id),
    sec(null,btn('Export '+formatTitle(id),()=>exportSheet('mp4'),{ic:'download',cls:'primary block'}),
      btn('Show original',()=>setView('o'),{ic:'monitor',cls:'block ghost'}))];
}
function projectStyleButton() {
  const b = btn('Use project style', async ()=>{
    try {
      const [{getProjectStyle},{resolveKit}]=await Promise.all([import('./project-data.js'),import('./kit-model.js')]);
      const p=await getProjectStyle(S.rec.id,CTX);
      if (!p) return toast('Set a style or format for this recording in Projects first.');
      if (p.kit) S.look=resolveKit(p.kit,S.look,true);
      if (p.format && p.format!=='auto') S.look.ratio=p.format;
      setView('o',false); changed();
      toast('Applied '+p.name,{action:{label:'Undo',run:undo}});
    } catch {toast('Could not apply the project style.',{tone:'err'});}
  },{ic:'folder-open',cls:'block'});
  return b;
}

function currentPose(k) {
  const src=locate(S.t).src;
  return src == null ? null : cameraAt(k,src);
}
function editCamera(k, changes) {
  const src=locate(S.t).src;
  if(!k.points?.length || src==null) { Object.assign(k,changes); return; }
  const {x,y,size}=cameraAt(k,src);
  setPose(k,src,{x,y,size,...changes},S.fps);
}
function cameraMoves(k) {
  const src=locate(S.t).src, valid=cameraVisible(k,EV.layouts,src);
  return sec('Camera moves',
    hint('Choose a pose at the playhead. The camera glides into it from its previous position.'),
    h('div',{class:'kstrip'},(k.points||[]).flatMap((p,i)=>{
      const t=tlOf(p.t); if (t==null) return [];
      return [btn(tc(t),()=>{pause();seekTl(t);buildPanel();},{cls:'sm tnum'}),
        h('button',{class:'btn icon sm ghost','aria-label':'Remove pose at '+tc(t),onclick:()=>{k.points.splice(i,1);changed();}},icon('x','i sm'))];
    })),
    h('div',{class:'camera-moves stack'},acts(...[['Left',.17,.78,25],['Centre',.5,.5,60],['Right',.83,.78,25]].map(([label,x,y,size])=>
      btn(label,()=>{pause();const at=locate(S.t).src;if (cameraVisible(k,EV.layouts,at)){setPose(k,at,{x,y,size},S.fps);changed();}},{cls:'sm',disabled:!valid}))),
    btn('Add current pose',()=>{pause();const at=locate(S.t).src;if (!cameraVisible(k,EV.layouts,at)) return;const {x,y,size}=cameraAt(k,at);
      setPose(k,at,{x,y,size},S.fps); changed();},{ic:'plus',cls:'block',disabled:!valid})),
    slider('Transition',()=>k.transition??.55,v=>k.transition=v,0,2,.05,' s'),
    k.points?.length>0 && btn('Clear moves',()=>{delete k.points;changed();},{cls:'ghost block'}));
}
const cardPresets=[
  ['Midnight',{bg:'wall',wall:'obsidian',tc:'#ffffff',motion:'rise'}],
  ['Paper',{bg:'solid',color:'#f5f1e8',tc:'#172028',motion:'fade'}],
  ['Aurora',{bg:'wall',wall:'aurora',tc:'#ffffff',motion:'rise'}]
];
function cardStyles(k) {
  const options=h('div',{class:'acts'},cardPresets.map(([name,p])=>btn(name,()=>{Object.assign(k,p);changed();},{cls:'sm'})));
  const saved=h('div',{class:'stack',hidden:true});
  let templates=[];
  function paint(){
    saved.hidden=!templates.length;
    saved.replaceChildren(...templates.map((t,i)=>h('div',{class:'row'},
      btn(t.name,()=>{Object.assign(k,t.card); changed();},{cls:'sm grow saved-title'}),
      h('button',{class:'btn ghost icon sm','aria-label':'Remove template '+t.name,onclick:async()=>{
        try {
          const latest=await chrome.storage.local.get('titleTemplates');
          templates=(latest.titleTemplates||[]).filter(v=>v.id!==t.id);
          await chrome.storage.local.set({titleTemplates:templates}); paint();
        } catch {toast('Could not remove this template.',{tone:'err'});}
      }},icon('x')))));
  }
  chrome.storage.local.get('titleTemplates').then(data=>{templates=data.titleTemplates||[];paint();}).catch(()=>{});
  return sec('Templates',options,saved,btn('Save as template',async()=>{
    const name=h('input',{class:'field',maxLength:32,value:(k.text||'Title card').slice(0,32),'aria-label':'Template name'});
    if(!await dialog({title:'Save title template',text:'Reuse this text, background and motion in any recording on this device.',body:name,
      actions:[{label:'Cancel',value:false},{label:'Save',value:true,primary:true}]})) return;
    if(!name.value.trim()) return toast('Give your template a name.');
    try {
      const latest=(await chrome.storage.local.get('titleTemplates')).titleTemplates||[];
      if (latest.length>=30) return toast('Remove a template to make room for another.');
      templates=[{name:name.value.trim(),id:crypto.randomUUID(),card:structuredClone(k)},...latest];
      await chrome.storage.local.set({titleTemplates:templates}); paint(); toast('Template saved.',{tone:'ok'});
    } catch {toast('Could not save this template.',{tone:'err'});}
  },{ic:'save',cls:'block ghost'}));
}
async function normalize(only) {
  const data=await audioStats();
  if (!data) return toast('No recording audio to normalize.');
  if (only && !S.segs.includes(only)) return;
  let count=0;
  for (const clip of only ? [only] : S.segs) {
    if (clip.card || clip.vol===0) continue;
    const level=peakVolume(data,clip);
    if(level!==null) {clip.vol=level;count++;}
  }
  if(!count) return toast('No audible clips selected.');
  monitor(); changed();
  toast('Peak level adjusted for '+count+(count>1?' clips':' clip'),{action:{label:'Undo',run:undo}});
}

// What is removed for good, and what might still need removing (protect-panel.js, sharing.js).
let covering = null; const setPrivacy = (p, what) => { void what; S.privacy = p; commit(); buildPanel(); redraw(); if (S.privacy?.mutes) sound.sync(S.segs[S.ci]?.card ? null : vid.currentTime); }, ownParts = () => VP.videoParts(S, { steps: S.guide.on === false ? [] : steps().filter(s => !s.off), title: docName() });
let PP = null, VP = null; const needProtect = async () => { [PP, VP] = await Promise.all([import('./protect-panel.js'), import('./sharing.js')]); };
async function checkSharing() {
  if (!VP) await needProtect(); const jump = src => { const t = tlOf(src); if (t != null) seekTl(t); };
  return VP.sharingCheck({ parts: ownParts, salt: S.rec.id, fmt: fmtT, review: () => S.privacy?.review, setReview: r => { S.privacy = { regions: [], mutes: [], ...S.privacy, review: r }; commit(); }, questions: () => openQuestions(S.privacy).map(q => ({ label: `Cover not certain at ${fmtT(q.t0)}`, src: q.t0, tab: 'protect' })),
    go: x => { if (x.src != null) jump(x.src); else if (x.tl != null) seekTl(x.tl + .01); const tab = x.tab || (x.phrase != null ? 'captions' : x.tl != null ? 'text' : /^step/.test(x.id) ? 'guide' : 'protect'); if (S.tab !== tab || !inspecting()) openTab(tab); },
    fix: f => { setPrivacy({ regions: [], ...S.privacy, mutes: [...S.privacy?.mutes || [], { id: crypto.randomUUID(), t0: f.t0, t1: f.t1 }] }); }, closed: () => { if (S.tab === 'protect') buildPanel(); } });
}
const PANELS = {
  protect() {
    if (!PP) { needProtect().then(() => { if (S.tab === 'protect') buildPanel(); }); return [head('Protect', 'Remove private details for good.')]; } const n = VP.findings(ownParts(), S.rec.id, S.privacy?.review?.ok).length;
    return [head('Protect', 'Remove private details for good, in every file you make.'), sec(null, btn(n ? `Check before sharing · ${n}` : 'Check before sharing', checkSharing, { ic: 'scan-eye', cls: 'block' })),
      ...PP.protection({ get: () => S.privacy, set: setPrivacy, dur: S.dur, fmt: fmtT, now: () => { const l = locate(S.t); return l.card ? null : l.src; }, jump: src => { const t = tlOf(src); if (t != null) seekTl(t); else toast('This moment is cut from the video.'); }, picking: () => covering?.how === 'new' ? 'new' : covering?.id || null, pick: (id, how) => { if (S.playing) pause(); covering = how ? { id, how } : null; buildPanel(); },
        follow: async (r, at) => { const { trackRegion } = await import('./track.js'), M = await loadMB(), input = E.openInput(M); S.busy = true; S.cancel = false; try { return await trackRegion({ M, input, dur: S.dur, w: S.vw, h: S.vh }, r, at, { progress, stopped: () => S.cancel }); } finally { S.busy = false; progress(null); input.dispose(); } } })];
  },
  formats: formatPanel,
  clip() {
    const g = S.sel?.k === 'seg' && S.segs[S.sel.i] || S.segs[S.ci], i = S.segs.indexOf(g);
    if (g.card) {
      const k = g.card;
      return [head('Title card', 'A card with a title for a few seconds. It is silent; background music keeps playing.'),
        sec('Text', h('div', { class: 'stack' }, textField(k.text, v => k.text = v, { placeholder: 'Title', 'aria-label': 'Title' }), textField(k.sub || '', v => k.sub = v, { placeholder: 'Subtitle (optional)', 'aria-label': 'Subtitle' }))),
        cardStyles(k),
        sec('Motion',seg([['','Still'],['fade','Fade'],['rise','Rise']],k.motion||'',v=>k.motion=v,'Card animation')),
        sec('Timing', slider('Duration', () => g.dur, v => setCardDur(i, v), .5, 15, .5, ' s')),
        sec('Background', seg([['look', 'Look'], ['wall', 'Wallpaper'], ['solid', 'Colour']], k.bg || 'look', v => k.bg = v, 'Background'),
          k.bg === 'wall' && wallPick(k.wall, v => k.wall = v), k.bg === 'solid' && colorRow('Colour', () => k.color || '#15171c', v => k.color = v),
          colorRow('Text colour', () => k.tc || '#ffffff', v => k.tc = v)),
        sec(null, del('Delete card'))];
    }
    const n = chapters().length - 1, mono = (g.vol ?? 1) === 0;
    return [head('Clip', `${fmtT(segLen(g))} on the timeline, from ${fmtT(g.s)} to ${fmtT(g.e)} of the recording. Drag a clip’s edges to trim it.`),
      sec('Edit', acts(btn('Split', splitHere, { ic: 'scissors', k: ['S'] }), btn('Delete', delSel, { ic: 'trash-2', disabled: S.segs.filter(x => !x.card).length < 2 }))),
      sec('Speed', seg(SPEEDS, g.rate, v => { g.rate = v; if (!S.segs[S.ci].card) vid.playbackRate = rateOf(S.segs[S.ci]); }, 'Speed')),
      sec('Sound', slider('Volume', () => Math.round((g.vol ?? 1) * 100), v => { g.vol = v / 100; monitor(); }, 0, 200, 5, '%'),
        toggleRow('Mute this clip', null, () => mono, v => { g.vol = v ? 0 : 1; monitor(); }),
        btn('Normalize peak',()=>normalize(g),{ic:'audio-lines',cls:'block',disabled:mono})),
      sec('Tidy up', h('div', { class: 'stack' }, btn('Suggest first cut…', firstCut, { ic: 'wand-sparkles', cls: 'block' }), btn('Review pauses', ()=>removePauses(true), { ic: 'audio-lines', cls: 'block' }), n > 0 && btn(`Split at page changes (${n})`, splitAtChapters, { ic: 'globe', cls: 'block' }))),
      sec('Title cards', h('div', { class: 'group fill' }, btn('At start', () => addCard('start')), btn('At playhead', () => addCard('here')), btn('At end', () => addCard('end')))),
      sec(null, btn('Reset all edits', resetAll, { ic: 'rotate-ccw', cls: 'ghost block' }))];
  },
  zoom() {
    const z = selected('zoom'), auto = EV.clicks.length > 0;
    return [head('Zoom', 'Glide into part of the screen for a moment.'),
      auto && sec('Automatic', hint('Zooms that follow your clicks and typing, made when the recording first opened.'), h('div', { class: 'stack' },
        btn('Auto zoom from clicks', runAutoZoom, { ic: 'sparkles', cls: 'primary block' }),
        slider('Strength', () => S.fx.zscale, v => { S.fx.zscale = v; S.zooms.forEach(z => { if (z.auto) z.scale = v; }); }, 1.05, 3, .05, '×'),
        S.zooms.some(z => z.auto) && btn('Remove auto zooms', () => { S.zooms = S.zooms.filter(z => !z.auto); S.sel = { k: 'seg', i: 0 }; commit(); renderAll(); }, { cls: 'ghost block' }))),
      sec(auto ? 'Manual' : null, btn('Add zoom at playhead', addZoom, { ic: 'zoom-in', cls: auto ? 'block' : 'primary block' })),
      z ? [sec('Selected zoom', slider('Zoom level', () => z.scale, v => { z.scale = v; z.auto = false; }, 1.2, 4, .1, '×'),
          slider('Duration', () => +(z.t1 - z.t0).toFixed(1), v => {const end = Math.min(total(), z.t0 + v);
            if (z.pts?.length) for (const p of z.pts) p.t = z.t0 + (p.t-z.t0) * (end-z.t0) / Math.max(.001,z.t1-z.t0);
            z.t1 = end; z.auto = false;
          }, .8, Math.max(12,z.t1-z.t0), .1, ' s')),
        motionControls(z), sec(null, del('Delete zoom'))]
        : sec(null, hint('Select a zoom in the timeline to change it.'))];
  },
  text() {
    const x = selected('text');
    return [head('Text', 'Titles and callouts over the video. Drag them on the preview.'),
      sec(null, btn('Add text at playhead', addText, { ic: 'type', cls: 'primary block' })),
      x ? sec('Selected text', h('div', { class: 'stack' }, textField(x.text, v => x.text = v, { 'aria-label': 'Text' }),
        slider('Size', () => x.size, v => x.size = v, 2, 14, .5, '%'), slider('Duration', () => +(x.t1 - x.t0).toFixed(1), v => x.t1 = Math.min(total(), x.t0 + v), .8, 20, .1, ' s'),
        colorRow('Colour', () => x.color, v => x.color = v), seg([[true, 'Dark pill'], [false, 'No pill']], x.bg, v => x.bg = v, 'Background'), del('Delete text')))
        : sec(null, hint('Select a text in the timeline to edit it.'))];
  },
  marks() {
    const m = selected('mark');
    return [head('Marks', 'Pick a tool, then drag on the preview (Step needs one click). A mark shows for 3 seconds from the playhead.'),
      sec('Tool', seg(MTOOLS, S.mtool, v => S.mtool = v, 'Tool', 'icons')),
      ...(m ? [sec('Selected mark', colorRow('Colour', () => m.color, v => m.color = v), slider(m.type === 'blur' ? 'Strength' : 'Thickness', () => m.w, v => m.w = v, 1, 16, 1),
        m.type === 'step' && slider('Size', () => m.size || 16, v => m.size = v, 8, 40, 1), slider('Duration', () => +(m.t1 - m.t0).toFixed(1), v => m.t1 = Math.min(total(), m.t0 + v), .5, 20, .1, ' s')),
      sec('Follow the content', hint(trackFresh(m) ? 'This mark follows what it covers as the page moves.' : m.track ? 'You moved the mark since it was set to follow, so it stays put. Follow again to update.'
        : `Put the playhead where the mark covers the right thing, then let it follow${m.type === 'blur' ? ': a blur stays on a name or an email while the page scrolls' : ''}.`),
        h('div', { class: 'stack' }, btn(trackFresh(m) ? 'Follow again from the playhead' : 'Follow what it covers', followMark, { ic: 'scan-eye', cls: 'block' }),
          m.track && btn('Stop following', () => { delete m.track; commit(); renderAll(); }, { cls: 'ghost block' }))),
      sec(null, del('Delete mark'))]
        : [sec(null, hint(`${S.marks.length} mark${S.marks.length === 1 ? '' : 's'}. Choose Select and click a mark on the preview to change it.`))])];
  },
  captions() {
    const list = capList();
    if (!list.length) {
      const box = h('div', { class: 'empty' }, h('div', { class: 'art' }, icon('captions')), h('h3', {}, S.tr.length ? 'Every phrase is cut' : 'No captions yet'), h('div', { class: 'spin' }));
      capState().then(st => {
        const t = !st.audio ? 'This recording has no sound, so there is nothing to caption.'
          : st.sr === 'unavailable' ? 'On-device speech recognition isn’t available in this browser, so captions can’t be made here. Nothing has been sent anywhere.'
            : 'Made from the recording’s sound by Chrome’s on-device speech recognition. The audio never leaves this computer.';
        box.lastChild.replaceWith(h('p', {}, t));
        if (st.audio && st.sr !== 'unavailable') box.append(btn(st.sr === 'available' ? 'Generate captions' : 'Download speech model and generate', generateCaptions, { ic: 'captions', cls: 'primary' }));
      });
      return [head('Captions', 'Subtitles timed to the video, editable phrase by phrase.'), box];
    }
    const k = S.cap;
    return [head('Captions', `${list.length} phrase${list.length > 1 ? 's' : ''}. Click one to jump there; delete one to cut it from the video.`),
      sec('Style', toggleRow('Burn into video', 'Draw them on every export', () => k.burn, v => k.burn = v),
        h('div', { class: 'stack' }, seg([['bottom', 'Bottom'], ['top', 'Top']], k.pos, v => k.pos = v, 'Position'), seg([['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], k.size, v => k.size = v, 'Size'),
          seg([['dark', 'Dark'], ['light', 'Light'], ['none', 'None']], k.bg, v => k.bg = v, 'Background'),
          seg([['plain','Phrase'],['words','Active word']],k.style||'plain',v=>k.style=v,'Caption emphasis'),
          k.style==='words' && colorRow('Highlight',()=>k.tint||'#ffe58c',v=>k.tint=v),
          k.style==='words' && hint('Word timing is estimated when only phrase times are available.'))),
      sec('Subtitle files', acts(btn('SRT', () => runExport('captions', { sub: 'srt' }), { ic: 'file-text' }), btn('VTT', () => runExport('captions', { sub: 'vtt' }), { ic: 'file-text' }))),
      sec('Transcript', h('ol', { class: 'phrases' }, list.map(p => h('li', { class: 'ph', dataset: { i: p.i } },
        h('button', { class: 'btn ghost sm tnum', dataset: { tip: 'Jump here' }, onclick: () => { pause(); seekTl(p.at[0][0] + .01); } }, fmtT(p.at[0][0])),
        h('textarea', { class: 'field', rows: 1, value: p.text, 'aria-label': 'Phrase at ' + fmtT(p.at[0][0]), onfocus: () => { if (!S.playing) seekTl(p.at[0][0] + .01); }, oninput: e => { S.tr[p.i].text = e.target.value; redraw(); }, onchange: () => { commit(); buildTL(); } }),
        h('button', { class: 'btn ghost icon sm', 'aria-label': 'Cut this phrase from the video', dataset: { tip: 'Cut from the video' }, onclick: () => cutPhrase(p.i) }, icon('scissors')))))),
      sec(null, btn('Generate again', generateCaptions, { ic: 'refresh-cw', cls: 'ghost block' }))];
  },
  camera() {
    const k = S.camera;
    if (!k) return [head('Camera', 'This clip does not contain a separate camera recording.')];
    const pos = [.12,.5,.88], labels = ['Top left','Top centre','Top right','Middle left','Centre','Middle right','Bottom left','Bottom centre','Bottom right'];
    return [head('Camera','Drag the camera in the preview or choose its position below.'),
      sec(null, toggleRow('Show camera','Hidden moments stay hidden', () => k.show, v => k.show=v)),
      k.show && cameraMoves(k),
      k.show && sec('Shape', seg([['circle','Circle'],['square','Square'],['wide','Wide']], k.shape, v => k.shape=v, 'Camera shape'),
        h('div',{class:'camera-size'}, slider('Size', () => Math.round((currentPose(k)||k).size), v => editCamera(k,{size:v}),10,65,1,'%')), slider('Outline', () => k.rim, v => k.rim=v,0,8),
        toggleRow('Mirror camera',null, () => k.mirror, v => k.mirror=v)),
      k.show && sec('Position', h('div',{class:'campos'}, labels.map((name, i) => {
        const x=pos[i%3], y=pos[Math.floor(i/3)];
        return h('button', {'aria-label':name, dataset:{tip:name},'aria-pressed':String(k.x===x && k.y===y),
          onclick:() => {editCamera(k,{x,y}); changed();}});
      })), btn('Reset camera', () => { S.camera = cameraDefaults(S.rec); changed(); }, {ic:'rotate-ccw',cls:'ghost block'}))];
  },
  fx() {
    if (!EV.all.some(e => e.k !== 'nav')) return [head('Effects', 'Drawn from what you did while recording.'), sec(null, noEvents())];
    return [head('Effects', 'Drawn from what you did while recording, so they stay sharp at any zoom.'),
      ...motionStyles().filter(Boolean), demoPresets(),
      sec('Cursor', toggleRow('Smooth cursor', EV.hasCursor ? 'Glides between positions and fades when idle' : 'No pointer movement was recorded', () => S.fx.cursor, v => S.fx.cursor = v),
        S.fx.cursor && EV.hasCursor && seg([['dark','Dark'],['light','Light'],['dot','Dot']],S.fx.pointer||'dark',v=>S.fx.pointer=v,'Cursor style'),
        S.fx.cursor && EV.hasCursor && slider('Smoothing', () => S.fx.smooth, v => { S.fx.smooth = v;
          clearTimeout(smoothTimer); smoothTimer = setTimeout(() => {prepEvents(S.rec); C.refollow(); redraw();}, 90);
        }, 0,100,1,'%'),
        S.fx.cursor && EV.hasCursor && slider('Motion blur', () => S.fx.blur, v => S.fx.blur=v,0,100,1,'%'),
        S.fx.cursor && slider('Cursor size', () => S.fx.csize, v => S.fx.csize = v, .6, 3, .1, '×')),
      sec('Clicks and keys', toggleRow('Click ripples', `${EV.clicks.length} click${EV.clicks.length === 1 ? '' : 's'} recorded`, () => S.fx.clicks, v => S.fx.clicks = v),
        S.fx.clicks && colorRow('Click colour',()=>S.fx.clickColour||'#ffffff',v=>S.fx.clickColour=v),
        S.fx.clicks && slider('Ripple size',()=>S.fx.ripple??100,v=>S.fx.ripple=v,50,220,5,'%'),
        toggleRow('Show shortcuts', EV.keys.length ? `${EV.keys.length} shortcut${EV.keys.length === 1 ? '' : 's'} like Ctrl + C. Typed text is never recorded.` : 'No shortcuts were pressed', () => S.fx.keys, v => S.fx.keys = v))];
  },
  audio() {
    return [head('Audio', 'Levels for what you recorded, and music under the whole video. Music loops if it is shorter and fades out at the end.'),
      sec('Music', S.music ? h('div', { class: 'stack' }, h('div', { class: 'file' }, icon('music'), h('span', {}, S.music.name)),
        slider('Music volume', () => Math.round(S.music.vol * 100), v => { S.music.vol = v / 100; syncMusic(false); }, 0, 100, 1, '%'),
        toggleRow('Auto ducking','Lower music during audible foreground sound',()=>!!S.music.duck,v=>{S.music.duck=v;syncMusic(false);}),
        acts(btn('Replace…', pickMusic, { ic: 'refresh-cw' }), btn('Remove', removeMusic, { ic: 'trash-2', cls: 'ghost danger' })))
        : btn('Add music…', pickMusic, { ic: 'music', cls: 'primary block' })),
      ...sound.panel({ sec, hint, slider, toggleRow, changed }),
      sec('Clean up', hint('Adjust each audible clip to a peak near −1 dB, up to 2× gain. Muted clips are unchanged.'),
        btn('Normalize all clips',()=>normalize(),{ic:'audio-lines',cls:'block'}), btn('Review pauses', ()=>removePauses(true), { ic: 'audio-lines', cls: 'block' }))];
  },
  guide() {
    if (!EV.clicks.length) return [head('Guide', 'A step-by-step tutorial made from your clicks.'), sec(null, noEvents())];
    const list = steps(), on = list.filter(s => !s.off).length; let k = 0;
    return [head('Guide', 'A step-by-step tutorial made from your clicks. Edit any step; untick the ones you don’t need.'),
      sec(null, h('div', { class: 'stack' }, h('input', { class: 'field', value: S.guide.title || docName(), placeholder: 'Guide title', 'aria-label': 'Guide title', onchange: e => { S.guide.title = e.target.value; commit(); } }),
        acts(btn('Export guide…', () => exportSheet('guide'), { ic: 'download', cls: 'primary' }),
          btn('Copy text', async () => { await navigator.clipboard.writeText(steps().filter(s => !s.off).map((s, i) => `${i + 1}. ${s.text}`).join('\n')); toast('Steps copied as text', { tone: 'ok' }); }, { ic: 'copy' })),
        aiReady && btn('Improve wording', improveSteps, { ic: 'wand-sparkles', cls: 'ghost block ai' }))),
      sec(`Steps · ${on} of ${list.length} included`, h('ol', { class: 'steps' }, list.map(st => {
        const img = h('img', { alt: '', class: 'skel' }), tl = tlOf(st.t); stepPic(st, img);
        return h('li', { class: 'step' + (st.off ? ' off' : '') },
          h('div', { class: 'sh' }, h('b', { class: 'badge acc' }, st.off ? '–' : String(++k)),
            h('input', { type: 'checkbox', class: 'check', checked: !st.off, 'aria-label': 'Include this step', onchange: e => { if (e.target.checked) delete S.guide.off[st.i]; else S.guide.off[st.i] = true; changed(); } }),
            h('span', { class: 'grow' }), tl != null && h('button', { class: 'btn ghost sm tnum', dataset: { tip: 'Jump here' }, onclick: () => seekTl(tl) }, fmtT(tl))),
          img, h('textarea', { class: 'field', rows: 2, value: st.text, 'aria-label': `Step ${k}`, onchange: e => { S.guide.texts[st.i] = e.target.value; commit(); } }));
      })))];
  },
  look() {
    const lk = S.look;
    return [head('Look', 'Backdrop and framing around the video.'),
      sec(null,projectStyleButton()),
      kitPicker({get: () => S.look, apply: s => { S.look = s; commit(); renderAll(); }, video:true}),
      sec('Background', seg([['wall', 'Wallpaper'], ['gradient', 'Gradient'], ['solid', 'Colour'], ['none', 'None']], lk.bg, v => lk.bg = v, 'Background'),
        lk.bg === 'wall' && wallPick(lk.wall, v => lk.wall = v),
        lk.bg === 'gradient' && [h('div', { class: 'sws' }, GRADS.map(([a, b]) => h('button', { class: 'sw', 'aria-pressed': String(lk.c1 === a && lk.c2 === b), 'aria-label': 'Gradient', style: `background:linear-gradient(135deg,${a},${b})`, onclick: () => { lk.c1 = a; lk.c2 = b; changed(); } }))),
          colorRow('Start', () => lk.c1, v => lk.c1 = v), colorRow('End', () => lk.c2, v => lk.c2 = v), slider('Angle', () => lk.angle, v => lk.angle = v, 0, 360, 1, '°')],
        lk.bg === 'solid' && colorRow('Colour', () => lk.color, v => lk.color = v)),
      sec('Frame', slider('Padding', () => lk.pad, v => lk.pad = v, 0, 20, 1, '%'), slider('Corners', () => lk.radius, v => lk.radius = v, 0, 60), slider('Shadow', () => lk.shadow, v => lk.shadow = v, 0, 100)),
      sec('Canvas shape', seg([['auto', 'Auto'], ['16:9', '16:9'], ['9:16', '9:16'], ['1:1', '1:1'], ['4:5','4:5'], ['3:2','3:2'], ['4:3', '4:3'], ['3:4', '3:4']], lk.ratio, v => lk.ratio = v, 'Canvas shape', 'wrap'))];
  }
};
const TABS = [['clip', 'Clip', 'scissors'], ['zoom', 'Zoom', 'zoom-in'], ['text', 'Text', 'type'], ['marks', 'Marks', 'pen-line'], ['captions', 'Captions', 'captions'],
  ['camera','Camera','camera'], ['fx', 'Effects', 'sparkles'], ['audio', 'Audio', 'music'], ['guide', 'Guide', 'list-ordered'], ['look', 'Look', 'palette'],['formats','Formats','layout-template']];
TABS.splice(4, 0, ['protect', 'Protect', 'shield-check']);
const TAB_OF = { seg: 'clip', zoom: 'zoom', text: 'text', mark: 'marks', cap: 'captions', music:'audio' };
function buildPanel() { if(S.tab!=='formats') formatPreviews=[]; cv.classList.toggle('camera', S.tab==='camera'); cv.classList.toggle('path-edit', S.tab==='zoom'); const top = panel.scrollTop, same = panel.dataset.tab === S.tab; panel.dataset.tab = S.tab; nowRow = -1; panel.replaceChildren(...PANELS[S.tab]().flat().filter(Boolean)); if (same) panel.scrollTop = top; }
function openTab(k) { transition(() => {
  if (inspecting() && S.tab === k && pane.over('side')) return pane.set('side', false);
  S.tab = k; pane.set('side', true); if (k === 'clip' && S.sel?.k !== 'seg') S.sel = { k: 'seg', i: S.ci }; buildRail(); buildPanel(); buildTL(); redraw(); }); }
// Is the inspector on the screen?
const inspecting = () => pane.shown('side') && !focused();
function buildRail() { $('#rail').replaceChildren(...TABS.filter(([k]) => k !== 'camera' || S.camera).map(([k, t, ic]) => h('button', { role: 'tab', 'aria-selected': String(inspecting() && S.tab === k), 'aria-label': t, dataset: { tip: t }, onclick: () => openTab(k) }, icon(ic)))); }
/* ---------- the navigator: clips, captures and what lies over them ---------- */
const pane = shellPanes({ page: 'editor', nav: $('#navigator'), side: panel, home: { side: () => $('#rail [aria-selected=true]'), nav: () => $('#toggle-nav') }, changed: () => { if (mounted) { buildRail(); if (pane.shown('side')) buildPanel(); redraw(); } } });
const nav = navTabs($('#navigator'), { page: 'editor', first: 'scenes', paint: tab => { if (S.rec && !rendering) paintNav(tab); } });
let navReq = 0, story = null, more = null, assets = null; const navSoon = () => { if (rendering || nav.tab === 'assets') return; navReq ||= requestAnimationFrame(() => { navReq = 0; if (S.rec) paintNav(nav.tab); }); };
const fill = (rows, foot = []) => { const box = $('#list'), top = box.scrollTop, held = box.contains(document.activeElement) ? [...box.children].indexOf(document.activeElement.closest('.nav-row')) : -1; box.replaceChildren(...rows); $('#nav-foot').replaceChildren(...foot); box.scrollTop = top; if (held >= 0) box.children[Math.min(held, box.children.length - 1)]?.focus({ preventScroll: true }); };
// Numbered clips and title cards. A clip that a story uses says so, and leads there.
function clipRows() {
  return S.segs.map((g, i) => {
    const s = g.card ? null : (g.s + g.e) / 2, c = h('canvas', { width: 112, height: 72, 'aria-hidden': 'true' }), title = g.card ? (g.card.text || 'Title card').split('\n')[0] : chapters().find(x => Math.abs(x.t - startOf(i)) < .2)?.title || `Clip ${i + 1}`, used = g.card ? [] : (story?.uses || []).filter(u => u.s.kind !== 'clip' ? u.s.at >= g.s * 1e6 && u.s.at < g.e * 1e6 : u.s.out > g.s * 1e6 && u.s.in < g.e * 1e6);
    if (!g.card) { const near = thumbs.near(s, .75); if (near) { const k = Math.max(112 / near.width, 72 / near.height); c.getContext('2d').drawImage(S.privacy?.regions?.length ? coverPicture(near, coversAt(S.privacy, s), h('canvas')) : near, (112 - near.width * k) / 2, 0, near.width * k, near.height * k); } else { thumbs.want.set(s, 1); thumbs.pump(); } }
    return navRow({ n: i + 1, title, sub: `${fmtT(segLen(g))}${g.rate && g.rate !== 1 ? ' · ' + g.rate + '×' : ''}${used.length ? ` · In scene ${used[0].i + 1}` : ''}`, on: S.sel?.k === 'seg' && S.sel.i === i, pic: g.card ? h('span', { class: 'ph' }, icon('type')) : c, tag: used.length ? icon('link-2', 'i sm') : null,
      label: `${i + 1}. ${title}, ${fmtT(segLen(g))}${used.length ? `, used in scene ${used.map(u => u.i + 1).join(', ')} of the story` : ''}`, run: () => { S.sel = { k: 'seg', i }; seekTl(startOf(i) + .01); if (S.tab !== 'clip') S.tab = 'clip'; renderAll(); pane.close('nav'); } });
  });
}
// Everything that lies over the recording, in the order it appears.
function layerRows() {
  const pick = (k, i, t) => () => { select({ k, i }); seekTl(t + .01); renderAll(); pane.close('nav'); }, span = x => `${fmtT(x.t0)}–${fmtT(x.t1)}`;
  const items = [...S.marks.map((m, i) => ({ t: m.t0, ic: MTOOLS.find(x => x[0] === m.type)?.[2] || 'pen-line', title: MTOOLS.find(x => x[0] === m.type)[1] + (m.type === 'step' ? ' ' + m.n : ''), sub: span(m), k: 'mark', i })), ...S.texts.map((x, i) => ({ t: x.t0, ic: 'type', title: x.text || 'Text', sub: span(x), k: 'text', i })), ...S.zooms.map((z, i) => ({ t: z.t0, ic: 'zoom-in', title: `${z.auto ? 'Auto zoom' : 'Zoom'} ${z.scale.toFixed(1)}×`, sub: span(z), k: 'zoom', i }))].sort((a, b) => a.t - b.t)
    .map(x => navRow({ title: x.title, sub: x.sub, ic: x.ic, on: S.sel?.k === x.k && S.sel.i === x.i, run: pick(x.k, x.i, x.t) }));
  const whole = (on, title, sub, ic, tab) => on && navRow({ title, sub, ic, on: S.tab === tab && !S.sel, run: () => { openTab(tab); pane.close('nav'); } }), covers = S.privacy?.regions?.length || 0, caps = capList().length;
  return [...items, whole(caps, 'Captions', `${caps} ${caps === 1 ? 'line' : 'lines'}`, 'captions', 'captions'), whole(covers, 'Covers', `${covers} on every frame they protect`, 'shield-check', 'protect'), whole(S.camera, 'Camera', 'Picture of you', 'camera', 'camera'), whole(S.music, S.music?.name || 'Music', 'Under the whole video', 'music', 'audio')].filter(Boolean);
}
async function paintNav(tab) {
  if (tab === 'scenes') { fill(clipRows(), [h('button', { class: 'btn block', onclick: e => menu(e.currentTarget, [['At the start', 'start'], ['At the playhead', 'here'], ['At the end', 'end']].map(([label, at]) => ({ label, icon: 'type', run: () => addCard(at) })), { up: true }) }, icon('plus', 'i sm'), 'Title card')]); if (CTX && !story) { story = { uses: [] }; try { story = await (await import('./shell-lists.js')).storyScenes(CTX, S.rec.id); } catch { /* the clips are listed without it */ } if (story.uses.length) navSoon(); } return; }
  if (tab === 'layers') { const rows = layerRows(); return fill(rows.length ? rows : [h('p', { class: 'hint nav-hint' }, 'Zooms, text and marks appear here.')]); }
  const L = await import('./shell-lists.js'), next = async () => { const r = await L.captures(CTX, S.rec.id, { more }); (assets ||= []).push(...r.rows); more = r.more; }; if (!assets) await next(); if (nav.tab !== 'assets') return;
  const show = () => fill([...assets, ...more ? [h('button', { class: 'btn ghost block', onclick: async () => { await next(); show(); } }, 'Show more')] : []], [L.storyLink(CTX)]); show();
}
rowKeys($('#list')); keepFolds(panel, 'editor', () => S.tab);
function renderAll() { buildRail(); buildPanel(); buildTL(); syncUndo(); redraw(); navSoon(); }
async function pickMusic() {
  const fi = h('input', { type: 'file', accept: 'audio/*' });
  fi.onchange = async () => {
    const f = fi.files[0]; if (!f) return; let source;
    if (CTX) source = (await (await import('./project-store.js')).addSound(f)).id; else await REC.put(Object.assign(S.rec, { music: f }));
    S.musicFile = f; mus.src = URL.createObjectURL(f);
    S.music = { name: f.name, duck:!!S.music?.duck, vol: S.music ? S.music.vol : .35, ...source && { source } }; commit(); renderAll(); syncMusic(true);
  };
  fi.click();
}
async function removeMusic() { S.music = null; if (!CTX) { delete S.rec.music; await REC.put(S.rec); } mus.pause(); mus.removeAttribute('src'); commit(); renderAll(); }

/* ---------- timeline ---------- */
const ROWH = 30, RULER = 28, GUTTER = 12; // GUTTER: space before 0:00, so the playhead's handle never covers the start
inner.style.marginLeft = GUTTER + 'px';
const LANES = [['tv', 'Video', 'film', 80], ['ta', 'Sound', 'audio-lines', sound.ROW * 2, () => openTab('audio')], ['tc', 'Captions', 'captions', 32, () => openTab('captions')], ['tz', 'Zoom', 'zoom-in', 32, addZoom],
  ['tt', 'Text', 'type', 32, addText], ['tm', 'Marks', 'pen-line', 32, () => openTab('marks')], ['tu', 'Music', 'music', 32, pickMusic]];
$('#labs').replaceChildren(h('div', { class: 'lab', style: `height:${RULER}px` }), ...LANES.map(([id, name, ic, ht, add]) => h('div', { class: 'lab', id: 'l' + id, style: `height:${ht}px` }, icon(ic, 'i sm'), h('span', {}, name),
  add && h('button', { class: 'btn ghost icon sm', 'aria-label': `Add ${name.toLowerCase()}`, dataset: { tip: { Sound: 'Levels', Captions: 'Captions', Marks: 'Draw a mark', Music: 'Add music' }[name] || `Add ${name.toLowerCase()} at playhead` }, onclick: add }, icon('plus', 'i sm')))));
// Track visibility is a workspace preference. Muting and removing media are separate actions.
const trackButton = h('button', {id:'tracks', class:'btn ghost sm', 'aria-label':'Visible tracks', 'aria-haspopup':'menu'},
  icon('layers','i sm'), h('span',{},'Tracks'), icon('chevron-down','i sm'));
$('#labs .lab').append(trackButton);
let hiddenTracks = new Set();
try { hiddenTracks = new Set(JSON.parse(localStorage.getItem('editor-hidden') || '[]')); } catch {}
function syncTracks() {
  for (const [id] of LANES.slice(1)) {
    $('#l'+id).hidden = $('#'+id).hidden = hiddenTracks.has(id) || (id === 'ta' && !sound.both); // one mixed track shows its waveform on the clip
  }
}
function showTrack(id) {
  if (hiddenTracks.delete(id)) syncTracks();
}
trackButton.onclick = () => menu(trackButton, [
  {heading:'Visible tracks'},
  ...LANES.slice(1).filter(([id]) => id !== 'ta' || sound.both).map(([id,label,ic]) => ({label, icon:ic, checked:!hiddenTracks.has(id),run:()=>{
    if (hiddenTracks.has(id)) hiddenTracks.delete(id); else hiddenTracks.add(id);
    syncTracks(); localStorage.setItem('editor-hidden', JSON.stringify([...hiddenTracks]));
  }})),
  'sep',{label:'Show all', icon:'eye',run:()=>{ hiddenTracks.clear(); syncTracks(); localStorage.removeItem('editor-hidden'); }}
], {up:true});
syncTracks();
const grip = $('#resize'), work = $('#work');
const maxLaneHeight = () => Math.max(108, Math.floor(work.clientHeight*.6));
function setHeight(value, save) {
  const high = maxLaneHeight(), px = clamp(Math.round(value),108,high);
  work.style.setProperty('--timeline', px+'px');
  grip.setAttribute('aria-valuemin','108'); grip.setAttribute('aria-valuemax',high); grip.setAttribute('aria-valuenow',px);
  if (save) localStorage.setItem('editor-timeline-height',String(px));
}
function resetHeight() {
  localStorage.removeItem('editor-timeline-height'); work.style.removeProperty('--timeline');
  grip.setAttribute('aria-valuenow',$('#lanes').clientHeight);
}
if (!rendering) {
  const stored = +localStorage.getItem('editor-timeline-height');
  if (stored>0) setHeight(stored); else resetHeight();
  grip.ondblclick = resetHeight;
  grip.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); return resetHeight(); }
    const dx = {ArrowUp:20,ArrowDown:-20,Home:-1e4,End:1e4}[e.key];
    if (!dx) return; e.preventDefault(); setHeight($('#lanes').clientHeight+dx, true);
  };
  grip.onpointerdown = e => {
    if (e.button || e.detail>1) return;
    grip.setPointerCapture(e.pointerId); grip.classList.add('drag');
    const y=e.clientY, height=$('#lanes').clientHeight;
    grip.onpointermove = p => setHeight(height+y-p.clientY);
    grip.onlostpointercapture = () => {
      grip.onpointermove = null; grip.classList.remove('drag'); setHeight($('#lanes').clientHeight,true);
    };
  };
}
const fitPps = () => Math.max(2, (scroller.clientWidth - GUTTER - 32) / Math.max(total(), 1));
const maxZoom = () => Math.max(8, 400 / fitPps()); // close enough to see single frames
// Dragged block edges snap to the playhead, clip boundaries and other blocks within 8 pixels. Hold Alt to place freely.
function snapPoints(skip) {
  const p = [0, total(), S.t]; let a = 0; for (const g of S.segs) { a += segLen(g); p.push(a); }
  for (const k of LISTS) for (const x of S[k]) if (x !== skip) p.push(x.t0, x.t1);
  return p;
}
function snapTo(t, pts, alt) {
  if (alt) return { t, hit: null }; let best = null, bd = 8 / S.pps;
  for (const c of pts) { const d = Math.abs(c - t); if (d < bd) { bd = d; best = c; } }
  return best == null ? { t, hit: null } : { t: best, hit: best };
}
function showSnap(t) { const s = $('#snap'); s.hidden = t == null; if (t != null) s.style.translate = t * S.pps + 'px'; }
function dragX(e, move, end) {
  S.fixPps = true; const x0 = e.clientX;
  const mv = ev => { move((ev.clientX - x0) / S.pps, ev.altKey); buildTL(); redraw(); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); S.fixPps = false; showSnap(null); end?.(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
function select(sel) { if (!pane.over('side')) pane.set('side', true); S.sel = sel; if (S.tab !== TAB_OF[sel.k]) { S.tab = TAB_OF[sel.k]; buildRail(); } buildPanel(); }
// One block on a lane. drag: { snap() → state to restore from, move(edge, dx, state, alt), end(state) }, or none for blocks that only select.
function block(lane, cls, sel, t0, len, label, drag, row = -1) {
  const on = S.sel?.k === sel.k && S.sel.i === sel.i, w = Math.max(6, len * S.pps);
  const b = h('div', { class: `blk ${cls}${on ? ' on' : ''}`, dataset: { tip: label }, style: `left:${t0 * S.pps}px;width:${w}px` + (row >= 0 ? `;top:${4 + row * ROWH}px;height:${ROWH - 8}px` : '') },
    w > 36 && h('span', {}, label), drag && [h('i', { class: 'h l' }), h('i', { class: 'h r' })]);
  b.onpointerdown = e => {
    if (e.button) return; e.stopPropagation(); if (S.playing) pause();
    const edge = e.target.matches('.h.l') ? 'l' : e.target.matches('.h.r') ? 'r' : 'm';
    select(sel); if (edge === 'm') seekTl((e.clientX - inner.getBoundingClientRect().left) / S.pps);
    if (!drag) return buildTL();
    const o = drag.snap(); dragX(e, (dx, alt) => drag.move(edge, dx, o, alt), () => { drag.end?.(o); commit(); renderAll(); }); buildTL();
  };
  if (sel.k === 'zoom' && S.zooms[sel.i]?.pts?.length) {
    const points = S.zooms[sel.i].pts.filter(p=>p.t>=t0 && p.t<=t0+len);
    b.append(h('div',{class:'keyplot'},points.map(p=>h('i',{style:'left:'+((p.t-t0)*100/len)+'%'}))));
  }
  lane.append(b);
}
// Moves or resizes a timed item (zoom, text, mark) with snapping.
function moveItem(x, edge, dx, o, alt, T) {
  const pts = snapPoints(x);
  if (edge === 'r') { const s = snapTo(o.t1 + dx, pts, alt); x.t1 = clamp(s.t, o.t0 + .3, T); showSnap(s.hit); }
  else if (edge === 'l') { const s = snapTo(o.t0 + dx, pts, alt); x.t0 = clamp(s.t, 0, o.t1 - .3); showSnap(s.hit); }
  else {
    const d = o.t1 - o.t0, a = snapTo(o.t0 + dx, pts, alt), b = snapTo(o.t1 + dx, pts, alt);
    let t0 = o.t0 + dx, hit = null;
    if (a.hit != null && (b.hit == null || Math.abs(a.t - (o.t0 + dx)) <= Math.abs(b.t - (o.t1 + dx)))) { t0 = a.t; hit = a.hit; } else if (b.hit != null) { t0 = b.t - d; hit = b.hit; }
    x.t0 = clamp(t0, 0, T - d); x.t1 = x.t0 + d; showSnap(hit);
    if (o.pts) x.pts = o.pts.map(p => ({ ...p, t: p.t + (x.t0 - o.t0) }));
  }
  if (o.pts && edge !== 'm') x.pts = o.pts.map(p => ({...p, t:x.t0 + (p.t-o.t0)*(x.t1-x.t0)/Math.max(.001,o.t1-o.t0)}));
}
const itemDrag = (x, T) => ({ snap: () => ({ ...x, pts: x.pts?.map(p => ({ ...p })) }), move: (edge, dx, o, alt) => moveItem(x, edge, dx, o, alt, T) });
// Overlapping blocks get rows of their own, so nothing hides under another block.
function rows(items) { const ends = [], r = new Map(); [...items].sort((a, b) => a.t0 - b.t0).forEach(x => { let k = ends.findIndex(e => e <= x.t0 + 1e-3); if (k < 0) { k = ends.length; ends.push(0); } ends[k] = x.t1; r.set(x, k); }); return { r, n: Math.max(1, ends.length) }; }
let lastSelection;
const lane = id => { const l = $('#' + id); l.querySelectorAll('.blk,.chap,.mk').forEach(b => b.remove()); return l; };
function buildTL() {
  const laneId = {zoom:'tz', text:'tt', mark:'tm', cap:'tc', music:'tu'}[S.sel?.k];
  if (laneId && S.sel !== lastSelection) showTrack(laneId);
  lastSelection = S.sel;
  const T = total();
  if (!S.fixPps) S.pps = fitPps() * S.zoom;
  inner.style.width = Math.max(scroller.clientWidth - GUTTER, T * S.pps + 32) + 'px';
  const ruler = lane('ruler');
  for (const c of chapters()) ruler.append(h('button', { class: 'chap', style: `left:${c.t * S.pps}px`, dataset: { tip: c.url ? `${c.title} · ${host(c.url)}` : c.title }, onpointerdown: e => e.stopPropagation(), onclick: () => seekTl(c.t) }, c.title));
  const tv = lane('tv');
  S.segs.forEach((g, i) => {
    if (g.card) return block(tv, 'card', { k: 'seg', i }, startOf(i), segLen(g), `${(g.card.text || 'Card').split('\n')[0]} · ${g.dur} s`, {
      snap: () => ({ dur: g.dur }), move: (edge, dx, o) => { if (edge === 'r') g.dur = clamp(Math.round((o.dur + dx) * 10) / 10, .5, 30); }, end: o => { const nd = g.dur; g.dur = o.dur; setCardDur(i, nd); } });
    block(tv, 'clip', { k: 'seg', i }, startOf(i), segLen(g), `${fmtT(g.s)}–${fmtT(g.e)}${g.rate !== 1 ? ' · ' + g.rate + '×' : ''}${(g.vol ?? 1) === 0 ? ' · muted' : ''}`, {
      snap: () => ({ s: g.s, e: g.e }), move: (edge, dx, o) => { if (edge === 'r') g.e = clamp(o.e + dx * g.rate, g.s + .2, S.dur); else if (edge === 'l') g.s = clamp(o.s + dx * g.rate, 0, g.e - .2); } });
  });
  const tc = lane('tc');
  for (const p of capList()) for (const [a, b] of p.at) block(tc, 'cap', { k: 'cap', i: p.i }, a, b - a, p.text);
  const tz = lane('tz');
  for (const c of EV.clicks) { const t = tlOf(c.t); if (t != null) tz.append(h('i', { class: 'mk', style: `left:${t * S.pps}px` })); }
  S.zooms.forEach((z, i) => block(tz, 'z' + (z.auto ? ' auto' : ''), { k: 'zoom', i }, z.t0, z.t1 - z.t0, `${z.auto ? 'Auto' : 'Zoom'} ${z.scale.toFixed(1)}×`, itemDrag(z, T)));
  const RT = rows(S.texts), RM = rows(S.marks), tt = lane('tt'), tm = lane('tm');
  tt.style.height = $('#ltt').style.height = RT.n * ROWH + 4 + 'px'; tm.style.height = $('#ltm').style.height = RM.n * ROWH + 4 + 'px';
  S.texts.forEach((x, i) => block(tt, 'x', { k: 'text', i }, x.t0, x.t1 - x.t0, x.text, itemDrag(x, T), RT.r.get(x)));
  S.marks.forEach((m, i) => block(tm, 'm', { k: 'mark', i }, m.t0, m.t1 - m.t0, MTOOLS.find(t => t[0] === m.type)[1] + (m.type === 'step' ? ' ' + m.n : ''), itemDrag(m, T), RM.r.get(m)));
  const tu = lane('tu');
  if (S.music) block(tu, 'mu', { k: 'music', i: 0 }, 0, T, S.music.name);
  $('#zm').max = 100; $('#zm').value = Math.round(Math.log(S.zoom) / Math.log(maxZoom()) * 100);
  syncTime(); strips();
}
// anchorX: the point (pixels from the timeline's left edge) that stays put, the playhead by default
function setZoom(z, anchorX = GUTTER + S.t * S.pps - scroller.scrollLeft) {
  const t = (scroller.scrollLeft + anchorX - GUTTER) / S.pps; S.zoom = clamp(z, 1, maxZoom()); buildTL(); scroller.scrollLeft = GUTTER + t * S.pps - anchorX;
}
scroller.addEventListener('wheel', e => {
  if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault();
  setZoom(S.zoom * Math.exp(-e.deltaY * .0025), e.clientX - scroller.getBoundingClientRect().left);
}, { passive: false });
scroller.addEventListener('scroll', () => strips(), { passive: true });
// Clicking or dragging on the ruler, the playhead's handle or an empty part of a lane moves the playhead.
inner.addEventListener('pointerdown', e => {
  if (e.button || e.target.closest('.blk,.chap,button')) return;
  if (S.playing) pause(); S.sel = S.tab === 'clip' ? { k: 'seg', i: S.ci } : S.sel;
  const go = ev => seekTl((ev.clientX - inner.getBoundingClientRect().left) / S.pps); go(e);
  inner.classList.add('scrub');
  const up = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', up); inner.classList.remove('scrub'); redraw(); };
  addEventListener('pointermove', go); addEventListener('pointerup', up);
});

/* ---------- timeline strips: the ruler and the video lane (thumbnails and waveform), drawn on canvases that stay in view ---------- */
// Both canvases are as wide as the visible part of the timeline and are redrawn only when it scrolls, zooms or the edit changes.
// Thumbnails come from the second decoder in the background, nearest to the playhead first, and are cached by recording time.
const thumbs = Object.assign(new FrameCache(), {
  want: new Map(), busy: false, h: 72,
  async pump() {
    if (this.busy || !S.rec) return; this.busy = true;
    while (this.want.size && !S.playing && !S.busy) {
      const ref = locate(S.t).src ?? 0, [s] = [...this.want.keys()].sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref)); this.want.delete(s);
      const bmp = await onGvid(async () => { await seeked(gvid, s); return createImageBitmap(gvid, { resizeHeight: this.h * 2, resizeQuality: 'medium' }); });
      if (bmp) { this.put(s, bmp); strips(); if (nav.tab === 'scenes') navSoon(); }
    }
    this.busy = false;
  }
});
let stripReq = 0;
const strips = () => { stripReq ||= requestAnimationFrame(() => { stripReq = 0; if (S.rec) { drawRuler(); drawVideoLane(); if (sound.both) { const [g, w] = fitStrip($('#ta .strip'), sound.ROW * 2); sound.draw(g, w, stripX0(), S.pps); } } }); };
// The strips stick to the left of the visible timeline once it scrolls past the gutter; x0 is the timeline pixel at their left edge.
const stripX0 = () => Math.max(0, scroller.scrollLeft - GUTTER);
function fitStrip(c, ht) {
  const w = scroller.clientWidth, d = devicePixelRatio || 1;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(ht * d)) { c.width = Math.round(w * d); c.height = Math.round(ht * d); c.style.width = w + 'px'; c.style.height = ht + 'px'; }
  const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, ht); return [g, w];
}
function drawRuler() {
  const [g, w] = fitStrip($('#ruler .strip'), RULER), x0 = stripX0(), T = total(), pps = S.pps;
  const step = [.1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find(s => s * pps >= 76) || 3600, minor = step / (step >= 1 && step % 5 === 0 ? 5 : 2);
  g.font = `500 10.5px Inter,system-ui,sans-serif`; g.textBaseline = 'middle'; g.fillStyle = cssColor('--line-hi');
  for (let t = Math.floor(x0 / pps / minor) * minor; t <= Math.min(T, (x0 + w) / pps); t += minor) g.fillRect(Math.round(t * pps - x0), RULER - 6, 1, 6);
  g.fillStyle = cssColor('--mute');
  for (let t = Math.floor(x0 / pps / step) * step; t <= Math.min(T, (x0 + w) / pps) + 1e-6; t += step) {
    const x = Math.round(t * pps - x0); g.fillRect(x, RULER - 10, 1, 10); g.fillText(step < 1 ? fmtT(t) : stamp(t, 0), x + 8, 9);
  }
}
function drawVideoLane() {
  const ht = 80, [g, w] = fitStrip($('#tv .strip'), ht), x0 = stripX0(), pps = S.pps, th = thumbs.h, tw = th * S.vw / S.vh, top = 4, bh = ht - 8;
  const peaks = !sound.both && (sound.peaks('tab') || sound.peaks('mic'));
  thumbs.want.clear(); let at = 0;
  for (const seg of S.segs) {
    const len = segLen(seg), a = at * pps - x0, b = (at + len) * pps - x0; at += len;
    if (seg.card || b < 0 || a > w) continue;
    g.save(); rr(g, a + .5, top, b - a - 1, bh, 6); g.clip();
    g.fillStyle = cssColor('--raise'); g.fillRect(a, top, b - a, bh);
    const q = 2 ** Math.ceil(Math.log2(Math.max(.05, tw / pps * seg.rate))); // seconds of recording per thumbnail, on a power-of-two grid
    for (let x = a + Math.max(0, Math.floor(-a / tw)) * tw; x < Math.min(b, w); x += tw) {
      const s = clamp(seg.s + (x - a + tw / 2) / pps * seg.rate, 0, S.dur - .05), img = thumbs.near(s, q);
      if (img) g.drawImage(img, x, top, tw, bh);
      else thumbs.want.set(clamp((Math.floor(s / q) + .5) * q, 0, S.dur - .05), 1);
    }
    if (peaks) { // the waveform sits on a soft shade along the bottom of the clip
      const base = top + bh - 3, amp = bh * .49, vol = Math.min(1.5, seg.vol ?? 1);
      const sh = g.createLinearGradient(0, top + bh * .4, 0, top + bh); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.55)'); g.fillStyle = sh; g.fillRect(a, top, b - a, bh);
      g.fillStyle = 'rgba(255,255,255,.82)'; g.beginPath();
      for (let x = Math.max(a, 0); x < Math.min(b, w); x += 2) {
        const s0 = seg.s + (x - a) / pps * seg.rate, m = peaks.max(s0, s0 + 2 / pps * seg.rate);
        const y = Math.max(1, Math.sqrt(m) * amp * vol); g.rect(x, base - y, 1.5, y);
      }
      g.fill();
    }
    g.restore();
  }
  if (thumbs.want.size) thumbs.pump();
}

/* ---------- preview interaction ---------- */
const pt = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv._L.W / r.width, y: (e.clientY - r.top) * cv._L.H / r.height }; };
const norm = p => { const L = cv._L, V = cv._V || { x: 0, y: 0, w: 1, h: 1 }; return { x: V.x + (p.x - L.cx) / L.cw * V.w, y: V.y + (p.y - L.cy) / L.ch * V.h }; }; // preview point → spot in the recording
const setFocus = p => {
  const z = S.zooms[S.sel.i], q = norm(p); if (!z) return;
  if (!z.pts && Math.abs(S.t-z.t0) < .5/S.fps) { z.fx=clamp(q.x,0,1); z.fy=clamp(q.y,0,1); z.auto=false; }
  else putPoint(z, S.t, q.x, q.y, S.fps);
  C.refollow(); redraw();
};
cv.addEventListener('pointerdown', e => {
  if (!cv._L || !S.rec || e.button) return; const p = pt(e);
  if (S.playing) pause();
  if (S.tab === 'protect') { const l = locate(S.t); if (!covering || l.card) return; const q = norm(p); cv.setPointerCapture(e.pointerId); S.drag = { cover: { x1: q.x, y1: q.y, x2: q.x, y2: q.y, src: l.src } }; return; }
  if (S.tab === 'camera' && cv._camera && S.camera) {
    const {x,y,w,h} = cv._camera;
    if (p.x>=x && p.y>=y && p.x<=x+w && p.y<=y+h) {
      cv.setPointerCapture(e.pointerId);
      S.drag = { camera:true, dx:(p.x-x-w/2)/cv.width, dy:(p.y-y-h/2)/cv.height };
    }
    return;
  }
  const strip=cv._L.strip; if (S.tab==='formats' && strip && Math.abs(p.y-strip.full)<14*cv._L.W/cv.getBoundingClientRect().width) { cv.setPointerCapture(e.pointerId); S.drag={divide:true}; return; }
  if (S.tab === 'zoom' && S.sel?.k === 'zoom') {
    const z=selected('zoom'); if (!z) return;
    const L=cv._L, tol=12*L.W/cv.getBoundingClientRect().width;
    const point=S.view==='o' && z.pts?.find(k=>Math.hypot(L.cx+k.x*L.cw-p.x,L.cy+k.y*L.ch-p.y)<=tol);
    cv.setPointerCapture(e.pointerId);
    if (point) { S.drag={focus:true,point}; seekTl(point.t); }
    else { setFocus(p); S.drag = { focus: true }; }
    return;
  }
  if (S.tab === 'text') {
    const i = S.texts.map((x, j) => [x, j]).reverse().find(([x]) => x._cb && S.t >= x.t0 && S.t <= x.t1 && p.x >= x._cb[0] && p.x <= x._cb[2] && p.y >= x._cb[1] && p.y <= x._cb[3]);
    if (i) { S.sel = { k: 'text', i: i[1] }; S.drag = { text: i[0], last:{x:p.x/cv.width,y:p.y/cv.height} }; buildPanel(); buildTL(); redraw(); }
  }
  if (S.tab === 'marks' && !locate(S.t).card) {
    const q = norm(p), reach = REACH * cv.width / cv.getBoundingClientRect().width, held = S.mtool === 'select' && cv._grips?.find(([, , x, y]) => Math.abs(x - p.x) <= reach && Math.abs(y - p.y) <= reach);
    if (held) { cv.setPointerCapture(e.pointerId); S.drag = { mark: selected('mark'), grip: held, last: q }; redraw(); return; }
    if (S.mtool === 'select') {
      const hit = S.marks.map((m, j) => [m, j]).reverse().find(([m]) => m._cb && S.t >= m.t0 && S.t <= m.t1 && p.x >= m._cb[0] - 8 && p.x <= m._cb[2] + 8 && p.y >= m._cb[1] - 8 && p.y <= m._cb[3] + 8);
      if (hit) { S.sel = { k: 'mark', i: hit[1] }; S.drag = { mark: hit[0], last: q }; } buildPanel(); buildTL(); redraw(); return;
    }
    const T = total(), t0 = clamp(S.t, 0, Math.max(0, T - .5));
    const m = { type: S.mtool, t0, t1: Math.min(T, t0 + 3), x1: q.x, y1: q.y, x2: q.x, y2: q.y, color: S.mtool === 'hl' ? '#ffd400' : '#ff3b5c', w: S.mtool === 'blur' ? 6 : 4 };
    if (m.type === 'step') { m.n = S.marks.filter(x => x.type === 'step').length + 1; m.size = 16; }
    S.marks.push(m); S.sel = { k: 'mark', i: S.marks.length - 1 };
    if (m.type === 'step') { commit(); buildPanel(); buildTL(); redraw(); } else S.drag = { newMark: m };
  }
});
addEventListener('pointermove', e => {
  const d = S.drag; if (!d || !cv._L) { if (S.tab==='formats' && cv._L?.strip && e.target===cv) cv.style.cursor = Math.abs(pt(e).y-cv._L.strip.full)<14*cv._L.W/cv.getBoundingClientRect().width ? 'row-resize' : ''; else if (cv.style.cursor==='row-resize') cv.style.cursor=''; return; } const p = pt(e);
  if (d.divide) { (S.formats[S.view] ||= {}).divide=clamp(Math.round(p.y/cv.height*100)/100,.12,.6); redraw(); return; }
  if (d.camera) {
    const k={...currentPose(S.camera),x:clamp(p.x/cv.width-d.dx,0,1),y:clamp(p.y/cv.height-d.dy,0,1)};
    const b=cameraRect(k,cv.width,cv.height); editCamera(S.camera,{x:(b.x+b.w/2)/cv.width,y:(b.y+b.h/2)/cv.height}); redraw();
  }
  else if(d.point) {
    const q=norm(p);
    d.point.x=clamp(q.x,0,1); d.point.y=clamp(q.y,0,1);
    selected('zoom').auto=false; C.refollow(); redraw();
  } else if (d.focus) setFocus(p);
  else if (d.text) {
    const q={x:p.x/cv.width,y:p.y/cv.height};
    d.text.x=clamp(d.text.x+q.x-d.last.x,0,1); d.text.y=clamp(d.text.y+q.y-d.last.y,0,1);
    d.last=q; redraw();
  }
  else if (d.cover) { const q = norm(p); d.cover.x2 = q.x; d.cover.y2 = q.y; ghostBox(d.cover); }
  else if (d.newMark) { const q = norm(p); d.newMark.x2 = q.x; d.newMark.y2 = q.y; redraw(); }
  else if (d.mark) { const q = norm(p), dx = q.x - d.last.x, dy = q.y - d.last.y; d.last = q; if (d.grip) { d.mark['x' + d.grip[0]] += dx; d.mark['y' + d.grip[1]] += dy; d.moved = true; return redraw(); } d.mark.x1 += dx; d.mark.x2 += dx; d.mark.y1 += dy; d.mark.y2 += dy; d.moved = true; redraw(); }
});
const ghost = h('div', { class: 'cover-ghost', hidden: true }); document.body.append(ghost);
function ghostBox(c) { ghost.hidden = !c; if (!c) return; const b = cv.getBoundingClientRect(), L = cv._L, V = cv._V || { x: 0, y: 0, w: 1, h: 1 }, k = b.width / cv.width, X = v => b.left + (L.cx + (v - V.x) / V.w * L.cw) * k, Y = v => b.top + (L.cy + (v - V.y) / V.h * L.ch) * k; Object.assign(ghost.style, { left: X(Math.min(c.x1, c.x2)) + 'px', top: Y(Math.min(c.y1, c.y2)) + 'px', width: Math.abs(X(c.x2) - X(c.x1)) + 'px', height: Math.abs(Y(c.y2) - Y(c.y1)) + 'px' }); }
function drawnCover(c) {
  const x = clamp(Math.min(c.x1, c.x2), 0, 1), y = clamp(Math.min(c.y1, c.y2), 0, 1), r = { x, y, w: clamp(Math.max(c.x1, c.x2), 0, 1) - x, h: clamp(Math.max(c.y1, c.y2), 0, 1) - y }; if (r.w < .005 || r.h < .005) return; const p = { regions: [], mutes: [], ...S.privacy }, how = covering; covering = null;
  if (how?.how === 'place') return setPrivacy({ ...p, regions: p.regions.map(o => o.id === how.id ? { ...o, pts: [...(o.pts || []).filter(q => Math.abs(q.s - c.src) > .02), { s: c.src, dx: r.x - o.x, dy: r.y - o.y }].sort((a, b) => a.s - b.s), w: Math.max(o.w, r.w), h: Math.max(o.h, r.h) } : o) });
  setPrivacy({ ...p, regions: [...p.regions, PP.newCover(r, 0, +S.dur.toFixed(3) + 1)] }); toast('Covered through the whole recording. Set when it applies in the panel.', { ms: 5000 });
}
addEventListener('pointerup', () => {
  const d = S.drag; if (!d) return; S.drag = null; redraw();
  if (d.cover) { ghostBox(null); return drawnCover(d.cover); }
  if (d.newMark) { const m = d.newMark; if (Math.abs(m.x2 - m.x1) + Math.abs(m.y2 - m.y1) < .01) { m.x2 = m.x1 + .12; m.y2 = m.y1 + (m.type === 'arrow' ? -.08 : .08); } buildPanel(); buildTL(); }
  if (d.mark && !d.moved) return;
  commit(); if (d.focus || d.camera || d.divide) { buildPanel(); buildTL(); redraw(); }
});

/* ---------- transport and keyboard ---------- */
const KEYS = [[['Space'], 'Play or pause'], [['F'], 'Focus mode'], [[MOD, '\\'], 'Show or hide the navigator'], [['J', 'K', 'L'], 'Shuttle back, stop, forward; press again to go faster'], [[',', '.'], 'Previous or next frame'],
  [['Left', 'Right'], 'Back or forward 1 s'], [['Shift', 'Left'], 'Back 5 s (Shift Right: forward)'], [['Home', 'End'], 'Go to the start or the end'], [['S'], 'Split the clip at the playhead'],
  [['Del'], 'Delete the selection'], [[MOD, 'Z'], 'Undo'], [[MOD, 'Shift', 'Z'], 'Redo'], [['-', '='], 'Zoom the timeline out or in (or Ctrl and scroll)'], [['Alt'], 'Hold while dragging to place without snapping'],
  [[MOD, 'K'], 'Search commands'], [['?'], 'Show this list']];
const keysHelp = () => dialog({ title: 'Keyboard shortcuts', body: h('dl', { class: 'kl' }, KEYS.map(([k, d]) => [h('dt', {}, keys(k)), h('dd', {}, d)])), actions: [{ label: 'Done', value: true, primary: true }] });
const frameStep = dir => { pause(); seekTl(S.t + dir / S.fps); };
const tbtn = (id, ic, tip, k, run, cls = 'ghost') => h('button', { id, class: `btn icon ${cls}`, 'aria-label': tip, dataset: { tip, keys: k }, onclick: run }, icon(ic));
$('#transport').append(tbtn(null, 'rewind', 'Back 5 s', 'Shift Left', () => seekTl(S.t - 5)), tbtn(null, 'chevron-left', 'Previous frame', ',', () => frameStep(-1)),
  tbtn('play', 'play', 'Play', 'Space', toggle, 'play'), tbtn(null, 'chevron-right', 'Next frame', '.', () => frameStep(1)), tbtn(null, 'fast-forward', 'Forward 5 s', 'Shift Right', () => seekTl(S.t + 5)));
$('#tools').append(tbtn(null, 'scissors', 'Split at playhead', 'S', splitHere), tbtn(null, 'trash-2', 'Delete selection', 'Del', delSel), h('span', { class: 'vr' }),
  tbtn(null, 'zoom-out', 'Zoom out', '-', () => setZoom(S.zoom / 1.5)),
  h('input', { id: 'zm', type: 'range', min: 0, max: 100, value: 0, 'aria-label': 'Timeline zoom', oninput: e => setZoom(maxZoom() ** (e.target.value / 100)) }),
  tbtn(null, 'zoom-in', 'Zoom in', '=', () => setZoom(S.zoom * 1.5)), h('span', { class: 'vr' }), tbtn(null, 'keyboard', 'Keyboard shortcuts', '?', keysHelp));
document.addEventListener('keydown', e => {
  if (rendering || e.defaultPrevented || (e.key===' ' && e.target.closest?.('button,[role=button],input[type=checkbox]')) || e.target.closest?.('.menu, #resize') || (e.target.type === 'range' && /^Arrow/.test(e.key))) return;
  const a = document.activeElement;
  if (!S.rec || document.querySelector('dialog[open]') || (/INPUT|TEXTAREA|SELECT/.test(a.tagName) && !/range|checkbox|color/.test(a.type))) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key;
  if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === '\\') { e.preventDefault(); pane.toggle('nav'); return; }
  if (mod || e.altKey) return;
  const act = { ' ': toggle, f: () => { if (!e.repeat) focusView(); }, j: () => shuttle(-1), k: () => shuttle(0), l: () => shuttle(1), ',': () => frameStep(-1), '.': () => frameStep(1),
    ArrowLeft: () => seekTl(S.t - (e.shiftKey ? 5 : 1)), ArrowRight: () => seekTl(S.t + (e.shiftKey ? 5 : 1)), Home: () => seekTl(0), End: () => seekTl(total()),
    s: splitHere, Delete: delSel, Backspace: delSel, '?': keysHelp, '-': () => setZoom(S.zoom / 1.5), '=': () => setZoom(S.zoom * 1.5), '+': () => setZoom(S.zoom * 1.5),
    Escape: () => { if (focused()) return focusView(false); if (S.sel?.k !== 'seg') { S.sel = { k: 'seg', i: S.ci }; buildPanel(); buildTL(); redraw(); } } }[k.length === 1 ? k.toLowerCase() : k];
  if (act) { e.preventDefault(); act(); }
});

/* ---------- views: the original composition or a vertical 9:16 reframe ---------- */
const views = $('#views');
function setView(v,save=true) {
  v=validView(v);
  const changedView=S.view!==v;
  S.view = v; views.querySelectorAll('button[data-v]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  formatTrigger.classList.toggle('active', v!=='o' && v!=='v');
  formatTrigger.lastChild.textContent=v!=='o' && v!=='v' ? formatTitle(v) : 'Formats';
  if(S.tab==='formats' && changedView && inspecting()) buildPanel();
  updateViewHint(); cv.classList.toggle('tall', aspect(v,S.formats)<1 && v!=='o');
  if (S.rec && save && changedView) persist(JSON.parse(snap()));
  redraw();
}
views.append(...[['o', 'Original', 'monitor'], ['v', 'Vertical 9:16', 'smartphone']].map(([v, t, ic]) =>
  h('button', { class: 'btn ghost sm', dataset: { v, tip: v === 'v' ? 'Preview the vertical reframe' : 'Preview the composition' }, 'aria-pressed': String(v === 'o'), onclick: () => setView(v), 'aria-label':t}, icon(ic), h('span',{},v === 'v' ? 'Vertical' : 'Original'))));

const formatTrigger=h('button',{id:'formats-trigger',class:'btn ghost sm','aria-label':'Formats and framing',onclick:()=>openTab('formats')},icon('layout-template'),h('span',{},'Formats'));
views.append(formatTrigger);
function updateViewHint() {
  const parts=[];
  if (!before.hidden) parts.push('Source  /  Edit');
  if (S.guides) parts.push(S.view!=='o' ? 'Safe area' : 'Vertical frame');
  const hint=$('#viewhint'); hint.textContent=parts.join('  ·  '); hint.hidden=!parts.length;
}
function viewToggle(id, label, ic, run) {
  const b = tbtn(id, ic, label, '', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on)); run(on); updateViewHint(); redraw();
  }, 'ghost sm');
  b.setAttribute('aria-pressed','false'); return b;
}
views.append(h('span',{class:'vr'}),
  viewToggle('compare', 'Compare source and edit', 'columns-2', on=>{
    before.hidden = !on; $('#picture').classList.toggle('split',on);
  }),
  viewToggle('guides','Framing guides','grid-3x3', on=>{S.guides=on;}));
const foldPanel = tbtn('fold','panel-right','Toggle inspector','',() => pane.toggle('side')); foldPanel.dataset.pane = 'side';
$('#edit .vr').after(foldPanel);
foldPanel.onclick = null; foldPanel.addEventListener('click', () => pane.toggle('side')); for (const k of ['aria-expanded', 'aria-pressed']) foldPanel.setAttribute(k, String(pane.shown('side'))); foldPanel.setAttribute('aria-controls', 'panel');
$('#toggle-nav').dataset.keys = `${MOD} \\`; $('#focusview').onclick = () => focusView();
const full = presentation({ time: () => S.t, seek: t => seekTl(t), play: () => play(1), pause: () => { if (S.playing) pause(); }, playButton: () => $('#play'), changed: () => requestAnimationFrame(redraw) });
if (!rendering) new ResizeObserver(() => {
  if (mounted) { buildTL(); redraw(); }
}).observe(scroller);

/* ---------- export ---------- */
const PRESETS = [
  { id: 'mp4', ic: 'film', name: 'MP4', det: o => `${o.size} px · compatibility first` },
  { id: 'webm', ic: 'video', name: 'WebM', det: o => `${o.size} px · for the web` },
  { id: 'gif', ic: 'image', name: 'GIF', det: o => `${o.gif} px wide · loops, no sound` },
  { id: 'vertical', ic: 'smartphone', name: 'Vertical 9:16', det: () => '1080 × 1920 · follows the cursor' },
  { id: 'html', ic: 'globe', name: 'Interactive page', det: () => 'One HTML file with chapters and steps' },
  { id: 'guide', ic: 'list-ordered', name: 'Step-by-step guide', det: o => steps().some(s => !s.off) ? (o.guide === 'md' ? 'Markdown and pictures' : 'One HTML page with pictures') : 'Needs recorded clicks' },
  { id: 'png', ic: 'file-image', name: 'PNG still', det: () => `The frame at ${fmtT(S.t)}` },
  { id: 'captions', ic: 'captions', name: 'Captions', det: o => capList().length ? (o.sub === 'vtt' ? 'WebVTT subtitles (.vtt)' : 'SubRip subtitles (.srt)') : 'Generate captions first' }];
const usable = id => id === 'guide' ? steps().some(s => !s.off) : id === 'captions' ? capList().length > 0 : true;
async function exportSheet(pick) {
  if (!S.rec || S.busy) return; if (S.playing) pause();
  const { editorExport: pref = {} } = await chrome.storage.local.get('editorExport'), o = { size: 1920, gif: 640, guide: 'html', sub: 'srt', ...pref.opts }, was = S.view;
  // Several framings can be made in one go; the recording is then read only once.
  o.view=was; let views = [was];
  let cur = pick || (PRESETS.some(p=>p.id===pref.preset) && usable(pref.preset) && pref.preset) || 'mp4';
  const summary = h('div', {class:'xsummary'}), example=h('canvas',{'aria-label':'Export preview'});
  function showEstimate() {
    summary.hidden = !['mp4','webm','html','vertical','gif','png'].includes(cur);
    if (summary.hidden) return;
    const gif=cur==='gif', still=cur==='png', v=cur==='vertical'?'v':still?was:['mp4','webm'].includes(cur)?o.view:'o';
    const full=layout(1e5,2,v), maxSide=gif ? o.gif*Math.max(full.W,full.H)/full.W : still ? 1e5 : cur==='html'||cur==='vertical' ? 1920 : o.size;
    const L=layout(maxSide, gif || still ? 2 : 16,v);
    const src=locate(S.t).src;
    drawFrame(example,S.t,240,false,2,vid,src,v,previewCamera(src));
    const data=[L.W+' × '+L.H];
    if (gif) data.push('10 fps', total()>90 ? 'First 90 seconds' : fmtT(total()));
    if (!gif && !still) {
      const fps=clamp(Math.round(S.fps),24,60);
      // Estimate from the dimensions and target rate. Frame merging and codec choice change actual output.
      const many = ['mp4','webm'].includes(cur) ? views : [v], px = many.reduce((n,x)=>{ const l=layout(maxSide,16,x); return n+l.W*l.H; },0), mb = total() * (.16*many.length+px*fps*.085/1e6) / 8 * (cur==='html'?4/3:1);
      if (many.length > 1) data[0] = many.length + ' videos';
      data.push(fps+' fps', 'Approx. '+Math.max(.1,mb).toFixed(1)+' MB');
    }
    summary.replaceChildren(example,h('div', {class:'grow',style:'min-width:0'},h('b',{},docName()),h('small',{},data.join(' · '))));
  }
  const cards = h('div', { class: 'xs', role: 'radiogroup', 'aria-label': 'Format' }), opts = h('div', { class: 'xo' });
  const optRow = (label, ...c) => h('div', { class: 'row' }, h('span', { class: 'grow' }, label), ...c);
  const pickSeg = (list, key) => h('div', { class: 'seg' }, list.map(([v, t]) => h('button', { 'aria-pressed': String(o[key] === v), onclick: () => { o[key] = v; paint(); } }, t)));
  const paint = () => {
    cards.replaceChildren(...PRESETS.map(p => h('button', { class: 'xc', role: 'radio', 'aria-checked': String(p.id === cur), disabled: !usable(p.id), dataset: { id: p.id },
      onclick: () => { cur = p.id; paint(); }, ondblclick: () => go.close(String(1)) }, icon(p.ic, 'i lg'), h('b', {}, p.name), h('small', {}, p.det(o)))));
    const vidKind = ['mp4', 'webm', 'gif', 'vertical'].includes(cur);
    const selectable=['mp4','webm'].includes(cur);
    opts.replaceChildren(...[
      selectable && h('div',{class:'xf',role:'group','aria-label':'Framings to export'},h('span',{},'Framing',h('small',{},'Pick one or more')),
        h('div',{class:'chips'},[['o','Original'],...formats].map(([id,label])=>h('button',{class:'chip','aria-pressed':String(views.includes(id)),onclick:()=>{
          if (views.includes(id)) { if (views.length > 1) views = views.filter(v=>v!==id); } else views = [...views,id];
          o.view = views.includes(id) ? id : views.at(-1); paint();
        }},label)))),
      selectable && optRow('Long edge', pickSeg([[1280, '1280'], [1920, '1920'], [2560, '2560']], 'size')),
      cur === 'gif' && optRow('Width', pickSeg([[480, '480'], [640, '640'], [800, '800']], 'gif')),
      cur === 'guide' && optRow('Format', pickSeg([['html', 'HTML page'], ['md', 'Markdown']], 'guide')),
      cur === 'captions' && optRow('Format', pickSeg([['srt', 'SRT'], ['vtt', 'VTT']], 'sub')),
      cur === 'vertical' && hint('The preview behind this sheet shows the vertical framing. Zooms are followed too.'),
      cur === 'html' && hint('The edited video with a contents list (a chapter per page you visited, the guide’s steps under each) that follows playback. Opens in any browser.'),
      cur === 'png' && hint('The picture under the playhead, at full size.'),
      vidKind && capList().length > 0 && h('label', { class: 'row' }, h('span', { class: 'grow' }, 'Burn in captions', h('small', {}, 'Draw the captions on the video')),
        h('span', { class: 'toggle' }, h('input', { type: 'checkbox', checked: S.cap.burn, onchange: e => { S.cap.burn = e.target.checked; commit(); redraw(); showEstimate(); } }), h('i')))].filter(Boolean));
    const active=cur==='vertical' ? 'v' : selectable ? o.view : ['gif','html'].includes(cur)?'o':was;
    if (S.view!==active) setView(active,false);
    showEstimate();
    const b = cards.closest('dialog')?.querySelector('footer .btn.primary'); if (b) b.textContent = selectable && views.length > 1 ? `Export ${views.length} videos` : `Export ${PRESETS.find(p => p.id === cur).name}`;
  };
  await needProtect(); const found = VP.findings(ownParts(), S.rec.id, S.privacy?.review?.ok).length, shareLine = h('div', { class: 'linked' + (found ? ' warn' : ''), style: 'margin-top:12px' }, icon(found ? 'triangle-alert' : 'shield-check', 'i sm'), h('span', {}, found ? `${found} possible personal detail${found === 1 ? '' : 's'} in this video` : 'No personal details found in the text Attention could read'), h('button', { class: 'btn ghost sm', onclick: () => { cards.closest('dialog').close(''); checkSharing(); } }, 'Check…'));
  const go = { close: v => cards.closest('dialog').close(v) }, choice = dialog({ title: 'Export', text: 'Keep the export tab open while you edit. The file saves to Downloads.', body: h('div', {}, summary, cards, opts, shareLine), wide: true,
    actions: [{ label: 'Cancel', value: false }, { label: 'Export', value: true, primary: true }] });
  paint();
  const accepted=await choice;
  if (S.view!==was) setView(was,false);
  if (!accepted) return;
  chrome.storage.local.set({ editorExport: { preset: cur, opts: o } });
  if (['mp4','webm'].includes(cur) && views.length > 1) return runExports(views.map(view => ({ kind:cur, options:{ ...o, view } })));
  runExport(cur, o);
}
// A cover nobody has confirmed must not reach a file.
const settled = () => { const n = openQuestions(S.privacy).length; if (!n) return true; openTab('protect'); toast(`Check ${n === 1 ? 'the uncertain cover' : n + ' uncertain covers'} before exporting.`, { tone: 'err', ms: 7000 }); return false; };
async function runExport(id, o = {}) {
  if (!S.rec || !settled()) return;
  try {
    const { enqueue } = await import('./export-queue.js');
    return await enqueue(E, id, { view:S.view, size: 1920, gif: 640, guide: 'html', sub: 'srt', ...o }, JSON.parse(snap()));
  } catch (e) { exportFailed(e); }
}
// Several outputs of the same edit. Each succeeds, fails or is cancelled for itself.
async function runExports(list) {
  if (!S.rec || !settled()) return;
  const { enqueueSet } = await import('./export-queue.js');
  await Promise.all(enqueueSet(E, list, JSON.parse(snap())).map(p => p.catch(exportFailed)));
}
function exportFailed(e) {
  toast('Export failed. ' + e.message, { tone: 'err', ms: 9000, ...e.uid && { action: { label: 'Try again', run: () => chrome.tabs.create({ url: chrome.runtime.getURL('editor.html?render=' + crypto.randomUUID() + '&retry=' + encodeURIComponent(e.uid)), active: false }) } } });
}
$('#exp').onclick = () => exportSheet();

/* ---------- boot ---------- */
async function smartRename() {
  const r = S.rec; if (r.named || r.aiNamed || !await aiOn()) return;
  const nav = EV.all.find(e => e.k === 'nav'), n = await smartName({ title: r.page?.title || nav?.title || '', url: r.page?.url || nav?.url || '', text: S.tr.map(p => p.text).join(' ') });
  if (!n || r.named) return;
  r.name = n; r.aiNamed = true; await REC.put(r);
  if (document.activeElement !== nameIn) nameIn.value = n;
}
nameIn.onchange = () => { const v = nameIn.value.trim(); if (!v) { nameIn.value = S.rec.name; return; } S.rec.name = v; S.rec.named = true; REC.put(S.rec); };
nameIn.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') nameIn.value = S.rec.name; nameIn.blur(); } };
for (const [id, k] of [['undo', `${MOD} Z`], ['redo', `${MOD} Shift Z`]]) $('#' + id).dataset.keys = k;
function missing() { $('#app').hidden = $('#edit').hidden = nameIn.hidden = true; $('#empty').hidden = false; }
addEventListener('hashchange', () => location.reload()); // another recording opened in this tab
(async () => {
  if (rendering) { const { runQueue } = await import('./export-queue.js'); return runQueue(E); }
  const { asset: id, time: at, project, branch } = parseContext(location.hash);
  const rec = id && await REC.get(id).catch(() => null);
  if (!rec) return missing();
  S.rec = rec; nameIn.value = rec.name; vid.src = URL.createObjectURL(rec.blob);
  await new Promise((res, rej) => { vid.onloadedmetadata = res; vid.onerror = rej; }).catch(() => null);
  if (!vid.videoWidth) return missing();
  if (!isFinite(vid.duration)) { vid.currentTime = 1e7; await new Promise(r => vid.addEventListener('timeupdate', r, { once: true })); }
  S.dur = isFinite(vid.duration) ? vid.duration : rec.duration; S.vw = vid.videoWidth; S.vh = vid.videoHeight; S.fps = clamp(Math.round(rec.fps || 30), 1, 120);
  S.segs = [{ s: 0, e: S.dur, rate: 1 }]; S.tr = (rec.transcript || []).slice().sort((a, b) => a.t0 - b.t0);
  S.camera = cameraDefaults(rec);
  let own = null;
  if (project) {
    try { own = await readProjectEdit({ project, branch }, id); }
    catch (e) { $('#load').hidden = true; await dialog({ title: 'This project can’t be opened', text: e.message, actions: [{ label: 'Open Library edit', value: true, primary: true }] }); location.hash = contextHash({ asset: id }); return; }
    CTX = own; writer = projectWriter(own, id, 'video');
    history.replaceState(null, '', contextHash({ asset: id, project: own.project, branch: own.branch, time: at }));
    const { projectBar } = await import('./project-bar.js'), { rememberBranch, getSound } = await import('./project-store.js');
    projectBar($('#project-slot'), own, { asset: id, go: openContext, flush: flushSave, at: () => CTX });
    rememberBranch(own.project, own.branch).catch(() => {});
    const back = $('.topbar .back'); back.href = 'projects.html#' + own.project; back.lastChild.textContent = 'Project'; document.body.classList.add('in-project');
    S.musicFile = (await getSound(own.state.music?.source))?.blob || null;
  } else S.musicFile = rec.music || null;
  const {state:saved, recovered} = own || await readEdit(id);
  if (saved?.segs?.length && saved.segs.every(g => g.card || (g.s >= 0 && g.e <= S.dur + .5))) {
    S.segs = saved.segs; S.zooms = saved.zooms || []; S.texts = saved.texts || []; S.marks = saved.marks || []; S.tr = saved.tr || S.tr;
    Object.assign(S.look, saved.look); Object.assign(S.fx, saved.fx); Object.assign(S.cap, saved.cap);
    S.guide = { ...S.guide, ...saved.guide }; S.music = saved.music || null; S.mix = saved.mix; S.privacy = saved.privacy || null; S.formats = saved.formats || {}; S.view = validView(saved.view);
    if (S.camera && saved.camera) Object.assign(S.camera, saved.camera);
  }
  S.mix = mixOf(S.mix); sound.open(); syncTracks(); prepEvents(rec);
  if (saved?.fx?.cursor == null) S.fx.cursor = EV.hasCursor;
  if (!saved?.segs?.length && EV.clicks.length) autoZoom(); // first open: zooms follow your clicks straight away
  if (S.music && S.musicFile) mus.src = URL.createObjectURL(S.musicFile); else S.music = null;
  if (S.camera) { camVid.src = URL.createObjectURL(rec.camBlob); camVid.style.cssText = vid.style.cssText; document.body.append(camVid); }
  await Promise.all([S.segs[0].card ? null : seeked(vid, S.segs[0].s).catch(() => exact(null, 'The first frame hasn’t loaded')), document.fonts.load(`700 16px Inter`)]);
  if (at > 0 && isFinite(at)) {
    const target = tlOf(at) ?? tlNext(at) ?? total();
    await seekTl(target);
    S.sel = { k:'seg', i:S.ci };
    if (tlOf(at) == null) toast('The matching phrase was cut. Showing the nearest clip.');
  }
  S.hist = [snap()]; S.hi = 0; S.ver++;
  $('#info').textContent = `${S.vw} × ${S.vh} · ${S.fps} fps`; saveNote.textContent = 'Saved';
  if(recovered && saved?.segs === S.segs) {persist(JSON.parse(snap())); toast('Recovered unsaved video edits.',{tone:'ok'});}
  if (own?.stale) { const { _at, _base, ...draft } = own.stale; (await import('./project-bar.js')).resolveConflict(CTX, { asset: id, kind: 'video', draft, source: CTX.source, settle: () => clearDraft(CTX.slot), go: openContext }); }
  $('#load').hidden = true; $('#app').inert = false; $('#exp').disabled = false; views.hidden = false; setView(S.view);
  mounted = true; renderAll(); nav.draw();
  addEventListener('resize', () => { buildTL(); redraw(); });
  // optional extras, off the critical path: the waveform, on-device AI, and cleaning up exports from earlier sessions
  startProxy();
  requestIdleCallback(() => sound.read().then(() => { strips(); if (S.tab === 'audio') buildPanel(); }), { timeout: 1500 });
  aiOn().then(on => { aiReady = on; if (on && S.tab === 'guide') buildPanel(); smartRename(); });

})();

// Preview copies are made in the background while the editor is open and nothing is playing, exporting or recording.
async function startProxy() {
  if (rendering || typeof VideoEncoder === 'undefined') return;
  try {
    let input; const want = await needsProxy(S.rec, { w: S.vw, h: S.vh, dur: S.dur }, async () => { const M = await loadMB(); input = openInput(M); return keyGap(M, input); }); input?.dispose?.();
    if (want) proxy = openProxy(S.rec, S.dur, locate(S.t).src || 0);
  } catch (e) { console.warn('Preview copies are unavailable', e); }
}
addEventListener('pagehide', () => { proxy?.close(); dropQuick(); sound.close(); });

// The editor as other modules (vexport.js, captions.js, track.js) and the automated tests see it.
const E = window.ATTN = { get proxy() { return proxy; }, get quick() { return quick; }, S, C, EV, total, segLen, startOf, locate, tlOf, pieces, layout, viewAt, drawFrame, frameKey, HOLD_MAX, loadMB, openInput, seeked, idle, clamp, fmtT,
  steps, stepCanvas, chapters, capList, outCaptions, capIndex, audioStats, findPauses, removePauses, prepEvents, trackMark, trackAt, followMark, cutPhrase, generateCaptions,
  formatLabel:formatTitle, get ctx() { return CTX; }, flushSave, seekTl, commit, renderAll, progress, docName, audio, advance, resetClock, runExport, runExports, exportSheet, setView, setZoom, thumbs, toBlob,
  resetGuideSource() {
    gReady = null; gQueue = Promise.resolve(); gvid.removeAttribute('src'); gvid.load();
    C.release();
  },
  sound, get A() { return A; }, get mus() { return mus; }, get vid() { return vid; } };

/* ---------- command palette ---------- */
if (!rendering) initPalette({
  trigger: '#edit .vr',
  actions: () => !S.rec ? [] : [
    { id: 'ed-play', title: S.playing ? 'Pause' : 'Play', group: 'Video', icon: S.playing ? 'pause' : 'play', keys: 'Space', run: toggle },
    { id: 'ed-split', title: 'Split at playhead', group: 'Video', icon: 'scissors', keys: 'S', kw: 'cut', run: splitHere },
    { id: 'ed-del', title: 'Delete selection', group: 'Video', icon: 'trash-2', keys: 'Del', kw: 'remove', run: delSel },
    { id: 'ed-export', title: 'Export…', group: 'Export', icon: 'download', kw: 'save render share', run: () => exportSheet() },
    ...PRESETS.map(p => ({ id: 'ed-x-' + p.id, title: `Export ${p.name}`, sub: p.det({ size: 1920, gif: 640, guide: 'html', sub: 'srt' }), group: 'Export', icon: p.ic, hidden: !usable(p.id), run: () => runExport(p.id) })),
    { id: 'ed-undo', title: 'Undo', group: 'Video', icon: 'undo-2', keys: [MOD, 'Z'], hidden: S.hi <= 0, run: undo },
    { id: 'ed-redo', title: 'Redo', group: 'Video', icon: 'redo-2', keys: [MOD, 'Shift', 'Z'], hidden: S.hi >= S.hist.length - 1, run: redo },
    { id: 'ed-captions', title: capList().length ? 'Show captions' : 'Generate captions', group: 'Video', icon: 'captions', kw: 'subtitles transcript speech srt vtt', run: () => capList().length ? openTab('captions') : (openTab('captions'), generateCaptions()) },
    { id: 'ed-view', title: S.view === 'v' ? 'Preview the original composition' : 'Preview vertical 9:16', group: 'Video', icon: S.view === 'v' ? 'monitor' : 'smartphone', kw: 'portrait tiktok reels shorts reframe', run: () => setView(S.view === 'v' ? 'o' : 'v') },
    { id: 'ed-autozoom', title: 'Auto zoom from clicks', group: 'Video', icon: 'sparkles', kw: 'zoom follow clicks', hidden: !EV.clicks.length, run: runAutoZoom },
    { id: 'ed-follow', title: 'Make the selected mark follow what it covers', group: 'Video', icon: 'scan-eye', kw: 'track tracking redact blur follow scroll', hidden: S.sel?.k !== 'mark', run: followMark },
    { id: 'ed-cut', title: 'Suggest first cut', sub: 'Make a story with trims, chapters and closer views to choose from', group: 'Video', icon: 'wand-sparkles', kw: 'director automatic auto edit rough cut highlights', run: firstCut },
    { id: 'ed-pauses', title: 'Remove pauses', sub: 'Cut silences longer than 0.8 s from the sound', group: 'Video', icon: 'audio-lines', kw: 'silence quiet trim gaps dead air', run: ()=>removePauses(true) },
    ...chapters().map((c, i) => ({ id: 'ed-ch-' + i, title: `Go to chapter: ${c.title}`, sub: fmtT(c.t), group: 'Chapters', icon: 'play', kw: 'page navigation section', transient: true, run: () => seekTl(c.t) })),
    { id: 'ed-keys', title: 'Show keyboard shortcuts', group: 'Video', icon: 'keyboard', keys: '?', run: keysHelp },
    ...TABS.filter(([k]) => k !== 'camera' || S.camera).map(([k, t, ic]) => ({ id: 'ed-panel-' + k, title: `Show ${t} panel`, group: 'Panels', icon: ic, run: () => openTab(k) })),
  ],
});
