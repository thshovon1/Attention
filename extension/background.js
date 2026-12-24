import { needsMask, safeLines } from './library-privacy.js';
import { projectLock, expandAssets, getProjectIds } from './project-data.js';
import { cacheSweep } from './cache-store.js';
import { ensureProjects, reconcileImports, sweepSources } from './project-store.js';
import { pruneExportJobs, protectedExportIds } from './export-journal.js';
import { ensureSafeIndex } from './db.js';
import { DB, REC, RecStore, makeName, makeThumb, pageName } from './db.js';
import { quickEdit } from './capture-quick.js';
import { pickRegion } from './capture-select.js';
import { saveUrl } from './save.js';
import { loadCapStyle, finish, streamRadius } from './capstyle.js';
import { captureStrips } from './capture-stream.js';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const okUrl = u => /^(https?|file):/.test(u || '');
// Chrome allows two of these a second. They are taken one after another, so a sample for the selector's loupe never costs the capture that follows it.
let lastShot = 0, shots = Promise.resolve();
const visible = winId => shots = shots.catch(() => {}).then(async () => {
  const wait = 600 - (Date.now() - lastShot);
  if (wait > 0) await sleep(wait);
  const d = await chrome.tabs.captureVisibleTab(winId, { format: 'png' });
  lastShot = Date.now(); return d;
});
async function shot(winId) {
  const blob = await (await fetch(await visible(winId))).blob();
  return { blob, bmp: await createImageBitmap(blob) };
}
// The screen as it is, for the loupe of the selector running in that tab. Never another tab's.
async function sampleFor(sender, wait) {
  if (wait) { await shots.catch(() => {}); await sleep(Math.max(0, 600 - (Date.now() - lastShot))); return true; }
  const here = async () => { const t = await chrome.tabs.get(sender.tab.id); return t.active && t.status === 'complete' ? t.windowId : null; }, win = sender.frameId === 0 ? await here() : null;
  if (win == null) return null; const d = await visible(win); return await here() === win ? d.slice(d.indexOf(',') + 1) : null;
}
// The accent hue for the overlays. Scripting can't pass undefined, so this is always a number.
const hueOf = ui => Number.isFinite(ui?.accent) ? ui.accent : 238;
const run = (tabId, func, args = []) => chrome.scripting.executeScript({ target: { tabId }, func, args }).then(r => r[0].result);
const inject = tabId => chrome.scripting.executeScript({ target: { tabId }, files: ['tools.js'] });

/* ---------- functions that run inside the page ---------- */
function pageInfo() {
  const se = document.scrollingElement || document.documentElement;
  const I = { dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, sx: scrollX, sy: scrollY, h: se.scrollHeight };
  if (I.h <= I.vh + 4) { // the window itself doesn't scroll: look for an app panel that does (mail, chat, docs, or a scrolling <body>)
    let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (el && el !== document.documentElement) {
      const o = getComputedStyle(el).overflowY, r = el.getBoundingClientRect();
      if (/(auto|scroll|overlay)/.test(o) && el.scrollHeight > el.clientHeight + 40 && r.width * r.height > innerWidth * innerHeight * .2) {
        window.__attnScroller = el;
        I.inner = { x: r.left + el.clientLeft, y: r.top + el.clientTop, w: el.clientWidth, h: el.clientHeight, sh: el.scrollHeight, st: el.scrollTop };
        break;
      }
      el = el.parentElement;
    }
  }
  return I;
}
function hideFixed() {
  const a = [];
  // Read computed styles first, then hide everything in one batch.
  document.querySelectorAll('*').forEach(el => {
    const p = getComputedStyle(el).position;
    if ((p === 'fixed' || p === 'sticky') && !el.closest('[data-attn]')) a.push([el, el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')]);
  });
  for (const [el] of a) el.style.setProperty('visibility', 'hidden', 'important');
  window.__sr = a;
}
function restoreFixed() { (window.__sr || []).forEach(([el, v, p]) => el.style.setProperty('visibility', v || '', p || '')); window.__sr = null; }
async function scrollTo2(y) { if (scrollY === y) return y; scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 180)); return scrollY; }
async function scrollInner(y) { const el = window.__attnScroller; if (!el) return 0; if (el.scrollTop === y) return y; el.scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 180)); return el.scrollTop; }
// The text on the page as line boxes in picture pixels (DESIGN.md `text`). o.x, o.y, o.w, o.h: the captured part in CSS pixels, in document
// coordinates (or the scrolling panel's content coordinates with o.inner); o.k: picture pixels per CSS pixel; o.root: stay inside one element.
// Hidden or clipped text and anything under a privacy cover are left out. Bounded in time and count, so captures stay fast.
function pageText(o) {
  const t0 = performance.now(), sc = o.inner ? window.__attnScroller : null, root = o.root ? document.querySelector(o.root) : sc || document.body;
  if (!root) return [];
  const q0 = sc && sc.getBoundingClientRect(), ox = (sc ? sc.scrollLeft - q0.left - sc.clientLeft : scrollX) - o.x, oy = (sc ? sc.scrollTop - q0.top - sc.clientTop : scrollY) - o.y;
  const covers = [...document.querySelectorAll('[data-attn] > div')].map(d => d.getBoundingClientRect()).filter(c => c.width && c.height); // privacy blur
  const seen = new Map(), shown = el => { let v = seen.get(el); if (v === undefined) seen.set(el, v = el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('[data-attn]')); return v; };
  // the box an element's content is clipped to by ancestors that hide their overflow (the captured panel and the page itself excepted)
  const clips = new Map(), clip = el => {
    if (!el || el === sc || el === document.body || el === document.documentElement) return null;
    if (clips.has(el)) return clips.get(el);
    let c = clip(el.parentElement); const s = getComputedStyle(el);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const b = el.getBoundingClientRect(); c = c ? { left: Math.max(c.left, b.left), top: Math.max(c.top, b.top), right: Math.min(c.right, b.right), bottom: Math.min(c.bottom, b.bottom) } : b; }
    clips.set(el, c); return c;
  };
  const R = document.createRange(), out = [];
  // a text node's parts, one per line it wraps onto: words are assigned to lines by bisecting on their vertical centres
  const parts = (n, d) => {
    R.selectNodeContents(n);
    const lines = [];
    for (const b of R.getClientRects()) {
      if (b.width < .5 || b.height < .5) continue;
      const L = lines.at(-1);
      if (L && b.top < L.bottom - Math.min(L.bottom - L.top, b.height) / 2) Object.assign(L, { left: Math.min(L.left, b.left), right: Math.max(L.right, b.right), top: Math.min(L.top, b.top), bottom: Math.max(L.bottom, b.bottom) });
      else lines.push({ left: b.left, right: b.right, top: b.top, bottom: b.bottom });
    }
    if (lines.length < 2) return lines.map(L => ({ ...L, s: d }));
    const ws = [...d.matchAll(/\S+/g)], mid = i => { R.setStart(n, ws[i].index); R.setEnd(n, ws[i].index + ws[i][0].length); const b = R.getBoundingClientRect(); return b.top + b.height / 2; };
    const res = []; let i0 = 0;
    for (const L of lines) {
      let lo = i0, hi = ws.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (mid(m) < L.bottom) lo = m + 1; else hi = m; }
      if (lo > i0) res.push({ ...L, s: ws.slice(i0, lo).map(w => w[0]).join(' ') + ' ' });
      i0 = lo;
    }
    return res;
  };
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const x = Math.max(0, cur.left + ox), y = Math.max(0, cur.top + oy), x2 = Math.min(o.w, cur.right + ox), y2 = Math.min(o.h, cur.bottom + oy), s = cur.s.replace(/\s+/g, ' ').trim();
    if (s && x2 - x > 1 && y2 - y > 1) out.push({ s, x: Math.round(x * o.k), y: Math.round(y * o.k), w: Math.round((x2 - x) * o.k), h: Math.round((y2 - y) * o.k) });
    cur = null;
  };
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => /\S/.test(n.data) ? 1 : 2 });
  for (let n, i = 0; (n = w.nextNode()) && out.length < 4000; i++) {
    if (!(i & 63) && performance.now() - t0 > 150) break;
    if (!n.parentElement || !shown(n.parentElement)) continue;
    const c = clip(n.parentElement);
    for (const p of parts(n, n.data)) {
      if (c) { p.left = Math.max(p.left, c.left); p.right = Math.min(p.right, c.right); p.top = Math.max(p.top, c.top); p.bottom = Math.min(p.bottom, c.bottom); }
      if (p.right - p.left < 1 || p.bottom - p.top < 1 || covers.some(v => v.left < p.right && p.left < v.right && v.top < p.bottom && p.top < v.bottom)) continue;
      const h = Math.min(p.bottom - p.top, cur ? cur.bottom - cur.top : 0), gap = cur ? p.left - cur.right : 0;
      if (cur && Math.min(p.bottom, cur.bottom) - Math.max(p.top, cur.top) > h / 2 && gap > -2 && gap < h * 1.5)
        Object.assign(cur, { s: cur.s + (gap > h * .25 ? ' ' : '') + p.s, right: Math.max(cur.right, p.right), top: Math.min(cur.top, p.top), bottom: Math.max(cur.bottom, p.bottom) });
      else { flush(); cur = p; }
    }
  }
  flush();
  return out;
}

