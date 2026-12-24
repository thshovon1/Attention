(() => {
  if (window.__srTools) return;
  const T = window.__srTools = { color: '#ff453a', size: 1, speed: 'off', privacy: false, log: false, hue: 238 };
  // A capture card that is still on the page steps aside, so it isn't recorded.
  const cards = window.__attnStack?.host; if (cards) cards.style.visibility = 'hidden';
  const SIZES = [2, 4, 7, 11, 16], SPEED = { slow: 70, medium: 160, fast: 340 }, HOLD = 2400, FADE = 600;
  let cv, ctx, strokes = [], armed = null, cur = null, raf = 0, dpr = 1, scrolling = false, scroller = null, last = 0, acc = 0, stuck = 0;
  const send = m => { try { chrome.runtime.sendMessage(m).catch(() => { }); } catch { } };
  // Everything Attention draws on the page lives in one closed shadow root, so the page's CSS can't reach it and it can't reach the page.
  const host = document.createElement('attn-tools'), root = host.attachShadow({ mode: 'closed' });
  host.dataset.attn = '1'; host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:strict';
  root.innerHTML = `<style>
    :host{--acc:oklch(74% .12 var(--h,238));font:500 13px/1.3 Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;color:#f4f5f7}
    *{box-sizing:border-box}
    canvas{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;cursor:crosshair;touch-action:none}
    .cover{position:fixed;display:none;border-radius:5px;background:repeating-linear-gradient(135deg,#a3a7ae 0 6px,#979ba3 6px 12px);box-shadow:0 0 0 1px rgb(0 0 0/.08)}
    .pick{position:fixed;display:none;border:1.5px solid var(--acc);border-radius:6px;background:oklch(from var(--acc) l c h/.1);box-shadow:0 0 0 4px oklch(from var(--acc) l c h/.16)}
    .glass{background:rgb(28 29 34/.7);backdrop-filter:blur(32px) saturate(1.8);border:1px solid rgb(255 255 255/.11);
      box-shadow:inset 0 1px 0 rgb(255 255 255/.16),0 2px 6px rgb(0 0 0/.25),0 28px 64px -16px rgb(0 0 0/.5)}
    .count{position:fixed;inset:0;display:grid;place-content:center;justify-items:center;gap:22px;pointer-events:auto;background:rgb(10 11 14/.34);animation:in .2s both}
    .dial{position:relative;display:grid;place-items:center;width:132px;height:132px;border-radius:50%}
    .dial svg{position:absolute;inset:6px;rotate:-90deg}
    .dial circle{fill:none;stroke:rgb(255 255 255/.14);stroke-width:3}
    .dial .arc{stroke:oklch(64% .22 26);stroke-linecap:round;stroke-dasharray:377;animation:drain var(--n) linear forwards}
    .dial b{font-size:56px;font-weight:600;line-height:1;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
    .dial b.tick{animation:tick .5s cubic-bezier(.16,1,.3,1)}
    .bar{display:flex;align-items:center;gap:4px;padding:4px;border-radius:999px}
    button{all:unset;display:inline-flex;align-items:center;gap:8px;height:30px;padding:0 12px;border-radius:999px;cursor:pointer;color:inherit;font:inherit}
    button:hover{background:rgb(255 255 255/.1)}
    button:focus-visible{box-shadow:0 0 0 2px var(--acc)}
    kbd{padding:2px 5px;border-radius:4px;background:rgb(255 255 255/.12);font-size:11px;line-height:1;color:rgb(255 255 255/.75)}
    @media(prefers-reduced-motion:reduce){.count,.dial .arc,.dial b.tick{animation:none}}
    @keyframes in{from{opacity:0}}
    @keyframes drain{to{stroke-dashoffset:377}}
    @keyframes tick{from{opacity:0;scale:1.3;filter:blur(6px)}}
  </style>`;
  const add = (tag, cls) => root.appendChild(Object.assign(document.createElement(tag), cls ? { className: cls } : {}));
  const mount = () => { if (!host.isConnected) document.documentElement.appendChild(host); };
  const hue = () => host.style.setProperty('--h', T.hue);

  /* ---------- quick drawing (fades out) ---------- */
  function ensure() {
    if (cv) return;
    mount(); cv = add('canvas'); fit();
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up);
  }
  function fit() { dpr = window.devicePixelRatio || 1; cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr); ctx = cv.getContext('2d'); kick(); }
  const onResize = () => { cv && fit(); P.kick(); };
  window.addEventListener('resize', onResize);
  function paint(s, a) {
    ctx.globalAlpha = a; ctx.strokeStyle = s.color; ctx.lineWidth = s.w; ctx.lineCap = ctx.lineJoin = 'round'; ctx.beginPath();
    if (s.t === 'pen') {
      const p = s.pts; ctx.moveTo(p[0][0], p[0][1]);
      if (p.length === 1) ctx.lineTo(p[0][0] + .1, p[0][1]);
      for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
      if (p.length > 1) ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    } else {
      const x = Math.min(s.x0, s.x1), y = Math.min(s.y0, s.y1), w = Math.abs(s.x1 - s.x0), h = Math.abs(s.y1 - s.y0);
      if (s.t === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2); else ctx.roundRect(x, y, w, h, Math.min(8, w / 3, h / 3));
    }
    ctx.stroke();
  }
  function draw(now = performance.now()) {
    raf = 0; if (!cv) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, innerWidth, innerHeight);
    let alive = false;
    strokes = strokes.filter(s => {
      if (!s.end) { alive = true; paint(s, 1); return true; }
      const age = now - s.end, a = age < HOLD ? 1 : 1 - (age - HOLD) / FADE; if (a <= 0) return false; alive = true; paint(s, a); return true;
    });
    ctx.globalAlpha = 1; if (alive) raf = requestAnimationFrame(draw);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(draw); };
  function arm(t) { ensure(); armed = t; cv.style.pointerEvents = 'auto'; }
  function disarm() { armed = null; cur = null; if (cv) cv.style.pointerEvents = 'none'; }
  function down(e) {
    if (!armed) return; cv.setPointerCapture(e.pointerId);
    cur = { t: armed, color: T.color, w: SIZES[T.size] || 4, pts: [[e.clientX, e.clientY]], x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, end: 0 };
    strokes.push(cur); kick(); e.preventDefault();
  }
  function move(e) {
    if (!cur) return; cur.x1 = e.clientX; cur.y1 = e.clientY;
    if (cur.t === 'pen') { const l = cur.pts[cur.pts.length - 1]; if (Math.hypot(e.clientX - l[0], e.clientY - l[1]) > 1.5) cur.pts.push([e.clientX, e.clientY]); }
    kick();
  }
  function up() { if (!cur) return; cur.end = performance.now(); disarm(); kick(); }

  /* ---------- auto-scroll ---------- */
  function findScroller() {
    let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (el && el !== document.body && el !== document.documentElement) {
      const o = getComputedStyle(el).overflowY; if (/(auto|scroll)/.test(o) && el.scrollHeight > el.clientHeight + 4) return el; el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }
  const isDoc = () => scroller === document.scrollingElement || scroller === document.documentElement;
  const pos = () => isDoc() ? window.scrollY : scroller.scrollTop;
  function stepScroll(now) {
    if (!scrolling) return;
    const dt = Math.min(64, now - last) / 1000; last = now; acc += (SPEED[T.speed] || 0) * dt;
    const px = Math.floor(acc);
    if (px) {
      acc -= px; const b = pos();
      if (isDoc()) window.scrollBy({ top: px, behavior: 'instant' }); else scroller.scrollBy({ top: px, behavior: 'instant' });
      if (pos() === b) { if (++stuck > 25) return stopScroll(); } else stuck = 0;
    }
    requestAnimationFrame(stepScroll);
  }
  function startScroll() { if (!SPEED[T.speed]) return; scroller = findScroller(); scrolling = true; last = performance.now(); acc = 0; stuck = 0; requestAnimationFrame(stepScroll); }
  function stopScroll() { scrolling = false; }

  /* ---------- privacy blur ---------- */
  // Finds emails, card numbers, keys and tokens, password and payment fields, and covers them while recording or capturing.
  // Solid covers, not CSS blur: Chrome's backdrop blur silently fails on some boxes, which would leak the text.
  const P = (() => {
    const RX = [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, /\b(?:\d[ -]?){13,19}\b/g,
      /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}\b/g, /\b(?:ghp|gho|ghu|ghs|github_pat|xox[abpr]|glpat|AKIA|AIza)[A-Za-z0-9_-]{12,}\b/g,
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}\b/g, /\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b/g];
    const SEL = 'input[type=password],input[autocomplete^="cc-"],input[type=email],input[autocomplete=email],input[name*=card i],input[name*=cvv i],input[name*=cvc i],[data-private],[data-attn-private]';
    const luhn = s => { const d = s.replace(/\D/g, ''); if (d.length < 13) return false; let sum = 0; for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; } return sum % 10 === 0; };
    const hit = (txt, rx) => rx === RX[1] ? luhn(txt) : true;
    let on = false, shown = false, pool = [], ranges = [], els = [], picked = new Set(), mo = null, scanT = 0, raf = 0, iv = 0;
    function scan() {
      scanT = 0; ranges = []; els = [];
      if (on) {
        const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, { acceptNode: n => {
          const p = n.parentElement; if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(p.tagName) || p.closest('[data-attn]')) return 2;
          return n.data.length > 5 && /[@\d]|[A-Za-z0-9]{24}/.test(n.data) ? 1 : 2; } });
        let n, c = 0;
        while ((n = w.nextNode()) && c < 4000) {
          for (const rx of RX) { rx.lastIndex = 0; let m; while ((m = rx.exec(n.data))) { if (hit(m[0], rx)) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); ranges.push(r); c++; } } }
        }
        document.querySelectorAll(SEL).forEach(el => els.push(el));
        document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea').forEach(el => { const v = el.value || ''; if (v && !els.includes(el) && RX.some(rx => (rx.lastIndex = 0, rx.test(v)))) els.push(el); });
      }
      for (const el of picked) if (el.isConnected) els.push(el); else picked.delete(el);
      kick();
    }
    const later = () => { if (!scanT) scanT = setTimeout(scan, 250); };
    const kick = () => { if (!raf) raf = requestAnimationFrame(place); };
    function place() {
      raf = 0; if (!shown) return;
      const rects = [];
      for (const r of ranges) for (const q of r.getClientRects()) rects.push(q);
      for (const el of els) if (el.isConnected) rects.push(el.getBoundingClientRect());
      let i = 0;
      for (const q of rects) {
        if (q.width < 1 || q.height < 1 || q.bottom < 0 || q.right < 0 || q.top > innerHeight || q.left > innerWidth) continue;
        const d = pool[i] || (pool[i] = add('div', 'cover'));
        d.style.display = 'block'; d.style.left = q.left - 3 + 'px'; d.style.top = q.top - 2 + 'px'; d.style.width = q.width + 6 + 'px'; d.style.height = q.height + 4 + 'px'; i++;
      }
      for (; i < pool.length; i++) pool[i].style.display = 'none';
    }
    function enable(v) {
      on = !!v;
      if ((on || picked.size) && !shown) {
        shown = true; mount();
        mo = new MutationObserver(later); mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
        addEventListener('scroll', kick, true); addEventListener('input', later, true);
        iv = setInterval(kick, 400); // follows animations and layout shifts
      }
      if (!on && !picked.size && shown) teardown(); else scan();
    }
    function teardown() { if (mo) mo.disconnect(); mo = null; clearInterval(iv); removeEventListener('scroll', kick, true); removeEventListener('input', later, true); pool.forEach(d => d.remove()); shown = false; pool = []; ranges = []; els = []; }
    function toggleEl(el) { if (picked.has(el)) picked.delete(el); else picked.add(el); enable(on); }
    return { enable, toggleEl, kick, scan, destroy() { picked.clear(); teardown(); } };
  })();

  // Alt+Shift+B, then click anything to blur or unblur it.
  let picking = null;
  function pick() {
    if (picking) return endPick();
    mount(); const hl = add('div', 'pick');
    const over = e => { const r = e.target.getBoundingClientRect(); Object.assign(hl.style, { display: 'block', left: r.left - 3 + 'px', top: r.top - 3 + 'px', width: r.width + 6 + 'px', height: r.height + 6 + 'px' }); };
    const click = e => { e.preventDefault(); e.stopPropagation(); P.toggleEl(e.target); endPick(); };
    addEventListener('mouseover', over, true); addEventListener('click', click, true);
    picking = () => { removeEventListener('mouseover', over, true); removeEventListener('click', click, true); hl.remove(); };
  }
  function endPick() { if (picking) picking(); picking = null; }

  /* ---------- event log for auto-zoom, cursor and step guides ---------- */
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const cut = s => { s = clean(s); return s.length > 60 ? s.slice(0, 57) + '…' : s; };
  function describe(t) {
    const el = t.closest && (t.closest('a,button,select,textarea,label,summary,input,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],[contenteditable=true],[onclick]') || t);
    if (!el || !el.getBoundingClientRect) return {};
    const tag = el.tagName, type = (el.type || '').toLowerCase(), role = el.getAttribute('role') || '';
    let kind = 'other';
    if (tag === 'SELECT' || role === 'option') kind = 'select';
    else if (type === 'checkbox' || type === 'radio' || role === 'checkbox' || role === 'radio' || role === 'switch') kind = 'check';
    else if ((tag === 'INPUT' && !/^(button|submit|reset|image|file|range|color)$/.test(type)) || tag === 'TEXTAREA' || el.isContentEditable) kind = 'field';
    else if (tag === 'A' || role === 'link') kind = 'link';
    else if (tag === 'BUTTON' || role === 'button' || /^(button|submit|reset)$/.test(type)) kind = 'button';
    else if (role === 'tab') kind = 'tab'; else if (role === 'menuitem') kind = 'menu';
    const lab = el.labels && el.labels[0] && el.labels[0].innerText;
    let l = el.getAttribute('aria-label') || lab || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || '';
    if (!l && kind !== 'field') l = el.innerText || el.value || '';
    if (!l) l = el.getAttribute('name') || '';
    if (el.closest('[data-private],[data-attn-private]') || type === 'password') l = kind === 'field' ? (type === 'password' ? 'Password' : l) : '';
    const r = el.getBoundingClientRect(), big = r.width * r.height > innerWidth * innerHeight * .5;
    return { l: cut(l), kind, r: big ? null : [r.left, r.top, r.width, r.height] };
  }
  const ev = e => send({ type: 'rec-ev', at: Date.now(), e: { vw: innerWidth, vh: innerHeight, ...e } });
  let lastMove = 0, typedEl = null;
  addEventListener('pointerdown', e => { if (!T.log || armed || picking || e.target.closest?.('[data-attn]')) return; const d = describe(e.target); ev({ k: 'click', x: e.clientX, y: e.clientY, l: d.l, kind: d.kind, r: d.r }); }, true);
  addEventListener('pointermove', e => { if (!T.log) return; const n = performance.now(); if (n - lastMove < 50) return; lastMove = n; ev({ k: 'move', x: e.clientX, y: e.clientY }); }, { capture: true, passive: true });
  const KEYS = { Enter: 'Enter', Escape: 'Esc', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  const MAC = /Mac/.test(navigator.platform);
  function keyLog(e) {
    if (!T.log || e.repeat || /^(Shift|Control|Alt|Meta)$/.test(e.key)) return;
    const mod = e.ctrlKey || e.metaKey || e.altKey;
    if (mod) {
      if (e.altKey && e.shiftKey && /^Key[ACXSPQBLMH]$/.test(e.code)) return; // Attention's own shortcuts
      const k = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : KEYS[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key);
      const s = [e.ctrlKey && (MAC ? '⌃' : 'Ctrl'), e.metaKey && (MAC ? '⌘' : 'Win'), e.altKey && (MAC ? '⌥' : 'Alt'), e.shiftKey && (MAC ? '⇧' : 'Shift'), k].filter(Boolean).join(MAC ? ' ' : ' + ');
      ev({ k: 'key', s }); return;
    }
    const t = e.target, field = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (field) { if (typedEl !== t && e.key.length === 1) { typedEl = t; ev({ k: 'type' }); } if (e.key === 'Enter') ev({ k: 'key', s: 'Enter' }); return; } // never logs what is typed
    if (KEYS[e.key] && e.key !== 'Backspace') ev({ k: 'key', s: KEYS[e.key] });
  }
  addEventListener('focusin', () => { typedEl = null; }, true);
  addEventListener('change', e => { // a choice in a dropdown becomes its own guide step
    const s = e.target; if (!T.log || !s || s.tagName !== 'SELECT') return;
    const r = s.getBoundingClientRect(), o = s.selectedOptions && s.selectedOptions[0];
    ev({ k: 'pick', x: r.left + r.width / 2, y: r.top + r.height / 2, l: cut(o ? o.text : s.value), r: [r.left, r.top, r.width, r.height] });
  }, true);

  /* ---------- shortcuts ---------- */
  const onKey = e => {
    if (e.key === 'Escape') { if (armed) disarm(); if (scrolling) stopScroll(); if (picking) endPick(); }
    if (e.altKey && e.shiftKey) {
      const m = { KeyA: 'pen', KeyC: 'ellipse', KeyX: 'rect' }[e.code];
      if (m) { e.preventDefault(); e.stopPropagation(); arm(m); return; }
      if (e.code === 'KeyS') { e.preventDefault(); e.stopPropagation(); scrolling ? stopScroll() : startScroll(); return; }
      if (e.code === 'KeyB') { e.preventDefault(); e.stopPropagation(); pick(); return; }
      const c = { KeyP: 'pause', KeyQ: 'stop', KeyL: 'layout', KeyM: 'mic', KeyH: 'cam' }[e.code];
      if (c) { e.preventDefault(); send({ type: 'recctl', cmd: c }); return; }
    }
    keyLog(e);
  };
  addEventListener('keydown', onKey, true);

  /* ---------- 3-2-1 countdown on the page itself (one-click recording): Space starts now, Esc cancels ---------- */
  T.countdown = (n = 3) => new Promise(res => {
    mount();
    const o = add('div', 'count');
    o.innerHTML = `<div class="dial glass" role="timer" aria-live="polite" style="--n:${n}s"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="60"/><circle class="arc" cx="60" cy="60" r="60"/></svg><b></b></div>
      <div class="bar glass"><button data-go>Start now <kbd>Space</kbd></button><button data-no>Cancel <kbd>Esc</kbd></button></div>`;
    const b = o.querySelector('b'); let left = n, done = false;
    const end = ok => { if (done) return; done = true; clearInterval(iv); removeEventListener('keydown', key, true); o.remove(); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => res(ok), 30))); };
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
      else if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); e.stopPropagation(); end(true); }
    };
    addEventListener('keydown', key, true);
    o.querySelector('[data-go]').onclick = () => end(true); o.querySelector('[data-no]').onclick = () => end(false);
    const tick = () => { if (left <= 0) return end(true); b.textContent = left--; b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); };
    tick(); const iv = setInterval(tick, 1000);
  });

  /* ---------- config and teardown ---------- */
  function destroy() {
    stopScroll(); disarm(); endPick(); P.destroy(); removeEventListener('keydown', onKey, true); removeEventListener('resize', onResize);
    host.remove(); cv = null; strokes = []; T.log = false;
    if (cards) cards.style.visibility = '';
    try { chrome.runtime.onMessage.removeListener(onMsg); } catch { }
    if (window.__srTools === T) delete window.__srTools;
  }
  const onMsg = (m, sender, reply) => {
    if (m.type === 'tools-config') {
      const wasLog = T.log; Object.assign(T, m.cfg); hue(); if (!SPEED[T.speed]) stopScroll();
      P.enable(T.privacy);
      reply?.({protected: !!T.privacy});
      if (T.log && !wasLog) ev({ k: 'nav', url: location.href, title: document.title });
    } else if (m.type === 'tools-destroy') destroy();
  };
  T.destroy = destroy; T.privacyNow = v => { P.enable(v); P.scan(); };
  try { chrome.runtime.onMessage.addListener(onMsg); } catch { }
})();
