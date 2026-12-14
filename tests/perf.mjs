// Performance benchmarks: what a person feels (open times, capture speed) and what each page costs to load.
// Usage: node tests/perf.mjs <extension-dir> [--json out.json] [--budget tests/perf-budget.json] [--runs N]
// Needs the test page server (tests/server.py on :8765). Timings are medians; bytes are exact.
import { chromium } from './pw.mjs';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2), ext = path.resolve(args[0]);
const opt = k => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const RUNS = +(opt('--runs') || 7);
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[s.length >> 1] * 10) / 10 : null; };

/* ---------- bytes: everything a page loads before it can run (HTML + static JS/CSS graph) ---------- */
function staticGraph(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return seen;
  seen.add(file);
  const src = fs.readFileSync(file, 'utf8'), dir = path.dirname(file), refs = [];
  if (file.endsWith('.html')) for (const m of src.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"#:]+\.(?:js|css))"/g)) refs.push(m[1]);
  if (file.endsWith('.js')) for (const m of src.matchAll(/importScripts\(([^)]*)\)/g)) for (const s of m[1].matchAll(/['"]([^'"]+)['"]/g)) refs.push(s[1]); // classic service workers
  if (file.endsWith('.js')) for (const m of src.matchAll(/(?:^|[;\s}])import\s*(?:[^'"()]*?from\s*)?["']([^"']+)["']/g)) refs.push(m[1]); // static imports only
  for (const r of refs) staticGraph(path.resolve(dir, r.replace(/^\//, './')), seen);
  return seen;
}
const pages = ['popup', 'studio', 'editor', 'recorder', 'recordings', 'options', 'help'];
const bytes = {};
for (const p of pages) {
  const files = [...staticGraph(path.join(ext, p + '.html'))];
  bytes[p] = { kb: Math.round(files.reduce((a, f) => a + fs.statSync(f).size, 0) / 102.4) / 10, files: files.length };
}
const swFiles = [...staticGraph(path.join(ext, 'background.js'))];
bytes.background = { kb: Math.round(swFiles.reduce((a, f) => a + fs.statSync(f).size, 0) / 102.4) / 10, files: swFiles.length };
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
bytes.total = { kb: Math.round(walk(ext).reduce((a, f) => a + fs.statSync(f).size, 0) / 102.4) / 10 };

/* ---------- timings in a real browser with the extension loaded ---------- */
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: { width: 1400, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2], url = p => `chrome-extension://${id}/${p}`;
const page = ctx.pages()[0] || await ctx.newPage();
const T = {};

// capture speed (also leaves screenshots for Studio)
const capture = async (mode, src) => {
  const out = [];
  for (let i = 0; i < 3; i++) {
    await page.goto(src); await page.bringToFront(); await page.waitForTimeout(300);
    const n0 = await sw.evaluate(async () => (await DB.all()).length), t0 = Date.now();
    await sw.evaluate(m => go(m), mode);
    for (let k = 0; k < 400; k++) { if ((await sw.evaluate(async () => (await DB.all()).length)) > n0) break; await page.waitForTimeout(25); }
    out.push(Date.now() - t0); await page.waitForTimeout(1200); // let the card settle before the next capture
  }
  return med(out);
};
T.captureVisibleMs = await capture('visible', 'http://127.0.0.1:8765/long.html?n=10');
T.captureFullPageMs = await capture('full', 'http://127.0.0.1:8765/long.html?n=30');

// a recording for the editor
await page.goto(url('recordings.html'));
await page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), g = c.getContext('2d'), st = c.captureStream(30);
  const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
  let f = 0; const t = setInterval(() => { g.fillStyle = `hsl(${f * 6},70%,50%)`; g.fillRect(0, 0, 1280, 720); f++; }, 33);
  rec.start(200); await new Promise(r => setTimeout(r, 3000)); rec.stop(); await new Promise(r => rec.onstop = r); clearInterval(t);
  const blob = new Blob(parts, { type: 'video/webm' }), put = { id: 'perfrec', name: 'Perf recording', blob, mime: 'video/webm', duration: 3, size: blob.size, created: Date.now(), w: 1280, h: 720, events: [], cssW: 1280, fps: 30, mode: 'tab' };
  // works on builds with or without module-scoped stores
  const db = await new Promise((res, rej) => { const r = indexedDB.open('snapreel'); r.onsuccess = () => res(r.result); r.onerror = rej; });
  await new Promise((res, rej) => { const t = db.transaction('recordings', 'readwrite'); t.objectStore('recordings').put(put); t.oncomplete = res; t.onerror = rej; });
});

// Open time: navigation start → the page shows real content (condition), measured inside the page.
async function openTime(p, ready, size) {
  const fcp = [], rdy = [], longt = [];
  if (size) await page.setViewportSize(size);
  for (let i = 0; i < RUNS; i++) {
    await page.goto('about:blank');
    await page.goto(url(p), { waitUntil: 'commit' });
    await page.evaluate(() => { window.__lt = 0; try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt += e.duration)).observe({ type: 'longtask', buffered: true }); } catch { } });
    const r = await page.waitForFunction(ready, null, { timeout: 20000, polling: 'raf' }).then(() => page.evaluate(() => performance.now()));
    await page.waitForTimeout(150);
    fcp.push(await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN));
    rdy.push(r); longt.push(await page.evaluate(() => window.__lt));
  }
  if (size) await page.setViewportSize({ width: 1400, height: 900 });
  return { firstPaintMs: med(fcp.filter(Number.isFinite)), readyMs: med(rdy), longTasksMs: med(longt) };
}
T.popup = await openTime('popup.html', () => document.querySelector('#recent img')?.complete && +document.querySelector('#n1').textContent > 0, { width: 360, height: 600 });
T.studio = await openTime('studio.html', () => { const c = document.querySelector('#cv'); return c && !c.hidden && c.width > 0 && document.querySelector('#strip img, #strip canvas'); });
T.editor = await openTime('editor.html#perfrec', () => document.querySelector('#load')?.hidden === true);
T.options = await openTime('options.html', () => document.querySelector('#keys')?.children.length > 0);