/* ---------- in-page cards: progress while capturing, and the result afterwards ---------- */
// Progress card for long captures, with Stop & save. It is hidden for every shot, so it never appears in the picture.
function progressCard(cmd, pct, text) {
  let h = document.querySelector('[data-attn-prog]');
  if (cmd === 'remove') { h && h.remove(); return false; }
  if (cmd === 'start') { window.__attnStop = false; h && h.remove(); h = null; }
  if (!h) {
    h = document.createElement('div'); h.dataset.attn = '1'; h.dataset.attnProg = '1';
    const font = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif', t = document.createElement('span'), bar = document.createElement('i'), fill = document.createElement('b'), stop = document.createElement('button');
    h.style.cssText = `all:initial;position:fixed;left:50%;bottom:24px;translate:-50% 0;z-index:2147483647;display:flex;align-items:center;gap:12px;padding:6px 6px 6px 16px;border-radius:999px;font:500 12.5px/1 ${font};font-variant-numeric:tabular-nums;color:rgba(255,255,255,.92);background:rgba(17,18,23,.86);backdrop-filter:blur(16px);box-shadow:0 0 0 1px rgba(255,255,255,.1),0 12px 32px rgba(0,0,0,.35)`;
    t.style.cssText = 'all:initial;font:inherit;color:inherit;min-width:150px';
    bar.style.cssText = 'all:initial;display:block;width:120px;height:4px;border-radius:2px;background:rgba(255,255,255,.14);overflow:hidden';
    fill.style.cssText = 'all:initial;display:block;height:100%;width:0;background:#fff;border-radius:2px;transition:width .2s';
    stop.textContent = 'Stop & save'; stop.style.cssText = `all:initial;font:600 12px/1 ${font};color:#fff;background:rgba(255,255,255,.14);border-radius:999px;padding:8px 12px;cursor:pointer`;
    stop.onclick = () => { window.__attnStop = true; stop.textContent = 'Saving…'; };
    bar.append(fill); h.append(t, bar, stop); document.documentElement.append(h);
  }
  if (cmd === 'hide') { h.style.display = 'none'; return !!window.__attnStop; } // display, not visibility: its parts reset visibility
  h.style.display = 'flex'; h.children[0].textContent = text || 'Capturing…'; h.children[1].firstChild.style.width = Math.round(pct * 100) + '%';
  return !!window.__attnStop;
}
// Before a capture the capture cards step aside (so they are not in the picture) and come back if it is cancelled.
// A blinking text caret is in one capture and not in the next, which would look like a change on the page.
function quietCaret(hide) {
  if (hide) { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; if (!e?.style || e === document.body || window.__attnCaret) return; window.__attnCaret = [e, e.style.getPropertyValue('caret-color'), e.style.getPropertyPriority('caret-color'), e.hasAttribute('style')]; e.style.setProperty('caret-color', 'transparent', 'important'); return; }
  const was = window.__attnCaret; if (!was) return; delete window.__attnCaret; const [e, v, p, had] = was; if (v) e.style.setProperty('caret-color', v, p); else { e.style.removeProperty('caret-color'); if (!had && !e.style.length) e.removeAttribute('style'); }
}
function hideCards(hide) {
  const loose = [...document.querySelectorAll('[data-attn-prog],[data-attn-fly]')], s = window.__attnStack; loose.forEach(e => e.remove());
  if (hide && s?.editing?.open) {
    const note = s.editing.querySelector('[role=status]');
    if (note) note.textContent = 'Finish this edit before starting another capture.';
    return 'editing';
  }
  const seen = loose.length || s?.cards.length && s.host.style.visibility !== 'hidden'; if (s) s.host.style.visibility = hide ? 'hidden' : '';
  // Chrome hands over the last picture it painted, so the page has to be painted once without them. A tab in the background isn't painted at all.
  if (hide && seen) return new Promise(r => { const late = setTimeout(r, 300); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(late); setTimeout(r, 0); })); });
}
// The capture card, bottom right. Quick Edit, Studio, Copy text, Save, Pin and more are one press away, and the
// thumbnail drags out into other apps and sites. Up to three cards stack, newest in front, and fan out on hover; the countdown line pauses
// meanwhile. A closed shadow root keeps page styles out; icons are inline paths because pages can't load the extension's sprite.
// Returns 'copied' when the clipboard write really succeeded, 'shown' when only the card could be shown.
async function attnCard(o) {
  // The isolated world that accepted the bytes must also show the final card.
  // Navigation during a multi-part handoff discards the incomplete transfer.
  let received;
  if (o.multipart) {
    const state = window.__attnParts;
    if (!state || state.id !== o.id || state.size !== o.multipart) return false;
    clearTimeout(state.timer); delete window.__attnParts;
    received = new Blob(state.parts, {type:'image/png'});
    state.parts.length = 0;
  }
  const NS = 'http://www.w3.org/2000/svg', font = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif';
  const P = {
    annotate: 'M12 20h9M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z',
    text: 'M4 7V4h16v3M12 4v16M8 20h8',
    pin: 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
    more: 'M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    x: 'M18 6 6 18M6 6l12 12', check: 'M20 6 9 17l-5-5', alert: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M12 8L12 12M12 16L12.01 16',
    again: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2',
    folder: 'M6 14l1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2',
    trash: 'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11L10 17M14 11L14 17',
  };
  const svg = d => { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p); return s; };
  const mk = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k)); return e; };
  const btn = (cls, label, ic, run, text) => {
    const b = mk('button', 'b ' + cls, ic && svg(P[ic]), text && mk('span', '', text)); b.type = 'button'; b.setAttribute('aria-label', label);
    if (!text) b.title = label;
    b.onclick = e => { e.stopPropagation(); run(b); }; return b;
  };
  const ui = o.ui || {}, scheme = ui.theme === 'midnight' ? 'dark' : ui.theme === 'light' || ui.theme === 'dark' ? ui.theme : 'light dark', H = Number.isFinite(ui.accent) ? ui.accent : 238;
  let S = window.__attnStack;
  if (!S || !S.host.isConnected) {
    document.querySelectorAll('[data-attn-card]').forEach(e => e.remove()); // left by an earlier version of the extension
    const host = document.createElement('div'); host.dataset.attn = '1'; host.dataset.attnCard = '1';
    host.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'closed' }), css = new CSSStyleSheet(), stack = mk('div', 'stack');
    root.adoptedStyleSheets = [css]; root.append(stack); document.documentElement.append(host);
    S = window.__attnStack = { host, css, stack, cards: [] };
    const hold = on => S.cards.forEach(c => on ? c.line.pause() : c.resume());
    stack.onpointerenter = () => hold(true); stack.onpointerleave = () => stack.matches(':focus-within') || hold(false);
    stack.addEventListener('focusin', () => hold(true)); stack.addEventListener('focusout', e => stack.contains(e.relatedTarget) || stack.matches(':hover') || hold(false));
  }
  S.css.replaceSync(`*{box-sizing:border-box;margin:0}
  .stack{color-scheme:${scheme};--h:${H};--n:262;position:relative;width:min(360px,calc(100vw - 32px));font:400 13px/1.4 ${font};color:var(--text);-webkit-font-smoothing:antialiased;
    --acc:light-dark(oklch(56% .14 var(--h)),oklch(74% .12 var(--h)));--acc-text:light-dark(oklch(50% .14 var(--h)),oklch(80% .1 var(--h)));
    --text:light-dark(oklch(19% .006 var(--n)),oklch(97% .002 var(--n)));--mute:light-dark(oklch(52% .008 var(--n)),oklch(66% .006 var(--n)));
    --ink:light-dark(oklch(19% .006 var(--n)),oklch(97% .002 var(--n)));--on-ink:light-dark(oklch(99% 0 0),oklch(15% .005 var(--n)));
    --glass:light-dark(oklch(99% .002 var(--n) / .84),oklch(20% .006 var(--n) / .8));--menu:light-dark(oklch(100% 0 0),oklch(20.4% .006 var(--n)));
    --line:light-dark(oklch(18% .01 var(--n) / .1),oklch(100% 0 0 / .11));--edge:light-dark(oklch(100% 0 0 / .9),oklch(100% 0 0 / .16));
    --fill:light-dark(oklch(18% .01 var(--n) / .055),oklch(100% 0 0 / .07));--fill-hi:light-dark(oklch(18% .01 var(--n) / .1),oklch(100% 0 0 / .12));
    --ok:light-dark(oklch(57% .13 160),oklch(76% .14 160));--warn:light-dark(oklch(60% .14 65),oklch(84% .13 82));--danger:light-dark(oklch(56% .2 24),oklch(72% .17 24));
    --spring:linear(0,.009,.035 2.1%,.141,.281 6.7%,.723 12.9%,.938 16.7%,1.017,1.077,1.121,1.149 24.3%,1.159,1.163,1.161,1.154 29.9%,1.129 32.8%,1.051 39.6%,1.017 43.1%,.991,.977 51%,.974 53.8%,.975 57.1%,.997 69.8%,1.003 76.9%,1)}
  .card{position:absolute;right:0;bottom:0;width:100%;padding:12px;border-radius:16px;border:1px solid var(--line);backdrop-filter:blur(32px) saturate(1.8);
    background:linear-gradient(light-dark(oklch(100% 0 0 / .55),oklch(100% 0 0 / .075)),light-dark(oklch(100% 0 0 / .12),oklch(100% 0 0 / .015)) 60%),var(--glass);
    box-shadow:inset 0 1px 0 var(--edge),inset 0 -1px 0 light-dark(oklch(18% .01 var(--n) / .04),oklch(0% 0 0 / .28)),0 1px 3px oklch(0% 0 0 / .12),0 22px 50px -16px oklch(0% 0 0 / .5);transform-origin:50% 100%;z-index:calc(10 - var(--i));
    translate:0 calc(var(--i) * -12px);scale:calc(1 - var(--i) * .05);transition:translate .5s var(--spring),scale .5s var(--spring),opacity .2s}
  .card:first-child{position:relative}
  .card::after{content:"";position:absolute;left:0;right:0;bottom:100%;height:12px}
  .card>*{transition:opacity .2s}.card:not(:first-child)>*{opacity:0}
  .stack:hover .card{translate:0 calc(var(--i) * (-100% - 10px));scale:1}.stack:hover .card>*{opacity:1}
  .card.out{opacity:0;translate:32px calc(var(--i) * -12px)}
  @starting-style{.card{opacity:0;translate:0 20px;scale:.96}}
  .top{display:flex;gap:12px;align-items:center}
  canvas{width:88px;height:56px;border-radius:9px;flex:none;background:var(--fill);box-shadow:0 0 0 1px var(--line),0 6px 14px -8px oklch(0% 0 0 / .5);cursor:grab}
  canvas:active{cursor:grabbing}
  .m{flex:1;min-width:0}
  .name{font-weight:600;letter-spacing:-.006em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sub{display:flex;align-items:center;gap:6px;margin-top:3px;color:var(--mute);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}
  .st{display:inline-flex;align-items:center;gap:4px}.st::before{content:"·";margin-right:2px}.st:empty{display:none}
  .st svg{width:13px;height:13px;stroke-width:2.4}.st.ok svg{color:var(--ok)}.st.warn{color:var(--warn)}
  .st button{all:unset;cursor:pointer;color:var(--acc-text);font-weight:600}.st button:hover{text-decoration:underline}
  svg{width:15px;height:15px;flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
  .acts{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap}
  @media(max-width:365px){.acts{gap:4px}.acts .b{padding:0 8px}.acts .b.p{min-width:94px}.acts .b.i{width:27px}}
  .b{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;gap:6px;height:30px;padding:0 12px;border-radius:8px;background:var(--fill);
    color:var(--text);font:500 12.5px/1 ${font};white-space:nowrap;cursor:pointer;transition:background-color .12s,color .12s,transform .35s var(--spring)}
  .b:hover{background:var(--fill-hi)}.b:active{transform:scale(.95)}.b:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
  .acts .b:not(.p,.i){padding:0 8px}
  .b.p{flex:1;min-width:96px;padding:0 7px;color:var(--on-ink);font-weight:560;background:var(--ink);box-shadow:inset 0 1px 0 oklch(100% 0 0 / .16),0 1px 2px oklch(0% 0 0 / .2)}
  .b.p:hover{background:light-dark(oklch(28% .006 var(--n)),oklch(100% 0 0))}
  .b.i{width:30px;padding:0}.b.x{width:26px;height:26px;padding:0;background:none;color:var(--mute);align-self:flex-start}.b.x:hover{background:var(--fill);color:var(--text)}
  .b[aria-pressed=true]{color:var(--acc-text);background:oklch(from var(--acc) l c h / .16)}
  .line{position:absolute;left:16px;right:16px;bottom:3px;height:2px;border-radius:2px;background:oklch(from var(--acc) l c h / .55);transform-origin:left}
  .menu{position:absolute;right:12px;bottom:50px;z-index:2;min-width:200px;padding:4px;border-radius:12px;background:var(--menu);border:1px solid var(--line);
    box-shadow:0 2px 6px oklch(0% 0 0 / .12),0 16px 40px -10px oklch(0% 0 0 / .5);transform-origin:100% 100%;transition:opacity .12s,scale .2s cubic-bezier(.16,1,.3,1)}
  @starting-style{.menu{opacity:0;scale:.96}}
  .mi{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;height:32px;padding:0 10px;border-radius:7px;color:var(--text);font:450 13px/1 ${font};cursor:pointer}
  .mi:hover,.mi:focus-visible{background:var(--fill-hi)}.mi svg{color:var(--mute)}.mi.danger,.mi.danger svg{color:var(--danger)}
  @media (prefers-reduced-motion:reduce){.card,.menu,.b{transition:none}}`);
  S.host.style.visibility = '';

  const bytes = data => {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
    const bin = atob(data), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  };
  const blob = received || new Blob([bytes(o.b64)], { type: 'image/png' });
  o.b64 = '';
  const send = (act, extra) => { try { return chrome.runtime.sendMessage({ type: 'card', act, id: o.id, ...extra }).catch(() => null); } catch { return Promise.resolve(null); } };
  const copyNow = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); return true; } catch { return false; } };
  const card = mk('div', 'card'), th = mk('canvas'), st = mk('span', 'st'), line = mk('i', 'line'), acts = mk('div', 'acts');
  card.setAttribute('role', 'status'); card.setAttribute('aria-label', 'Screenshot ' + o.name);
  th.width = 176; th.height = 112; th.draggable = true; th.title = 'Drag into another app or page';
  const extra = (o.mode === 'responsive' ? ' · 3 sizes' : o.count > 1 ? ` · ${o.count} tabs` : '') + (o.cut ? ' · cut at 80,000 px' : o.scaled ? ' · scaled to fit' : '');
  const name = mk('div', 'name', o.name), sub = mk('div', 'sub', `${o.w} × ${o.h}${extra}`, st);
  const say = (tone, ic, text, ...more) => { st.className = 'st ' + tone; st.replaceChildren(...(ic ? [svg(P[ic])] : []), text, ...more); };
  let pinned = false, dl = null, menu = null, url = '';
  const touch = () => { c.line.currentTime = 0; };
  const close = () => {
    const i = S.cards.indexOf(c); if (i < 0) return;
    S.cards.splice(i, 1); c.line.cancel(); shut(); if (url) URL.revokeObjectURL(url);
    card.classList.add('out'); setTimeout(() => card.remove(), 220);
    S.cards.forEach((x, j) => x.el.style.setProperty('--i', j));
    if (!S.cards.length) setTimeout(() => { if (!S.cards.length) { S.host.remove(); window.__attnStack = null; } }, 240);
  };
  const c = { id: o.id, blob, file: o.file, say, touch, copied: () => send('copied'), el: card, line: null, close, resume: () => { if (S.editing || c.line.playState !== 'paused') return; c.line.currentTime = Math.min(c.line.currentTime, 5000); c.line.play(); } };
  const outside = e => { if (!e.composedPath().includes(S.host)) shut(); };
  const shut = () => { menu?.remove(); menu = null; removeEventListener('pointerdown', outside, true); };
  const more = btn('i', 'More', 'more', b => {
    if (menu) return shut();
    const item = (ic, label, run, danger) => { const m = mk('button', 'mi' + (danger ? ' danger' : ''), svg(P[ic]), label); m.type = 'button'; m.onclick = e => { e.stopPropagation(); shut(); run(); }; return m; };
    menu = mk('div', 'menu', o.area && item('again', 'Same area again', () => { send('again'); close(); }),
      item('folder', 'Show in folder', async () => { dl = await send('show', { dl }); touch(); }),
      item('trash', 'Delete', async () => {
        const result = await send('delete');
        if (result === 'deleted') return close();
        touch(); say('warn', 'alert', result === 'protected' ? 'In a project. Delete via Library.' : 'Couldn’t delete.');
      }, true));
    menu.setAttribute('role', 'menu'); card.append(menu); menu.querySelector('.mi').focus(); addEventListener('pointerdown', outside, true);
    menu.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); shut(); b.focus(); } };
  });
  card.addEventListener('pointerdown', e => { const t = e.composedPath()[0]; if (menu && !menu.contains(t) && !more.contains(t)) shut(); });
  const quick = btn('p', 'Quick Edit', 'annotate', async () => {
    if (S.editing || quick.disabled) return;
    touch(); c.line.pause(); quick.disabled = true;
    const ok = await send('quick');
    quick.disabled = false;
    if (!ok) { say('warn', 'alert', 'Open Studio to edit'); c.resume(); }
  }, 'Quick Edit');
  acts.append(quick, btn('', 'Open Studio', null, () => { send('edit'); close(); }, 'Studio'));
  if (o.text) acts.append(btn('i', 'Copy text', 'text', async () => {
    touch(); try { await navigator.clipboard.writeText(o.text); say('ok', 'check', 'Text copied'); }
    catch { say('warn', 'alert', 'Text not copied'); }
  }));
  acts.append(
    btn('', 'Save', null, async b => { touch(); b.lastChild.textContent = 'Saving…'; dl = await send('save'); b.lastChild.textContent = dl == null ? 'Save' : 'Saved'; if (dl == null) say('warn', 'alert', 'Save failed'); }, 'Save'),
    btn('i', 'Pin', 'pin', b => { pinned = !pinned; b.setAttribute('aria-pressed', pinned); b.title = pinned ? 'Unpin' : 'Pin'; send(pinned ? 'pin' : 'unpin'); touch(); }),
    more);
  card.append(mk('div', 'top', th, mk('div', 'm', name, sub), btn('x', 'Close', 'x', close)), acts, line);
  th.ondragstart = e => {
    url ||= URL.createObjectURL(blob);
    e.dataTransfer.items.add(new File([blob], o.file, { type: 'image/png' }));
    e.dataTransfer.setData('DownloadURL', `image/png:${o.file}:${url}`); e.dataTransfer.effectAllowed = 'copy';
  };
  S.cards.unshift(c); S.stack.prepend(card);
  S.cards.forEach((x, j) => x.el.style.setProperty('--i', j));
  S.cards.slice(3).forEach(x => x.close()); // three at most
  c.line = line.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: 8000, easing: 'linear', fill: 'forwards' });
  c.line.finished.then(close, () => { });
  if (S.editing || S.stack.matches(':hover')) c.line.pause();
  const tb = o.thumb ? bytes(o.thumb) : null;
  createImageBitmap(tb ? new Blob([tb]) : blob).then(b => { const g = th.getContext('2d'), s = Math.max(176 / b.width, 112 / b.height); g.drawImage(b, (176 - b.width * s) / 2, 0, b.width * s, b.height * s); b.close(); }).catch(() => { });
  // A visible-area shot flies from the screen into the card, like a photo landing in a camera roll. It is the picture itself, so
  // nothing on the page moves; it is skipped when reduced motion is preferred. hideCards removes it if another capture starts mid-flight.
  if (o.mode === 'visible' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const src = URL.createObjectURL(blob), fly = document.createElement('img'); fly.dataset.attnFly = '1'; fly.src = src; fly.alt = '';
    fly.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:100vw;height:100vh;object-fit:cover;object-position:top;z-index:2147483646;pointer-events:none;transform-origin:0 0;box-shadow:0 30px 80px rgba(0,0,0,.35)';
    fly.decode().then(() => {
      if (!S.host.isConnected || S.host.style.visibility === 'hidden' || S.editing) { URL.revokeObjectURL(src); return; }
      document.documentElement.append(fly);
      const t = th.getBoundingClientRect(), sx = t.width / innerWidth, sy = t.height / innerHeight;
      const a = fly.animate([{ transform: 'none', borderRadius: '0px', opacity: 1, filter: 'brightness(1.6)' }, { offset: .12, filter: 'brightness(1)' },
        { transform: `translate(${t.left}px,${t.top}px) scale(${sx},${sy})`, borderRadius: `${9 / Math.min(sx, sy)}px`, opacity: .9 }], { duration: 620, easing: 'cubic-bezier(.3,.7,.1,1)', fill: 'forwards' });
      a.finished.then(() => fly.animate([{ opacity: .9 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }).finished).finally(() => { fly.remove(); URL.revokeObjectURL(src); });
    }).catch(() => URL.revokeObjectURL(src));
  }
  say('', '', 'Copying…');
  const ok = await copyNow();
  const retry = mk('button', '', 'Copy'); retry.type = 'button';
  retry.onclick = async () => { touch(); if (await copyNow()) { say('ok', 'check', 'Copied'); send('copied'); } };
  if (ok) say('ok', 'check', 'Copied'); else say('warn', 'alert', 'Not copied', ' ', retry);
  return ok ? 'copied' : 'shown';
}

