import { DB, REC, RecStore, makeName, makeThumb } from './db.js';
import { LOOK } from './look.js';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const okUrl = u => /^(https?|file):/.test(u || '');
let lastShot = 0;
async function shot(winId) {
  const wait = 600 - (Date.now() - lastShot);
  if (wait > 0) await sleep(wait);
  const d = await chrome.tabs.captureVisibleTab(winId, { format: 'png' });
  lastShot = Date.now();
  const blob = await (await fetch(d)).blob();
  return { blob, bmp: await createImageBitmap(blob) };
}
const run = (tabId, func, args = []) => chrome.scripting.executeScript({ target: { tabId }, func, args }).then(r => r[0].result);
const inject = tabId => chrome.scripting.executeScript({ target: { tabId }, files: ['tools.js'] });

/* ---------- functions that run inside the page ---------- */
function pageInfo() {
  const se = document.scrollingElement || document.documentElement;
  const I = { dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, sy: scrollY, h: se.scrollHeight };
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
// Drag to select. For screenshots (not recording areas) the selection can grow past the screen like Edge's web capture:
// scroll with the wheel, or drag to the top or bottom edge, while selecting.
function pickRegion(withVw) {
  return new Promise(res => {
    const o = document.createElement('div'); o.dataset.attn = '1';
    o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(7,59,76,.28);user-select:none;overscroll-behavior:none';
    const b = document.createElement('div');
    b.style.cssText = 'position:fixed;display:none;border:2px solid #118AB2;border-radius:3px;background:rgba(17,138,178,.12);pointer-events:none;box-shadow:0 0 0 1px rgba(0,0,0,.25)';
    const t = document.createElement('div');
    t.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);font:500 13px system-ui,sans-serif;font-variant-numeric:tabular-nums;color:#F2F7F9;background:#073B4C;padding:8px 14px;border-radius:10px;pointer-events:none;white-space:nowrap;box-shadow:0 6px 24px rgba(0,0,0,.35)';
    const hint = withVw ? 'Drag to choose the area to record. Esc to cancel.' : 'Drag to select. Keep scrolling, or drag to the edge, to capture more than the screen. Esc to cancel.';
    t.textContent = hint;
    o.append(b, t); document.documentElement.append(o);
    const scrollable = el => { for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) { const s = getComputedStyle(el).overflowY; if (/(auto|scroll|overlay)/.test(s) && el.scrollHeight > el.clientHeight + 4) return el; } return null; };
    const under = (x, y) => { o.style.pointerEvents = 'none'; const el = document.elementFromPoint(x, y); o.style.pointerEvents = ''; return el; };
    let sc = null, ax = 0, ay = 0, mx = 0, my = 0, dragging = false, raf = 0, r = null;
    const off = () => sc ? sc.scrollTop : scrollY;
    const view = () => { if (!sc) return { top: 0, h: innerHeight }; const q = sc.getBoundingClientRect(); return { top: q.top + sc.clientTop, h: sc.clientHeight }; };
    const paint = () => {
      const f = off(), y1 = Math.min(ay, my + f), y2 = Math.max(ay, my + f), x1 = Math.min(ax, mx), x2 = Math.max(ax, mx);
      r = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      Object.assign(b.style, { left: x1 + 'px', top: y1 - f + 'px', width: r.w + 'px', height: r.h + 'px' });
      t.textContent = Math.round(r.w) + ' × ' + Math.round(r.h) + (r.h > view().h ? '  ·  scrolling capture' : '');
    };
    const move = dy => { if (sc) sc.scrollTop += dy; else window.scrollBy({ top: dy, behavior: 'instant' }); paint(); };
    const edge = () => { // auto-scroll while the pointer is held near the top or bottom edge
      if (!dragging) return; const v = view(), lo = v.top + 24, hi = v.top + v.h - 24;
      const d = my > hi ? my - hi : my < lo && off() > 0 ? my - lo : 0;
      if (d) move(Math.sign(d) * Math.min(48, 6 + Math.abs(d) * .8));
      raf = requestAnimationFrame(edge);
    };
    const done = v => { dragging = false; cancelAnimationFrame(raf); window.removeEventListener('keydown', key, true); o.remove(); setTimeout(() => res(v), 160); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    window.addEventListener('keydown', key, true);
    o.onmousedown = e => {
      if (e.button !== 0) return;
      sc = withVw ? null : scrollable(under(e.clientX, e.clientY));
      ax = mx = e.clientX; my = e.clientY; ay = e.clientY + (withVw ? 0 : off()); dragging = true;
      b.style.display = 'block'; if (!withVw) { paint(); edge(); } e.preventDefault();
    };
    o.onmousemove = e => {
      mx = e.clientX; my = e.clientY; if (!dragging) return;
      if (withVw) { r = { x: Math.min(ax, mx), y: Math.min(ay, my), w: Math.abs(mx - ax), h: Math.abs(my - ay) }; Object.assign(b.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); t.textContent = Math.round(r.w) + ' × ' + Math.round(r.h); }
      else paint();
    };
    if (!withVw) o.addEventListener('wheel', e => {
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1);
      if (dragging) return move(dy);
      const el = scrollable(under(e.clientX, e.clientY)); if (el) el.scrollTop += dy; else window.scrollBy({ top: dy, behavior: 'instant' });
    }, { passive: false });
    o.onmouseup = () => {
      if (!dragging) return;
      const min = withVw ? 24 : 4;
      if (!r || r.w <= min || r.h <= min) return done(null);
      if (withVw) return done({ ...r, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight });
      if (sc) window.__attnScroller = sc;
      done({ ...r, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, inner: !!sc, off: off(), view: view(), sx: scrollX });
    };
  });
}
function hideFixed() {
  const a = [];
  document.querySelectorAll('*').forEach(el => {
    if (el.closest('[data-attn]')) return; // keep Attention's own privacy blur visible
    const p = getComputedStyle(el).position;
    if (p === 'fixed' || p === 'sticky') { a.push([el, el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')]); el.style.setProperty('visibility', 'hidden', 'important'); }
  });
  window.__sr = a;
}
function restoreFixed() { (window.__sr || []).forEach(([el, v, p]) => el.style.setProperty('visibility', v || '', p || '')); window.__sr = null; }
async function scrollTo2(y) { scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 180)); return scrollY; }
async function scrollInner(y) { const el = window.__attnScroller; if (!el) return 0; el.scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 180)); return el.scrollTop; }

