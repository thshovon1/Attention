// The panels beside the stage, the same in Studio, the video editor and Story Studio. A wide window shows them in place and
// remembers when one is closed. A narrower one lays them over the stage, closed until asked for and one at a time.
import { $, $$, h, icon, MOD } from './ui.js';
import { besides } from './marks-ui.js';
export { besides, twoTone, grip, REACH } from './marks-ui.js';

const OVER = { nav: matchMedia('(max-width:1180px)'), side: matchMedia('(max-width:960px)') }, CLS = { nav: 'noside', side: 'noins' };
// `home` is what gets the keyboard back when a panel closes with the focus inside it.
export function panes({ page, nav, side, home = {}, changed = () => {} }) {
  const root = document.body, el = { nav, side }, key = { nav: page + '-side', side: page + '-inspector' }, laid = { nav: false, side: false }, from = {};
  const keep = { nav: localStorage.getItem(key.nav) !== '0', side: localStorage.getItem(key.side) !== '0' };
  const over = k => OVER[k].matches, shown = k => over(k) ? laid[k] : keep[k], buttons = k => $$(`[data-pane=${k}]`);
  function paint() {
    for (const k of ['nav', 'side']) {
      const on = shown(k); if (!on && el[k].contains(document.activeElement)) { const b = [from[k], home[k]?.(), ...buttons(k)].find(x => x?.isConnected && x.checkVisibility()); if (b) b.focus({ preventScroll: true }); else document.activeElement.blur(); }
      root.classList.toggle(CLS[k], !on); if (over(k) && on) el[k].dataset.over = ''; else delete el[k].dataset.over;
      for (const b of buttons(k)) { b.setAttribute('aria-expanded', String(on)); b.setAttribute('aria-pressed', String(on)); }
    }
    changed();
  }
  function set(k, on, { focus = false } = {}) {
    if (root.classList.contains('focus-view') && on) focusView(false); if (shown(k) === on) return;
    if (on) from[k] = document.activeElement;
    if (over(k)) { laid[k] = on; if (on) laid[k === 'nav' ? 'side' : 'nav'] = false; } else { keep[k] = on; localStorage.setItem(key[k], on ? '1' : '0'); }
    paint(); if (on && focus && over(k)) (el[k].querySelector('[aria-selected=true][role=tab]') || el[k].querySelector('button,input,select,textarea,[tabindex="0"]'))?.focus({ preventScroll: true });
  }
  const toggle = (k, o = { focus: true }) => set(k, !shown(k), o);
  for (const k of ['nav', 'side']) { OVER[k].addEventListener?.('change', () => { laid.nav = laid.side = false; paint(); }); for (const b of buttons(k)) { b.setAttribute('aria-controls', el[k].id); b.addEventListener('click', () => toggle(k)); } }
  // Escape closes a panel that lies over the stage, before it means anything else.
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' || !(laid.nav && over('nav') || laid.side && over('side')) || document.querySelector('dialog[open],.menu:popover-open') || e.target.closest?.('input:not([type=range],[type=checkbox]),textarea')) return; e.preventDefault(); e.stopPropagation(); laid.nav = laid.side = false; paint(); }, true);
  // Pressing the stage puts the navigator away again. Properties stay, since they are changed while looking at the picture.
  document.addEventListener('pointerdown', e => { if (laid.nav && over('nav') && !nav.contains(e.target) && !e.target.closest?.('[data-pane],.menu,dialog')) { laid.nav = false; paint(); } }, true);
  paint();
  return { set, toggle, shown, over, close: k => { if (over(k)) set(k, false); } };
}

/* ---------- focus and presentation ---------- */
export const focused = () => document.body.classList.contains('focus-view');
export function focusView(on = !focused()) {
  document.body.classList.toggle('focus-view', on); const b = $('#focusview'); if (!b) return;
  b.setAttribute('aria-pressed', String(on)); b.dataset.tip = on ? 'Exit focus mode' : 'Focus mode'; if (on && !document.activeElement?.checkVisibility?.()) b.focus({ preventScroll: true });
}
// Playback without the editing chrome. Leaving goes back to where the playhead was, by Escape or the button.
export function presentation({ time, seek, play, pause, playButton, changed = () => {} }) {
  let at = null, from = null; const exit = h('button', { class: 'btn icon hud present-exit', type: 'button', 'aria-label': 'Leave full window', dataset: { tip: 'Leave full window', keys: 'Esc' }, hidden: true, onclick: () => show(false) }, icon('x')); $('#stage').append(exit);
  function show(on) {
    if (on === (at !== null)) return; const back = at; at = on ? time() : null; if (on) from = document.activeElement;
    document.body.classList.toggle('presenting', on); exit.hidden = !on; changed(on); if (on) { play(); playButton()?.focus({ preventScroll: true }); } else { pause(); seek(back); (from?.isConnected && from.checkVisibility() ? from : $('#present'))?.focus?.({ preventScroll: true }); }
  }
  $('#present').onclick = () => show(true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && at !== null && !document.querySelector('dialog[open]')) { e.preventDefault(); e.stopPropagation(); show(false); } }, true);
  return { show, get on() { return at !== null; } };
}