/* ---------- screenshots ---------- */
// The same tab object follows one capture through its rendering steps. Keep
// the decoded image only until the card is ready. Refreshes use their own tab.
const captureJobs = new WeakMap();
// Saves a new screenshot, named after its page and finished with the capture style. `text` is left out when the page couldn't be read.
async function store(blob, w, h, dpr, tab, bmp, { text, stream, ...extra } = {}) {
  const job = captureJobs.get(tab);
  const id = uid(), [thumb, settings] = await Promise.all([stream ? stream.thumb : makeThumb(bmp || blob).catch(() => null), job?.style?.then(value => value || loadCapStyle()) || loadCapStyle()]);
  const f = { id, name: pageName(tab.title, tab.url), src: blob, thumb, w, h, dpr, title: tab.title || '', url: tab.url || '', created: Date.now(), settings, annotations: [],
    ...extra, ...(text && { text }), ...(job?.anchors && { anchors: job.anchors }) };
  if (job?.privacy) f.privacyApplied = true;
  if (job?.refresh) {
    // Never index a temporary unmasked copy while updating a styled capture.
    job.frame = f; bmp?.close?.(); return id;
  }
  if (job) {
    if ((job.mode === 'visible' || job.mode === 'full') && okUrl(tab.url)) f.live = { mode: job.mode, url: tab.url, sy: job.sy };
    job.frame = f; job.img = bmp; job.stream = stream;
  }
  try { await DB.put(f); return id; }
  finally { if (!job && !extra.device) bmp?.close?.(); }
}
const readText = async (tab, o) => {
  const [text, anchors] = await Promise.all([run(tab.id, pageText, [o]).catch(() => null), run(tab.id, pageAnchors, [o]).catch(() => null)]), job = captureJobs.get(tab);
  if (job) job.anchors = anchors?.length ? anchors : null; return text;
};
// Runs in the page: what a mark could be about, so a later capture can find it again. For each control, heading, row and other
// element with an id: its place, a short code for its id and one for its name. The codes can only be compared, not read back,
// and nothing typed into the page is looked at.
function pageAnchors(o) {
  const sc = o.inner ? window.__attnScroller : null, root = o.root ? document.querySelector(o.root) : sc || document.body; if (!root) return [];
  const q0 = sc && sc.getBoundingClientRect(), ox = (sc ? sc.scrollLeft - q0.left - sc.clientLeft : scrollX) - o.x, oy = (sc ? sc.scrollTop - q0.top - sc.clientTop : scrollY) - o.y, t0 = performance.now();
  const covers = [...document.querySelectorAll('[data-attn] > div')].map(d => d.getBoundingClientRect()).filter(c => c.width && c.height);
  const code = s => { s = String(s || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\d+/g, '#').slice(0, 120); let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = (Math.imul(b, 33) ^ c) >>> 0; } return s && a.toString(36) + '-' + b.toString(36); };
  const typed = 'input,textarea,select,[contenteditable]:not([contenteditable=false])', words = (el, max = 120) => { if (el.matches(typed) || el.querySelector(typed)) return ''; const t = el.textContent; return t.length > max * 3 ? '' : t.trim().length > max ? '' : t; };
  const name = el => el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(i => i && document.getElementById(i)).filter(Boolean).map(e => words(e)).join(' ') || el.getAttribute('alt') || el.labels?.[0] && words(el.labels[0].cloneNode(true)) || el.getAttribute('placeholder') || el.getAttribute('title') || (el.matches(typed) ? el.getAttribute('name') : words(el)) || '';
  // The row or group it belongs to, told by the first words in it that aren't its own.
  const row = el => { const g = el.parentElement?.closest('li,tr,[role=row],[role=listitem],article,fieldset,[role=group],section,dialog,form'); if (!g || !root.contains(g)) return ''; const w = document.createTreeWalker(g, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(), i = 0; n && i < 40; n = w.nextNode(), i++) if (n.data.trim().length > 1 && !el.contains(n) && !n.parentElement.closest(typed + ',button,script,style')) return n.data; return ''; };
  const first = 'a[href],button,input:not([type=hidden]),select,textarea,summary,h1,h2,h3,h4,h5,h6,[role=button],[role=link],[role=tab],[role=menuitem],[role=heading],[data-testid]', rest = 'img,video,canvas,label,th,td,li,tr,nav,header,footer,aside,figure,article,section,form,table,[id],[role]', out = [], seen = new Set();
  for (const sel of [first, rest]) for (const el of [...root.matches(sel) ? [root] : [], ...root.querySelectorAll(sel)]) {
    if (out.length >= 700 || performance.now() - t0 > 60) return out; if (seen.has(el)) continue; seen.add(el); if (el.closest('[data-attn]')) continue; const b = el.getBoundingClientRect(); if (b.width < 6 || b.height < 6) continue;
    const x = b.left + ox, y = b.top + oy; if (x + b.width < 0 || y + b.height < 0 || x > o.w || y > o.h) continue; if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const hidden = covers.some(c => b.left < c.right && b.right > c.left && b.top < c.bottom && b.bottom > c.top), id = el.getAttribute('data-testid') || el.id, own = id && !/\d{4,}|:r|^[0-9a-f-]{16,}$/i.test(id) && (el.id !== id || document.querySelectorAll('#' + CSS.escape(id)).length === 1) ? id : el.matches(typed) && el.getAttribute('name') || '';
    const a = { r: el.getAttribute('role') || el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? ':' + el.type : ''), x: Math.round(x * o.k * 10) / 10, y: Math.round(y * o.k * 10) / 10, w: Math.round(b.width * o.k * 10) / 10, h: Math.round(b.height * o.k * 10) / 10 }; if (own) a.k = code(own);
    if (!hidden) { const n = code(name(el)); if (n) a.n = n; const c = a.n && code(row(el)); if (c && c !== a.n) a.c = c; } if (a.k || a.n) out.push(a);
  }
  return out;
}
async function openStudio(id) {
  const base = chrome.runtime.getURL('studio.html');
  const [t] = await chrome.tabs.query({ url: base });
  if (t) { await chrome.tabs.update(t.id, { url: base + '#' + id, active: true }); await chrome.windows.update(t.windowId, { focused: true }); }
  else await chrome.tabs.create({ url: base + '#' + id });
}
async function capVisible(tab) {
  const I = await run(tab.id, pageInfo).catch(() => null);
  const job = captureJobs.get(tab); if (job && I) job.sy = I.sy;
  const { blob, bmp } = await shot(tab.windowId);
  const text = I && await readText(tab, { x: I.sx, y: I.sy, w: I.vw, h: I.vh, k: bmp.width / I.vw });
  return store(blob, bmp.width, bmp.height, I ? I.dpr : 1, tab, bmp, { text });
}
const MAXH = 30000, MAXW = 16384, MAXPX = 8e7; // output limits that keep memory sane; bigger captures are scaled down to fit, not cut
const MAX_CSS_H = 80000; // endless (infinite-scroll) pages stop here
const TILE = 8000; // tallest piece Chrome renders in one go without hitting GPU texture limits
const prog = (tab, cmd, pct, text) => run(tab.id, progressCard, [cmd, pct || 0, text || '']).catch(() => false);
// Copies the part that was captured into a canvas of exactly that height (used after Stop & save).
function trimTo(c, h) { if (h >= c.height) return c; const o = new OffscreenCanvas(c.width, Math.max(1, h)); o.getContext('2d').drawImage(c, 0, 0); return o; }
const fitScale = (w, h, dpr) => Math.min(1, MAXH / (h * dpr), MAXW / (w * dpr), Math.sqrt(MAXPX / (w * h * dpr * dpr)));

