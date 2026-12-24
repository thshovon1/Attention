// Serialized by chrome.scripting and run in the same isolated world as the
// capture card. No page script, network request or additional permission.
// A compact vector edit history keeps large images out of the undo stack.
export async function quickEdit(id) {
  const S = window.__attnStack, card = S?.cards.find(c => c.id === id);
  if (!card || !S.host.isConnected || S.editing) return false;
  const img = await createImageBitmap(card.blob);
  if (!S.host.isConnected || !S.cards.includes(card) || S.editing) { img.close(); return false; }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag); n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const paths = {
    arrow: 'M4 20 20 4M6 4h14v14',
    draw: 'M3 18c2-7 12-19 15-15s-7 12-10 14c-6 5 4 5 6 0s6-5 7-1',
    blur: 'M12 2c-2 4-8 9-8 13a8 8 0 0 0 16 0c0-4-6-9-8-13ZM8 15a4 4 0 0 0 4 4',
    highlight: 'm13 17-6-6L17 1l6 6-10 10ZM7 11l-4 5 5 4 5-4M2 22h17',
    crop: 'M6 2v16h16M2 6h16v16',
    undo: 'M3 11h11a6 6 0 0 1 0 12h-2M9 5l-6 6 6 6',
    redo: 'M21 11H10a6 6 0 0 0 0 12h2M15 5l6 6-6 6',
    copy: 'M9 9h12v12H9zM15 5V3H3v12h2',
    studio: 'M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4',
    save: 'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',
    close: 'M6 6l12 12M18 6 6 18'
  };
  const button = (label, icon, act, show = true, hot = '') => {
    const b = el('button', 'qb'); b.type = 'button';
    b.setAttribute('aria-label', label); b.title = label + (hot ? ' (' + hot + ')' : '');
    if (icon) {
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      path.setAttribute('d', paths[icon]); svg.append(path); b.append(svg);
    }
    if (show) b.append(el('span', '', label));
    b.onclick = act;
    return b;
  };
  const d = el('dialog', 'quick'), theme = new CSSStyleSheet();
  theme.replaceSync(`
    .quick{position:fixed;inset:0;margin:auto;padding:0;max-width:none;max-height:none;width:min(940px,calc(100vw - 32px));height:min(740px,calc(100dvh - 40px));border:1px solid var(--edge);border-radius:19px;box-shadow:0 0 0 1px var(--line),0 24px 90px -12px #0007;overflow:hidden;background:var(--menu);color:var(--text);user-select:none;font:inherit}
    .quick[open]{display:flex;flex-direction:column}
    .quick::backdrop{background:#0b101b88;backdrop-filter:blur(3px)}
    .qhead,.qfoot,.qtools,.qcol{display:flex;align-items:center}
    .qhead,.qfoot{padding:13px 16px;gap:10px}
    .qhead b{font-size:14px;font-weight:620;letter-spacing:-.015em}
    .qmuted{color:var(--mute);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .qtools{padding:0 15px 12px;gap:4px;flex-wrap:wrap}
    .qcol{gap:5px;padding:0 8px;min-height:32px}
    .qgrow{flex:1;min-width:0}
    .qsep{height:19px;width:1px;background:var(--line);margin:0 4px}
    .qb{all:unset;box-sizing:border-box;height:32px;display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0 10px;min-width:32px;font-family:inherit;font-weight:500;font-size:12.5px;line-height:1;white-space:nowrap;border-radius:8px;color:var(--text);cursor:pointer}
    .qb:has(svg:only-child){padding:0 7px}
    .qb svg{width:16px;height:16px;stroke-width:1.8}
    .qb:hover{background:var(--fill)}
    .qb:active{background:var(--fill-hi)}
    .qb:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
    .qb[aria-pressed=true]{color:var(--acc-text);background:oklch(from var(--acc) l c h / .13)}
    .qb:disabled{opacity:.35;cursor:default}
    .qcol .qb{min-width:22px;height:22px;width:22px;border-radius:50%;border:3px solid var(--menu);box-shadow:0 0 0 1px var(--line);padding:0}
    .qcol .qb[aria-pressed=true]{box-shadow:0 0 0 2px var(--text)}
    .qfoot .qb{background:var(--fill);padding:0 13px}
    .qfoot .qb:hover{background:var(--fill-hi)}
    .qfoot .qprimary{color:var(--on-ink);background:var(--ink);font-weight:600}
    .qfoot .qprimary:hover{background:var(--ink);opacity:.86}
    .qarea{display:flex;align-items:flex-start;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;border-block:1px solid var(--line);background:radial-gradient(var(--line) .9px,transparent 1px) center / 14px 14px,var(--fill)}
    .qarea .qplane{position:relative;flex:none;margin:auto}
    .qarea .qcanvas{position:sticky;display:block;top:0;width:auto;height:auto;cursor:crosshair;touch-action:none;box-shadow:0 0 0 1px var(--line),0 6px 16px -6px #0003;background:transparent;border-radius:1px}
    @media(max-width:820px){.qtools .qb span{display:none}.qtools .qb{padding:0 7px}.qfoot{gap:6px}}
    @media(max-width:510px),(max-height:420px){.quick{width:100vw;height:100dvh;border-radius:0}.qhead,.qfoot{padding:7px 9px}.qtools{padding:0 6px 6px;gap:1px}.qsep{display:none}.qcol{margin:0}.qfoot .qb{padding:0 8px}}
    @media(prefers-reduced-motion:no-preference){.quick[open]{transition:opacity .14s,scale .18s cubic-bezier(.16,1,.3,1)}@starting-style{.quick[open]{opacity:0;scale:.978}}}
  `);
  d.setAttribute('aria-label', 'Quick Edit');
  const root = S.stack.getRootNode();
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, theme];
  const head = el('div', 'qhead'), tools = el('div', 'qtools'), colours = el('div', 'qcol'), dims = el('span', 'qmuted qgrow');
  const area = el('div', 'qarea'), plane = el('div', 'qplane'), cv = el('canvas', 'qcanvas');
  const foot = el('div', 'qfoot'), msg = el('div', 'qmuted qgrow', 'Your original stays in the Library.');
  msg.setAttribute('role', 'status'); cv.setAttribute('aria-label', 'Drag on the screenshot to edit');
  head.append(el('b', '', 'Quick Edit'), dims, button('Close', 'close', () => d.close(), false, 'Esc'));
  plane.append(cv); area.append(plane);
  d.append(head, tools, area, foot);
  const original = { x: 0, y: 0, w: img.width, h: img.height };
  let box = original, current = 'arrow', colour = '#f44352', drag = null, raf = 0, scale = 1, busy = false;
  const history = [], redo = [], choices = {}, swatches = {};
  const toolbar = [['arrow', 'Arrow', 'A'], ['draw', 'Draw', 'D'], ['blur', 'Blur', 'B'], ['highlight', 'Highlight', 'H'], ['crop', 'Crop', 'C']];
  const refresh = () => {
    undoBtn.disabled = !history.length; redoBtn.disabled = !redo.length;
    for (const [name, b] of Object.entries(choices)) b.setAttribute('aria-pressed', String(name === current));
    for (const [hex, b] of Object.entries(swatches)) {
      b.disabled = ['blur', 'crop'].includes(current);
      b.setAttribute('aria-pressed', String(!b.disabled && hex === colour));
    }
    dims.textContent = box.w + ' × ' + box.h + ' px';
  };
  const choose = k => {
    if (drag || busy) return;
    current = k;
    if (k === 'highlight') colour = '#ffcd24';
    else if (k === 'arrow' || k === 'draw') colour = '#f44352';
    refresh();
  };
  for (const [key, text, hot] of toolbar) tools.append(choices[key] = button(text, key, () => choose(key), true, hot));
  for (const [hex, name] of [['#f44352', 'Red'], ['#ffcd24', 'Yellow'], ['#16b68b', 'Green'], ['#3188ff', 'Blue'], ['#15171c', 'Ink']]) {
    const b = button(name, null, () => { colour = hex; refresh(); }, false);
    b.style.backgroundColor = hex; swatches[hex] = b; colours.append(b);
  }
  const undoBtn = button('Undo', 'undo', () => step(false), false, 'Ctrl/⌘ Z'), redoBtn = button('Redo', 'redo', () => step(true), false, 'Ctrl/⌘ Shift Z');
  tools.append(el('i', 'qsep'), colours, el('i', 'qgrow'), undoBtn, redoBtn);
  const copy = button('Copy image', 'copy', () => finish(true)), save = button('Download', 'save', () => finish(false));
  const studio = button('Continue in Studio', 'studio', () => proceed()); copy.classList.add('qprimary'); foot.append(msg, studio, save, copy);

  const bounds = a => ({ x: Math.min(a.x, a.u), y: Math.min(a.y, a.v), w: Math.abs(a.x - a.u), h: Math.abs(a.y - a.v) });
  function paint(ctx, t, x, y, preview) {
    ctx.resetTransform(); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(t, 0, 0, t, -x * t, -y * t);
    ctx.drawImage(img, 0, 0);
    for (const a of drag && preview ? [...history, drag] : history) {
      const b = bounds(a);
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = a.colour;
      ctx.lineWidth = a.size; ctx.lineCap = ctx.lineJoin = 'round';
      if (a.k === 'arrow') {
        const angle = Math.atan2(a.v - a.y, a.u - a.x), len = Math.min(a.size * 4.5, Math.hypot(b.w, b.h) * .65);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.u - len * Math.cos(angle) * .66, a.v - len * Math.sin(angle) * .66); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(a.u, a.v);
        for (const z of [angle + .43, angle - .43]) ctx.lineTo(a.u - Math.cos(z) * len, a.v - Math.sin(z) * len);
        ctx.closePath(); ctx.fill();
      } else if (a.k === 'draw') {
        ctx.beginPath(); ctx.moveTo(a.x, a.y);
        for (const [u, v] of a.pts) ctx.lineTo(u, v);
        if (!a.pts.length) ctx.lineTo(a.x + .1, a.y);
        ctx.stroke();
      } else if (a.k === 'highlight') {
        ctx.globalAlpha = .4; ctx.fillRect(b.x, b.y, b.w, b.h);
      } else if (a.k === 'blur' && b.w && b.h) {
        ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
        const pad = a.size * 9, sx = b.x - pad, sy = b.y - pad, w = b.w + 2 * pad, h = b.h + 2 * pad;
        ctx.clearRect(b.x, b.y, b.w, b.h);
        ctx.filter = 'blur(' + Math.max(.5, a.size * 3 * t) + 'px)';
        ctx.drawImage(img, sx, sy, w, h, sx, sy, w, h);
      } else if (a === drag && a.k === 'crop' && preview) {
        ctx.fillStyle = '#0008'; ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.rect(b.x, b.y, b.w, b.h); ctx.fill('evenodd');
        ctx.lineWidth = 2 / scale; ctx.strokeStyle = '#fff'; ctx.strokeRect(b.x, b.y, b.w, b.h);
        dims.textContent = b.w + ' × ' + b.h + ' px';
      }
      ctx.restore();
    }
  }
  const redraw = () => {
    raf = 0;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(box.w * scale)), h = Math.max(1, Math.min(area.clientHeight, Math.round(box.h * scale)));
    if (cv.width !== Math.round(w * ratio)) cv.width = Math.round(w * ratio);
    if (cv.height !== Math.round(h * ratio)) cv.height = Math.round(h * ratio);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    paint(cv.getContext('2d'), scale * ratio, box.x, box.y + area.scrollTop / scale, true);
  };
  const queue = () => { raf ||= requestAnimationFrame(redraw); };
  const layout = () => {
    const w = Math.max(1, area.clientWidth - 30), h = Math.max(1, area.clientHeight - 30);
    scale = Math.min(2, w / box.w, h / box.h);
    if (box.w * scale < w * .42 && box.h > box.w * 2) scale = Math.min(2, w / box.w);
    plane.style.width = Math.max(1, Math.round(box.w * scale)) + 'px';
    plane.style.height = Math.max(1, Math.round(box.h * scale)) + 'px';
    queue();
  };
  const changed = () => {
    const before = box; box = history.findLast(a => a.k === 'crop')?.rect || original;
    if (box !== before) { area.scrollTop = 0; layout(); }
    refresh(); queue();
  };
  function step(forward) {
    if (busy || drag) return;
    const from = forward ? redo : history, to = forward ? history : redo;
    if (from.length) { to.push(from.pop()); changed(); }
  }
  const position = e => {
    const r = plane.getBoundingClientRect();
    return [box.x + Math.max(0, Math.min(box.w, Math.round((e.clientX - r.left) / scale))),
      box.y + Math.max(0, Math.min(box.h, Math.round((e.clientY - r.top) / scale)))];
  };
  cv.onpointerdown = e => {
    if (e.button !== 0 || drag || busy) return;
    const [x, y] = position(e);
    cv.setPointerCapture(e.pointerId);
    drag = { k: current, x, y, u: x, v: y, pts: [], size: Math.max(1, 4 / scale), colour, pointer: e.pointerId };
    queue();
  };
  const move = e => {
    if (drag?.pointer !== e.pointerId) return;
    [drag.u, drag.v] = position(e);
    if (drag.k === 'draw') drag.pts.push([drag.u, drag.v]);
    queue();
  };
  cv.onpointermove = move;
  cv.onpointerup = e => {
    if (drag?.pointer !== e.pointerId) return;
    move(e);
    const a = drag, b = bounds(a); drag = null;
    if (a.k === 'draw' || (a.k === 'arrow' ? Math.hypot(b.w, b.h) >= 2 : b.w >= 2 && b.h >= 2)) {
      if (a.k === 'crop') a.rect = b;
      history.push(a); redo.length = 0;
    }
    changed();
  };
  cv.onpointercancel = cv.onlostpointercapture = () => { if (drag) { drag = null; changed(); } };
  area.onscroll = queue;
  d.onkeydown = e => {
    e.stopPropagation();
    const key = e.key.toLowerCase();
    if (key === 'escape' && drag) { e.preventDefault(); drag = null; changed(); return; }
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z') { e.preventDefault(); step(e.shiftKey); }
      else if (key === 'c') { e.preventDefault(); finish(true); }
      return;
    }
    const tool = toolbar.find(t => t[2].toLowerCase() === key);
    if (tool) { e.preventDefault(); choose(tool[0]); }
  };

  async function output() {
    if (!history.length) return card.blob;
    if (box.w > 32767 || box.h > 32767 || box.w * box.h > 100e6) throw new Error('Large image');
    const c = new OffscreenCanvas(box.w, box.h);
    try { paint(c.getContext('2d'), 1, box.x, box.y, false); return await c.convertToBlob({ type: 'image/png' }); }
    finally { c.width = c.height = 1; }
  }
  async function finish(toClipboard) {
    if (busy || drag) return;
    busy = true; copy.disabled = save.disabled = true;
    msg.textContent = toClipboard ? 'Copying…' : 'Preparing PNG…';
    try {
      if (toClipboard) {
        const data = output(); data.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': data })]);
        card.copied();
      } else {
        const blob = await output(), link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = card.file.replace(/\.png$/i, '-edited.png'); link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
      if (d.open) {
        card.say('ok', 'check', toClipboard ? 'Edit copied' : 'Edit downloaded');
        d.close();
      }
    } catch (e) {
      msg.textContent = e.message === 'Large image' ? 'Crop first or export this size in Studio.' : toClipboard ? 'Copy failed. Try Download.' : 'Couldn’t save. Try a smaller crop.';
    } finally { busy = false; copy.disabled = save.disabled = false; }
  }
  // Hands the marks over as marks, not as pixels. Until Studio has them, this window stays open with everything in it.
  async function proceed() {
    if (busy || drag) return;
    busy = true; copy.disabled = save.disabled = studio.disabled = true; msg.textContent = 'Opening Studio…';
    try {
      const items = history.map(({ k, x, y, u, v, pts, size, colour }) => ({ k, x, y, u, v, pts, size, colour }));
      if (!await chrome.runtime.sendMessage({ type: 'card', act: 'studio', id, edit: items.length ? { w: img.width, h: img.height, look: card.look, items } : null })) throw new Error('refused');
      if (d.open) d.close();
    } catch { msg.textContent = 'Studio didn’t open. Your marks are still here, so try again.'; }
    finally { busy = false; copy.disabled = save.disabled = studio.disabled = false; }
  }
  const resize = new ResizeObserver(layout);
  d.onclose = () => {
    resize.disconnect(); cancelAnimationFrame(raf); img.close();
    d.remove(); root.adoptedStyleSheets = root.adoptedStyleSheets.filter(s => s !== theme);
    S.editing = null; card.touch();
    if (!S.stack.matches(':hover') && !S.stack.matches(':focus-within')) S.cards.forEach(c => c.resume());
  };
  S.cards.forEach(c => c.line.pause());
  S.editing = d;
  try {
    S.stack.append(d); d.showModal(); refresh(); layout(); resize.observe(area); choices.arrow.focus();
  } catch {
    if (d.open) d.close(); else d.onclose();
    return false;
  }
  return true;
}