/* ---------- in-page cards: progress while capturing, and the result afterwards ---------- */
// Progress card for long captures, with Stop & save. It is hidden for every shot, so it never appears in the picture.
function progressCard(cmd, pct, text) {
  let h = document.querySelector('[data-attn-prog]');
  if (cmd === 'remove') { h && h.remove(); return false; }
  if (cmd === 'start') { window.__attnStop = false; h && h.remove(); h = null; }
  if (!h) {
    h = document.createElement('div'); h.dataset.attn = '1'; h.dataset.attnProg = '1';
    h.style.cssText = 'all:initial;position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;font:500 13px system-ui,sans-serif;color:#F2F7F9;background:#073B4C;border:1px solid rgba(255,255,255,.09);border-radius:12px;padding:9px 10px 9px 14px;display:flex;align-items:center;gap:12px;box-shadow:0 12px 32px rgba(3,24,31,.38)';
    const t = document.createElement('span'), bar = document.createElement('i'), fill = document.createElement('b'), stop = document.createElement('button');
    bar.style.cssText = 'all:initial;display:block;width:140px;height:5px;border-radius:5px;background:rgba(255,255,255,.12);overflow:hidden';
    fill.style.cssText = 'all:initial;display:block;height:100%;width:0;background:#06D6A0;border-radius:5px;transition:width .2s';
    stop.textContent = 'Stop & save'; stop.style.cssText = 'all:initial;font:600 12px system-ui,sans-serif;color:#fff;background:#118AB2;border-radius:7px;padding:6px 10px;cursor:pointer';
    stop.onclick = () => { window.__attnStop = true; stop.textContent = 'Saving…'; };
    bar.append(fill); h.append(t, bar, stop); document.documentElement.append(h);
  }
  if (cmd === 'hide') { h.style.display = 'none'; return !!window.__attnStop; } // display, not visibility: its parts reset visibility
  h.style.display = 'flex'; h.children[0].textContent = text || 'Capturing…'; h.children[1].firstChild.style.width = Math.round(pct * 100) + '%';
  return !!window.__attnStop;
}
function clearCards() { document.querySelectorAll('[data-attn-card],[data-attn-prog],[data-attn-fly]').forEach(e => e.remove()); }
// The result card: the shot is already on the clipboard; Open in Editor, Download and Pin are one press away. Nothing opens by itself.
// Returns 'copied' when the clipboard write really succeeded, 'shown' when only the card could be shown.
async function attnCard(o) {
  document.querySelectorAll('[data-attn-card],[data-attn-fly]').forEach(e => e.remove());
  const bin = atob(o.b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const blob = new Blob([u8], { type: 'image/png' });
  const copyNow = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); return true; } catch { return false; } };
  const host = document.createElement('div'); host.dataset.attn = '1'; host.dataset.attnCard = '1';
  host.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' }), css = new CSSStyleSheet(), ui = o.ui || {};
  // Your Attention theme and accent, carried onto the page. light-dark() resolves against the card's color-scheme
  // (set on .c: the host's inline all:initial resets color-scheme, though custom properties survive it).
  const scheme = ui.theme === 'light' || ui.theme === 'dark' ? ui.theme : 'light dark', H = Number.isFinite(ui.accent) ? ui.accent : 228;
  css.replaceSync(`:host{color-scheme:${scheme};--h:${H};--acc:light-dark(oklch(54% .125 var(--h)),oklch(62% .12 var(--h)));
    --fg:light-dark(oklch(25% .04 var(--h)),oklch(96% .01 var(--h)));--mute:light-dark(oklch(50% .03 var(--h)),oklch(76% .03 var(--h)));
    --glass:light-dark(oklch(99% .004 var(--h) / .84),oklch(22% .03 var(--h) / .82));--edge:light-dark(oklch(0% 0 0 / .08),oklch(100% 0 0 / .1));
    --fill:light-dark(oklch(25% .04 var(--h) / .06),oklch(100% 0 0 / .08));--fill-hi:light-dark(oklch(25% .04 var(--h) / .11),oklch(100% 0 0 / .15));
    --ok:light-dark(oklch(60% .14 167),oklch(78% .16 167));--warn:light-dark(oklch(70% .15 75),oklch(88% .135 86));
    --spring:linear(0,.009,.035 2.1%,.141,.281 6.7%,.723 12.9%,.938 16.7%,1.017,1.077,1.121,1.149 24.3%,1.159,1.163,1.161,1.154 29.9%,1.129 32.8%,1.051 39.6%,1.017 43.1%,.991,.977 51%,.974 53.8%,.975 57.1%,.997 69.8%,1.003 76.9%,1)}
  *{box-sizing:border-box;margin:0;font-family:"Inter","Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif}
  .c{color-scheme:${scheme};position:relative;width:320px;color:var(--fg);background:var(--glass);backdrop-filter:blur(22px) saturate(1.7);-webkit-backdrop-filter:blur(22px) saturate(1.7);
    border:1px solid var(--edge);border-radius:16px;padding:10px 10px 12px;overflow:hidden;
    box-shadow:0 1px 0 oklch(100% 0 0 / .08) inset,0 18px 44px -12px oklch(10% .03 var(--h) / .45),0 4px 12px -4px oklch(10% .03 var(--h) / .25);
    animation:in .6s var(--spring) both}
  .c::before{content:"";position:absolute;inset:-40% -20% auto auto;width:180px;height:180px;border-radius:50%;background:radial-gradient(oklch(from var(--acc) l c h / .22),transparent 70%);pointer-events:none}
  @keyframes in{from{opacity:0;transform:translateY(14px) scale(.94)}}
  @media (prefers-reduced-motion:reduce){.c{animation:none}}
  .top{position:relative;display:flex;gap:11px;align-items:center}
  canvas{width:72px;height:48px;border-radius:8px;flex:none;background:var(--fill);box-shadow:0 0 0 1px var(--edge),0 4px 10px -4px oklch(0% 0 0 / .35)}
  .m{flex:1;min-width:0}.t{font-size:13px;font-weight:650;line-height:1.3;display:flex;gap:7px;align-items:center;letter-spacing:-.005em}
  .t i{width:7px;height:7px;border-radius:50%;background:var(--ok);flex:none;box-shadow:0 0 0 3px oklch(from var(--ok) l c h / .2)}.t.w i{background:var(--warn);box-shadow:0 0 0 3px oklch(from var(--warn) l c h / .2)}
  .s{font-size:11.5px;color:var(--mute);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
  .x{all:unset;cursor:pointer;color:var(--mute);width:26px;height:26px;display:grid;place-items:center;border-radius:8px;align-self:flex-start;font-size:17px;line-height:1;transition:background .15s,color .15s}
  .x:hover{color:var(--fg);background:var(--fill)}
  .row{position:relative;display:flex;gap:6px;margin-top:11px}
  .row button{all:unset;box-sizing:border-box;cursor:pointer;font-size:12px;font-weight:600;padding:8px 11px;border-radius:9px;color:var(--fg);background:var(--fill);text-align:center;
    transition:background .15s,color .15s,transform .35s var(--spring)}
  .row button:hover{background:var(--fill-hi)}.row button:active{transform:scale(.95)}.row button:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
  .row button.p{flex:1;color:#fff;background:linear-gradient(180deg,oklch(from var(--acc) calc(l + .05) c h),var(--acc));box-shadow:inset 0 1px 0 oklch(100% 0 0 / .2),0 6px 14px -8px var(--acc)}
  .row button.p:hover{background:linear-gradient(180deg,oklch(from var(--acc) calc(l + .09) c h),oklch(from var(--acc) calc(l + .03) c h))}
  .bar{position:absolute;left:14px;right:14px;bottom:4px;height:2px;border-radius:2px;background:oklch(from var(--acc) l c h / .55);transform-origin:left}`);
  root.adoptedStyleSheets = [css];
  const mk = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
  const c = mk('div', 'c'), top = mk('div', 'top'), th = mk('canvas'), m = mk('div', 'm'), title = mk('div', 't'), sub = mk('div', 's'), x = mk('button', 'x', '×'), row = mk('div', 'row');
  c.setAttribute('role', 'status'); x.title = 'Close'; x.setAttribute('aria-label', 'Close');
  th.width = 120; th.height = 80; title.append(mk('i'), mk('span', '', 'Copying…'));
  const extra = (o.mode === 'responsive' ? ' · phone, tablet, desktop' : o.count > 1 ? ` · ${o.count} tabs saved` : '') + (o.cut ? ' · cut at 80,000 px' : o.scaled ? ' · scaled to fit' : '');
  sub.textContent = `${o.w} × ${o.h}${extra}`; sub.title = o.name; m.append(title, sub); top.append(th, m, x);
  const btn = (txt, act, cls) => { const b = mk('button', cls || '', txt); b.onclick = () => act(b); row.append(b); return b; };
  const send = act => { try { chrome.runtime.sendMessage({ type: 'card', act, id: o.id }); } catch { } };
  const say = (ok, text) => { title.className = 't' + (ok ? '' : ' w'); title.lastChild.textContent = text; };
  btn('Open in Editor', () => { send('edit'); close(); }, 'p');
  const copyB = btn('Copy', async () => { const ok = await copyNow(); say(ok, ok ? 'Copied to clipboard' : 'This page blocked the clipboard. Use Download.'); if (ok) { copyB.hidden = true; send('copied'); } hold(); });
  copyB.hidden = true; copyB.style.display = 'none';
  btn('Download', () => { send('download'); say(true, 'Download started'); hold(); });
  const keep = btn('Pin', () => { send('keep'); keep.textContent = 'Pinned'; hold(); });
  keep.title = 'Keep it in Studio; pinned shots are never cleared automatically';
  const bar = mk('div', 'bar'); c.append(top, row, bar); root.append(c); document.documentElement.append(host);
  createImageBitmap(blob).then(b => { const g = th.getContext('2d'), s = Math.max(120 / b.width, 80 / b.height); g.drawImage(b, (120 - b.width * s) / 2, 0, b.width * s, b.height * s); b.close(); }).catch(() => { });
  let timer = 0, line = null; const close = () => { clearTimeout(timer); host.remove(); };
  // the line along the bottom shows how long until the card goes away; it stops while the pointer is on the card
  const hold = (ms = 8000) => { clearTimeout(timer); timer = setTimeout(close, ms); line?.cancel(); line = bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: ms, easing: 'linear', fill: 'forwards' }); };
  x.onclick = close; c.onmouseenter = () => { clearTimeout(timer); line?.pause(); }; c.onmouseleave = () => hold(4000);
  // A visible-area shot flies from the screen into the card, like a photo landing in a camera roll. It is the picture itself, so
  // nothing on the page moves; it is skipped when reduced motion is preferred. clearCards removes it if another capture starts mid-flight.
  if (o.mode === 'visible' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const url = URL.createObjectURL(blob), fly = document.createElement('img'); fly.dataset.attnFly = '1'; fly.src = url; fly.alt = '';
    fly.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:100vw;height:100vh;object-fit:cover;object-position:top;z-index:2147483646;pointer-events:none;border-radius:0;transform-origin:0 0;box-shadow:0 30px 80px rgba(0,0,0,.35)';
    fly.decode().then(() => {
      document.documentElement.append(fly);
      const t = th.getBoundingClientRect(), sx = t.width / innerWidth, sy = t.height / innerHeight;
      const a = fly.animate([{ transform: 'none', borderRadius: '0px', opacity: 1, filter: 'brightness(1.6)' }, { offset: .12, filter: 'brightness(1)' },
        { transform: `translate(${t.left}px,${t.top}px) scale(${sx},${sy})`, borderRadius: `${8 / Math.min(sx, sy)}px`, opacity: .9 }], { duration: 620, easing: 'cubic-bezier(.3,.7,.1,1)', fill: 'forwards' });
      a.finished.then(() => fly.animate([{ opacity: .9 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }).finished).finally(() => { fly.remove(); URL.revokeObjectURL(url); });
    }).catch(() => URL.revokeObjectURL(url));
  }
  const ok = await copyNow();
  if (ok) say(true, 'Copied to clipboard');
  else { say(false, 'Saved, but not copied. Press Copy.'); copyB.hidden = false; copyB.style.display = ''; }
  hold();
  return ok ? 'copied' : 'shown';
}