/* ---------- permission log ---------- */
// Every time Attention uses a power beyond what a web page has (Chrome's debugger for full-size rendering and device emulation,
// recording a tab or the screen, the microphone or camera), one line is kept: when, what, why and which site (host only).
// Settings → Permission log shows it. The newest 300 are kept; nothing leaves this browser.
const LEDGER_MAX = 300;
let ledgerQ = Promise.resolve();
function logUse(what, why, url) {
  let host = ''; try { host = new URL(url).host; } catch { }
  ledgerQ = ledgerQ.then(async () => {
    const { ledger = [], ledgerOff } = await chrome.storage.local.get(['ledger', 'ledgerOff']); if (ledgerOff) return;
    ledger.unshift({ at: Date.now(), what, why, host }); await chrome.storage.local.set({ ledger: ledger.slice(0, LEDGER_MAX) });
  }).catch(() => { });
  return ledgerQ;
}

/* ---------- native capture through Chrome's renderer (no scrolling and stitching) ---------- */
// Runs in the page before a full-page capture: makes lazy images load and lets scroll-triggered content render,
// then goes to the top so sticky headers sit where they belong. Bounded in time so endless pages can't hang it.
async function prepPage(maxMs, maxH) {
  const t0 = performance.now(), wait = ms => new Promise(r => setTimeout(r, ms)), left = () => maxMs - (performance.now() - t0);
  const H = () => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
  const stop = () => !!window.__attnStop;
  const go = y => window.scrollTo({ top: y, left: 0, behavior: 'instant' });
  const lazy = Array.from(document.querySelectorAll('img[loading="lazy"],iframe[loading="lazy"]'));
  const pending = () => [...document.images].filter(i => i.currentSrc && !i.complete);
  const dynamic = !!(lazy.length || pending().length || document.querySelector('[data-src],[data-srcset],[data-lazy-src],[data-original],video,iframe,[aria-busy=true]'));
  const stable = !dynamic && document.readyState === 'complete' && document.fonts.status === 'loaded';
  const frames = () => Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), wait(110)]);
  const curtain = document.querySelector('[data-attn-prog]'), bar = curtain?.children[1]?.firstChild;
  try {
    for (const e of lazy) e.loading = 'eager';
    const step = Math.max(200, Math.round(innerHeight * .85));
    // A static document needs no preload sweep. Scripted pages may use
    // intersection observers with no lazy-loading attributes, so still visit
    // their viewports, waiting for paints instead of sleeping on every one.
    if (!stable || document.scripts.length) {
      for (let y = step; y < Math.min(H(), maxH) && left() > 0 && !stop(); y += step) {
        go(y);
        if (bar) bar.style.width = Math.min(85, Math.round(85 * y / Math.min(H(), maxH))) + '%';
        if (dynamic) await wait(70); else await frames();
      }
      if (!stop() && H() > innerHeight) { go(Math.min(H(), maxH)); if (dynamic) await wait(200); else await frames(); }
    }
    const pend = pending();
    if (pend.length && !stop()) await Promise.race([
      Promise.all(pend.map(i => i.decode().catch(() => {}))),
      wait(Math.max(400, Math.min(3000, left())))]);
    if (!stop()) await Promise.race([Promise.all([
      document.fonts.ready,
      ...[...document.images].filter(i => i.complete && i.naturalWidth).slice(0, 400).map(i => i.decode().catch(() => {}))
    ]), wait(800)]);
  } finally {
    for (const e of lazy) if (e.loading === 'eager') e.loading = 'lazy';
    go(0);
    if (bar) bar.style.width = '95%';
    await frames();
    if (dynamic || document.getAnimations().some(a => a.playState === 'running' && !a.effect?.target?.closest?.('[data-attn]') && a.effect?.getTiming().iterations !== Infinity)) await wait(250);
  }
  return { h: H(), stopped: stop() };
}
const b64blob = async (data, type = 'image/png') => Uint8Array.fromBase64 ? new Blob([Uint8Array.fromBase64(data)], { type }) : (await fetch(`data:${type};base64,` + data)).blob();
// Captures a rectangle of the page in document (CSS pixel) coordinates straight from Chrome's renderer, the way
// DevTools' "Capture full size screenshot" does. Tall areas are rendered in a few large pieces and laid together;
// nothing moves on the page in between, so there are no seams, repeats or missing strips.
async function nativeCapture(tab, rect) {
  const T = { tabId: tab.id };
  await chrome.debugger.attach(T, '1.3');
  logUse('Debugger', rect.why || 'Screenshot rendered at full size', tab.url);
  const send = (m, p) => chrome.debugger.sendCommand(T, m, p);
  try {
    // Attaching shows Chrome's "started debugging this browser" bar, which shrinks the page a moment later. Rendering while
    // that resize is under way repeats the visible area, so wait until the page size has changed and settled (or clearly won't).
    const size = async () => (await send('Runtime.evaluate', { expression: '[innerWidth, innerHeight, devicePixelRatio]', returnByValue: true })).result.value;
    let v = await size(), same = 0;
    const was = rect.vh || v[1], t0 = Date.now();
    for (let moved = v[1] !== was; Date.now() - t0 < 1500;) {
      await sleep(50); const n = await size();
      if (n[0] !== v[0] || n[1] !== v[1]) { moved = true; same = 0; v = n; continue; }
      if (++same >= (moved ? 4 : 14)) break; // settled for 200 ms after a change, or 700 ms with no bar at all
    }
    await new Promise(r => setTimeout(r, 50));
    const dpr = +v[2] || 1;
    let { x, y, w, h } = rect;
    if (rect.full) {
      const M = await send('Page.getLayoutMetrics'), cs = M.cssContentSize || M.contentSize, lv = M.cssLayoutViewport || M.layoutViewport;
      x = 0; y = 0; w = lv.clientWidth; h = Math.ceil(cs.height);
    }
    const cut = h > MAX_CSS_H; h = Math.min(h, MAX_CSS_H); w = Math.max(1, Math.floor(w)); h = Math.max(1, Math.floor(h));
    // rect.minK: at least this many output pixels per CSS pixel (elements are captured at 2× even on 1× screens), within the size limits
    const m = Math.max(1, (rect.minK || 0) / dpr), scale = fitScale(w * m, h * m, dpr) * m, k = dpr * scale, outW = Math.max(1, Math.round(w * k)), outH = Math.max(1, Math.round(h * k));
    if (rect.transparent) await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const shotAt = async (yy, hh) => b64blob((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x, y: yy, width: w, height: hh, scale } })).data);
    // the page's text, read while the layout is still the one the picture was rendered from
    const text = () => rect.text && readText(tab, { ...rect.text, x, y, w, h, k });
    if (outH <= TILE && outW * outH <= 16777216) { // one piece: the PNG Chrome made is the result, pixel for pixel
      const blob = await shotAt(y, h), bmp = await createImageBitmap(blob);
      return { blob, bmp, w: bmp.width, h: bmp.height, eff: k, scaled: scale < 1, cut, text: await text() };
    }
    // Encode consecutive shallow strips. A refresh needs only the raw PNG and thumbnail.
    // Let the regular Studio renderer handle custom styles after the page has been released.
    const job = captureJobs.get(tab), settings = job?.refresh ? null : await job?.style;
    const stream = await captureStrips({width:outW, height:outH, cssHeight:h, scale:k,
      read: async (offset, rows) => createImageBitmap(await shotAt(y + offset, rows)),
      radius:streamRadius(settings, k)});
    return { blob:stream.blob, stream, w:outW, h:outH, eff:k, scaled:scale<1, cut, text:await text() };
  } finally { if (rect.transparent) await send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => { }); await chrome.debugger.detach(T).catch(() => { }); }
}

