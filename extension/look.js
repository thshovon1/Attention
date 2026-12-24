import { tiledPng } from './capture-png.js';
import { paint, redacted, complete, openImage } from './tile-image.js';
import { WALL } from './wallpapers.js';
import { artBackdrop, artDepth, artEdge, artDetails, artTechnical, projection, drawTilted, unit } from './look-art.js';
/* Attention screenshot renderer, shared by Studio and the background page (quick copy uses your saved look). */
export const LOOK = (() => {
  const DEF = () => ({
    // Plain by default: the screenshot exactly as captured. The colors below only matter once you pick a backdrop in Studio.
    pad: [0, 0, 0, 0], link: true, ratio: 'auto', size: 100, radius: 0, bdRadius: 0, shadow: 0, shadowKind: 'none', shadowColor: '#000000',
    border: 0, borderColor: '#ffffff', mockup: 'none', mockTitle: '', crop: null,
    bg: { type: 'none', c1: '#118AB2', c2: '#06D6A0', angle: 135, color: '#073B4C', blur: 40, wall: 'glacier' },
    brand: { text: '', pos: 'br', opacity: 70, size: 100 }
  });
  const merge = (d, x) => ({ ...d, ...(x || {}), bg: { ...d.bg, ...((x || {}).bg || {}) }, brand: { ...d.brand, ...((x || {}).brand || {}) } });
  // One-press looks. "Plain" is the screenshot exactly as captured.
  const PRESETS = {
    plain: { name: 'Plain', s: { pad: [0, 0, 0, 0], radius: 0, shadow: 0, shadowKind: 'none', mockup: 'none', border: 0, ratio: 'auto', size: 100, bdRadius: 0, bg: { type: 'none' } } },
    clean: { name: 'Clean', s: { pad: [48, 48, 48, 48], radius: 10, shadow: 30, shadowKind: 'soft', mockup: 'none', bg: { type: 'solid', color: '#f4f1ea' } } },
    gradient: { name: 'Gradient', s: { pad: [64, 64, 64, 64], radius: 14, shadow: 40, shadowKind: 'soft', mockup: 'browser-light', bg: { type: 'gradient', c1: '#3a6fd8', c2: '#6fd1e0', angle: 135 } } },
    dark: { name: 'Dark window', s: { pad: [56, 56, 56, 56], radius: 12, shadow: 50, shadowKind: 'medium', mockup: 'window-dark', bg: { type: 'solid', color: '#15171c' } } },
    wall: { name: 'Wallpaper', s: { pad: [72, 72, 72, 72], radius: 12, shadow: 50, shadowKind: 'soft', mockup: 'none', bg: { type: 'wall', wall: 'glacier' } } },
    phone: { name: 'Phone', s: { pad: [70, 70, 70, 70], radius: 14, shadow: 50, shadowKind: 'soft', mockup: 'phone', bg: { type: 'wall', wall: 'sand' } } },
  };
  const preset = id => merge(DEF(), PRESETS[id] ? PRESETS[id].s : PRESETS.plain.s);
  // Settings saved by older versions have no shadow style: they keep the soft shadow they always had.
  const norm = (s, base) => merge(base || preset('plain'), s && s.shadowKind === undefined && s.shadow !== undefined ? { ...s, shadowKind: 'soft' } : s);
  const isPlain = (st, anns) => !(anns && anns.length) && !st.art && !st.radius && !st.bdRadius && !st.shadow && st.bg.type === 'none' && !st.pad.some(Boolean) && st.mockup === 'none' && !st.border && !st.crop && !st.brand.text && st.ratio === 'auto' && (st.size === 100 || !st.size);
  const FONTS = { inter: 'Inter,system-ui,-apple-system,"Segoe UI",sans-serif', sans: 'system-ui,-apple-system,"Segoe UI",sans-serif', serif: 'Georgia,"Times New Roman",serif', mono: '"Cascadia Code",Consolas,"SF Mono",Menlo,monospace',
    hand: '"Segoe Print","Bradley Hand","Comic Sans MS",cursive', round: '"Arial Rounded MT Bold","Nunito","Segoe UI",system-ui,sans-serif',
    emoji: '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif' };
  const SHADOWS = { none: [0, 0, 0], soft: [1, .25, .5], medium: [.6, .3, .6], hard: [.15, .35, .75], glow: [1.2, 0, .85] }; // blur, offset, alpha
  const hexA = (hex, a) => { const n = parseInt((hex || '#000000').slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
  const mk = (w, h) => typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h);
  function rr(c, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); c.beginPath(); c.roundRect(x, y, w, h, r); }
  function cover(c, im, W, H, zoom = 1) { const s = Math.max(W / im.width, H / im.height) * zoom, w = im.width * s, h = im.height * s; paint(c, im, (W - w) / 2, (H - h) / 2, w, h); }
  function backdrop(c, st, W, H, img, bgi, dpr) {
    const b = st.bg;
    if (b.type === 'art' && st.art) artBackdrop(c, st.art, W, H);
    else if (b.type === 'solid') { c.fillStyle = b.color; c.fillRect(0, 0, W, H); }
    else if (b.type === 'gradient') {
      const a = b.angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), r = (Math.abs(W * dx) + Math.abs(H * dy)) / 2;
      const g = c.createLinearGradient(W / 2 - dx * r, H / 2 - dy * r, W / 2 + dx * r, H / 2 + dy * r); g.addColorStop(0, b.c1); g.addColorStop(1, b.c2); c.fillStyle = g; c.fillRect(0, 0, W, H);
    } else if (b.type === 'blur') { c.filter = `blur(${b.blur * dpr}px) brightness(.85)`; cover(c, img, W, H, 1.3); c.filter = 'none'; }
    else if (b.type === 'image') { if (bgi) cover(c, bgi, W, H); else { c.fillStyle = '#16181d'; c.fillRect(0, 0, W, H); } }
    else if (b.type === 'wall' && typeof WALL !== 'undefined') { const s = Math.min(1, 2400 / Math.max(W, H)); c.drawImage(WALL.render(b.wall, W * s, H * s), 0, 0, W, H); }
  }
  // The finished picture's size in picture pixels, without drawing it (o.full: ignore the crop, as the Crop panel shows it).
  function size(f, img, o = {}) {
    const st = f.settings, dpr = f.dpr || 1, cr = o.full ? { w: img.width, h: img.height } : (st.crop || { w: img.width, h: img.height });
    const k = st.size / 100, mk2 = st.mockup, bar = /^(browser|window)/.test(mk2), dev = mk2 === 'phone' || mk2 === 'tablet';
    const iw = cr.w * k, ih = cr.h * k, bez = dev ? Math.round(Math.min(iw, ih) * (mk2 === 'phone' ? .035 : .045) + 8 * dpr * k) : 0;
    let W = iw + 2 * bez + st.pad[1] + st.pad[3], H = ih + (bar ? Math.round(36 * dpr * k) : 0) + 2 * bez + st.pad[0] + st.pad[2];
    const R = { auto: 0, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '4:5': 4 / 5, '3:2': 3 / 2 }[st.ratio];
    if (R) { if (W / H < R) W = H * R; else H = W / R; }
    return { W: Math.round(W), H: Math.round(H) };
  }
  // Draws frame f (its settings and visible annotations) onto canvas cv. o.full ignores the crop (used while cropping), o.flat lays the
  // image on white (JPEG), o.scale exports bigger than the picture (2 for a 2× export).
  function render(f, cv, img, bgi, o = {}) {
    const st = f.settings, dpr = f.dpr || 1; img = redacted(img, f.privacy?.regions);
    const full = { x: 0, y: 0, w: img.width, h: img.height }, cr = o.full ? full : (st.crop || full);
    const k = st.size / 100, mk2 = st.mockup, bar = /^(browser|window)/.test(mk2), dev = mk2 === 'phone' || mk2 === 'tablet';
    const barH = bar ? Math.round(36 * dpr * k) : 0, iw = cr.w * k, ih = cr.h * k;
    const bez = dev ? Math.round(Math.min(iw, ih) * (mk2 === 'phone' ? .035 : .045) + 8 * dpr * k) : 0;
    const cw = iw + 2 * bez, ch = ih + barH + 2 * bez, [pt, pr, pb, pl] = st.pad;
    let W = cw + pl + pr, H = ch + pt + pb;
    const R = { auto: 0, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '4:5': 4 / 5, '3:2': 3 / 2 }[st.ratio];
    if (R) { if (W / H < R) W = H * R; else H = W / R; }
    W = Math.round(W); H = Math.round(H);
    const x = Math.round(pl + (W - pl - pr - cw) / 2), y = Math.round(pt + (H - pt - pb - ch) / 2);
    // o.fit {w, h}: the device pixels the preview is shown at. Rendering more than that is invisible work (a tall page can be 16000 px
    // drawn into a 900 px stage), so previews stop there; exports pass no fit and render at full size.
    // o.view {w, h, s, ox, oy}: a viewport. The canvas is w×h device pixels and shows the picture at s device pixels per picture pixel,
    // its top-left corner at (ox, oy). Only what is visible gets drawn, so zooming into a 30,000 px page costs the same as fitting it.
    const v = o.view, fit = o.fit ? Math.min(o.fit.w / W, o.fit.h / H) : Infinity;
    const fs = v ? v.s : Math.min(o.scale || 1, 16000 / Math.max(W, H), Math.sqrt(2.6e8 / (W * H)), fit), ox = v ? v.ox : 0, oy = v ? v.oy : 0;
    const cwPx = v ? Math.max(1, Math.round(v.w)) : Math.max(1, Math.round(W * fs)), chPx = v ? Math.max(1, Math.round(v.h)) : Math.max(1, Math.round(H * fs));
    if (cv.width !== cwPx) cv.width = cwPx; if (cv.height !== chPx) cv.height = chPx;
    const ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cwPx, chPx);
    ctx.setTransform(fs, 0, 0, fs, ox, oy); ctx.imageSmoothingQuality = fs < .5 ? 'high' : 'low'; // big reductions alias text without it
    if (o.flat) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); }
    ctx.save(); rr(ctx, 0, 0, W, H, st.bdRadius * dpr); ctx.clip(); backdrop(ctx, st, W, H, img, bgi, dpr); ctx.restore();
    // card (window bar, device body or bare picture) with its shadow
    const inR = dev ? Math.max(st.radius * dpr * k, Math.min(iw, ih) * (mk2 === 'phone' ? .07 : .03)) : st.radius * dpr * k, outR = inR + bez;
    const art = st.art && !o.full ? st.art : null, card = { x, y, w: cw, h: ch, r: outR }, tilt = art && !o.flatten ? projection(art.tilt, x + cw / 2, y + ch / 2, W, H) : null, L0 = { W, H, x, y, k, barH, bez, cr, u: dpr * k, fs, ox, oy, ix: x + bez, iy: y + bez + barH, iw, ih, p: tilt };
    if (art) artDepth(ctx, art, card, L0, tilt);
    const dark = mk2.endsWith('dark'), barCol = dark ? '#26282d' : '#ececef', sh = SHADOWS[st.shadowKind || 'soft'] || SHADOWS.soft;
    const ix = L0.ix, iy = L0.iy, body = ctx => {
    ctx.save();
    if (st.shadow > 0 && sh[2] > 0) { ctx.shadowColor = hexA(st.shadowKind === 'glow' ? st.shadowColor : st.shadowColor || '#000', sh[2]); ctx.shadowBlur = st.shadow * dpr * k * sh[0] * fs; ctx.shadowOffsetY = st.shadow * dpr * k * sh[1] * fs; }
    // Keep transparent element captures and responsive composites transparent.
    if (dev || bar || (st.shadow > 0 && sh[2] > 0)) {
      ctx.fillStyle = dev ? '#0d0e10' : bar ? barCol : '#000'; rr(ctx, x, y, cw, ch, outR); ctx.fill();
    }
    ctx.restore();
    if (dev) { ctx.save(); ctx.strokeStyle = '#3a3d44'; ctx.lineWidth = Math.max(1, 2 * dpr * k); rr(ctx, x + 1, y + 1, cw - 2, ch - 2, outR); ctx.stroke(); ctx.restore(); }
    ctx.save(); if (dev) rr(ctx, ix, iy, iw, ih, inR); else rr(ctx, x, y, cw, ch, outR); ctx.clip();
    if (bar) drawBar(ctx, f, st, x, y, cw, barH, barCol, dark);
    paint(ctx, img, cr.x, cr.y, cr.w, cr.h, ix, iy, iw, ih);
    ctx.restore();
    if (dev) { // camera: a pill on phones, a dot on tablets
      ctx.save(); ctx.fillStyle = '#000';
      if (mk2 === 'phone') rr(ctx, x + cw / 2 - iw * .14, iy + Math.max(6, ih * .012), iw * .28, Math.max(10, Math.min(iw, ih) * .065), 999);
      else { ctx.beginPath(); ctx.arc(x + cw / 2, y + bez / 2, Math.max(2, bez * .14), 0, 7); }
      ctx.fill(); ctx.restore();
    }
    if (st.border > 0) { ctx.strokeStyle = st.borderColor; ctx.lineWidth = st.border * dpr * k; rr(ctx, x, y, cw, ch, outR); ctx.stroke(); }
    };
    // A tilted screenshot is drawn flat with its marks and then turned as one piece. The title and the signature stay facing you.
    if (tilt) drawTilted(ctx, L0, tilt, (g, at) => { body(g); renderMarks(g, f, { ...at, flat: false }, img); }); else body(ctx);
    if (art) artEdge(ctx, art, card, L0, tilt);
    const L = L0; cv._L = L;
    if (tilt) { if (!o.skipMarks) { const { title, details } = renderMarks(ctx, f, { ...L, flat: true }, img); L.title = title; L.details = details; } }
    else if (!o.skipMarks) renderMarks(ctx, f, L, img);
    return L;
  }
  // Studio reuses the unmarked viewport during drags. Keep this pass identical for previews and final exports.
  function renderMarks(ctx, f, L, img) {
    const {W,H,ix,iy,iw,ih,k,cr,fs,ox,oy} = L, st = f.settings; img = redacted(img, f.privacy?.regions);
    ctx.setTransform(fs,0,0,fs,ox,oy);
    const M = (ax, ay) => [ix + (ax - cr.x) * k, iy + (ay - cr.y) * k];
    // L.flat: true draws what stays facing you, false what lies on the tilted screenshot, undefined everything.
    const all = (f.annotations || []).filter(a => !a.hidden), anns = L.flat == null ? all : all.filter(a => !!a.presentationTitle === L.flat), art = st.art;
    // spotlights first: one dim layer over the picture with a hole for each
    const spots = anns.filter(a => a.t === 'spot'), hides = anns.filter(a => a.t === 'blur' || a.t === 'pixelate');
    if (spots.length) {
      ctx.save(); ctx.beginPath(); ctx.rect(ix, iy, iw, ih);
      for (const a of spots) { const p = M(Math.min(a.x1, a.x2), Math.min(a.y1, a.y2)), q = M(Math.max(a.x1, a.x2), Math.max(a.y1, a.y2)); ctx.roundRect(p[0], p[1], q[0] - p[0], q[1] - p[1], 10 * L.u); a._cb = [p[0], p[1], q[0], q[1]]; }
      ctx.fillStyle = `rgba(0,0,0,${(spots[0].dim ?? 55) / 100})`; ctx.fill('evenodd'); ctx.restore();
    }
    const over = art && L.flat !== false; if (over && art.details?.length) { const own = L.flat ? all.filter(a => a.t === 'blur' || a.t === 'pixelate') : hides; artDetails(ctx, art, L, img, (c, m, l) => { for (const a of own) drawAnn(c, { ...a }, m, l, img); }); }
    for (const a of anns) if (a.t !== 'spot') drawAnn(ctx, a, M, L, img, hides);
    if (over && (art.leaders || art.measure)) artTechnical(ctx, art, L, L.p ? [] : all.filter(a => a.t === 'step'), FONTS.mono);
    const t = over && all.find(a => a.presentationTitle && a._cb); if (t) { L.title = t._cb; if (t.rule) { const R = unit(W, H); ctx.fillStyle = t.rule; ctx.fillRect(t._cb[0], t._cb[1] - 26 * R, 46 * R, 4 * R); } }
    if (L.flat === false) return L;
    const br = st.brand;
    if (br.text) {
      const fz = Math.max(12, Math.round(W * .018 * br.size / 100)), m = fz * 1.2;
      ctx.save(); ctx.globalAlpha = br.opacity / 100; ctx.font = '600 ' + fz + 'px ' + (FONTS[br.font] || FONTS.sans); ctx.fillStyle = br.colour || '#fff';
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 4 * fs; ctx.textBaseline = 'middle';
      const p = br.pos, tx = p === 'c' ? W / 2 : p.endsWith('l') ? m : W - m, ty = p === 'c' ? H / 2 : p.startsWith('t') ? m + fz / 2 : H - m - fz / 2;
      ctx.textAlign = p === 'c' ? 'center' : p.endsWith('l') ? 'left' : 'right'; ctx.fillText(br.text, tx, ty); ctx.restore();
    }
    return L;
  }
  function drawBar(ctx, f, st, x, y, cw, barH, col, dark) {
    const u = barH / 36; if (u < .2) return;
    ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x + (18 + i * 20) * u, y + 18 * u, 6 * u, 0, 7); ctx.fill(); });
    const isB = st.mockup.startsWith('browser');
    let title = st.mockTitle || (isB ? (f.url ? (() => { try { return new URL(f.url).host; } catch { return ''; } })() : '') : '') || f.title || f.name || '';
    const pw = isB ? Math.max(0, Math.min(cw - 170 * u, 560 * u)) : cw - 170 * u;
    if (pw < 30 * u) return;
    if (isB) { ctx.fillStyle = dark ? '#16171a' : '#fff'; rr(ctx, x + (cw - pw) / 2, y + 7 * u, pw, 22 * u, 11 * u); ctx.fill(); }
    ctx.font = `${12 * u}px ${FONTS.sans}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = dark ? '#a8adb8' : '#5b606b';
    while (title.length > 3 && ctx.measureText(title).width > pw - 20 * u) title = title.slice(0, -2);
    ctx.fillText(title, x + cw / 2, y + 18.5 * u);
  }
  let tmp, area;
  const lum = hex => { const n = parseInt(String(hex).slice(1), 16); return ((n >> 16 & 255) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) / 255; };
  const midOf = (p1, p2, c) => c ? [.25 * p1[0] + .5 * c[0] + .25 * p2[0], .25 * p1[1] + .5 * c[1] + .25 * p2[1]] : [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  function drawAnn(ctx, a, M, L, img, hides = null) {
    const u = L.u, lw = a.w * u;
    ctx.save(); ctx.strokeStyle = ctx.fillStyle = a.color; ctx.lineWidth = lw; ctx.lineCap = ctx.lineJoin = 'round';
    if (a.shadow) { ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 6 * u * L.fs; ctx.shadowOffsetY = 2 * u * L.fs; }
    let p1, p2, pts, cp = null;
    if (a.pts) pts = a.pts.map(p => M(p[0], p[1])); else { p1 = M(a.x1, a.y1); p2 = M(a.x2, a.y2); if (a.cx != null) cp = M(a.cx, a.cy); }
    const bx = p1 ? [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])] : null;
    const T = a.t;
    if (T === 'line' || T === 'arrow') {
      const from = cp || p1, ang = Math.atan2(p2[1] - from[1], p2[0] - from[0]), hl = T === 'arrow' ? Math.max(15 * u, lw * 3.8) : 0;
      const end = [p2[0] - Math.cos(ang) * hl * .6, p2[1] - Math.sin(ang) * hl * .6];
      ctx.beginPath(); ctx.moveTo(...p1); if (cp) ctx.quadraticCurveTo(cp[0], cp[1], end[0], end[1]); else ctx.lineTo(...end); ctx.stroke();
      if (T === 'arrow') { ctx.beginPath(); ctx.moveTo(...p2); ctx.lineTo(p2[0] - hl * Math.cos(ang - .42), p2[1] - hl * Math.sin(ang - .42)); ctx.lineTo(p2[0] - hl * Math.cos(ang + .42), p2[1] - hl * Math.sin(ang + .42)); ctx.closePath(); ctx.fill(); }
      const m = midOf(p1, p2, cp); a._cb = [Math.min(bx[0], m[0]), Math.min(bx[1], m[1]), Math.max(bx[2], m[0]), Math.max(bx[3], m[1])]; a._h = { p1, p2, mid: m };
    } else if (T === 'rect') {
      rr(ctx, bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1], 6 * u);
      if (a.fill) { ctx.save(); ctx.globalAlpha = .25; ctx.fill(); ctx.restore(); } ctx.stroke(); a._cb = bx;
    } else if (T === 'ellipse') {
      ctx.beginPath(); ctx.ellipse((bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2, Math.max(1, (bx[2] - bx[0]) / 2), Math.max(1, (bx[3] - bx[1]) / 2), 0, 0, 7);
      if (a.fill) { ctx.save(); ctx.globalAlpha = .25; ctx.fill(); ctx.restore(); } ctx.stroke(); a._cb = bx;
    } else if (T === 'hl') { ctx.shadowColor = 'transparent'; ctx.globalAlpha = .35; ctx.fillRect(bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1]); a._cb = bx; }
    else if (T === 'pen') {
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); if (pts.length === 1) ctx.lineTo(pts[0][0] + .1, pts[0][1]); ctx.stroke();
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); a._cb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    } else if (T === 'text') {
      const fz = a.size * u, lines = String(a.text).split('\n'); ctx.font = `${a.weight || 700} ${fz}px ${FONTS[a.font] || FONTS.sans}`; ctx.textBaseline = 'top';
      const lead = a.lead || 1.25, w = Math.max(...lines.map(l => ctx.measureText(l).width)), h = lines.length * fz * lead;
      if (a.bg) { ctx.save(); ctx.shadowColor = 'transparent'; ctx.fillStyle = a.bg; rr(ctx, p1[0] - fz * .35, p1[1] - fz * .25, w + fz * .7, h + fz * .3, fz * .3); ctx.fill(); ctx.restore(); }
      else if (!a.clean) { ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = fz * .15 * L.fs; }
      lines.forEach((l, i) => ctx.fillText(l, p1[0] + (a.align === 'center' ? (w - ctx.measureText(l).width) / 2 : 0), p1[1] + i * fz * lead));
      a._cb = [p1[0], p1[1], p1[0] + w, p1[1] + h]; a._t = { x: p1[0], y: p1[1], fz, lh: fz * lead };
    } else if (T === 'step') {
      const r = a.size * .6 * u; ctx.beginPath(); ctx.arc(p1[0], p1[1], r, 0, 7); ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.fillStyle = '#fff'; ctx.font = `700 ${r * 1.1}px ${FONTS.sans}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(a.n, p1[0], p1[1] + r * .06);
      a._cb = [p1[0] - r, p1[1] - r, p1[0] + r, p1[1] + r];
    } else if (T === 'blur' || T === 'pixelate') {
      const sx = Math.max(0, Math.min(a.x1, a.x2)), sy = Math.max(0, Math.min(a.y1, a.y2)), sw = Math.min(img.width, Math.max(a.x1, a.x2)) - sx, sh = Math.min(img.height, Math.max(a.y1, a.y2)) - sy;
      if (sw > 1 && sh > 1) {
        ctx.beginPath(); ctx.rect(bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1]); ctx.clip(); ctx.shadowColor = 'transparent';
        const dpx = L.u / L.k; // picture pixels per CSS pixel of the page
        if (T === 'blur') { // pixels around the area are drawn too, so its edges don't fade to transparent
          const r = (a.w + 2) * 1.5 * dpx, m = 2 * r, x0 = Math.max(0, sx - m), y0 = Math.max(0, sy - m), x1 = Math.min(img.width, sx + sw + m), y1 = Math.min(img.height, sy + sh + m), p = M(x0, y0);
          ctx.filter = `blur(${r * L.k * L.fs}px)`; paint(ctx, img, x0, y0, x1 - x0, y1 - y0, p[0], p[1], (x1 - x0) * L.k, (y1 - y0) * L.k);
        } else { // blocks are counted in picture pixels, so the export looks exactly like the preview
          const blk = Math.max(2, (a.w * 2 + 4) * dpx), tw = Math.max(1, Math.ceil(sw / blk)), th = Math.max(1, Math.ceil(sh / blk)), p = M(sx, sy);
          tmp = tmp || mk(1, 1); tmp.width = tw; tmp.height = th;
          const t = tmp.getContext('2d'); t.imageSmoothingQuality = 'medium'; 
          // Averaged from a copy of just this area, so the blocks don't depend on how large the picture is or how it was opened.
          if (sw * sh < 4e6) { const cw = Math.ceil(sw), ch = Math.ceil(sh); area = area || mk(1, 1); area.width = cw; area.height = ch; const g = area.getContext('2d'); g.exact = true; paint(g, img, sx, sy, sw, sh, 0, 0, sw, sh); t.drawImage(area, 0, 0, sw, sh, 0, 0, tw, th); area.width = area.height = 1; }
          else paint(t, img, sx, sy, sw, sh, 0, 0, tw, th);
          ctx.imageSmoothingEnabled = false; ctx.drawImage(tmp, 0, 0, tw, th, p[0], p[1], sw * L.k, sh * L.k);
        }
      }
      a._cb = bx;
    } else if (T === 'callout') { // a speech bubble; its tail points at (tx, ty)
      const fz = a.size * u, lines = String(a.text || '').split('\n'), pad = fz * .6, lh = fz * 1.3;
      ctx.font = `600 ${fz}px ${FONTS[a.font] || FONTS.sans}`; ctx.textBaseline = 'top';
      const w = Math.max(fz * 2, ...lines.map(l => ctx.measureText(l).width)) + 2 * pad, h = lines.length * lh - (lh - fz) + 2 * pad;
      const [x, y] = p1, tip = M(a.tx, a.ty), c = [x + w / 2, y + h / 2], d = Math.hypot(tip[0] - c[0], tip[1] - c[1]) || 1, bw = Math.min(w, h) * .42;
      let b1 = [c[0] - (tip[1] - c[1]) / d * bw / 2, c[1] + (tip[0] - c[0]) / d * bw / 2], b2 = [2 * c[0] - b1[0], 2 * c[1] - b1[1]];
      // bubble and tail are one path wound the same way, so they fill (and cast a shadow) as one shape
      if ((tip[0] - b1[0]) * (b2[1] - b1[1]) - (tip[1] - b1[1]) * (b2[0] - b1[0]) > 0) [b1, b2] = [b2, b1];
      rr(ctx, x, y, w, h, Math.min(h / 2, fz * .8)); ctx.moveTo(...b1); ctx.lineTo(...tip); ctx.lineTo(...b2); ctx.closePath(); ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.fillStyle = lum(a.color) > .6 ? '#15171c' : '#fff';
      lines.forEach((l, i) => ctx.fillText(l, x + pad, y + pad + i * lh));
      a._cb = [x, y, x + w, y + h]; a._h = { tail: tip }; a._t = { x: x + pad, y: y + pad, fz, lh };
    } else if (T === 'emoji') {
      const fz = a.size * u; ctx.font = `${fz}px ${FONTS.emoji}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(a.e, p1[0], p1[1]);
      a._cb = [p1[0] - fz * .6, p1[1] - fz * .6, p1[0] + fz * .6, p1[1] + fz * .6];
    } else if (T === 'mag') { // round magnifier: the area under the lens, enlarged
      const R = Math.max(8 * u, Math.hypot(p2[0] - p1[0], p2[1] - p1[1])), mag = a.mag || 2, sr = R / L.k / mag;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 14 * u * L.fs; ctx.beginPath(); ctx.arc(p1[0], p1[1], R, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.arc(p1[0], p1[1], R, 0, 7); ctx.clip(); paint(ctx, img, a.x1 - sr, a.y1 - sr, sr * 2, sr * 2, p1[0] - R, p1[1] - R, R * 2, R * 2);
      // What is blurred on the picture is blurred inside the lens as well.
      for (const b of hides || []) drawAnn(ctx, { ...b }, (x, y) => [p1[0] + (x - a.x1) * L.k * mag, p1[1] + (y - a.y1) * L.k * mag], { ...L, k: L.k * mag, u: L.u * mag }, img);
      ctx.restore();
      ctx.shadowColor = 'transparent'; ctx.lineWidth = Math.max(2, lw * .8); ctx.beginPath(); ctx.arc(p1[0], p1[1], R, 0, 7); ctx.stroke();
      a._cb = [p1[0] - R, p1[1] - R, p1[0] + R, p1[1] + R]; a._h = { edge: [p1[0] + R * Math.SQRT1_2, p1[1] + R * Math.SQRT1_2] };
    }
    ctx.restore();
  }
  // This is the one size calculation for the Studio menu, card and file.
  function exportSize(f, img, { type = 'image/png', scale = 1 } = {}) {
    const { W, H } = size({ ...f, settings: norm(f.settings) }, img || { width: f.w, height: f.h });
    const png = type === 'image/png';
    // The PNG writer supports a doubled 30,000px page. Protect the browser
    // against huge square/aspect-ratio backdrops on extremely long shots.
    const s = Math.min(scale, (png ? 65536 : 16000) / Math.max(W, H), Math.sqrt((png ? 360e6 : 120e6) / (W * H)));
    return { w: Math.max(1, Math.round(W * s)), h: Math.max(1, Math.round(H * s)), scaled: s < scale, s };
  }
  async function exportBlob(f, { type = 'image/png', scale = 1, img, bgi, base, preview } = {}) {
    f = { ...f, settings: norm(f.settings, base) };
    const png = type === 'image/png';
    if (png && scale === 1 && isPlain(f.settings, f.annotations) && !f.privacy?.regions?.length && f.src?.type === type) return f.src;
    const ownImg = !img, ownBg = !bgi;
    try {
      if (ownImg) img = await openImage(f);
      if (ownBg && f.bgImg && f.settings.bg.type === 'image') bgi = await createImageBitmap(await (await fetch(f.bgImg)).blob());
      const { w, h, s } = exportSize(f, img, { type, scale });
      const draw = (c, x, y, tw, th) => render(f, c, img, bgi, { flat: type === 'image/jpeg', view: { w: tw, h: th, s, ox: -x, oy: -y } });
      if (png && (Math.max(w, h) > 16000 || w * h > 32e6)) {
        if (preview) {
          const c = new OffscreenCanvas(1, 1), k = 352 / w;
          await complete(img, () => render(f, c, img, bgi, { view: { w: 352, h: Math.min(224, Math.max(1, Math.round(h * k))), s: s * k, ox: 0, oy: 0 } }));
          preview(c, w, h);
        }
        return await tiledPng(w, h, draw, run => complete(img, run));
      }
      const c = new OffscreenCanvas(1, 1);
      await complete(img, () => draw(c, 0, 0, w, h));
      preview?.(c, w, h);
      return await c.convertToBlob({ type, quality: .92 });
    } finally {
      if (ownImg) img?.close?.();
      if (ownBg) bgi?.close?.();
    }
  }
  // For previews that are drawn once and kept: waits until every part of the picture they show is here.
  const rendered = (f, cv, img, bgi, o) => complete(img, () => render(f, cv, img, bgi, o));
  const finished = (f, type = 'image/png', base) => exportBlob(f, { type, base });
  return { DEF, PRESETS, preset, norm, merge, isPlain, size, render, rendered, paint, redacted, renderMarks, exportSize, exportBlob, finished, FONTS, midOf, rr, backdrop };
})();
