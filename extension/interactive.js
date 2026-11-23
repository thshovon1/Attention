// The interactive page the video editor exports (exportInteractive in editor.js): one self-contained HTML file.
const escH = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function interactiveHtml(d, mime, b64video, H) {
  const json = JSON.stringify(d).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(d.title)}</title>
<meta name="generator" content="Attention"><style>
:root{color-scheme:light dark;--h:${H};--bg:light-dark(oklch(97.5% .006 var(--h)),oklch(17% .02 var(--h)));--panel:light-dark(#fff,oklch(21% .025 var(--h)));--line:light-dark(oklch(91% .012 var(--h)),oklch(30% .03 var(--h)));
--text:light-dark(oklch(24% .03 var(--h)),oklch(95% .01 var(--h)));--mute:light-dark(oklch(52% .03 var(--h)),oklch(70% .03 var(--h)));--acc:light-dark(oklch(54% .13 var(--h)),oklch(68% .12 var(--h)));--acc-lo:oklch(from var(--acc) l c h / .14)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
header{max-width:1280px;margin:0 auto;padding:22px 20px 14px;display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}h1{margin:0;font-size:22px;letter-spacing:-.01em}header span{color:var(--mute);font-size:13px}
main{max-width:1280px;margin:0 auto;padding:0 20px 40px;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
@media (max-width:900px){main{grid-template-columns:1fr}}
.stage{position:sticky;top:12px}video{width:100%;display:block;border-radius:14px;background:#000;box-shadow:0 20px 50px -20px oklch(0% 0 0 / .45)}
.bar{display:flex;gap:8px;align-items:center;margin-top:10px;color:var(--mute);font-size:13px}.bar button{font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:6px 12px;cursor:pointer}
.bar button:hover{border-color:var(--acc)}.bar .sp{flex:1}kbd{font:600 11px system-ui;border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:1px 5px}
nav{background:var(--panel);border:1px solid var(--line);border-radius:14px;max-height:calc(100vh - 40px);overflow:auto;position:sticky;top:12px}
.ch{border-bottom:1px solid var(--line)}.ch:last-child{border-bottom:0}
.row{display:flex;gap:12px;align-items:flex-start;width:100%;padding:10px 14px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;position:relative}
.row:hover{background:var(--acc-lo)}.row.on{background:var(--acc-lo)}.row.on::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:3px;border-radius:3px;background:var(--acc)}
.row img{width:88px;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:7px;flex:none;border:1px solid var(--line)}
.row b{display:block;font-size:14px;line-height:1.35}.row small{color:var(--mute);font-variant-numeric:tabular-nums}.row a{color:var(--mute);font-size:12px;text-decoration:none;word-break:break-all}
.st{padding-left:24px}.st .row{padding:7px 14px;font-size:13.5px}.st .n{flex:none;width:22px;height:22px;border-radius:50%;background:var(--acc);color:#fff;display:grid;place-items:center;font:600 11px system-ui;margin-top:1px}
.st .row.on .n{box-shadow:0 0 0 3px var(--acc-lo)}footer{color:var(--mute);font-size:12px;text-align:center;padding:10px 0 30px}
</style></head><body>
<header><h1>${escH(d.title)}</h1><span id="meta"></span></header>
<main><div class="stage"><video id="v" controls playsinline preload="auto"></video>
<div class="bar"><button id="prev" title="Previous step (←)">← Previous</button><button id="next" title="Next step (→)">Next →</button><span class="sp"></span><span><kbd>Space</kbd> play · <kbd>←</kbd> <kbd>→</kbd> steps</span><button id="link" title="Copy a link to this moment">Copy link to here</button></div></div>
<nav id="toc" aria-label="Contents"></nav></main>
<footer>Made with Attention</footer>
<script id="data" type="application/json">${json}</script>
<script id="media" type="text/plain" data-type="${mime}">${b64video}</script>
<script>
const D = JSON.parse(document.getElementById('data').textContent), v = document.getElementById('v'), toc = document.getElementById('toc');
const m = document.getElementById('media'), bin = atob(m.textContent.trim()), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
v.src = URL.createObjectURL(new Blob([u8], { type: m.dataset.type })); m.remove();
const fmt = t => { t = Math.max(0, t); const mm = Math.floor(t / 60), ss = Math.floor(t % 60); return mm + ':' + String(ss).padStart(2, '0'); };
document.getElementById('meta').textContent = fmt(D.duration) + ' · ' + D.chapters.length + (D.chapters.length > 1 ? ' chapters' : ' chapter') + (D.steps.length ? ' · ' + D.steps.length + ' steps' : '');
const marks = [], el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
D.chapters.forEach((c, ci) => {
  const end = D.chapters[ci + 1] ? D.chapters[ci + 1].t : Infinity, box = el('section', 'ch');
  const r = el('button', 'row', '<img alt="" src="' + c.pic + '"><span><b>' + esc(c.title) + '</b><small>' + fmt(c.t) + '</small>' + (c.url ? '<br><a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.url.replace(/^https?:\\/\\//, '')) + '</a>' : '') + '</span>');
  r.onclick = e => { if (e.target.tagName !== 'A') go(c.t); }; box.append(r); marks.push({ t: c.t, el: r, kind: 'ch' });
  const mine = D.steps.filter(s => s.t >= c.t && s.t < end);
  if (mine.length) { const st = el('div', 'st'); mine.forEach(s => { const n = D.steps.indexOf(s) + 1, b = el('button', 'row', '<span class="n">' + n + '</span><span>' + esc(s.text) + ' <small>' + fmt(s.t) + '</small></span>'); b.onclick = () => go(s.t); st.append(b); marks.push({ t: s.t, el: b, kind: 'st' }); }); box.append(st); }
  toc.append(box);
});
const go = t => { v.currentTime = Math.max(0, t); v.play().catch(() => {}); };
const stepTimes = D.steps.length ? D.steps.map(s => s.t) : D.chapters.map(c => c.t);
const step = dir => { const now = v.currentTime + (dir > 0 ? .05 : -.6); const t = dir > 0 ? stepTimes.find(x => x > now) : [...stepTimes].reverse().find(x => x < now); if (t != null) go(t); else if (dir < 0) go(0); };
document.getElementById('prev').onclick = () => step(-1); document.getElementById('next').onclick = () => step(1);
document.getElementById('link').onclick = async e => { const u = location.href.split('#')[0] + '#t=' + v.currentTime.toFixed(1); try { await navigator.clipboard.writeText(u); e.target.textContent = 'Link copied'; } catch { location.hash = 't=' + v.currentTime.toFixed(1); e.target.textContent = 'Link in the address bar'; } setTimeout(() => e.target.textContent = 'Copy link to here', 1800); };
const paint = () => { const t = v.currentTime; let cur = { ch: null, st: null }; for (const mk of marks) if (mk.t <= t + .01) cur[mk.kind] = mk; for (const mk of marks) mk.el.classList.toggle('on', mk === cur.ch || mk === cur.st); };
v.addEventListener('timeupdate', paint); v.addEventListener('seeked', paint);
addEventListener('keydown', e => { if (e.target.closest('button,a,input') && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); v.paused ? v.play() : v.pause(); } });
const fromHash = () => { const mt = /t=([\\d.]+)/.exec(location.hash); if (mt) { v.currentTime = +mt[1]; } };
v.addEventListener('loadedmetadata', () => { fromHash(); paint(); }, { once: true }); addEventListener('hashchange', fromHash);
</script></body></html>`;
}