/* ---------- screenshots ---------- */
async function store(blob, w, h, dpr, tab, bmp, extra = {}) {
  const id = uid(), { save = {} } = await chrome.storage.local.get('save');
  const name = makeName(save.pattern, { url: tab.url, title: tab.title, kind: 'Screenshot' });
  const thumb = await makeThumb(bmp || blob).catch(() => null);
  await DB.put({ id, name, src: blob, thumb, w, h, dpr, title: tab.title || '', url: tab.url || '', created: Date.now(), settings: null, annotations: [], ...extra });
  return id;
}
async function openStudio(id) {
  const base = chrome.runtime.getURL('studio.html');
  const [t] = await chrome.tabs.query({ url: base });
  if (t) { await chrome.tabs.update(t.id, { url: base + '#' + id, active: true }); await chrome.windows.update(t.windowId, { focused: true }); }
  else await chrome.tabs.create({ url: base + '#' + id });
}
async function capVisible(tab) {
  const I = await run(tab.id, pageInfo).catch(() => ({ dpr: 1 }));
  const { blob, bmp } = await shot(tab.windowId);
  return store(blob, bmp.width, bmp.height, I.dpr || 1, tab, bmp);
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
  document.querySelectorAll('img[loading="lazy"],iframe[loading="lazy"]').forEach(e => { e.loading = 'eager'; });
  const step = Math.max(200, Math.round(innerHeight * .85));
  for (let y = step; y < Math.min(H(), maxH) && left() > 0 && !stop(); y += step) { go(y); await wait(70); }
  if (!stop()) { go(Math.min(H(), maxH)); await wait(200); }
  const pend = [...document.images].filter(i => i.currentSrc && !i.complete);
  if (pend.length && !stop()) await Promise.race([
    Promise.all(pend.map(i => new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))),
    wait(Math.max(400, Math.min(3000, left())))]);
  await Promise.race([Promise.all([...document.images].filter(i => i.complete && i.naturalWidth).slice(0, 400).map(i => i.decode().catch(() => { }))), wait(800)]);
  go(0);
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await wait(250); // scroll-linked headers and fade-ins settle
  return { h: H(), stopped: stop() };
}
const b64blob = async (data, type = 'image/png') => (await fetch(`data:${type};base64,` + data)).blob();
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
    if (outH <= TILE) { // one piece: the PNG Chrome made is the result, pixel for pixel
      const blob = await shotAt(y, h), bmp = await createImageBitmap(blob);
      return { blob, bmp, w: bmp.width, h: bmp.height, eff: k, scaled: scale < 1, cut };
    }
    const c = new OffscreenCanvas(outW, outH), ctx = c.getContext('2d'), step = Math.max(64, Math.floor(TILE / k));
    for (let o = 0; o < h; o += step) {
      const hh = Math.min(step, h - o), bmp = await createImageBitmap(await shotAt(y + o, hh));
      const dy = Math.round(o * k), dh = Math.round((o + hh) * k) - dy; // integer edges: pieces meet exactly
      ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, 0, dy, outW, dh); bmp.close();
    }
    return { blob: await c.convertToBlob({ type: 'image/png' }), bmp: c, w: outW, h: outH, eff: k, scaled: scale < 1, cut };
  } finally { if (rect.transparent) await send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => { }); await chrome.debugger.detach(T).catch(() => { }); }
}

