// The two images use one viewport. Like diff.js, normalise to the width of the current capture.
import { h, icon, ago, clamp, toast } from './ui.js';
import { cssColor } from './theme.js';
import { saveBlob } from './save.js';
import { S, hydrate } from './studio.js';
import { findChanges } from './diff.js';
import { openImage, paint, complete, redacted } from './tile-image.js';

export async function openReview(after, before) {
  if (document.querySelector('dialog[open]')) return;
  const sources = [...(after.versions || []).map((v, i) => ({ ...v, id: after.id + '~v' + i, srcRev: v.at, privacy: after.privacy, name: 'Version ' + (i + 1) + ' · ' + ago(v.at) })),
    ...S.frames.filter(f => f !== after).reverse()];
  if (!sources.length) return;
  const current = redacted(S.bmp[after.id], after.privacy?.regions); current.listeners?.add(schedule);
  let old, raw, index = -1, regions = [], sequence = 0, queue = 0, z = 1, x = 0, y = 0, split = .5, moving, show = true, H = current.height;
  const W = current.width;
  const button = (ic, name, run) => h('button', { class: 'btn ghost icon', 'aria-label': name, dataset: { tip: name }, onclick: run }, icon(ic));
  const select = h('select', { class: 'field', 'aria-label': 'Earlier screenshot', onchange: load },
    sources.map(f => h('option', { value: f.id, selected: (before?.id || before) === f.id }, f.name || 'Screenshot')));
  const cv = h('canvas'), g = cv.getContext('2d'), detail = h('span', { class: 'tnum', role: 'status' });
  const handle = h('button', { class: 'wipe', role: 'slider', 'aria-label': 'Before and after split', 'aria-valuemin': '0', 'aria-valuemax': '100' }, icon('arrow-left-right'));
  const map = h('canvas', { class: 'change-map', 'aria-label': 'Map of changes' });
  const box = h('section', { class: 'stage split-view' }, cv, handle, map, h('span', { class: 'pane-label' }, 'Before'), h('span', { class: 'pane-label end' }, 'After'));
  const fitBtn = h('button', { class: 'btn ghost sm tnum', onclick: fit, 'aria-label': 'Fit both images' });
  const prev = button('chevron-left', 'Previous change', () => go(-1)), next = button('chevron-right', 'Next change', () => go(1));
  const highlight = button('scan-eye', 'Highlight differences', () => { show = !show; highlight.setAttribute('aria-pressed', String(show)); schedule(); });
  highlight.setAttribute('aria-pressed', 'true');
  const report = h('button', { class: 'btn primary', onclick: saveReport }, icon('download', 'i sm'), 'Save report');
  const d = h('dialog', { class: 'workbench', 'aria-label': 'Compare original captures' },
    h('header', {}, icon('columns-2'), h('h2', {}, 'Compare'), select, icon('arrow-right', 'i sm'), h('b', { class: 'ellipsis' }, after.name || 'Current capture'), h('span', { class: 'grow' }), report, button('x', 'Close', () => d.close())),
    box, h('footer', {}, h('small', {}, 'Original images · Studio edits and blurs are excluded'), h('div', { class: 'grow' }),
      highlight, prev, detail, next, h('span', { class: 'vr' }), button('minus', 'Zoom out', () => zoom(.8)), fitBtn, button('plus', 'Zoom in', () => zoom(1.25))));
  const ro = new ResizeObserver(() => fit());
  d.onclose = () => { current.listeners?.delete(schedule); sequence++; raw?.close(); old = raw = null; ro.disconnect(); cancelAnimationFrame(queue); d.remove(); };
  document.body.append(d); d.showModal(); ro.observe(box); load();
  async function load() {
    const n = ++sequence;
    report.disabled = next.disabled = prev.disabled = true;
    detail.textContent = 'Comparing…'; raw?.close(); old = raw = null; regions = []; index = -1;
    handle.hidden = true; map.hidden = true; g.clearRect(0, 0, cv.width, cv.height);
    try {
      const source = await hydrate(sources[select.selectedIndex]);
      if (n !== sequence) return;
      const b = await openImage(source);
      if (n !== sequence) { b.close(); return; }
      b.listeners?.add(schedule); raw = b; old = redacted(b, source.privacy?.regions); H = Math.max(current.height, Math.round(old.height * W / old.width));
      handle.hidden = false; fit();
      const diff = await findChanges(old, current, { cancelled: () => n !== sequence });
      if (n !== sequence) return;
      regions = diff.regions;
      if (H > current.height + 16) regions.push({ x: 0, y: current.height, w: W, h: H - current.height });
      detail.textContent = regions.length ? regions.length + (regions.length === 1 ? ' change' : ' changes') : 'No changes';
      prev.disabled = next.disabled = !regions.length; report.disabled = false; schedule();
    } catch (e) { if (n === sequence) detail.textContent = 'Couldn’t compare'; }
  }
  function fit() {
    z = Math.min(2, Math.max(.001, Math.min((box.clientWidth - 88) / W, (box.clientHeight - 72) / H)));
    x = (box.clientWidth - W * z) / 2; y = (box.clientHeight - H * z) / 2; schedule();
  }
  function zoom(factor, cx = box.clientWidth / 2, cy = box.clientHeight / 2) {
    const next = clamp(z * factor, .001, 16);
    x = cx - (cx - x) * next / z; y = cy - (cy - y) * next / z; z = next; schedule();
  }
  function go(step) {
    if (!regions.length) return;
    index = (index < 0 ? (step > 0 ? 0 : regions.length - 1) : (index + step + regions.length) % regions.length);
    const r = regions[index], w = box.clientWidth, h = box.clientHeight;
    detail.textContent = (index + 1) + ' of ' + regions.length;
    z = clamp(Math.min(w / (r.w + 140), h / (r.h + 140)), .001, 2);
    x = w / 2 - (r.x + r.w / 2) * z; y = h / 2 - (r.y + r.h / 2) * z;
    split = .25; schedule();
  }
  function schedule() { queue ||= requestAnimationFrame(draw); }
  function draw() {
    queue = 0; if (!d.open || !old) return;
    const w = box.clientWidth, h = box.clientHeight, scale = devicePixelRatio, line = w * split;
    if (cv.width !== Math.round(w * scale) || cv.height !== Math.round(h * scale)) { cv.width = Math.round(w * scale); cv.height = Math.round(h * scale); }
    x = clamp(x, 30 - W * z, w - 30); y = clamp(y, 30 - H * z, h - 30);
    g.setTransform(scale, 0, 0, scale, 0, 0); g.clearRect(0, 0, w, h);
    for (const [img, left, right] of [[old, 0, line], [current, line, w]]) {
      g.save(); g.beginPath(); g.rect(left, 0, right - left, h); g.clip();
      paint(g, img, x, y, W * z, img.height * W / img.width * z); g.restore();
    }
    const accent = cssColor('--acc');
    if (show) regions.forEach((r, i) => {
      g.strokeStyle = accent; g.lineWidth = i === index ? 3 : 1.5;
      g.strokeRect(x + r.x * z - 2, y + r.y * z - 2, r.w * z + 4, r.h * z + 4);
    });
    handle.style.left = line + 'px'; handle.setAttribute('aria-valuenow', String(Math.round(100 * split)));
    fitBtn.textContent = Math.round(z * scale * 100) + '%';
    const k = Math.min(106 / W, Math.max(1, h - 120) / H);
    map.hidden = W * z <= w && H * z <= h;
    if (!map.hidden) {
      map.width = Math.max(1, Math.round(W * k * scale)); map.height = Math.max(1, Math.round(H * k * scale));
      map.style.width = W * k + 'px'; map.style.height = H * k + 'px';
      const m = map.getContext('2d'); m.scale(scale, scale);
      paint(m, current, 0, 0, W * k, current.height * k);
      m.fillStyle = accent;
      for (const r of regions) m.fillRect(r.x * k, r.y * k, Math.max(3, r.w * k), Math.max(3, r.h * k));
      m.strokeStyle = cssColor('--text'); m.lineWidth = 1.5;
      m.strokeRect(-x * k / z, -y * k / z, w * k / z, h * k / z);
    }
  }
  box.onpointerdown = e => {
    if (e.button) return;
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    moving = { kind: e.target.closest('.wipe') ? 'wipe' : e.target === map ? 'map' : 'move', dx: e.clientX - x, dy: e.clientY - y };
    if (moving.kind === 'wipe') handle.focus();
    box.onpointermove(e);
  };
  box.onpointermove = e => {
    if (!moving) return;
    const r = box.getBoundingClientRect(), m = map.getBoundingClientRect();
    if (moving.kind === 'wipe') split = clamp((e.clientX - r.left) / r.width, 0, 1);
    else if (moving.kind === 'map') { x = r.width / 2 - (e.clientX - m.left) * W * z / m.width; y = r.height / 2 - (e.clientY - m.top) * H * z / m.height; }
    else { x = e.clientX - moving.dx; y = e.clientY - moving.dy; }
    schedule();
  };
  box.onlostpointercapture = () => { moving = null; };
  box.onwheel = e => {
    e.preventDefault(); const r = box.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * .002), e.clientX - r.left, e.clientY - r.top);
  };
  handle.onkeydown = e => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
    e.preventDefault(); split = e.key === 'Home' ? 0 : e.key === 'End' ? 1 : clamp(split + (e.key === 'ArrowLeft' ? -.05 : .05), 0, 1); schedule();
  };
  async function saveReport() {
    if (!old) return;
    const earlier = sources[select.selectedIndex];
    if ((after.annotations?.length || earlier.annotations?.length || after.settings?.crop || earlier.settings?.crop) &&
      !confirm('The report includes both original captures without Studio crops, blurs or annotations. Export these original images?')) return;
    report.disabled = true;
    try {
      const k = Math.min(1, 1800 / W, 12000 / H), w = Math.round(W * k), h = Math.round(H * k);
      const c = new OffscreenCanvas(w * 2 + 72, h + 104), ctx = c.getContext('2d');
      ctx.fillStyle = '#15171b'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.font = '600 17px sans-serif'; ctx.fillStyle = '#f7f7fb'; ctx.fillText('Before', 24, 34); ctx.fillText('After', w + 48, 34);
      await complete([old, current], () => { paint(ctx, old, 24, 54, w, old.height * w / old.width); paint(ctx, current, w + 48, 54, w, current.height * k); });
      ctx.strokeStyle = '#00a5ed'; ctx.lineWidth = 2;
      regions.forEach(r => ctx.strokeRect(w + 46 + r.x * k, 52 + r.y * k, r.w * k + 4, r.h * k + 4));
      ctx.font = '500 14px sans-serif'; ctx.fillText('Attention   /   ' + regions.length + (regions.length === 1 ? ' change' : ' changes'), 24, h + 82);
      await saveBlob(await c.convertToBlob(), (after.name || 'Screenshot') + ' comparison.png');
    } catch { toast('Couldn’t save report', {tone:'err'}); }
    finally { if (d.open) report.disabled = false; }
  }
}