/* ---------- one element ---------- */
// Runs in the page: hover outlines an element with its tag and size, ↑/↓ walk to its parent or back down, click or Enter takes it, Esc cancels.
// The chosen element is marked data-attn-pick; returns its box in page coordinates (or null).
function pickElement(hue = 238) {
  return new Promise(res => {
    const font = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif';
    const mk = css => { const e = document.createElement('div'); e.dataset.attn = '1'; e.style.cssText = 'all:initial;position:fixed;pointer-events:none;z-index:2147483647;' + css; return e; };
    const box = mk(`left:0;top:0;width:0;height:0;border-radius:2px;box-shadow:0 0 0 100vmax rgba(8,9,12,.42);transition:left .08s,top .08s,width .08s,height .08s`);
    const tag = mk(`display:none;font:600 11px/1 ${font};font-variant-numeric:tabular-nums;color:rgba(255,255,255,.7);background:rgba(17,18,23,.9);padding:5px 7px;border-radius:6px;white-space:nowrap;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 4px 14px rgba(0,0,0,.3)`);
    const tip = mk(`left:50%;top:16px;translate:-50% 0;display:flex;align-items:center;font:500 12.5px/1 ${font};color:rgba(255,255,255,.88);background:rgba(17,18,23,.84);backdrop-filter:blur(16px);padding:7px 12px 7px 14px;border-radius:999px;white-space:nowrap;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 8px 24px rgba(0,0,0,.3)`);
    const span = (css, t) => { const e = document.createElement('span'); e.style.cssText = `all:initial;font:inherit;${css}`; e.textContent = t; return e; };
    const kbd = k => span(`font:600 10.5px/1 ${font};color:#fff;background:rgba(255,255,255,.16);padding:3px 5px;border-radius:4px;margin-left:8px`, k);
    tip.append('Click an element to capture it', kbd('↑'), ' parent', kbd('↓'), ' child', kbd('Esc'), ' cancel');
    let cur = null, down = [];
    const name = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
    const ok = el => el && el.nodeType === 1 && el !== document.documentElement && el !== document.body && !el.closest('[data-attn]');
    const show = el => {
      cur = el; const r = el.getBoundingClientRect();
      Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', outline: `1.5px solid oklch(72% .16 ${hue})`, background: `oklch(72% .16 ${hue} / .12)` });
      tag.replaceChildren(span(`color:oklch(86% .09 ${hue});margin-right:8px`, name(el)), `${Math.round(r.width)} × ${Math.round(r.height)}`); tag.style.display = 'block';
      const above = r.top > 32; Object.assign(tag.style, { left: Math.max(8, Math.min(innerWidth - tag.offsetWidth - 8, r.left)) + 'px', top: (above ? r.top - 30 : Math.min(innerHeight - 30, r.bottom + 8)) + 'px' });
    };
    const stop = e => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const move = e => { const el = document.elementFromPoint(e.clientX, e.clientY); if (ok(el) && el !== cur && !down.length) show(el); else if (ok(el) && !cur) show(el); };
    // A path to find the element again (Update): its id if unique, otherwise tag and position up to the nearest ancestor with one.
    const path = el => { const out = []; for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { out.unshift('#' + CSS.escape(e.id)); break; }
      const same = [...(e.parentElement?.children || [])].filter(x => x.tagName === e.tagName); out.unshift(e.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : '')); }
      return out.join(' > '); };
    const pick = () => { if (!cur) return; const r = cur.getBoundingClientRect(); cur.setAttribute('data-attn-pick', '');
      done({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, vx: r.left, vy: r.top, vh: innerHeight, dpr: devicePixelRatio, label: name(cur), sel: path(cur) }); };
    const key = e => {
      if (e.key === 'Escape') { stop(e); done(null); }
      else if (e.key === 'Enter') { stop(e); pick(); }
      else if (e.key === 'ArrowUp' && cur && ok(cur.parentElement)) { stop(e); down.push(cur); show(cur.parentElement); }
      else if (e.key === 'ArrowDown' && cur) { stop(e); const c = down.pop() || [...cur.children].find(ok); if (c) show(c); }
    };
    const click = e => { stop(e); if (e.type === 'click') pick(); };
    const evs = [['mousemove', move], ['click', click], ['mousedown', stop], ['mouseup', stop], ['pointerdown', stop], ['pointerup', stop], ['keydown', key], ['scroll', () => cur && show(cur)]];
    const done = v => { for (const [t, f] of evs) removeEventListener(t, f, true); box.remove(); tag.remove(); tip.remove(); res(v); };
    for (const [t, f] of evs) addEventListener(t, f, true);
    document.documentElement.append(box, tag, tip);
    box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
  });
}
// Runs in the page: shows only the picked element over a transparent page (layout untouched: visibility, not display).
// An element with no background of its own borrows the nearest one behind it, so white text doesn't vanish.
function isolateEl(on) {
  document.getElementById('attn-isolate')?.remove();
  const el = document.querySelector('[data-attn-pick]');
  if (!on) { el?.removeAttribute('data-attn-pick'); return; }
  let bg = '';
  const clear = c => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
  if (el && clear(getComputedStyle(el).backgroundColor) && getComputedStyle(el).backgroundImage === 'none')
    for (let a = el.parentElement; a; a = a.parentElement) { const c = getComputedStyle(a).backgroundColor; if (!clear(c)) { bg = c; break; } }
  const st = document.createElement('style'); st.id = 'attn-isolate'; st.dataset.attn = '1';
  st.textContent = 'html,body{background:transparent!important}body *{visibility:hidden!important}[data-attn-pick],[data-attn-pick] *{visibility:visible!important}'
    + (bg ? `[data-attn-pick]{background-color:${bg}!important}` : '');
  document.documentElement.append(st);
}
async function capElement(tab, ui) {
  const r = await run(tab.id, pickElement, [hueOf(ui)]);
  return r ? capElementAt(tab, r) : null;
}
// Runs in the page: finds an element again by its path, marks it like the picker does, returns its box.
function markElement(sel) {
  let el = null; try { el = document.querySelector(sel); } catch { }
  if (!el) return null;
  el.scrollIntoView({ block: 'center', behavior: 'instant' }); el.setAttribute('data-attn-pick', '');
  const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, vx: r.left, vy: r.top, vh: innerHeight, dpr: devicePixelRatio, sel };
}
async function capElementAt(tab, r) {
  try {
    await run(tab.id, isolateEl, [true]);
    const n = await nativeCapture(tab, { x: r.x, y: r.y, w: r.w, h: r.h, vh: r.vh, minK: 2, transparent: true, text: { root: '[data-attn-pick]' }, why: 'Element screenshot' });
    return store(n.blob, n.w, n.h, n.eff, tab, n.bmp, { stream: n.stream, element: r.label, live: { mode: 'element', url: tab.url, sel: r.sel, label: r.label }, text: n.text, ...(n.scaled ? { scaled: true } : {}) });
  } catch (e) {
    console.warn('Native capture unavailable: cropping the visible area instead', e);
    await run(tab.id, isolateEl, [false]).catch(() => { });
    const { bmp } = await shot(tab.windowId), k = bmp.width / (await run(tab.id, () => innerWidth));
    const x = Math.max(0, r.vx * k), y = Math.max(0, r.vy * k), w = Math.min(bmp.width - x, r.w * k), h = Math.min(bmp.height - y, r.h * k);
    const c = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); c.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, c.width, c.height);
    const text = await readText(tab, { root: '[data-attn-pick]', x: r.x + Math.max(0, -r.vx), y: r.y + Math.max(0, -r.vy), w: c.width / k, h: c.height / k, k });
    return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, k, tab, c, { element: r.label, live: { mode: 'element', url: tab.url, sel: r.sel, label: r.label }, text });
  } finally { await run(tab.id, isolateEl, [false]).catch(() => { }); }
}

/* ---------- live screenshots ---------- */
// Captures the same thing again from the page it came from: the same element (found by its path), the same scroll position, or
// the whole page. A page that is already open is used as it is (never reloaded: you may have typed into it); otherwise it opens in
// a new tab for the capture and closes again. The old picture is kept as a version (five at most); marks stay.
const settle = async tabId => { for (let i = 0; i < 100; i++) { if ((await chrome.tabs.get(tabId)).status === 'complete') return; await sleep(200); } };
// Scrolling is needed to capture an element or the same view, so the places it is about to change are noted and put back.
function keepScroll() { const l = [[scrollX, scrollY]]; for (const e of [...document.querySelectorAll('*')].slice(0, 20000)) if (e.scrollTop || e.scrollLeft) l.push([e, e.scrollLeft, e.scrollTop]); window.__attnScrolls = l; }
function backToScroll() { const l = window.__attnScrolls; delete window.__attnScrolls; if (!l) return; for (const [e, x, y] of l.slice(1)) if (e.isConnected) e.scrollTo({ left: x, top: y, behavior: 'instant' }); scrollTo({ left: l[0][0], top: l[0][1], behavior: 'instant' }); }
const refreshing = new Map(), pageOf = u => { try { const x = new URL(u); return x.origin + x.pathname + x.search; } catch { return ''; } }, originOf = u => { try { const x = new URL(u); return x.protocol === 'file:' ? 'file:' : x.origin; } catch { return ''; } };
// Captures the page again and puts the result aside as a candidate. The screenshot itself isn't touched: Studio shows both, asks
// where its marks and covers go, and saves them together (living-review.js). Only one candidate per screenshot is kept, it is
// never listed, indexed or exported, and it is removed when the review is discarded, the screenshot is deleted or a day has passed.
async function refreshShot(id, from = null) {
  if (refreshing.has(id)) throw new Error('This screenshot is already being updated.'); const turn = { off: false }; refreshing.set(id, turn); // known before anything is read, so a Cancel pressed straight away counts
  try { return await refreshNow(id, from, turn); } finally { refreshing.delete(id); }
}
async function refreshNow(id, from, turn) {
  const f = await DB.get(id); if (!f) throw new Error('This screenshot is no longer available.'); const L = f.live; if (!L?.url) throw new Error('This screenshot doesn’t know which page it came from.');
  if (!okUrl(L.url)) throw new Error('This page can’t be captured by an extension.'); const step = () => { if (turn.off) throw Object.assign(new Error('Update cancelled.'), { name: 'Cancelled' }); }; step();
  const want = L.url.split('#')[0], [back] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  let tab = (await chrome.tabs.query({})).filter(t => (t.url || '').split('#')[0] === want).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0], g; // the one looked at last
  const opened = !tab, was = !opened && (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0];
  const same = t => { if (!okUrl(t.url)) throw new Error('This page can’t be captured by an extension.'); if (originOf(t.url) !== originOf(L.url)) throw new Error(`The page opened ${new URL(t.url).host || 'another site'} instead, so nothing was changed.`); if (pageOf(t.url) !== pageOf(L.url)) throw new Error('The page went somewhere else, for example to a sign-in page, so nothing was changed.'); };
  if (opened) tab = await chrome.tabs.create({ url: L.url, active: true, windowId: back?.windowId });
  else { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
  const job = { refresh: true, style: Promise.resolve(f.settings) };
  try {
    await settle(tab.id); await sleep(opened ? 700 : 250); tab = await chrome.tabs.get(tab.id); step(); same(tab);
    if (await run(tab.id, hideCards, [true]) === 'editing') throw new Error('Finish Quick Edit on the page first.');
    if (!opened) await run(tab.id, keepScroll).catch(() => {}); await run(tab.id, quietCaret, [true]).catch(() => {});
    captureJobs.set(tab, job);
    await withPrivacy(tab, async () => {
      step(); if (L.mode === 'element') { const r = await run(tab.id, markElement, [L.sel]); if (!r) throw new Error('That element isn’t on the page any more.'); return capElementAt(tab, { ...r, label: L.label }); }
      if (L.mode === 'visible') { await run(tab.id, scrollTo2, [L.sy || 0]); return capVisible(tab); }
      return capFull(tab);
    }, f.privacyApplied);
    step(); same(await chrome.tabs.get(tab.id)); g = job.frame;
  } catch (e) {
    if (/Cannot access|cannot be scripted|No tab with id/.test(e?.message)) throw new Error('Chrome doesn’t allow this page to be captured, so nothing was changed.'); throw e;
  } finally {
    captureJobs.delete(tab);
    if (opened) await chrome.tabs.remove(tab.id).catch(() => { });
    else { await run(tab.id, backToScroll).catch(() => {}); await run(tab.id, quietCaret, [false]).catch(() => {}); await run(tab.id, hideCards, [false]).catch(() => {}); if (was && was.id !== tab.id && was.id !== back?.id) await chrome.tabs.update(was.id, { active: true }).catch(() => {}); }
    if (back) { await chrome.tabs.update(back.id, { active: true }).catch(() => { }); await chrome.windows.update(back.windowId, { focused: true }).catch(() => { }); }
  }
  const now = await DB.get(id); if (!g || !now || now.live?.url !== L.url) throw Error('Screenshot changed or removed. Try again.'); step();
  await DB.stage({ id, at: Date.now(), from, src: g.src, w: g.w, h: g.h, dpr: g.dpr, ...g.text && { text: g.text }, ...g.anchors && { anchors: g.anchors }, privacyApplied: !!(g.privacyApplied || f.privacyApplied) });
  return { ok: true, w: g.w, h: g.h };
}