/* ---------- one element ---------- */
// Runs in the page: hover highlights an element, ↑/↓ walk to its parent or back down, click or Enter takes it, Esc cancels.
// The chosen element is marked data-attn-pick; returns its box in page coordinates (or null).
function pickElement() {
  return new Promise(res => {
    const TOP = '2147483647', A = '#3d7eff', mk = css => { const e = document.createElement('div'); e.dataset.attn = '1'; e.style.cssText = 'all:initial;position:fixed;pointer-events:none;z-index:' + TOP + ';' + css; return e; };
    const box = mk(`border:2px solid ${A};background:rgba(61,126,255,.1);border-radius:4px;box-shadow:0 0 0 100000px rgba(8,12,20,.32);display:none;transition:left .08s,top .08s,width .08s,height .08s`);
    const tag = mk(`font:600 11.5px/1 system-ui,sans-serif;color:#fff;background:${A};padding:5px 8px;border-radius:6px;white-space:nowrap;display:none;box-shadow:0 4px 12px rgba(0,0,0,.25)`);
    const tip = mk('left:50%;top:14px;transform:translateX(-50%);font:500 13px system-ui,sans-serif;color:#fff;background:rgba(20,24,32,.92);padding:9px 14px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.3)');
    tip.textContent = 'Click an element to capture it · ↑ parent · ↓ child · Esc cancel';
    let cur = null, down = [];
    const name = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
    const ok = el => el && el.nodeType === 1 && el !== document.documentElement && el !== document.body && !el.closest('[data-attn]');
    const show = el => {
      cur = el; const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 'px', height: r.height + 'px' });
      tag.textContent = `${name(el)}   ${Math.round(r.width)} × ${Math.round(r.height)}`; tag.style.display = 'block';
      const above = r.top > 30; Object.assign(tag.style, { left: Math.max(4, Math.min(innerWidth - tag.offsetWidth - 4, r.left)) + 'px', top: (above ? r.top - 28 : Math.min(innerHeight - 26, r.bottom + 6)) + 'px' });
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
async function capElement(tab) {
  const r = await run(tab.id, pickElement);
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
    const n = await nativeCapture(tab, { x: r.x, y: r.y, w: r.w, h: r.h, vh: r.vh, minK: 2, transparent: true, why: 'Element screenshot' });
    return store(n.blob, n.w, n.h, n.eff, tab, n.bmp, { element: r.label, live: { mode: 'element', url: tab.url, sel: r.sel, label: r.label }, ...(n.scaled ? { scaled: true } : {}) });
  } catch (e) {
    console.warn('Native capture unavailable: cropping the visible area instead', e);
    await run(tab.id, isolateEl, [false]).catch(() => { });
    const { bmp } = await shot(tab.windowId), k = bmp.width / (await run(tab.id, () => innerWidth));
    const x = Math.max(0, r.vx * k), y = Math.max(0, r.vy * k), w = Math.min(bmp.width - x, r.w * k), h = Math.min(bmp.height - y, r.h * k);
    const c = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); c.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, c.width, c.height);
    return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, k, tab, c, { element: r.label, live: { mode: 'element', url: tab.url, sel: r.sel, label: r.label } });
  } finally { await run(tab.id, isolateEl, [false]).catch(() => { }); }
}

