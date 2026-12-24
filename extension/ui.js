// Shared UI runtime for every Attention page: element builder, icons, tooltips, menus, dialogs, toasts, view transitions and
// slider fills. Styles live in theme.css. Importing this module also applies the theme.
import './theme.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform || navigator.platform) ? '⌘' : 'Ctrl';

// h('button', { class: 'btn', onclick, 'aria-label': 'Close', dataset: { id } }, icon('x'), 'Close')
// Known properties (value, checked, textContent, hidden…) are set as properties, everything else as attributes.
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in props) {
    const v = props[k];
    if (k.startsWith('aria-') && typeof v === 'boolean') {
      e.setAttribute(k, String(v));
      continue;
    }
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k in e && !k.includes('-')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter(k => k != null && k !== false && k !== ''));
  return e;
}

const NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = 'i') {
  const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
  s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `#i-${name}`);
  s.append(u); return s;
}

// Key hints: keys('Shift', 'A') → <kbd>⇧</kbd><kbd>A</kbd>
const GLYPH = { Shift: '⇧', Alt: MOD === '⌘' ? '⌥' : 'Alt', Enter: '↵', Esc: 'Esc', Up: '↑', Down: '↓', Left: '←', Right: '→' };
export const keys = (...ks) => ks.flat().filter(Boolean).map(k => h('kbd', {}, GLYPH[k] || k));

export const ago = t => {
  const m = Math.round((Date.now() - t) / 6e4);
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
import { clamp } from './num.js';
export { clamp };
// press('#theme button', b => b.dataset.v === theme): marks which buttons of a group are pressed.
export const press = (sel, on) => $$(sel).forEach(b => b.setAttribute('aria-pressed', on(b)));

// Runs a UI change inside a View Transition when motion is welcome; otherwise applies it directly.
const still = matchMedia('(prefers-reduced-motion: reduce)');
export function transition(update) {
  if (!document.startViewTransition || still.matches || document.hidden) update();
  else document.startViewTransition(update);
}

/* ---------- anchoring: popovers sit next to the element that opened them (CSS anchor positioning) ---------- */
let anchors = 0;
function anchorTo(pop, el) {
  el.style.anchorName ||= `--a${++anchors}`;
  pop.style.positionAnchor = el.style.anchorName;
}

/* ---------- tooltips: data-tip="Label" (and data-keys="Ctrl K") on any element ---------- */
const tip = h('div', { class: 'tip', popover: 'hint', role: 'tooltip' });
let tipFor = null, tipTimer = 0, lastHide = 0;
function showTip(el) {
  if (!el.isConnected || !el.getClientRects().length) return; // it went away while the tip was waiting
  tip.replaceChildren(el.dataset.tip, ...(el.dataset.keys ? keys(el.dataset.keys.split(' ')) : []));
  anchorTo(tip, el); tip.isConnected || document.body.append(tip); tip.showPopover();
}
function hideTip() {
  clearTimeout(tipTimer);
  if (tipFor && tip.matches(':popover-open')) { tip.hidePopover(); lastHide = Date.now(); }
  tipFor = null;
}
addEventListener('pointerover', e => {
  const el = e.target.closest?.('[data-tip]');
  if (el === tipFor) return;
  hideTip(); if (!el || e.pointerType === 'touch') return;
  tipFor = el; tipTimer = setTimeout(() => showTip(el), Date.now() - lastHide < 400 ? 0 : 500);
});
// A menu that is opening moves the focus. The tip waits until it has opened, since two can't open at once.
addEventListener('focusin', e => { const el = e.target.closest?.('[data-tip]'); hideTip(); if (el?.matches(':focus-visible')) { tipFor = el; tipTimer = setTimeout(() => { if (tipFor === el && document.activeElement === el) showTip(el); }); } });
for (const t of ['pointerdown', 'keydown', 'scroll', 'focusout', 'resize']) addEventListener(t, hideTip, true);

/* ---------- menus ---------- */
// menu(button, [{ label, icon, keys, sub, checked, danger, disabled, run }, 'sep', { heading }], { end, up }) opens a popover menu at the button.
// Arrow keys move, Enter runs, Esc or a click outside closes and focus returns to the button.
export function menu(anchor, items, { end = false, up = false } = {}) {
  const m = h('div', { class: 'menu' + (end ? ' end' : '') + (up ? ' up' : ''), popover: 'auto', role: 'menu' });
  for (const it of items) {
    if (it === 'sep') { m.append(h('hr')); continue; }
    if (it.heading) { m.append(h('div', { class: 'mh eyebrow' }, it.heading)); continue; }
    m.append(h('button', { class: 'mi' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: it.disabled, onclick: () => { m.hidePopover(); it.run?.(); } },
      it.icon && icon(it.icon), h('span', {}, it.label), it.sub && h('small', {}, it.sub), it.keys && keys(it.keys.split(' ')), it.checked && icon('check', 'i ck')));
  }
  m.addEventListener('keydown', e => {
    // Editing hotkeys must not also fire while a menu owns the keyboard.
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); m.hidePopover(); anchor.focus({preventScroll:true}); return; }
    const all = $$('.mi:not(:disabled)', m), i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); all.at(e.key === 'Home' ? 0 : -1)?.focus(); }
  });
  m.addEventListener('toggle', e => {
    anchor.setAttribute('aria-expanded', e.newState === 'open');
    if (e.newState === 'open') return;
    if (!document.activeElement || document.activeElement === document.body || m.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    setTimeout(() => m.remove(), 250);
  });
  anchorTo(m, anchor); document.body.append(m); m.showPopover();
  $('.mi:not(:disabled)', m)?.focus({ preventScroll: true });
  return m;
}

