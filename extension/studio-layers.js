// Layer groups share stacking and translation. Each child can still be styled,
// hidden or locked. All changes pass through the same undoable edit path.
import { h, icon, dialog } from './ui.js';
import { S, TOOL, markLabel, selectMark, change, buildPanel, head, sec, uid } from './studio.js';
import { blocks, makeGroup, splitGroup, groupMembers, moveLayer } from './studio-model.js';

let dragged = null, shot = null;
const picks = new Set();
const glyph = (ic,title,run,pressed) => h('button',{class:'btn ghost icon sm','aria-label':title,
  'aria-pressed':pressed==null?null:String(pressed),dataset:{tip:title},onclick:e=>{e.stopPropagation();run();}},icon(ic,'i sm'));
function flip(list,k) {
  change(()=>{
    const on=!list.every(m=>m[k]);
    for(const a of list) a[k]=on;
    if(on && list.includes(S.sel)) S.sel=null;
  });
}
function visibility(list) {
  const hidden=list.every(m=>m.hidden), locked=list.every(m=>m.locked);
  return [glyph(hidden?'eye-off':'eye',hidden?'Show':'Hide',()=>flip(list,'hidden'),hidden),
    glyph(locked?'lock':'lock-open',locked?'Unlock':'Lock',()=>flip(list,'locked'),locked)];
}
async function nameLayer(list,group=false,create=false) {
  const form=h('input',{class:'field',maxLength:60, 'aria-label':group?'Group name':'Layer name',
    value:create?'Group':group?list[0].groupName:list[0].layerName||markLabel(list[0])});
  const ask=dialog({title:create?'Group layers':group?'Rename group':'Rename layer',body:form,
    actions:[{label:'Cancel',value:false},{label:create?'Group':'Save',value:true,primary:true}]});
  form.focus(); form.select();
  form.onkeydown=e=>{if(e.key==='Enter') form.closest('dialog')?.querySelector('.primary')?.click();};
  if(!await ask || !list.every(a=>S.cur?.annotations.includes(a)))return;
  const title=form.value.trim();
  change(()=>{
    if(create) {
      S.cur.annotations=makeGroup(S.cur.annotations,new Set(list.map(m=>m.id)),uid(),title||'Group');
      S.sel=null; picks.clear();
    } else if(group) for(const a of list) a.groupName=title||'Group';
    else list[0].layerName=title;
  });
}
function toggle(a) {
  const set=groupMembers(S.cur.annotations,a), clear=set.every(m=>picks.has(m.id));
  for(const m of set) clear?picks.delete(m.id):picks.add(m.id);
  buildPanel();
  document.querySelectorAll('.layer').forEach(row=>{if(row.dataset.id===a.id) row.querySelector('input').focus({preventScroll:true});});
}
function reorder(from,to,above) {
  change(()=>{S.cur.annotations=moveLayer(S.cur.annotations,from,to,above);});
}
function row(a) {
  const label=a.layerName||markLabel(a);
  const use=e=>{if(e.ctrlKey||e.metaKey||e.shiftKey)toggle(a);else selectMark(a.hidden||a.locked?null:a);};
  const pick=h('input',{type:'checkbox',checked:picks.has(a.id),'aria-label':'Include '+label,
    onclick:e=>e.stopPropagation(),onchange:()=>toggle(a)});
  const el=h('div',{class:'layer',role:'option',draggable:true,tabIndex:0,'aria-selected':String(S.sel===a||picks.has(a.id)),
    dataset:{id:a.id},onclick:use,
    onkeydown:e=>{
      if(e.target!==el) return;
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();use(e);}
      if(e.key==='F2'){e.preventDefault();nameLayer([a]);}
      if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){
        e.preventDefault();e.stopPropagation();
        const marks=S.cur.annotations, step=e.key==='ArrowUp'?1:-1, target=marks[marks.indexOf(a)+step];
        if(target)reorder(a,target,step===1);
      }
    },
    ondragstart:e=>{dragged=a;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',label);el.classList.add('dragging');},
    ondragend:()=>{dragged=null;el.classList.remove('dragging');},
    ondragover:e=>{if(!dragged||dragged===a)return;e.preventDefault();const r=el.getBoundingClientRect();el.dataset.drop=e.clientY<r.top+r.height/2?'above':'below';},
    ondragleave:()=>{delete el.dataset.drop;},
    ondrop:e=>{e.preventDefault();e.stopPropagation();const up=el.dataset.drop==='above',moving=dragged;dragged=null;delete el.dataset.drop;if(moving)reorder(moving,a,up);}
  },pick,icon(TOOL[a.t]?.icon||'square','i sm grip'),h('span',{class:'grow',title:label},label),
  glyph('pencil','Rename layer',()=>nameLayer([a])),visibility([a]));
  return el;
}
function group(list) {
  if(!list[0].groupId) return row(list[0]);
  return h('section',{class:'layer-group'},h('div',{class:'layer-heading'},
    icon('folder-open','i sm'),h('span',{class:'grow',title:list[0].groupName},list[0].groupName || 'Group'),
    glyph('pencil','Rename group',()=>nameLayer(list,true)),visibility(list),
    glyph('unfold-vertical','Ungroup',()=>change(()=>splitGroup(list)))
  ),[...list].reverse().map(row));
}
// The same rows for the navigator, without the fields for making groups.
export const list = () => S.cur?.annotations.length ? [h('div', { class: 'layers', role: 'listbox', 'aria-label': 'Layers' }, blocks(S.cur.annotations).reverse().map(group))] : [h('p', { class: 'hint nav-hint' }, 'Nothing drawn yet. Pick a tool above the picture.')];
export function panel() {
  if(shot!==S.cur.id){picks.clear();shot=S.cur.id;}
  const marks=S.cur.annotations;
  const chosen=marks.filter(a=>picks.has(a.id));
  const actions=h('div',{class:'acts'},
    h('button',{class:'btn sm',disabled:chosen.length<2,onclick:()=>nameLayer(chosen,true,true)},icon('layers','i sm'),'Group'+(chosen.length?' ('+chosen.length+')':'')),
    chosen.length? [visibility(chosen),glyph('x','Clear selection',()=>{picks.clear();buildPanel();})]
    :h('button',{class:'btn ghost sm',onclick:()=>{for(const m of marks)picks.add(m.id);buildPanel();}},'Select all'));
  return [head('Layers',marks.length?'Check layers to group them. Drag or use Alt + ↑ / ↓ to reorder.':'Marks on the canvas appear here.'),
    marks.length>0 && sec('',actions,h('div',{class:'layers',role:'listbox','aria-label':'Marks','aria-multiselectable':'true'},blocks(marks).reverse().map(group)))];
}