/* ---------- live screenshots ---------- */
// Captures the same thing again from the page it came from: the same element (found by its path), the same scroll position, or
// the whole page. A page that is already open is used as it is (never reloaded: you may have typed into it); otherwise it opens in
// a new tab for the capture and closes again. The old picture is kept as a version (five at most); marks stay.
const settle = async tabId => { for (let i = 0; i < 100; i++) { if ((await chrome.tabs.get(tabId)).status === 'complete') return; await sleep(200); } };
async function refreshShot(id) {
  const f = await DB.get(id); if (!f || !f.live) throw new Error('This screenshot doesn’t know which page it came from.');
  const L = f.live, want = L.url.split('#')[0], [back] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  let tab = (await chrome.tabs.query({})).find(t => (t.url || '').split('#')[0] === want); const opened = !tab;
  if (opened) tab = await chrome.tabs.create({ url: L.url, active: true, windowId: back?.windowId });
  else { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
  let nid = null;
  try {
    await settle(tab.id); await sleep(opened ? 700 : 250); tab = await chrome.tabs.get(tab.id);
    nid = await withPrivacy(tab, async () => {
      if (L.mode === 'element') { const r = await run(tab.id, markElement, [L.sel]); if (!r) throw new Error('That element isn’t on the page any more.'); return capElementAt(tab, { ...r, label: L.label }); }
      if (L.mode === 'visible') { await run(tab.id, scrollTo2, [L.sy || 0]); return capVisible(tab); }
      return capFull(tab);
    });
  } finally {
    if (opened) await chrome.tabs.remove(tab.id).catch(() => { });
    if (back) { await chrome.tabs.update(back.id, { active: true }).catch(() => { }); await chrome.windows.update(back.windowId, { focused: true }).catch(() => { }); }
  }
  const g = await DB.get(nid); await DB.del(nid);
  f.versions = [{ src: f.src, thumb: f.thumb, w: f.w, h: f.h, at: f.updated || f.created }, ...(f.versions || [])].slice(0, 5);
  Object.assign(f, { src: g.src, thumb: g.thumb, w: g.w, h: g.h, dpr: g.dpr, updated: Date.now() });
  await DB.put(f);
  return { ok: true, w: f.w, h: f.h };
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
// Captures the selection. If it is taller than what is on screen, it is rendered natively; panels that scroll on their own are stitched.
async function capRegion(tab) {
  const r = await run(tab.id, pickRegion, [false]);
  if (!r) return null;
  const vH = r.view.h, fits = r.y >= r.off && r.y + r.h <= r.off + vH;
  if (!fits && !r.inner) {
    try {
      await run(tab.id, scrollTo2, [r.y]); // the selection's top at the top of the window: sticky bars appear once, where you'd expect them
      const n = await nativeCapture(tab, { x: r.x + (r.sx || 0), y: r.y, w: r.w, h: r.h, vh: r.vh, why: 'Select & scroll screenshot' });
      return store(n.blob, n.w, n.h, n.eff, tab, n.bmp, n.scaled ? { scaled: true } : {});
    } catch (e) { console.warn('Native capture unavailable, stitching instead', e); }
    finally { await run(tab.id, scrollTo2, [r.off]).catch(() => { }); }
  }
  return stitchRegion(tab, r);
}
async function stitchRegion(tab, r) {
  const scrollFn = r.inner ? scrollInner : scrollTo2, vTop = r.view.top, vH = r.view.h;
  const fits = r.y >= r.off && r.y + r.h <= r.off + vH; // already fully on screen: one shot, nothing moves
  let c, ctx, eff = 1, s = 1, target = fits ? r.off : r.y, last = -1, hidden = false, done = 0;
  if (!fits) await prog(tab, 'start', 0, 'Capturing your selection…');
  try {
    for (let n = 0; n < 400; n++) {
      if (!fits && await prog(tab, 'hide')) break;
      const sy = fits ? r.off : await run(tab.id, scrollFn, [target]);
      if (!fits) await sleep(250);
      const { bmp } = await shot(tab.windowId);
      if (!c) { eff = bmp.width / r.vw; s = fitScale(r.w, r.h, eff); c = new OffscreenCanvas(Math.max(1, Math.round(r.w * eff * s)), Math.max(1, Math.round(r.h * eff * s))); ctx = c.getContext('2d'); }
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
  return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, eff * s, tab, c, s < 1 ? { scaled: true } : {});
}
// Scrolls and stitches. Each step advances by the height actually captured, so there are no gaps or overlaps.
async function stitch(tab, total, scrollFn, crop, outW) {
  let c, ctx, eff = 1, s = 1, y = 0, last = -1, done = 0;
  await prog(tab, 'start', 0, 'Capturing the page…');
  try {
    for (let n = 0; n < 400; n++) {
      if (await prog(tab, 'hide')) break;
      const sy = await run(tab.id, scrollFn, [y]);
      await sleep(250);
      const { bmp } = await shot(tab.windowId);
      if (!c) { eff = crop.eff(bmp); s = fitScale(outW, total, eff); c = new OffscreenCanvas(Math.max(1, Math.round(outW * eff * s)), Math.max(1, Math.round(total * eff * s))); ctx = c.getContext('2d'); await run(tab.id, hideFixed); }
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
  c = trimTo(c, Math.min(done, c.height)); c.scaled = s < 1; c.eff = eff * s;
  return c;
}
// Full page: the whole document, loaded and rendered natively. Falls back to stitching only if Chrome refuses the native path
// (for example while DevTools is open on the tab).
async function capFull(tab) {
  const I = await run(tab.id, pageInfo);
  if (I.inner) return capInner(tab, I);
  let n = null;
  try {
    await prog(tab, 'start', 0, 'Loading the whole page…');
    await run(tab.id, prepPage, [6000, MAX_CSS_H]);
    await prog(tab, 'remove'); // never in the picture
    n = await nativeCapture(tab, { full: true, vh: I.vh , why: 'Full-page screenshot' });
  } catch (e) { console.warn('Native capture unavailable, stitching instead', e); }
  finally { await prog(tab, 'remove'); if (n) await run(tab.id, scrollTo2, [I.sy]).catch(() => { }); }
  if (n) return store(n.blob, n.w, n.h, n.eff, tab, n.bmp, { ...(n.scaled ? { scaled: true } : {}), ...(n.cut ? { cut: true } : {}) });
  return stitchFull(tab, I);
}
async function stitchFull(tab, I) {
  const css = { target: { tabId: tab.id }, css: '::-webkit-scrollbar{display:none!important}html{scrollbar-width:none!important}' };
  await chrome.scripting.insertCSS(css).catch(() => { });
  let c;
  try { c = await stitch(tab, I.h, scrollTo2, { eff: bmp => bmp.width / I.vw, rect: bmp => [0, 0, bmp.width, bmp.height] }, I.vw); }
  finally { await run(tab.id, scrollTo2, [I.sy]).catch(() => { }); await chrome.scripting.removeCSS(css).catch(() => { }); }
  return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, c.eff, tab, c, c.scaled ? { scaled: true } : {});
}
// Stitches a scrolling panel (for pages where only an inner area scrolls, like mail and chat apps).
async function capInner(tab, I) {
  const R = I.inner; let c;
  try {
    c = await stitch(tab, R.sh, scrollInner, { eff: bmp => bmp.width / I.vw,
      rect: (bmp, e) => [Math.round(R.x * e), Math.round(R.y * e), Math.round(R.w * e), Math.min(Math.round(R.h * e), bmp.height - Math.round(R.y * e))] }, R.w);
  } finally { await run(tab.id, scrollInner, [R.st]).catch(() => { }); }
  return store(await c.convertToBlob({ type: 'image/png' }), c.width, c.height, c.eff, tab, c, c.scaled ? { scaled: true } : {});
}
// Every normal tab in the window, one visible-area shot each. The result card appears on the tab you started from.
async function capTabs(cur) {
  const tabs = await chrome.tabs.query({ windowId: cur.windowId });
  let mine = null, first = null, count = 0;
  for (const t of tabs) {
    if (!okUrl(t.url)) continue;
    await chrome.tabs.update(t.id, { active: true });
    await sleep(700);
    try { await run(t.id, clearCards).catch(() => { }); const id = await withPrivacy(t, () => capVisible(t)); count++; first = first || id; if (t.id === cur.id) mine = id; } catch (e) { console.warn('skip', t.url, e); }
  }
  await chrome.tabs.update(cur.id, { active: true });
  return count ? { id: mine || first, count } : null;
}
// When "Hide private info" is on, the page's emails, card numbers, keys and password fields are covered while the shot is taken.
async function withPrivacy(tab, fn) {
  const { privacy } = await chrome.storage.local.get('privacy');
  if (!privacy || !okUrl(tab.url)) return fn();
  const st = await recState(), mine = st && st.tabId === tab.id;
  try { await inject(tab.id); await run(tab.id, () => window.__srTools && window.__srTools.privacyNow(true)); await sleep(120); } catch { }
  try { return await fn(); }
  finally { if (!mine) run(tab.id, () => window.__srTools && window.__srTools.destroy()).catch(() => { }); }
}
function errBadge(text = 'ERR', color = '#EF476F') {
  chrome.action.setBadgeBackgroundColor({ color }); chrome.action.setBadgeText({ text });
  setTimeout(async () => { if (!(await recState())) chrome.action.setBadgeText({ text: '' }); }, 3000);
}
const b64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); };
// Download from the card in the format chosen in Studio. New screenshots are plain, so PNG is the captured file itself.
const finishedShot = async (f, type) => { try { return await LOOK.finished(f, type); } catch (e) { console.warn('Could not convert the screenshot', e); return f.src; } };
// When a page can't show the card (PDF viewer and similar), the shot is still saved; the popup says so instead of claiming a copy.
const notCopied = async id => { await chrome.storage.session.set({ lastShot: { id, copied: false, at: Date.now() } }); errBadge('NEW', '#118AB2'); };
let busy = false; // one capture at a time: a second press while one runs is ignored
async function go(mode) {
  if (busy) return;
  busy = true; let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    const { delay = 0 } = await chrome.storage.local.get('delay');
    if (okUrl(tab.url)) await run(tab.id, clearCards).catch(() => { }); // an old card must not end up in the new picture
    if (delay) await sleep(delay * 1000);
    const sy = okUrl(tab.url) ? await run(tab.id, () => scrollY).catch(() => 0) : 0;
    let id, count = 1;
    if (mode === 'tabs') { const r = await capTabs(tab); if (!r) throw new Error('No tab in this window can be captured'); ({ id, count } = r); }
    else id = await withPrivacy(tab, () => ({ visible: capVisible, region: capRegion, full: capFull, element: capElement, responsive: capResponsive })[mode](tab));
    if (!id) return; // selection cancelled
    const f = await DB.get(id);
    if ((mode === 'visible' || mode === 'full') && okUrl(tab.url)) { f.live = { mode, url: tab.url, sy }; await DB.put(f); }
    // The captured pixels themselves go to the clipboard: no padding, frame or other styling is ever added here.
    const { appearance: ui = {} } = await chrome.storage.local.get('appearance');
    const ok = await run(tab.id, attnCard, [{ id, b64: await b64(f.src), w: f.w, h: f.h, name: f.name, scaled: !!f.scaled, cut: !!f.cut, count, mode, ui }]).catch(() => false);
    if (ok) await chrome.storage.session.set({ lastShot: { id, copied: ok === 'copied', at: Date.now() } });
    else await notCopied(id);
  } catch (e) { console.error(e); errBadge(); if (tab) run(tab.id, progressCard, ['remove']).catch(() => { }); }
  finally { busy = false; }
}
// Buttons on the result card.
async function cardAct(m) {
  const f = await DB.get(m.id); if (!f) return;
  if (m.act === 'edit') return openStudio(m.id);
  if (m.act === 'keep') { f.pinned = true; return DB.put(f); }
  if (m.act === 'copied') return chrome.storage.session.set({ lastShot: { id: m.id, copied: true, at: Date.now() } });
  if (m.act === 'download') {
    const { shotFmt = 'png', save = {} } = await chrome.storage.local.get(['shotFmt', 'save']);
    const [type, ext] = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] }[shotFmt] || ['image/png', 'png'];
    const blob = await finishedShot(f, type), clean = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 180) || 'screenshot';
    await chrome.downloads.download({ url: `data:${type};base64,` + await b64(blob), filename: (save.folder ? clean(save.folder) + '/' : '') + clean(f.name) + '.' + ext, saveAs: !!save.ask, conflictAction: 'uniquify' }).catch(e => console.warn(e));
  }
}