/* ---------- dialogs ---------- */
// await dialog({ title, text, body, actions: [{ label, value, primary, danger }] }) → the chosen value, or null when dismissed.
export function dialog({ title, text, body, actions = [{ label: 'OK', value: true, primary: true }], wide = false }) {
  const d = h('dialog', { class: 'dialog', style: wide ? 'width:min(640px,calc(100vw - 32px))' : '' },
    h('header', {}, h('h2', {}, title), text && h('p', {}, text)),
    body && h('section', {}, body),
    h('footer', {}, actions.map(a => h('button', { class: 'btn' + (a.primary ? ' primary' : a.danger ? ' danger' : ''), onclick: () => d.close(String(actions.indexOf(a))) }, a.label))));
  return new Promise(res => {
    d.addEventListener('close', () => { res(d.returnValue === '' ? null : actions[+d.returnValue].value); setTimeout(() => d.remove(), 250); });
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); // click on the backdrop
    document.body.append(d); d.showModal();
    $('.btn.primary', d)?.focus();
  });
}

/* ---------- toasts ---------- */
// toast('Copied', { icon: 'check', tone: 'ok' | 'err', action: { label: 'Undo', run }, ms: 3200 }); returns a function that dismisses it.
let tray = null;
export function toast(text, { icon: ic = null, tone = '', action = null, ms = 3200 } = {}) {
  if (!tray) { tray = h('div', { class: 'toasts', popover: 'manual', role: 'status', 'aria-live': 'polite' }); document.body.append(tray); }
  if (!tray.matches(':popover-open')) tray.showPopover(); else { tray.hidePopover(); tray.showPopover(); } // stay above newer top-layer items
  const t = h('div', { class: 'toast ' + tone, role: tone === 'err' ? 'alert' : null }, (ic || tone) && icon(ic || (tone === 'err' ? 'circle-alert' : 'circle-check')), h('span', {}, text),
    action && h('button', { class: 'btn', onclick: () => { action.run(); close(); } }, action.label),
    tone === 'err' && !ms && h('button', { class: 'btn ghost icon', 'aria-label': 'Dismiss', onclick: () => close() }, icon('x', 'i sm')));
  let timer = 0;
  const close = () => { clearTimeout(timer); t.classList.add('out'); setTimeout(() => { t.remove(); if (!tray.childElementCount) tray.hidePopover(); }, 220); };
  const arm = () => { clearTimeout(timer); if (ms) timer = setTimeout(close, ms); };
  t.onpointerenter = () => clearTimeout(timer); t.onpointerleave = arm;
  if (tray.childElementCount >= 3) tray.firstElementChild.remove();
  tray.append(t); arm();
  return close;
}

// Something could not be saved. The message stays until it is tried again or dismissed, and goes by itself once a retry works.
// A second failure of the same thing replaces the first message instead of adding to it.
const failures = new Map();
export function unsaved(text, retry) {
  failures.get(text)?.(); const close = toast(text, { tone: 'err', ms: 0, action: { label: 'Retry', run: retry } }); failures.set(text, close); return close;
}
export const settled = text => { failures.get(text)?.(); failures.delete(text); };
// Runs a save and offers it again if it fails. The caller learns whether it worked the first time.
export async function keep(text, run) {
  try { const r = await run(); settled(text); return r ?? true; } catch (e) { if (e?.name === 'StaleHead') throw e; console.warn(e); unsaved(text, () => keep(text, run)); return false; }
}

/* ---------- range sliders fill with the accent up to their value ---------- */
const fill = r => r.style.setProperty('--p', ((r.value - r.min) / ((r.max - r.min) || 1) * 100) + '%');
const fillAll = root => root.querySelectorAll?.('input[type=range]').forEach(fill);
addEventListener('input', e => { if (e.target.type === 'range') fill(e.target); }, true);
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) n.type === 'range' ? fill(n) : fillAll(n); })
  .observe(document.documentElement, { childList: true, subtree: true });
fillAll(document);
