// Help: a contents column that follows the reading position, a filter that hides what doesn't match and highlights what does,
// and the release notes (#whats-new), whose visit retires the popup's "What's new" chip.
import { $, $$ } from './ui.js';
import { initPalette } from './palette.js';

initPalette({ trigger: '#end', triggerClass: 'icon-only' });

const sections = $$('main>section'), links = new Map($$('.toc a').map(a => [a.hash.slice(1), a]));
const seen = () => { if (location.hash === '#whats-new') chrome.storage.local.remove('whatsNew'); };
seen(); addEventListener('hashchange', seen);

// The first section showing below the top bar is the current one in the contents.
const showing = new Set();
const spy = new IntersectionObserver(es => {
  for (const e of es) e.isIntersecting ? showing.add(e.target) : showing.delete(e.target);
  const top = sections.find(s => showing.has(s));
  if (top) links.forEach((a, id) => a.setAttribute('aria-current', String(id === top.id)));
}, { rootMargin: '-88px 0px -55% 0px' });
sections.forEach(s => spy.observe(s));

// Filtering: a match in a section's or a group's heading keeps all of it; otherwise only the items that contain every word stay.
const text = el => el.textContent.toLowerCase();
const has = (el, terms) => terms.every(t => text(el).includes(t));
function filter(terms) {
  const ranges = [];
  for (const s of sections) {
    const whole = has($('header', s), terms);
    let any = false;
    for (const g of $$('.tiles, .sub', s)) {
      const all = whole || (g.matches('.sub') && $('h3', g) && has($('h3', g), terms));
      let n = 0;
      for (const b of $$('.tile, li', g)) { const on = all || has(b, terms); b.hidden = !on; if (on) { n++; if (terms.length) mark(b, terms, ranges); } }
      g.hidden = !n; any ||= n > 0;
    }
    s.hidden = !any;
    links.get(s.id).setAttribute('aria-disabled', String(!any));
  }
  $('#none').hidden = sections.some(s => !s.hidden);
  CSS.highlights.set('find', new Highlight(...ranges));
}
// Every place a word occurs in the element's text, as ranges for the "find" highlight.
function mark(el, terms, out) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const s = n.data.toLowerCase();
    for (const t of terms) for (let i = s.indexOf(t); i >= 0; i = s.indexOf(t, i + t.length)) {
      const r = new Range(); r.setStart(n, i); r.setEnd(n, i + t.length); out.push(r);
    }
  }
}
const box = $('#filter');
box.addEventListener('input', () => filter(box.value.toLowerCase().split(/\s+/).filter(Boolean)));
box.addEventListener('keydown', e => { if (e.key === 'Escape' && box.value) { box.value = ''; filter([]); } });
addEventListener('keydown', e => {
  if (e.key === '/' && !e.target.matches('input, textarea')) { e.preventDefault(); box.focus(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && document.activeElement !== box) { e.preventDefault(); box.focus(); box.select(); }
});