/* ---------- recording state (shared by the recorder page and one-click recording) ---------- */
const recState = async () => (await chrome.storage.session.get('recState')).recState || null;
async function setRecState(st) {
  if (st) {
    await chrome.storage.session.set({ recState: st });
    chrome.action.setBadgeText({ text: st.s === 'paused' ? 'II' : (st.s === 'stopping' || st.s === 'starting') ? '…' : clock(st.acc + (Date.now() - st.t0) / 1000) });
    chrome.action.setBadgeBackgroundColor({ color: st.s === 'paused' ? '#E0A800' : '#EF476F' });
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
  await chrome.tabs.sendMessage(tabId, { type: 'tools-config', cfg: { color: rs.color || '#ff4565', size: rs.pen ?? 1, speed: rs.speed || 'off', privacy: !!privacy, ...extra } }).catch(() => { });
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
    const { rs = {}, privacy = false } = await chrome.storage.local.get(['rs', 'privacy']);
    await setRecState({ s: 'starting', t0: Date.now(), acc: 0, tabId: tab.id, host: 'offscreen' });
    await ensureOffscreen(); // the stream id must be made after the offscreen page exists, or Chrome can't hand it over
    let sid = ''; try { sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); } catch (e) { if (!o.sid) throw e; sid = o.sid; }
    const r = await toOff({ type: 'off-acquire', sid, sound: o.sound !== false, mic: !!o.mic, cam: !!o.cam, devs: rs.devs || {} });
    if (!r || r.error) throw new Error((r && r.error) || 'The recorder did not respond');
    acquired = true;
    await chrome.windows.update(tab.windowId, { focused: true }); await chrome.tabs.update(tab.id, { active: true });
    let area = null;
    if (o.mode === 'area') { area = await run(tab.id, pickRegion, [true]); if (!area) throw 'cancel'; }
    await inject(tab.id); await pushTools(tab.id, { privacy: !!privacy });
    const go = await run(tab.id, () => window.__srTools ? window.__srTools.countdown(3) : true);
    if (!go) throw 'cancel';
    const { save = {} } = await chrome.storage.local.get('save');
    const s = await toOff({ type: 'off-start', tabId: tab.id, area, bubble: rs.bubble, quality: rs.quality || 'auto', fps: rs.fps || 0, page: { url: tab.url, title: tab.title }, mode: o.mode,
      name: makeName(save.pattern, { url: tab.url, title: tab.title, kind: 'Recording' }) });
    if (!s || s.error) throw new Error((s && s.error) || 'Recording did not start');
    await pushTools(tab.id, { log: true });
  } catch (e) {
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
  else if (m.type === 'off-done') recordingDone(m.id, m.tabId);
  else if (m.type === 'push-tools') pushTools(m.tabId, m.cfg || {});
  else if (m.type === 'purge') purge();
  else if (m.type === 'card') cardAct(m);
  else if (m.type === 'ledger') logUse(m.what, m.why, m.url);
  else if (m.type === 'refresh') { refreshShot(m.id).then(reply, e => reply({ ok: false, error: e.message })); return true; }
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
  const all = await chrome.storage.local.get(null), s = all.store || {}, imgKeep = s.imgKeep || 'day', recKeep = s.recKeep || 'day';
  const open = (await chrome.tabs.query({ url: chrome.runtime.getURL('studio.html') })).length > 0, now = Date.now();
  for (const f of await DB.all()) {
    if (f.pinned || now - f.created < 15000) continue;
    const old = imgKeep === 'close' ? !open : now - f.created > (imgKeep === 'day' ? DAY : 7 * DAY);
    if (old) await DB.del(f.id);
  }
  if (recKeep !== 'never') for (const r of await REC.all()) if (!r.keep && now - r.created > (recKeep === 'day' ? DAY : 7 * DAY)) { await REC.del(r.id); await chrome.storage.local.remove('edit_' + r.id); }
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
  boot(false);
  const { version } = chrome.runtime.getManifest();
  if (reason === 'install' && !/HeadlessChrome/.test(navigator.userAgent)) chrome.tabs.create({ url: 'welcome.html' });
  else if (reason === 'update' && release(version) > release(previousVersion)) await chrome.storage.local.set({ whatsNew: version });
}
chrome.runtime.onInstalled.addListener(installed);
chrome.alarms.onAlarm.addListener(a => a.name === 'purge' && purge());

// Module workers have no implicit globals; expose the entry points the end-to-end tests drive.
Object.assign(globalThis, { go, run, DB, migrate, logUse, installed });