/* ---------- Scenes, Assets and Layers ---------- */
// The three lists change in place. `paint(tab, box, foot)` fills the one that is showing.
export function navTabs(root, { page, first = 'scenes', paint }) {
  const tabs = $$('[role=tab]', root); let tab = localStorage.getItem(page + '-nav') || first; if (!tabs.some(b => b.dataset.tab === tab)) tab = first;
  function draw() { for (const b of tabs) { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', String(on)); b.setAttribute('aria-pressed', String(on)); b.tabIndex = on ? 0 : -1; const p = $('#' + b.getAttribute('aria-controls')); if (tabs.every(x => x === b || x.getAttribute('aria-controls') !== p.id)) p.hidden = !on; else if (on) p.setAttribute('aria-labelledby', b.id); } paint(tab); }
  const show = k => { if (k !== tab) { tab = k; localStorage.setItem(page + '-nav', k); } draw(); };
  for (const [i, b] of tabs.entries()) { b.onclick = () => show(b.dataset.tab); b.onkeydown = e => { const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key]; if (n == null) return; e.preventDefault(); e.stopPropagation(); const t = tabs[(n + tabs.length) % tabs.length]; show(t.dataset.tab); t.focus(); }; }
  return { show, draw, get tab() { return tab; } };
}
// Up and Down move between the rows of a list; Enter and Space press them.
export const rowKeys = box => box.addEventListener('keydown', e => { const row = e.target.closest?.('.nav-row'); if (!row || e.altKey || e.ctrlKey || e.metaKey) return; const all = $$('.nav-row', box), i = all.indexOf(row), n = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (n == null) return; e.preventDefault(); e.stopPropagation(); all[Math.max(0, Math.min(all.length - 1, n))].focus(); });
export const navRow = ({ n = null, pic = null, ic = null, title, sub = null, on = false, href = null, run = null, tag = null, label = null }) => h(href ? 'a' : 'button', { class: 'nav-row' + (n == null ? ' plain' : '') + (pic ? '' : ' slim'), ...href ? { href } : { type: 'button' }, 'aria-current': on ? 'true' : null, 'aria-label': label, onclick: run },
  n != null && h('span', { class: 'n tnum' }, n), pic || (ic && h('span', { class: 'ph' }, icon(ic, 'i sm'))), h('span', { class: 'what' }, h('b', {}, title), sub && h('small', { class: 'tnum' }, sub)), tag && h('span', { class: 'tag' }, tag));

/* ---------- sections stay as they were left ---------- */
// Every fold in the inspector is remembered by panel and by name.
export function keepFolds(panel, page, tab) {
  const KEY = page + '-folds'; let open; try { open = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { open = {}; } const name = d => tab() + '/' + (d.dataset.fold || d.querySelector('summary')?.textContent.trim().slice(0, 40)), set = new WeakSet();
  const apply = () => { for (const d of panel.querySelectorAll('details')) if (!set.has(d)) { set.add(d); const v = open[name(d)]; if (v != null && d.open !== v) d.open = v; } };
  panel.addEventListener('toggle', e => { const d = e.target; if (d.tagName !== 'DETAILS' || !set.has(d)) return; const k = name(d); if (open[k] !== d.open) { open[k] = d.open; try { localStorage.setItem(KEY, JSON.stringify(open)); } catch { /* storage is full: only this visit remembers */ } } }, true);
  new MutationObserver(apply).observe(panel, { childList: true, subtree: true }); apply();
}
export const SIDE_KEYS = [MOD, '\\'];

/* ---------- the toolbar beside a selection ---------- */
// One toolbar for the page's selected mark. It is rebuilt when the selection changes and only moved otherwise.
export function contextBar(stage, { label = 'Selected mark' } = {}) {
  const bar = h('div', { id: 'ctxbar', class: 'hud', role: 'toolbar', 'aria-label': label, hidden: true }); stage.append(bar); let key = null, pointer = null;
  bar.addEventListener('pointerdown', e => e.stopPropagation()); stage.addEventListener('pointerup', e => { const b = stage.getBoundingClientRect(); pointer = [e.clientX - b.left, e.clientY - b.top]; }, true);
  return {
    el: bar, hide() { if (!bar.hidden) bar.hidden = true; key = null; },
    show(id, box, items, avoid = []) {
      if (key !== id) { key = id; bar.replaceChildren(...items().filter(Boolean).map(x => x === '|' ? h('span', { class: 'vr' }) : h('button', { class: 'btn ghost icon sm' + (x.danger ? ' danger' : ''), type: 'button', 'aria-label': x.label, disabled: !!x.disabled, dataset: { tip: x.label, ...x.keys && { keys: x.keys } }, onclick: e => x.run(e.currentTarget) }, icon(x.icon)))); }
      bar.hidden = false; const b = stage.getBoundingClientRect(), huds = [...stage.querySelectorAll('.hud:not(#ctxbar):not([hidden])')].map(n => { const q = n.getBoundingClientRect(); return [q.left - b.left - 4, q.top - b.top - 4, q.right - b.left + 4, q.bottom - b.top + 4]; });
      const at = besides([bar.offsetWidth, bar.offsetHeight], box, [stage.clientWidth, stage.clientHeight], { avoid: [...huds, ...avoid, ...pointer ? [[pointer[0] - 14, pointer[1] - 14, pointer[0] + 14, pointer[1] + 14]] : []] }); bar.style.transform = `translate(${Math.round(at.x)}px,${Math.round(at.y)}px)`; bar.dataset.side = at.side;
    },
  };
}