/* ---------- the same page on a phone, a tablet and a desktop ---------- */
const DEVICES = [{ name: 'Phone', w: 390, h: 844, dpr: 3, mobile: true }, { name: 'Tablet', w: 820, h: 1180, dpr: 2, mobile: true }, { name: 'Desktop', w: 1440, h: 900, dpr: 1, mobile: false }];
// Each size is rendered by Chrome's device emulation (layout, media queries, touch), from the top of the page; the tab is put back afterwards.
// Saves one shot per size and a side-by-side picture of all three (the one that is copied).
async function capResponsive(tab) {
  const T = { tabId: tab.id }, send = (m, p) => chrome.debugger.sendCommand(T, m, p), shots = [];
  const was = await run(tab.id, () => scrollY).catch(() => 0);
  await chrome.debugger.attach(T, '1.3');
  logUse('Debugger', 'Responsive screenshot (phone, tablet and desktop emulation)', tab.url);
  try {
    await sleep(350); // the "started debugging" bar resizes the page once
    for (const d of DEVICES) {
      await send('Emulation.setDeviceMetricsOverride', { width: d.w, height: d.h, deviceScaleFactor: d.dpr, mobile: d.mobile, screenWidth: d.w, screenHeight: d.h });
      await send('Emulation.setTouchEmulationEnabled', { enabled: d.mobile, maxTouchPoints: d.mobile ? 5 : 1 });
      await send('Runtime.evaluate', { expression: 'scrollTo(0, 0)' });
      await run(tab.id, () => window.__srTools && window.__srTools.privacyNow(true)).catch(() => { }); // covers follow the new layout
      await send('Runtime.evaluate', { expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 450))))', awaitPromise: true });
      const blob = await b64blob((await send('Page.captureScreenshot', { format: 'png', fromSurface: true })).data);
      shots.push({ ...d, blob, bmp: await createImageBitmap(blob) });
    }
  } finally {
    await send('Emulation.clearDeviceMetricsOverride').catch(() => { }); await send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => { });
    await chrome.debugger.detach(T).catch(() => { });
    await run(tab.id, y => scrollTo(0, y), [was]).catch(() => { });
  }
  for (const d of shots) await store(d.blob, d.bmp.width, d.bmp.height, d.dpr, tab, d.bmp, { device: `${d.name} ${d.w} × ${d.h}` });
  // side by side at 2× CSS size, bottoms aligned, rounded screens with a soft shadow, the size under each; transparent around them
  const K = 2, G = 56, M = 56, LH = 44, maxH = Math.max(...shots.map(d => d.h));
  const W = (M * 2 + shots.reduce((a, d) => a + d.w, 0) + G * (shots.length - 1)) * K, H = (M * 2 + maxH + LH) * K;
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d'); let x = M;
  for (const d of shots) {
    const y = M + maxH - d.h, rad = d.name === 'Phone' ? 28 : d.name === 'Tablet' ? 18 : 10;
    g.save(); g.scale(K, K);
    g.shadowColor = 'rgba(0,0,0,.28)'; g.shadowBlur = 28; g.shadowOffsetY = 10; g.fillStyle = '#000'; g.beginPath(); g.roundRect(x, y, d.w, d.h, rad); g.fill();
    g.shadowColor = 'transparent'; g.clip(); g.drawImage(d.bmp, x, y, d.w, d.h); g.restore();
    g.save(); g.scale(K, K); g.font = '600 15px system-ui,sans-serif'; g.textAlign = 'center'; g.fillStyle = '#8a8f98';
    g.fillText(`${d.name} · ${d.w} × ${d.h}`, x + d.w / 2, M + maxH + 30); g.restore();
    x += d.w + G; d.bmp.close();
  }
  return store(await c.convertToBlob({ type: 'image/png' }), W, H, K, tab, c, { device: 'Phone, tablet and desktop' });
}

