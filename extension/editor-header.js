// Use the editors' existing actions for overflow, preserving keyboard support,
// current state and disabled controls across resizes.
import { $, menu } from './ui.js';

function header() {
  const bar = $('.topbar'), more = $('#editor-more'), saved = $('#saved');
  if (!bar || !saved || !more) return;
  // A failed save stays in the header as a button that tries again. Only a failure is announced: every edit saves, and
  // hearing "Saving, Saved" after each one would bury everything else.
  function state() {
    const text = saved.textContent, bad = /failed|retry/i.test(text);
    saved.dataset.state = bad ? 'error' : text==='Saved' ? 'saved' : 'saving';
    saved.setAttribute('role', bad ? 'button' : 'status'); saved.setAttribute('aria-live', bad ? 'assertive' : 'off');
    if (bad) { saved.tabIndex = 0; saved.setAttribute('aria-label', 'Save failed. Retry'); saved.dataset.tip = 'Try saving again'; }
    else { saved.removeAttribute('tabindex'); saved.removeAttribute('aria-label'); delete saved.dataset.tip; }
  }
  saved.addEventListener('keydown', e => { if (saved.dataset.state==='error' && (e.key==='Enter' || e.key===' ')) { e.preventDefault(); saved.click(); } });
  new MutationObserver(state).observe(saved,{childList:true,characterData:true,subtree:true});
  state();
  // Let Space activate focused controls rather than start video playback.
  bar.addEventListener('keydown',e=>{
    if (e.key===' ' && e.target.closest('button,[role=button]')) e.stopPropagation();
  });
  const entries = [
    ['#undo','Undo','undo-2'], ['#redo','Redo','redo-2'], ['#fold','Inspector','panel-right'],
    ['#board','Artboards','layout-template'], ['#review','Compare screenshots','git-compare'],
    ['#focusview','Focus mode','focus','Exit focus mode'], ['#present','Play full window','presentation'], ['#pin','Pin screenshot','pin','Unpin screenshot'],
    ['#upd','Update from page','refresh-cw'], ['#share','Share…','share-2'], ['#copy','Copy','copy'],
    ['.cmdk-trigger','Search commands','search']
  ];
  more.onclick=()=>{
    const items=[];
    for(const [sel,label,ic,on] of entries) {
      const btn = $(sel,bar);
      if (!btn || btn.hidden || btn.getClientRects().length) continue;
      const pressed = btn.getAttribute('aria-pressed')==='true';
      items.push({label:pressed && on ? on : label, icon:ic, disabled:btn.disabled, keys:btn.dataset.keys,
        run:()=>btn.click()});
    }
    if (items.length) items.push('sep');
    items.push({label:'Projects',icon:'folder-open',run:()=>chrome.tabs.create({url:chrome.runtime.getURL('projects.html')})});
    const back=$('.back',bar);
    items.push({label:'Library',icon:'library-big',run:()=>back && !document.body.classList.contains('in-project') ? back.click() : location.assign('library.html')});
    menu(more,items,{end:true});
  };
  more.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown') {e.preventDefault();e.stopPropagation();more.click();}
  });
}
if (!location.search.startsWith('?render=')) header();
