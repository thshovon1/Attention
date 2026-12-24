// The interactive page the video editor exports (interactive() in vexport.js): one self-contained HTML file, light and dark,
// with the chosen accent hue H for the current chapter and step.
const escH = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function interactiveHtml(d, mime, b64video, H) {
  const json = JSON.stringify(d).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(d.title)}</title>
<meta name="generator" content="Attention"><style>
:root{color-scheme:light dark;--h:${H};--n:262;
--bg:light-dark(oklch(98.6% .002 var(--n)),oklch(13.2% .004 var(--n)));--panel:light-dark(#fff,oklch(16.2% .005 var(--n)));--raise:light-dark(oklch(96.4% .003 var(--n)),oklch(20.4% .006 var(--n)));
--line:light-dark(oklch(18% .01 var(--n) / .09),oklch(100% 0 0 / .075));--line-hi:light-dark(oklch(18% .01 var(--n) / .16),oklch(100% 0 0 / .13));
--text:light-dark(oklch(19% .006 var(--n)),oklch(97% .002 var(--n)));--mute:light-dark(oklch(52% .008 var(--n)),oklch(66% .006 var(--n)));
--ink:var(--text);--on-ink:light-dark(#fff,oklch(15% .005 var(--n)));
--acc:light-dark(oklch(56% .14 var(--h)),oklch(74% .12 var(--h)));--acc-text:light-dark(oklch(50% .14 var(--h)),oklch(80% .1 var(--h)));--acc-lo:oklch(from var(--acc) l c h / .13);
--sh:light-dark(oklch(20% .01 var(--n) / .1),oklch(0% 0 0 / .55))}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
header{max-width:1320px;margin:0 auto;padding:32px 24px 20px;display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
h1{margin:0;font-size:24px;font-weight:650;letter-spacing:-.02em}header span{color:var(--mute);font-size:13px;font-variant-numeric:tabular-nums}
main{max-width:1320px;margin:0 auto;padding:0 24px 40px;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;align-items:start}
@media (max-width:920px){main{grid-template-columns:1fr}}
.stage{position:sticky;top:16px}
video{width:100%;display:block;border-radius:14px;background:#000;box-shadow:0 0 0 1px var(--line),0 2px 6px var(--sh),0 28px 64px -24px var(--sh)}
.bar{display:flex;gap:6px;align-items:center;margin-top:12px;color:var(--mute);font-size:12.5px}.bar .sp{flex:1}
button{font:inherit;color:inherit}
.bar button{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--raise);font-weight:500;cursor:pointer;transition:background-color .12s,border-color .12s}
.bar button:hover{border-color:var(--line-hi);background:var(--panel)}.bar button:focus-visible,.row:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.bar #next{border-color:transparent;background:var(--ink);color:var(--on-ink)}.bar #next:hover{opacity:.9}
kbd{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;border-radius:4px;border:1px solid var(--line);background:var(--raise);font:500 11px/1 inherit}
nav{background:var(--panel);border:1px solid var(--line);border-radius:16px;max-height:calc(100vh - 32px);overflow:auto;position:sticky;top:16px;box-shadow:0 1px 2px var(--sh)}
.ch{padding:6px;border-bottom:1px solid var(--line)}.ch:last-child{border-bottom:0}
.row{display:flex;gap:12px;align-items:flex-start;width:100%;padding:8px;border:0;border-radius:10px;background:none;text-align:left;cursor:pointer;position:relative;transition:background-color .12s}
.row:hover{background:var(--raise)}.row.on{background:var(--acc-lo)}
.row img{width:92px;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:7px;flex:none;box-shadow:0 0 0 1px var(--line)}
.row b{display:block;font-size:13.5px;font-weight:600;line-height:1.35}.row small{color:var(--mute);font-variant-numeric:tabular-nums}.row.on small{color:var(--acc-text)}
.row a{color:var(--mute);font-size:12px;text-decoration:none;word-break:break-all}.row a:hover{color:var(--text)}
.st{padding:2px 0 2px 20px}.st .row{padding:6px 8px;font-size:13px}
.st .n{flex:none;width:22px;height:22px;border-radius:50%;background:var(--raise);box-shadow:inset 0 0 0 1px var(--line-hi);display:grid;place-items:center;font:600 11px/1 inherit;font-variant-numeric:tabular-nums;margin-top:-1px}
.st .row.on .n{background:var(--acc);color:var(--on-ink);box-shadow:none}
footer{color:var(--mute);font-size:12px;text-align:center;padding:8px 0 32px}
</style></head><body>
<header><h1>${escH(d.title)}</h1><span id="meta"></span></header>
<main><div class="stage"><video id="v" controls playsinline preload="auto"></video>
<div class="bar"><button id="prev" title="Previous step (←)">Previous</button><button id="next" title="Next step (→)">Next step</button><span class="sp"></span><span><kbd>Space</kbd> play · <kbd>←</kbd> <kbd>→</kbd> steps</span><button id="link" title="Copy a link to this moment">Copy link to here</button></div></div>
<nav id="toc" aria-label="Contents"></nav></main>
<footer>Made with Attention</footer>
<script id="data" type="application/json">${json}</script>
<script id="media" type="text/plain" data-type="${mime}">${b64video}</script>
<script>
const D = JSON.parse(document.getElementById('data').textContent), v = document.getElementById('v'), toc = document.getElementById('toc');
const media = document.querySelectorAll('#media,.media-part'), mediaType = media[0].dataset.type, parts = [];
for (const m of media) {
  const bin = atob(m.textContent.trim()), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  parts.push(new Blob([u8])); m.textContent = ''; m.remove();
}
v.src = URL.createObjectURL(new Blob(parts, { type:mediaType })); parts.length = 0;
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