/* ---------- scroll-and-stitch, for scrolling panels and when the native path isn't available ---------- */
// Drag to select, then capture it. The area is remembered for this tab (in document coordinates) for "Same area again".
async function capRegion(tab, ui) {
  const r = await run(tab.id, pickRegion, [false, hueOf(ui)]);
  if (!r) return null;
  const { areas = {} } = await chrome.storage.session.get('areas');
  await chrome.storage.session.set({ areas: { ...areas, [tab.id]: { x: r.x + r.sx, y: r.y, w: r.w, h: r.h, inner: r.inner } } });
  return capArea(tab, r);
}
// Runs in the page: how the page (or the scrolling panel a remembered area belongs to) is scrolled now.
function areaView(inner) {
  const sc = inner && window.__attnScroller?.isConnected ? window.__attnScroller : null, q = sc && sc.getBoundingClientRect();
  return { dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, sx: scrollX, inner: !!sc, off: sc ? sc.scrollTop : scrollY,
    view: sc ? { left: q.left + sc.clientLeft, top: q.top + sc.clientTop, h: sc.clientHeight } : { left: 0, top: 0, h: innerHeight } };
}
// The last area selected on this tab, captured again from where it is in the document now; without one, select as usual.
async function capAgain(tab, ui) {
  const { areas = {} } = await chrome.storage.session.get('areas'), a = areas[tab.id];
  if (!a) return capRegion(tab, ui);
  const v = await run(tab.id, areaView, [a.inner]);
  return capArea(tab, { ...a, ...v, x: a.x - v.sx });
}
chrome.tabs.onRemoved.addListener(async id => {
  const { areas = {} } = await chrome.storage.session.get('areas');
  if (areas[id]) { delete areas[id]; await chrome.storage.session.set({ areas }); }
});
// Captures an area. If it reaches past what is on screen, it is rendered natively; panels that scroll on their own are stitched.
async function capArea(tab, r) {
  const fits = r.y >= r.off && r.y + r.h <= r.off + r.view.h;
  if (!fits && !r.inner) {
    try {
      await run(tab.id, scrollTo2, [r.y]); // the selection's top at the top of the window: sticky bars appear once, where you'd expect them
      const n = await nativeCapture(tab, { x: r.x + r.sx, y: r.y, w: r.w, h: r.h, vh: r.vh, text: {}, why: 'Select & scroll screenshot' });
      return store(n.blob, n.w, n.h, n.eff, tab, n.bmp, { stream: n.stream, text: n.text, ...(n.scaled ? { scaled: true } : {}) });
    } catch (e) { console.warn('Native capture unavailable, stitching instead', e); }
    finally { await run(tab.id, scrollTo2, [r.off]).catch(() => { }); }
  }
  return stitchRegion(tab, r);
}
async function stitchRegion(tab, r) {
  const scrollFn = r.inner ? scrollInner : scrollTo2, vTop = r.view.top, vH = r.view.h;
  const fits = r.y >= r.off && r.y + r.h <= r.off + vH; // already fully on screen: one shot, nothing moves
  let c, ctx, eff = 1, s = 1, target = fits ? r.off : r.y, last = -1, hidden = false, done = 0, text = null;
  if (!fits) await prog(tab, 'start', 0, 'Capturing your selection…');
  try {
    for (let n = 0; n < 400; n++) {
      if (!fits && await prog(tab, 'hide')) break;
      const sy = fits ? r.off : await run(tab.id, scrollFn, [target]);
      if (!fits) await sleep(250);
      const { bmp } = await shot(tab.windowId);
      if (!c) {
        eff = bmp.width / r.vw; s = fitScale(r.w, r.h, eff); c = new OffscreenCanvas(Math.max(1, Math.round(r.w * eff * s)), Math.max(1, Math.round(r.h * eff * s))); ctx = c.getContext('2d');
        text = await readText(tab, { inner: r.inner, x: r.inner ? r.x - r.view.left : r.x + r.sx, y: r.y, w: r.w, h: r.h, k: eff * s });
      }
      const a = Math.max(r.y, sy), z = Math.min(r.y + r.h, sy + vH);
      if (z > a) {
        const srcY = Math.round((vTop + a - sy) * eff), hh = Math.min(Math.round((z - a) * eff), bmp.height - srcY), w = Math.round(r.w * eff);
        const dy = Math.round((a - r.y) * eff * s);
        ctx.drawImage(bmp, Math.round(r.x * eff), srcY, w, hh, 0, dy, Math.round(w * s), Math.round(hh * s)); done = Math.max(done, dy + Math.round(hh * s));
      }
      bmp.close();
      if (z >= r.y + r.h - .5 || sy <= last) break;
      if (!fits && await prog(tab, 'show', (z - r.y) / r.h, `Capturing… ${Math.round((z - r.y) / r.h * 100)}%`)) break;
      if (!hidden) { await run(tab.id, hideFixed); hidden = true; } // sticky headers would repeat in every piece
      last = sy; target = z;
    }
  } finally {
    if (hidden) await run(tab.id, restoreFixed).catch(() => { });
    if (!fits) { await prog(tab, 'remove'); await run(tab.id, scrollFn, [r.off]).catch(() => { }); } // back to where you left the page
  }
  if (!c) throw new Error('Nothing was captured');
  c = trimTo(c, done || c.height);
  return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, eff * s, tab, c, { text, ...(s < 1 ? { scaled: true } : {}) });
}
// Scrolls and stitches. Each step advances by the height actually captured, so there are no gaps or overlaps.
// `area` says which part of the page the picture shows, for reading its text (pageText).
async function stitch(tab, total, scrollFn, crop, outW, area) {
  let c, ctx, eff = 1, s = 1, y = 0, last = -1, done = 0, text = null;
  await prog(tab, 'start', 0, 'Capturing the page…');
  try {
    for (let n = 0; n < 400; n++) {
      if (await prog(tab, 'hide')) break;
      const sy = await run(tab.id, scrollFn, [y]);
      await sleep(250);
      const { bmp } = await shot(tab.windowId);
      if (!c) {
        eff = crop.eff(bmp); s = fitScale(outW, total, eff); c = new OffscreenCanvas(Math.max(1, Math.round(outW * eff * s)), Math.max(1, Math.round(total * eff * s))); ctx = c.getContext('2d');
        text = await readText(tab, { ...area, k: eff * s }); await run(tab.id, hideFixed);
      }
      const [x0, y0, w0, h0] = crop.rect(bmp, eff), dy = Math.round(sy * eff * s);
      if (dy >= c.height) { bmp.close(); break; }
      ctx.drawImage(bmp, x0, y0, w0, h0, 0, dy, Math.round(w0 * s), Math.round(h0 * s)); done = Math.max(done, Math.round(dy + h0 * s)); bmp.close();
      const seen = h0 / eff;
      if (sy + seen >= total - 1 || sy <= last) break;
      if (await prog(tab, 'show', (sy + seen) / total, `Capturing the page… ${Math.round((sy + seen) / total * 100)}%`)) break;
      last = sy; y = sy + seen;
    }
  } finally { await run(tab.id, restoreFixed).catch(() => { }); await prog(tab, 'remove'); }
  if (!c) throw new Error('Nothing was captured');
  c = trimTo(c, Math.min(done, c.height)); c.scaled = s < 1; c.eff = eff * s; c.text = text;
  return c;
}
// Full page: the whole document, loaded and rendered natively. Falls back to stitching only if Chrome refuses the native path
// (for example while DevTools is open on the tab).
async function capFull(tab) {
  const I = await run(tab.id, pageInfo);
  const job = captureJobs.get(tab); if (job) job.sy = I.sy;
  if (I.inner) return capInner(tab, I);
  let n = null;
  try {
    await prog(tab, 'start', 0, 'Loading the whole page…');
    await run(tab.id, prepPage, [6000, MAX_CSS_H]);
    await prog(tab, 'remove'); // never in the picture
    n = await nativeCapture(tab, { full: true, vh: I.vh, text: {}, why: 'Full-page screenshot' });
  } catch (e) { console.warn('Native capture unavailable, stitching instead', e); }
  finally { await prog(tab, 'remove'); if (n) await run(tab.id, scrollTo2, [I.sy]).catch(() => { }); }
  if (n) return store(n.blob, n.w, n.h, n.eff, tab, n.bmp, { stream: n.stream, text: n.text, ...(n.scaled ? { scaled: true } : {}), ...(n.cut ? { cut: true } : {}) });
  return stitchFull(tab, I);
}
async function stitchFull(tab, I) {
  const css = { target: { tabId: tab.id }, css: '::-webkit-scrollbar{display:none!important}html{scrollbar-width:none!important}' };
  await chrome.scripting.insertCSS(css).catch(() => { });
  let c;
  try { c = await stitch(tab, I.h, scrollTo2, { eff: bmp => bmp.width / I.vw, rect: bmp => [0, 0, bmp.width, bmp.height] }, I.vw, { x: 0, y: 0, w: I.vw, h: I.h }); }
  finally { await run(tab.id, scrollTo2, [I.sy]).catch(() => { }); await chrome.scripting.removeCSS(css).catch(() => { }); }
  return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, c.eff, tab, c, { text: c.text, ...(c.scaled ? { scaled: true } : {}) });
}
// Stitches a scrolling panel (for pages where only an inner area scrolls, like mail and chat apps).
async function capInner(tab, I) {
  const R = I.inner; let c;
  try {
    c = await stitch(tab, R.sh, scrollInner, { eff: bmp => bmp.width / I.vw,
      rect: (bmp, e) => [Math.round(R.x * e), Math.round(R.y * e), Math.round(R.w * e), Math.min(Math.round(R.h * e), bmp.height - Math.round(R.y * e))] }, R.w, { inner: true, x: 0, y: 0, w: R.w, h: R.sh });
  } finally { await run(tab.id, scrollInner, [R.st]).catch(() => { }); }
  return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, c.eff, tab, c, { text: c.text, ...(c.scaled ? { scaled: true } : {}) });
}
// Every normal tab in the window, one visible-area shot each. The result card appears on the tab you started from.
async function capTabs(cur) {
  const tabs = await chrome.tabs.query({ windowId: cur.windowId });
  let mine = null, first = null, count = 0;
  try {
    for (const t of tabs) {
      if (!okUrl(t.url)) continue;
      try {
        const selected = await chrome.tabs.update(t.id, { active: true });
        if (t.discarded || selected.status !== 'complete') await settle(t.id);
        if (await run(t.id, hideCards, [true]).catch(() => {}) === 'editing') continue;
        // Let the selected tab paint. shot() separately enforces the capture rate.
        await run(t.id, () => Promise.race([
          new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
          new Promise(r => setTimeout(() => r(false), 350))
        ])).catch(() => sleep(350));
        const id = await withPrivacy(t, () => capVisible(t));
        count++; first ||= id; if (t.id === cur.id) mine = id;
      } catch (e) { console.warn('skip', t.url, e); }
      finally { if (t.id !== cur.id) await run(t.id, hideCards, [false]).catch(() => {}); }
    }
  } finally { await chrome.tabs.update(cur.id, { active: true }).catch(() => {}); }
  return count ? { id: mine || first, count } : null;
}
// When "Hide private info" is on, the page's emails, card numbers, keys and password fields are covered while the shot is taken.
async function withPrivacy(tab, fn, required = false) {
  const { privacy } = await chrome.storage.local.get('privacy');
  if (required && !okUrl(tab.url)) throw Error('Privacy masking is unavailable on this page.');
  if (!(required || privacy) || !okUrl(tab.url)) return fn();
  const st = await recState(), mine = st && st.tabId === tab.id;
  // Fail closed: with "Hide private info" on, nothing is captured unless the blur is really on the page.
  const on = await inject(tab.id).then(() => run(tab.id, () => { if (!window.__srTools) return false; window.__srTools.privacyNow(true); return true; })).catch(() => false);
  if (!on) throw new Error('Hide private info could not run on this page, so nothing was captured');
  const job = captureJobs.get(tab); if (job) job.privacy = true;
  await sleep(120);
  try { return await fn(); }
  finally { if (!mine) run(tab.id, () => window.__srTools && window.__srTools.destroy()).catch(() => { }); }
}
function errBadge(text = 'ERR', color = '#EF476F') {
  chrome.action.setBadgeBackgroundColor({ color }); chrome.action.setBadgeText({ text });
  setTimeout(async () => { if (!(await recState())) chrome.action.setBadgeText({ text: '' }); }, 3000);
}
// How the card shows a finished (styled) picture: its size, and a PNG thumbnail of its top (PNG keeps transparent corners).
async function cardView(b, w, h) {
  const W = 352, H = Math.max(1, Math.min(224, Math.round(h * W / w))), c = new OffscreenCanvas(W, H), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, b.width, Math.min(b.height, H * b.width / W), 0, 0, W, H);
  return { thumb: await c.convertToBlob({ type: 'image/png' }), w, h };
}
const b64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); if (b.toBase64) return b.toBase64(); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); };
// Chrome serializes script arguments. Limit base64 overhead to one chunk at a time.
// Each piece is stored as a Blob in the extension's isolated world until the card takes ownership.
function cardPart(id, offset, data) {
  const old = window.__attnParts;
  if (data === null) {
    if (old?.id === id) { clearTimeout(old.timer); delete window.__attnParts; }
    return true;
  }
  if (offset === 0) {
    if (old) clearTimeout(old.timer);
    window.__attnParts = {id, size:0, parts:[]};
  }
  const state = window.__attnParts;
  if (state?.id !== id || state.size !== offset) return false;
  clearTimeout(state.timer);
  state.timer = setTimeout(() => { if (window.__attnParts === state) delete window.__attnParts; }, 30000);
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), c => c.charCodeAt(0));
  state.parts.push(new Blob([bytes]));
  state.size += bytes.length;
  return true;
}
async function deliverCard(tabId, png, options) {
  const size = 3 * 1024 * 1024;
  if (png.size <= size) return run(tabId, attnCard, [{...options, b64:await b64(png)}]);
  let accepted = false;
  try {
    for (let off = 0; off < png.size; off += size) {
      if (!await run(tabId, cardPart, [options.id, off, await b64(png.slice(off, off + size))])) return false;
    }
    const result = await run(tabId, attnCard, [{...options, multipart:png.size}]);
    accepted = !!result;
    return result;
  } finally {
    if (!accepted) await run(tabId, cardPart, [options.id, 0, null]).catch(() => {});
  }
}
// When a page can't show the card (PDF viewer and similar), the shot is still saved; the popup says so instead of claiming a copy.
const notCopied = async id => { await chrome.storage.session.set({ lastShot: { id, copied: false, at: Date.now() } }); errBadge('NEW', '#118AB2'); };
const CAPTURE = { visible: capVisible, region: capRegion, again: capAgain, full: capFull, element: capElement, responsive: capResponsive };
let busy = false; // one capture at a time: a second press while one runs is ignored
async function go(mode) {
  if (busy) return;
  busy = true; let tab, shown = false; const job = { mode, sy: 0 };
  try {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    const { delay = 0, appearance: ui = {}, save = {} } = await chrome.storage.local.get(['delay', 'appearance', 'save']);
    if (okUrl(tab.url) && await run(tab.id, hideCards, [true]).catch(() => {}) === 'editing') return;
    if (okUrl(tab.url)) await run(tab.id, quietCaret, [true]).catch(() => {});
    if (delay) await sleep(delay * 1000);
    if (mode !== 'tabs') { job.style = loadCapStyle().catch(() => null); captureJobs.set(tab, job); }
    let id, count = 1;
    if (mode === 'tabs') { const r = await capTabs(tab); if (!r) throw new Error('No tab in this window can be captured'); ({ id, count } = r); }
    else id = await withPrivacy(tab, () => CAPTURE[mode](tab, ui));
    if (!id) return; // selection cancelled
    job.saved = id;
    const f = job.frame?.id === id ? job.frame : await DB.get(id);
    let view = job.stream?.png && { thumb: job.stream.cardThumb || f.thumb, w: f.w, h: f.h };
    const png = job.stream?.png || await finish(f, 'image/png', { img: job.img, preview: (canvas, w, h) => {
      view = cardView(canvas, w, h).catch(() => ({ w, h }));
    } });
    job.img?.close?.(); job.img = null;
    const v = await view || f;
    const thumb = v.thumb && await b64(v.thumb);
    const ok = await deliverCard(tab.id, png, { id, thumb, w: v.w, h: v.h, name: f.name, look: f.settings,
      file: makeName(save.pattern, { url: f.url, title: f.title, when: f.created }) + '.png', text: f.text?.map(l => l.s).join('\n'),
      area: mode === 'region' || mode === 'again', scaled: !!f.scaled, cut: !!f.cut, count, mode, ui }).catch(() => false);
    shown = !!ok;
    if (ok) await chrome.storage.session.set({ lastShot: { id, copied: ok === 'copied', at: Date.now() } });
    else await notCopied(id);
  } catch (e) { console.error(e); if (job.saved) await notCopied(job.saved).catch(() => errBadge()); else errBadge(); if (tab) run(tab.id, progressCard, ['remove']).catch(() => { }); }
  finally { job.img?.close?.(); if (tab) captureJobs.delete(tab); busy = false; if (tab && okUrl(tab.url)) run(tab.id, quietCaret, [false]).catch(() => { }); if (tab && !shown && okUrl(tab.url)) run(tab.id, hideCards, [false]).catch(() => { }); }
}
// Saves a screenshot as a file in the format chosen in Settings, finished with its look and named by the file-name pattern; resolves to the download id.
async function saveShot(f) {
  const { shotFmt = 'png', save = {} } = await chrome.storage.local.get(['shotFmt', 'save']);
  const [type, ext] = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] }[shotFmt] || ['image/png', 'png'];
  // If styling fails, never download an unedited original in place of the user's masked export.
  const blob = await finish(f, type);
  return saveUrl(`data:${type};base64,` + await b64(blob), makeName(save.pattern, { url: f.url, title: f.title, when: f.created }) + '.' + ext).catch(e => { console.warn(e); return null; });
}
// Buttons on the capture card. Save and Show in folder answer with the download id.
async function cardAct(m, sender) {
  if (m.act === 'quick' && sender.tab?.id) return run(sender.tab.id, quickEdit, [m.id]);
  if (m.act === 'again') return go('again');
  const f = await DB.get(m.id); if (!f) return null;
  if (m.act === 'edit') return openStudio(m.id);
  // Quick Edit marks. They wait in session storage until Studio has put them on the screenshot.
  if (m.act === 'studio') { if (m.edit) await chrome.storage.session.set({ ['quick_' + m.id]: { ...m.edit, at: Date.now() } }); await openStudio(m.id); return true; }
  if (m.act === 'pin' || m.act === 'unpin') { f.pinned = m.act === 'pin'; return DB.put(f); }
  if (m.act === 'delete') return projectLock(async () => {
    const protectedIds = await getProjectIds();
    if (protectedIds.size) {
      await ensureSafeIndex();
      if (expandAssets(protectedIds, await DB.summaries()).has(m.id)) return 'protected';
    }
    await DB.del(m.id);
    return 'deleted';
  });
  if (m.act === 'copied') return chrome.storage.session.set({ lastShot: { id: m.id, copied: true, at: Date.now() } });
  if (m.act === 'save' || m.act === 'show') {
    const dl = m.dl ?? await saveShot(f);
    if (m.act === 'show' && dl != null) chrome.downloads.show(dl);
    return dl;
  }
}

/* ---------- recording state (shared by the recorder page and one-click recording) ---------- */
const recState = async () => (await chrome.storage.session.get('recState')).recState || null;
async function setRecState(st) {
  if (st) {
    await chrome.storage.session.set({ recState: st });
    chrome.action.setBadgeText({ text: st.s === 'paused' ? 'II' : (st.s === 'stopping' || st.s === 'starting') ? '…' : clock(st.acc + (Date.now() - st.t0) / 1000) });
    chrome.action.setBadgeBackgroundColor({ color: st.s === 'paused' ? '#CE871B' : '#F53D3D' }); // --warn and --rec
    chrome.action.setTitle({ title: `Attention · ${st.s === 'paused' ? 'paused' : st.s === 'recording' ? 'recording' : st.s}` });
  } else { await chrome.storage.session.remove('recState'); chrome.action.setBadgeText({ text: '' }); chrome.action.setTitle({ title: 'Attention' }); }
}
const clock = s => { s = Math.max(0, Math.floor(s)); const m = Math.floor(s / 60); return m >= 100 ? Math.floor(m / 60) + 'h' : m + ':' + String(s % 60).padStart(2, '0'); };
// The toolbar icon shows the elapsed time while recording; hover it for the full time.
function recTick(m) {
  if (m.s !== 'recording') return;
  chrome.action.setBadgeText({ text: clock(m.t) });
  const s = Math.floor(m.t); chrome.action.setTitle({ title: `Attention · recording ${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` });
}
async function pushTools(tabId, extra = {}) {
  const { rs = {}, privacy = false } = await chrome.storage.local.get(['rs', 'privacy']);
  await chrome.tabs.sendMessage(tabId, { type: 'tools-config', cfg: { color: rs.color || '#ff453a', size: rs.pen ?? 1, speed: rs.speed || 'off', privacy: !!privacy, ...extra } }).catch(() => { });
}
chrome.tabs.onUpdated.addListener(async (id, ch) => {
  if (ch.status !== 'complete') return;
  const st = await recState();
  if (st && st.tabId === id && (st.s === 'recording' || st.s === 'paused')) { try { await inject(id); await pushTools(id, { log: true }); } catch { } }
});