// Command palette latency, timed inside the page (Playwright round-trips would dwarf it): Ctrl+K → dialog open and painted,
// and one keystroke → results re-rendered and painted. Skipped on builds without the palette.
await page.goto(url('studio.html')); await page.waitForTimeout(1500);
if (await page.evaluate(() => !!document.querySelector('.cmdk-trigger'))) {
  // keydown → <dialog open> (exact, via MutationObserver) → next frame painted
  const openOnce = () => page.evaluate(() => new Promise(res => {
    const d = document.querySelector('dialog.cmdk'), t0 = performance.now();
    const done = () => { const t1 = performance.now(); requestAnimationFrame(() => res([t1 - t0, performance.now() - t0])); };
    if (d) new MutationObserver((_, o) => { if (d.open) { o.disconnect(); done(); } }).observe(d, { attributes: true });
    else { const w = () => document.querySelector('dialog.cmdk')?.open ? done() : setTimeout(w, 1); w(); } // UI not prefetched yet
    dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
  }));
  const close = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(250); };
  const r1 = n => Math.round(n * 10) / 10;
  const first = await openOnce(); await close();
  const again = []; for (let i = 0; i < RUNS; i++) { again.push(await openOnce()); await close(); }
  T.paletteOpenMs = { first: r1(first[0]), firstPainted: r1(first[1]), again: med(again.map(x => x[0])), againPainted: med(again.map(x => x[1])) };
  await openOnce();
  // one keystroke: filter + re-render + style/layout, all synchronous
  const keys = [];
  for (const q of ['l', 'lo', 'loo', 'look', 'look d', 'look da', 'look dar', 'look dark', 'a', 'ac', 'acc']) keys.push(await page.evaluate(q => {
    const i = document.querySelector('.cmdk input'), t0 = performance.now(); i.value = q; i.dispatchEvent(new Event('input'));
    document.querySelector('.cmdk-list').offsetHeight; return performance.now() - t0;
  }, q));
  T.paletteKeystrokeMs = med(keys); await close();
}
await ctx.close();

const result = { ext: path.basename(ext), when: new Date().toISOString(), runs: RUNS, bytes, timings: T };
console.log(JSON.stringify(result, null, 1));
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(result, null, 1));

// Budgets: { "bytes": { "popup": 40 }, "timings": { "popup.readyMs": 250 } } — exceeding any fails the run.
if (opt('--budget')) {
  const B = JSON.parse(fs.readFileSync(opt('--budget'), 'utf8')), over = [];
  for (const [k, max] of Object.entries(B.bytes || {})) if (bytes[k]?.kb > max) over.push(`${k}: ${bytes[k].kb} KB > ${max} KB`);
  for (const [k, max] of Object.entries(B.timings || {})) { const v = k.split('.').reduce((o, x) => o?.[x], T); if (v != null && v > max) over.push(`${k}: ${v} ms > ${max} ms`); }
  console.log(over.length ? 'OVER BUDGET\n  ' + over.join('\n  ') : 'Within budget');
  process.exit(over.length ? 1 : 0);
}
