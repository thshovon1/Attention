// The area selector. chrome.scripting sends this one function into the page, so everything it needs is inside it. Everything it shows is in a closed
// shadow root: the loupe holds real pixels of the page, and the page's own scripts must not be able to read them.
// Click takes the outlined element. Drag selects; the selection snaps to nearby edges and centres unless Ctrl or ⌘ is held. For screenshots the
// selection can grow past the screen: scroll with the wheel, or drag to the top or bottom edge. Shift keeps a square and R locks a ratio.
// Arrow keys move one pixel (ten with Shift), Space sets a corner, Enter takes the area and Esc cancels.
// x is on screen; y is in the document, or in the scrolling panel's content when the drag started in one.
export function pickRegion(withVw, hue = 238) {
  return new Promise(res => {
    const A = `oklch(72% .16 ${hue})`, font = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif', DIM = [8, 9, 12, .46], still = matchMedia('(prefers-reduced-motion:reduce)').matches;
    const o = document.createElement('div'), root = o.attachShadow({ mode: 'closed' }); o.dataset.attn = '1';
    o.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;cursor:crosshair;user-select:none;overscroll-behavior:none;touch-action:none;forced-color-adjust:none';
    const mk = (css, parent = root, tag = 'div') => { const e = document.createElement(tag); e.style.cssText = 'all:initial;position:fixed;pointer-events:none;' + css; parent.append(e); return e; };
    const sel = mk(`left:0;top:0;width:0;height:0;box-shadow:0 0 0 1px rgba(255,255,255,.85),0 0 0 100vmax rgba(${DIM})`); // the dimmed page with the selection cut out
    const line = css => mk(css + 'background:#fff;mix-blend-mode:difference;opacity:.55;display:none'), gx = line('left:0;width:100%;height:1px;'), gy = line('top:0;height:100%;width:1px;');
    const guide = css => mk(css + `background:${A};box-shadow:0 0 0 .5px rgba(0,0,0,.5);display:none`), sx = guide('width:1.5px;'), sy = guide('height:1.5px;'); // what the selection snapped to
    const dark = `font:600 11px/1 ${font};font-variant-numeric:tabular-nums;color:#fff;background:rgba(17,18,23,.92);box-shadow:0 0 0 1px rgba(255,255,255,.12),0 4px 14px rgba(0,0,0,.3);`;
    const badge = mk(dark + 'padding:5px 7px;border-radius:6px;white-space:nowrap;display:none');
    const bar = mk(`left:50%;top:16px;translate:-50% 0;display:flex;align-items:center;gap:10px;width:max-content;max-width:calc(100vw - 24px);box-sizing:border-box;flex-wrap:wrap;justify-content:center;font:500 12.5px/1 ${font};color:rgba(255,255,255,.9);background:rgba(17,18,23,.88);backdrop-filter:blur(16px);padding:7px 8px 7px 14px;border-radius:14px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 8px 24px rgba(0,0,0,.3);transition:opacity .2s`);
    const hint = document.createElement('span'), locks = document.createElement('span'), say = document.createElement('span'), keyed = k => { const e = document.createElement('span'); e.style.cssText = `font:600 10.5px/1 ${font};color:#fff;background:rgba(255,255,255,.16);padding:3px 5px;border-radius:4px;margin:0 3px 0 8px`; e.textContent = k; return e; };
    hint.style.cssText = 'text-align:center;line-height:1.7'; locks.style.cssText = 'display:flex;gap:2px;pointer-events:auto;cursor:default'; say.setAttribute('role', 'status'); say.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
    const RATIOS = [['Free', 0], ['1:1', 1], ['4:3', 4 / 3], ['16:9', 16 / 9], ['9:16', 9 / 16]]; let ratio = 0;
    const lockBtns = RATIOS.map(([name], i) => { const b = document.createElement('button'); b.type = 'button'; b.tabIndex = -1; b.textContent = name; b.title = i ? `Keep ${name} (R)` : 'Any shape (R)'; b.onclick = () => lock(i); locks.append(b); return b; });
    // The loupe: 15 by 15 pixels of the page, eight times their size.
    const N = 15, Z = 8, D = N * Z, loupe = mk('display:none;width:' + D + 'px;'), glass = mk(`position:static;display:block;width:${D}px;height:${D}px;border-radius:14px;box-shadow:0 0 0 1px rgba(0,0,0,.65),0 0 0 3px rgba(255,255,255,.92),0 8px 24px rgba(0,0,0,.4)`, loupe, 'canvas'), read = mk(`position:static;display:block;margin-top:9px;text-align:center;white-space:nowrap;padding:5px 0;border-radius:6px;` + dark, loupe);
    glass.width = glass.height = D; bar.append(hint, locks); root.append(say); document.documentElement.append(o);
    if (!still) o.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
    const scrollable = el => { for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) { const s = getComputedStyle(el).overflowY; if (/(auto|scroll|overlay)/.test(s) && el.scrollHeight > el.clientHeight + 4) return el; } return null; };
    const under = (x, y) => { o.style.pointerEvents = 'none'; const el = document.elementFromPoint(x, y); o.style.pointerEvents = ''; return el; };
    // what a click would take: the element under the pointer, or the nearest ancestor big enough to aim at, short of the whole page
    const target = el => { for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) { const q = el.getBoundingClientRect();
      if (q.width >= innerWidth - 2 && q.height >= innerHeight - 2) return null; if (q.width >= 16 && q.height >= 16) return el; } return null; };
    // down: a drag is on (with the mouse, or with Space). fine: the selection stays open for the arrow keys. nx, ny: how far the arrows moved the corner away from the mouse.
    let sc = null, ax = 0, ay = 0, dx0 = 0, dy0 = 0, mx = -1, my = -1, nx = 0, ny = 0, down = false, moved = false, shift = false, free = false, fine = false, byKey = false, nudged = false, start = null, snap = null, r = null, raf = 0, auto = 0, ended = false;
    const off = () => sc ? sc.scrollTop : withVw ? 0 : scrollY, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), px = v => Math.round(v * devicePixelRatio) / devicePixelRatio;
    const view = () => { if (!sc) return { left: 0, top: 0, h: innerHeight }; const q = sc.getBoundingClientRect(); return { left: q.left + sc.clientLeft, top: q.top + sc.clientTop, h: sc.clientHeight }; };

    // Boxes on screen worth lining up with. Read again after anything scrolls.
    let boxes = null; const NEAR = 5;
    const lines = () => {
      if (boxes) return boxes; boxes = [{ x: 0, y: 0, w: innerWidth, h: innerHeight, all: true }]; let n = 0;
      for (const el of document.body?.getElementsByTagName('*') || []) { if (++n > 4000) break; const q = el.getBoundingClientRect(); if (q.width < 32 || q.height < 16 || q.right < 0 || q.bottom < 0 || q.left > innerWidth || q.top > innerHeight || q.width >= innerWidth && q.height >= innerHeight) continue; boxes.push({ x: q.left, y: q.top, w: q.width, h: q.height }); }
      return boxes;
    };
    // The nearest line for a coordinate p along one axis (`k`, size `s`), from boxes close to the pointer across it. `from` is the other side of the
    // selection: with it, the middle of the selection can also meet the middle of a box that holds it.
    const nearest = (p, across, k, s, from) => {
      const K = k === 'x' ? 'y' : 'x', S = s === 'w' ? 'h' : 'w'; let best = null, gap = NEAR + .01;
      const offer = (v, at, mid, b) => { const d = Math.abs(v - p); if (d < gap - (mid && best ? .5 : 0)) { gap = d; best = { v, at, mid, b }; } };
      for (const b of lines()) { if (!b.all && (across < b[K] - 120 || across > b[K] + b[S] + 120)) continue; const m = b[k] + b[s] / 2; if (!b.all) { offer(b[k], b[k], false, b); offer(b[k] + b[s], b[k] + b[s], false, b); } offer(m, m, true, b);
        if (from != null && (b.all || from >= b[k] && from <= b[k] + b[s] && across >= b[K] && across <= b[K] + b[S])) offer(2 * m - from, m, true, b); }
      return best;
    };
    const showGuides = (gX, gY) => {
      sx.style.display = gX ? 'block' : 'none'; sy.style.display = gY ? 'block' : 'none';
      if (gX) Object.assign(sx.style, { left: gX.at - .75 + 'px', top: Math.max(0, gX.b.y - 12) + 'px', height: Math.min(innerHeight, gX.b.h + 24) + 'px' }); if (gY) Object.assign(sy.style, { top: gY.at - .75 + 'px', left: Math.max(0, gY.b.x - 12) + 'px', width: Math.min(innerWidth, gY.b.w + 24) + 'px' });
    };

    // One picture of the page for the loupe. It is taken by the extension, through the plain dimming, and thrown away as soon as the page moves or changes
    // under the pointer: a loupe that shows something old is worse than none.
    let pic = null, asking = 0, askT = 0, last = -Infinity, quiet = false; const drop = () => { pic?.bmp.close(); pic = null; loupe.style.display = 'none'; ask(); };
    const ask = (ms = 260) => { clearTimeout(askT); if (!ended) askT = setTimeout(sample, Math.max(ms, last + 1500 - performance.now())); };
    async function sample() {
      if (ended || pic || quiet) return; if (down && moved && !byKey && nearEdge()) return ask(); const id = ++asking; last = performance.now();
      try {
        if (!await chrome.runtime.sendMessage({ type: 'sample', wait: true }) || id !== asking || ended) return; // everything stays in view until Chrome can take it
        quiet = true; paint(); await new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f))); if (id !== asking || ended) return;
        const at = [scrollX, scrollY, sc?.scrollTop], a = await chrome.runtime.sendMessage({ type: 'sample' }); quiet = false; kick(); if (!a || id !== asking || ended) return;
        const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(a), c => c.charCodeAt(0))], { type: 'image/png' })); if (id !== asking || ended || at[0] !== scrollX || at[1] !== scrollY || at[2] !== sc?.scrollTop) { bmp.close(); return ask(); }
        if (Math.abs(bmp.height * innerWidth / bmp.width - innerHeight) > 2 || (visualViewport?.scale || 1) !== 1) return bmp.close(); // not a picture of exactly this view
        const c = new OffscreenCanvas(N, N), g = c.getContext('2d', { willReadFrequently: true }); pic = { bmp, c, g, k: bmp.width / innerWidth };
      } catch { /* no loupe: some pages can't be sampled, and selecting works without it */ } finally { if (id === asking) quiet = false; kick(); }
    }
    const nearEdge = () => { const v = view(); return my > v.top + v.h - 24 || my < v.top + 24 && off() > 0; };
    const hex = (d, i) => '#' + [0, 1, 2].map(c => d[i + c].toString(16).padStart(2, '0')).join('').toUpperCase();
    function magnify(x, y) {
      if (!pic || x < 0 || fine || quiet || ended) { loupe.style.display = 'none'; return; }
      const X = clamp(Math.floor(x * pic.k), 0, pic.bmp.width - 1), Y = clamp(Math.floor(y * pic.k), 0, pic.bmp.height - 1), m = N >> 1, g = pic.g; g.clearRect(0, 0, N, N); g.drawImage(pic.bmp, X - m, Y - m, N, N, 0, 0, N, N);
      const im = g.getImageData(0, 0, N, N), d = im.data, a = DIM[3]; for (let i = 0; i < d.length; i += 4) if (d[i + 3]) for (let c = 0; c < 3; c++) d[i + c] = clamp(Math.round((d[i + c] - a * DIM[c]) / (1 - a)), 0, 255); g.putImageData(im, 0, 0);
      const q = glass.getContext('2d'); q.imageSmoothingEnabled = false; q.clearRect(0, 0, D, D); q.save(); q.beginPath(); q.roundRect(0, 0, D, D, 14); q.clip(); q.fillStyle = '#15161b'; q.fillRect(0, 0, D, D); q.drawImage(pic.c, 0, 0, D, D); q.restore(); q.lineWidth = 1; q.strokeStyle = '#fff'; q.strokeRect(m * Z - .5, m * Z - .5, Z + 1, Z + 1); q.strokeStyle = '#000'; q.strokeRect(m * Z - 1.5, m * Z - 1.5, Z + 3, Z + 3);
      read.textContent = `${Math.round(x)}, ${Math.round(y)}  ${hex(d, (m * N + m) * 4)}`; loupe.style.display = 'block'; const H = D + 34, G = 24; loupe.style.left = (x + G + D + 6 > innerWidth ? x - G - D : x + G) + 'px'; loupe.style.top = (y + G + H + 6 > innerHeight ? y - G - H : y + G) + 'px';
    }

    const lock = i => { ratio = i; words(); kick(); };
    function words() {
      hint.replaceChildren(...fine ? ['Adjust the area', keyed('↑↓←→'), 'move', keyed('Alt'), 'resize', keyed('↵'), 'take it', keyed('Esc'), 'cancel'] : down && byKey ? ['Stretch with', keyed('↑↓←→'), keyed('⇧'), 'ten pixels', keyed('↵'), 'take it', keyed('Esc'), 'cancel'] : nudged && !down ? ['Aim with', keyed('↑↓←→'), keyed('Space'), 'set a corner', keyed('↵'), 'take the element', keyed('Esc'), 'cancel'] : [withVw ? 'Drag to choose the area, or click an element' : 'Drag to select, or click an element', ...withVw ? [] : [keyed('Scroll'), 'to extend'], keyed('⇧'), 'square', keyed('Ctrl'), 'no snapping', keyed('Esc'), 'cancel']);
      lockBtns.forEach((b, i) => { b.setAttribute('aria-pressed', String(i === ratio)); b.style.cssText = `all:unset;cursor:pointer;font:600 11.5px/1 ${font};font-variant-numeric:tabular-nums;padding:6px 8px;border-radius:8px;color:${i === ratio ? '#111217' : 'rgba(255,255,255,.8)'};background:${i === ratio ? '#fff' : 'transparent'}`; });
    }
    // Width and height from the fixed corner, with the shape that is locked, and no wider than the page.
    const shaped = (dx, dy, x, y) => {
      const k = RATIOS[ratio][1] || (shift && !byKey ? 1 : 0); if (!k) return [dx, dy];
      let w = Math.max(Math.abs(dx), Math.abs(dy) * k); w = Math.min(w, dx < 0 ? x : innerWidth - x); if (withVw || dy < 0) w = Math.min(w, (dy < 0 ? y : innerHeight - y) * k); return [dx < 0 ? -w : w, (dy < 0 ? -w : w) / k];
    };
    const paint = () => {
      raf = 0; if (ended) return; const v = view(), f = off(); let q = null, X = mx, Y = my, gX = null, gY = null;
      if (quiet) { for (const e of [gx, gy, sx, sy, badge, loupe]) e.style.display = 'none'; Object.assign(sel.style, { left: '0', top: '0', width: '0', height: '0', outline: 'none', background: 'none', boxShadow: `0 0 0 100vmax rgba(${DIM})` }); bar.style.visibility = 'hidden'; return; }
      sel.style.boxShadow = `0 0 0 1px rgba(255,255,255,.85),0 0 0 100vmax rgba(${DIM})`;
      if (mx >= 0 && !fine) { X = clamp(mx + nx, 0, innerWidth); Y = clamp(my + ny, 0, innerHeight); if (!free && !nudged && !(down && !withVw && nearEdge())) { gX = nearest(X, Y, 'x', 'w', down && moved ? ax : null); gY = nearest(Y, X, 'y', 'h', down && moved ? ay - f + v.top : null); } }
      if (down && moved) {
        if (gX) X = px(gX.v); if (gY) Y = px(gY.v); let dx = X - ax, dy = Y - v.top + f - ay; const s = shaped(dx, dy, ax, ay - f + v.top); if (s[0] !== dx) gX = null; if (s[1] !== dy) gY = null; [dx, dy] = s;
        r = { x: Math.min(ax, ax + dx), y: Math.min(ay, ay + dy), w: Math.abs(dx), h: Math.abs(dy) }; X = ax + dx; Y = ay + dy - f + v.top;
      } else if (!down && !fine) {
        snap = mx < 0 ? null : target(under(X, Y)); if (snap) { const b = snap.getBoundingClientRect(); q = { x: b.left, y: b.top, w: b.width, h: b.height }; }
      }
      if (r && (down && moved || fine)) q = { x: r.x, y: r.y - f + v.top, w: r.w, h: r.h };
      const live = down || fine; start = !live && (gX || gY) ? [gX && px(gX.v), gY && px(gY.v)] : null;
      Object.assign(sel.style, q ? { left: q.x + 'px', top: q.y + 'px', width: q.w + 'px', height: q.h + 'px', outline: `1.5px solid ${A}`, outlineOffset: '1px', background: live ? 'none' : `oklch(72% .16 ${hue} / .12)` } : { left: '0', top: '0', width: '0', height: '0', outline: 'none', background: 'none' });
      showGuides(gX, gY); gx.style.display = gy.style.display = mx < 0 || fine ? 'none' : 'block'; gx.style.top = Y + 'px'; gy.style.left = X + 'px';
      bar.style.visibility = 'visible'; bar.style.opacity = down && !byKey ? '0' : '1'; locks.style.pointerEvents = down ? 'none' : 'auto'; magnify(X, Y); badge.style.display = q ? 'block' : 'none'; if (!q) return;
      const size = `${Math.round(q.w)} × ${Math.round(q.h)}`; badge.textContent = size + (live && ratio ? '  ·  ' + RATIOS[ratio][0] : '') + (down && q.h > v.h ? '  ·  scrolling' : ''); if (byKey || fine) say.textContent = size.replace('×', 'by');
      const bw = badge.offsetWidth, bh = badge.offsetHeight, bottom = Math.min(q.y + q.h, innerHeight); badge.style.left = clamp(q.x + q.w - bw, 8, innerWidth - bw - 8) + 'px'; badge.style.top = Math.max(8, bottom + 8 + bh <= innerHeight - 8 ? bottom + 8 : bottom - bh - 8) + 'px';
    };
    const kick = () => { if (!ended) raf ||= requestAnimationFrame(paint); };
    const move = dy => { if (sc) sc.scrollTop += dy; else window.scrollBy({ top: dy, behavior: 'instant' }); kick(); };
    const edge = () => { // auto-scroll while the pointer is held near the top or bottom edge
      if (!down || byKey) return;
      const v = view(), lo = v.top + 24, hi = v.top + v.h - 24, d = !moved ? 0 : my > hi ? my - hi : my < lo && off() > 0 ? my - lo : 0;
      if (d) move(Math.sign(d) * Math.min(48, 6 + Math.abs(d) * .8));
      auto = requestAnimationFrame(edge);
    };
    // The page moved, or something under the loupe changed.
    const scrolled = () => { boxes = null; drop(); kick(); }, seen = new MutationObserver(list => {
      if (list.every(m => o.contains(m.target))) return; boxes = null; if (!pic || mx < 0) return; const R = N / pic.k;
      for (const m of list.slice(0, 40)) { const el = m.target.nodeType === 1 ? m.target : m.target.parentElement, q = el?.getBoundingClientRect(); if (q && q.width && q.left < mx + R && q.right > mx - R && q.top < my + R && q.bottom > my - R) return drop(); }
    });
    seen.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'src', 'hidden'] }); addEventListener('scroll', scrolled, true); addEventListener('resize', scrolled);
    const done = v => {
      ended = true; down = false; asking++; clearTimeout(askT); cancelAnimationFrame(auto); cancelAnimationFrame(raf); seen.disconnect(); pic?.bmp.close(); pic = null;
      removeEventListener('scroll', scrolled, true); removeEventListener('resize', scrolled); removeEventListener('keydown', keys, true); removeEventListener('keyup', keys, true); o.remove();
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => res(v), 30))); // the overlay is off screen before the capture
    };
    const result = q => withVw ? (() => { const x = Math.max(0, q.x), y = Math.max(0, q.y);
      return { x, y, w: Math.min(innerWidth, q.x + q.w) - x, h: Math.min(innerHeight, q.y + q.h) - y, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight }; })()
      : { ...q, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, inner: !!sc, off: off(), view: view(), sx: scrollX };
    const least = withVw ? 24 : 4, take = () => { if (sc) window.__attnScroller = sc; done(result(r)); }, element = () => { const b = snap.getBoundingClientRect(); sc = null; done(result({ x: b.left, y: b.top + off(), w: b.width, h: b.height })); };
    function begin(x, y, keyboard) { if (quiet) { asking++; quiet = false; ask(); } cancelAnimationFrame(raf); paint(); /* what is outlined and what the corner snaps to, right now */ sc = withVw ? null : scrollable(under(x, y)); const s = start || []; dx0 = x; dy0 = y; ax = s[0] ?? x; ay = (s[1] ?? y) - view().top + off(); down = true; byKey = keyboard; moved = keyboard; fine = false; nudged = keyboard; r = null; nx = ny = 0; words(); kick(); if (!withVw && !keyboard) edge(); }
    const keys = e => {
      const up = e.type === 'keyup', k = e.key;
      if (k === 'Shift') { shift = !up; return kick(); } if (k === 'Control' || k === 'Meta') { free = !up; return kick(); } if (up || e.ctrlKey || e.metaKey) return;
      const go = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k]; if (!go && !['Escape', 'Enter', ' ', 'r', 'R'].includes(k)) return; e.preventDefault(); e.stopImmediatePropagation();
      if (k === 'Escape') return done(null); if (k === 'r' || k === 'R') return lock((ratio + (e.shiftKey ? RATIOS.length - 1 : 1)) % RATIOS.length);
      if (k === 'Enter') { if (fine || down && byKey) return r && r.w >= least && r.h >= least ? take() : undefined; return !down && snap ? element() : undefined; }
      if (k === ' ') { if (fine || down) return; if (mx < 0) { mx = innerWidth / 2; my = innerHeight / 2; } return begin(clamp(mx, 0, innerWidth), clamp(my, 0, innerHeight), true); }
      const n = e.shiftKey ? 10 : 1, dx = go[0] * n, dy = go[1] * n;
      if (fine) {
        if (e.altKey) { const q = RATIOS[ratio][1]; r.w = clamp(r.w + (q && dy ? dy * q : dx), 1, innerWidth - r.x); r.h = q ? r.w / q : Math.max(1, r.h + dy); } else { r.x = clamp(r.x + dx, 0, Math.max(0, innerWidth - r.w)); r.y = Math.max(0, r.y + dy); if (withVw) r.y = Math.min(r.y, innerHeight - r.h); }
        const v = view(), top = r.y - off(); if (!withVw && (top < 0 || top + r.h > v.h) && r.h < v.h) move(top < 0 ? top : top + r.h - v.h); return kick();
      }
      if (!nudged) { nudged = true; words(); } if (down && !byKey) { moved = true; nx += dx; ny += dy; return kick(); } // the corner leaves the mouse by this much
      if (mx < 0) { mx = innerWidth / 2; my = innerHeight / 2; } mx = clamp(mx + dx, 0, innerWidth); const y = my + dy, v = view(), past = y > v.top + v.h - 1 ? y - v.top - v.h + 1 : y < v.top ? y - v.top : 0; if (past && !withVw) move(past); my = clamp(y, 0, innerHeight - 1); kick();
    };
    addEventListener('keydown', keys, true); addEventListener('keyup', keys, true);
    const onBar = e => e.composedPath().includes(o) && locks.contains(root.elementFromPoint(e.clientX, e.clientY));
    o.onmousedown = e => { if (e.button !== 0 || !down && onBar(e)) return; e.preventDefault(); if (down && byKey) return; mx = e.clientX; my = e.clientY; begin(mx, my, false); };
    o.onmousemove = e => {
      if (down && byKey || fine) return; mx = e.clientX; my = e.clientY; shift = e.shiftKey; free = e.ctrlKey || e.metaKey; if (!down) { if (nudged) { nudged = false; words(); } if (onBar(e)) mx = -1; }
      if (down && !moved && Math.hypot(mx - dx0, my - dy0) > 4) moved = true;
      kick();
    };
    if (!withVw) o.addEventListener('wheel', e => {
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1);
      if (down) { moved = true; return move(dy); } if (fine) return move(dy);
      const el = scrollable(under(e.clientX, e.clientY)); if (el) el.scrollTop += dy; else window.scrollBy({ top: dy, behavior: 'instant' });
      kick();
    }, { passive: false });
    o.onmouseup = () => {
      if (!down || byKey) return; if (raf || quiet) { cancelAnimationFrame(raf); quiet = false; paint(); } // the last move counts
      down = false; cancelAnimationFrame(auto);
      if (moved && r && r.w > least && r.h > least) { if (!nudged) return take(); fine = true; words(); return kick(); } // moved with the arrow keys: stay for more
      if (!moved && snap) return element();
      r = null; nudged = false; nx = ny = 0; kick(); // too small to mean anything: keep selecting
    };
    words(); ask(still ? 40 : 160);
  });
}