/* ---------- one-click recording in a hidden offscreen page ---------- */
let creating = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  if ((await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })).length) return;
  if (!creating) creating = chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Record the tab in the background' }).finally(() => creating = null);
  await creating;
}
const toOff = m => chrome.runtime.sendMessage({ ...m, target: 'offscreen' });
async function closeOffscreen() { try { await chrome.offscreen.closeDocument(); } catch { } }
async function openRecorder(o, why) {
  const base = chrome.runtime.getURL('recorder.html'), [ex] = await chrome.tabs.query({ url: base });
  if (ex) { await chrome.tabs.update(ex.id, { active: true }); await chrome.windows.update(ex.windowId, { focused: true }); return; }
  await chrome.tabs.create({ url: base + '#' + new URLSearchParams({ mode: o.mode || 'tab', tab: o.tabId || 0, auto: 0, why: why || '' }) });
}
let quickBusy = false;
async function quickRecord(o) {
  if (quickBusy || await recState()) return;
  quickBusy = true; let tab, acquired = false;
  try {
    tab = await chrome.tabs.get(o.tabId);
    if (!okUrl(tab.url)) throw new Error('This page can’t be recorded');
    const { rs = {}, privacy = false, captions, camImage = '' } = await chrome.storage.local.get(['rs', 'privacy', 'captions', 'camImage']);
    await setRecState({ s: 'starting', t0: Date.now(), acc: 0, tabId: tab.id, host: 'offscreen' });
    await ensureOffscreen(); // the stream id must be made after the offscreen page exists, or Chrome can't hand it over
    let sid = ''; try { sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); } catch (e) { if (!o.sid) throw e; sid = o.sid; }
    const camera = { layout: rs.layout || 'bubble', bg: rs.bg || 'none', wall: rs.wall || 'aurora', img: rs.wall === 'custom' ? camImage : '' };
    const r = await toOff({ type: 'off-acquire', sid, sound: o.sound !== false, mic: !!o.mic, cam: !!o.cam, devs: rs.devs || {}, camera });
    if (!r || r.error) throw new Error((r && r.error) || 'The recorder did not respond');
    acquired = true;
    await chrome.windows.update(tab.windowId, { focused: true }); await chrome.tabs.update(tab.id, { active: true });
    let area = null;
    if (o.mode === 'area') { area = await run(tab.id, pickRegion, [true]); if (!area) throw 'cancel'; }
    await inject(tab.id); await pushTools(tab.id, { privacy: !!privacy });
    const go = await run(tab.id, () => window.__srTools ? window.__srTools.countdown(3) : true);
    if (!go) throw 'cancel';
    const s = await toOff({ type: 'off-start', tabId: tab.id, area, bubble: rs.bubble, quality: rs.quality || 'auto', fps: rs.fps || 0, page: { url: tab.url, title: tab.title }, mode: o.mode,
      name: pageName(tab.title, tab.url), camera: { layout: camera.layout, bg: camera.bg, editable: !!rs.editable }, captions: captions !== false });
    if (!s || s.error) throw new Error((s && s.error) || 'Recording did not start');
    await pushTools(tab.id, { log: true });
  } catch (e) {
    if (tab) chrome.tabs.sendMessage(tab.id, { type: 'tools-destroy' }).catch(() => {});
    if (acquired) await toOff({ type: 'off-release' }).catch(() => { });
    await closeOffscreen(); await setRecState(null);
    if (e !== 'cancel') { console.warn('One-click recording failed, opening the recorder', e); errBadge(); if (tab) openRecorder({ mode: o.mode, tabId: tab.id }, String(e && e.message || e)); }
  } finally { quickBusy = false; }
}
async function recordingDone(id, tabId) {
  await setRecState(null);
  if (tabId) chrome.tabs.sendMessage(tabId, { type: 'tools-destroy' }).catch(() => { });
  await closeOffscreen();
  if (!id) { errBadge('ERR'); return; }
  chrome.tabs.create({ url: chrome.runtime.getURL('editor.html#' + id) });
}
async function toggleRecording() {
  const st = await recState();
  if (st) { if (st.s === 'recording' || st.s === 'paused') chrome.runtime.sendMessage({ type: 'recctl', cmd: 'stop' }).catch(() => { }); return; }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const { ui = {} } = await chrome.storage.local.get('ui');
  if (tab) quickRecord({ tabId: tab.id, mode: 'tab', sound: ui.audio !== false, mic: !!ui.mic, cam: !!ui.cam });
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.target === 'offscreen') return;
  if (m.type === 'capture') go(m.mode);
  else if (m.type === 'open') openStudio(m.id);
  else if (m.type === 'quick-rec') quickRecord(m);
  else if (m.type === 'rec-state') setRecState(m.st);
  else if (m.type === 'rec-tick') recTick(m);
  else if (m.type === 'rec-full') { chrome.action.setBadgeText({ text: 'FULL' }).catch(() => {}); chrome.action.setTitle({ title: 'Attention · storage was almost full, so the recording was stopped and saved' }).catch(() => {}); }
  else if (m.type === 'rec-mic-lost') chrome.action.setTitle({ title: 'Attention · microphone disconnected, still recording' }).catch(() => {});
  else if (m.type === 'off-done') recordingDone(m.id, m.tabId);
  else if (m.type === 'push-tools') pushTools(m.tabId, m.cfg || {});
  else if (m.type === 'purge') purge();
  else if (m.type === 'card') { cardAct(m, sender).then(r => reply(r ?? null), () => reply(null)); return true; }
  else if (m.type === 'sample' && sender.tab) { sampleFor(sender, m.wait).then(reply, () => reply(null)); return true; }
  else if (m.type === 'ledger') logUse(m.what, m.why, m.url);
  else if (m.type === 'refresh') { refreshShot(m.id, m.from).then(reply, e => reply({ ok: false, error: e.message, cancelled: e.name === 'Cancelled' })); return true; }
  else if (m.type === 'refresh-cancel') { const t = refreshing.get(m.id); if (t) t.off = true; }
  else if (m.type === 'studio-open' && sender.tab) chrome.storage.session.get('studioTabs').then(({ studioTabs = [] }) => chrome.storage.session.set({ studioTabs: [...new Set([...studioTabs, sender.tab.id])] }));
});
chrome.commands.onCommand.addListener(c => {
  if (c === 'stop-recording') toggleRecording();
  else if (c === 'pause-recording') chrome.runtime.sendMessage({ type: 'recctl', cmd: 'pause' }).catch(() => { });
  else go(c.replace('capture-', ''));
});

/* ---------- housekeeping ---------- */
const DAY = 864e5;
async function purge() {
  try {
    await ensureSafeIndex();
    await pruneExportJobs();
    await DB.unstage(null, Date.now() - DAY);
    await projectLock(async () => {
      const [{store:s={}},frames,projects,exporting,editors] = await Promise.all([
        chrome.storage.local.get('store'), DB.summaries(),getProjectIds(),protectedExportIds(),
        chrome.tabs.query({url: [chrome.runtime.getURL('studio.html*'),chrome.runtime.getURL('editor.html*')]})
      ]);
      const imgKeep = s.imgKeep || 'day', recKeep = s.recKeep || 'day', now = Date.now();
      const open = editors.some(t=>t.url?.startsWith(chrome.runtime.getURL('studio.html')));
      const active = new Set(editors.map(t=>t.url?.split('#')[1]?.split('?')[0]).filter(Boolean));
      const protectedIds = expandAssets([...projects,...active,...frames.filter(f=>f.pinned).map(f=>f.id)], frames);
      for (const f of frames) {
        if (f.pinned || protectedIds.has(f.id) || now - f.created < 15000) continue;
        const old = imgKeep === 'close' ? !open : now - f.created > (imgKeep === 'day' ? DAY : 7 * DAY);
        if (old) await DB.del(f.id);
      }
      if (recKeep !== 'never') for (const r of await REC.summaries()) {
        if (r.keep || projects.has(r.id) || exporting.has(r.id) || active.has(r.id)) continue;
        if(now-r.created > (recKeep==='day'?DAY:7*DAY)) {await REC.del(r.id);await chrome.storage.local.remove('edit_'+r.id);}
      }
    });
    const kept = new Set((await Promise.all([DB.keys(), REC.keys()])).flat());
    await cacheSweep(row => kept.has(row.id.split('~')[0])).catch(() => {});
  } catch(error) { console.warn('Cleanup deferred until project and export information is available.',error); }
}
// Only closing a Studio tab can make "until Studio closes" screenshots expire, so other tab closes are ignored.
chrome.tabs.onRemoved.addListener(async id => {
  const { studioTabs = [] } = await chrome.storage.session.get('studioTabs');
  if (!studioTabs.includes(id)) return;
  await chrome.storage.session.set({ studioTabs: studioTabs.filter(x => x !== id) });
  setTimeout(purge, 800);
});
async function boot(recoverAll) {
  if (!(await chrome.alarms.get('purge'))) chrome.alarms.create('purge', { periodInMinutes: 60 });
  const ids = await RecStore.recover(recoverAll).catch(() => []);
  if (ids.length) { chrome.action.setBadgeBackgroundColor({ color: '#06A57C' }); chrome.action.setBadgeText({ text: '+' + ids.length }); }
  await ensureProjects().then(reconcileImports).then(sweepSources).catch(e => console.warn('Projects are not ready', e)); // cleanup below also stops while they are unreadable
  purge();
}
chrome.runtime.onStartup.addListener(() => boot(true)); // nothing can be recording right after the browser starts
// 1.0: Google Drive was removed and screenshots no longer inherit a remembered look; drop what older versions stored for them.
async function migrate() {
  const all = await chrome.storage.local.get(null), drop = Object.keys(all).filter(k => k.startsWith('up_') || ['drv', 'tok', 'look'].includes(k));
  if (drop.length) await chrome.storage.local.remove(drop);
  if (all.shot) await chrome.storage.local.remove('shot'); // "open Studio after capture" and "don't copy" are gone: capture always copies and shows the card
}
// A first install opens the welcome page. An update to a new feature release (major or minor) leaves `whatsNew` for the popup's
// chip, which opens help.html#whats-new (that page clears it). A headless browser (the end-to-end tests) has nobody to welcome,
// and the tab would take focus from the page under test.
const release = v => { const [major = 0, minor = 0] = String(v || '').split('.').map(Number); return major * 1e3 + minor; };
async function installed({ reason, previousVersion }) {
  await migrate().catch(e => console.warn(e));
  await chrome.storage.local.remove('safeIndex4');
  boot(false);
  const { version } = chrome.runtime.getManifest();
  if (reason === 'install' && !/HeadlessChrome/.test(navigator.userAgent)) chrome.tabs.create({ url: 'welcome.html' });
  else if (reason === 'update' && release(version) > release(previousVersion)) await chrome.storage.local.set({ whatsNew: version });
}
chrome.runtime.onInstalled.addListener(installed);
chrome.alarms.onAlarm.addListener(a => a.name === 'purge' && purge());

// Module workers have no implicit globals; expose the entry points the end-to-end tests drive.
Object.assign(globalThis, { go, run, DB, migrate, logUse, installed, pageName });
