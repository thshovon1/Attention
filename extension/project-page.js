import { $, h, icon, dialog, toast, clock, menu } from './ui.js';
import { DB, REC, RecStore, ensureSafeIndex, makeThumb } from './db.js';
import { initPalette } from './palette.js';
import { signatures } from './kit-model.js';
import { listProjects, updateProject, cleanName } from './project-data.js';
import { chooseProject } from './projects.js';
import { saveBlob } from './save.js';

let active=null, projects=[], assets=new Map(), revision=0, category='all', search='';
const content=$('#content'), urls=new Map();
const fail=e=>toast(e.message || 'Couldn’t open this project.',{tone:'err'});
const run=fn=>async e=>{try {await fn(e);}catch(error){fail(error);}};
const button=(title,ic,fn,cls='')=>h('button',{type:'button',class:'btn '+cls,onclick:run(fn)},ic && icon(ic),title);
const bytes=n=>!n?'0 KB':n>1048576 ? (n/1048576).toFixed(1)+' MB' : Math.max(1,Math.round(n/1024))+' KB';
const projectURL=p=>'projects.html#'+p.id;
function switchTo(p){
  if(!p) return;
  location.hash=p.id;
  if(active?.id===p.id) refresh().catch(fail);
}
const make=async()=>switchTo(await chooseProject([],true));
$('#new').onclick=run(make);

async function refresh() {
  const n=++revision;
  await ensureSafeIndex();
  const [all,shots,recs,{projectLast4:last}]=await Promise.all([listProjects(),DB.summaries(),REC.summaries(),chrome.storage.local.get('projectLast4')]);
  if(n!==revision) return;
  projects=all;
  const id=location.hash.slice(1)||last;
  const p=projects.find(x=>x.id===id)||projects[0];
  if(p?.id!==active?.id) {category='all'; search='';}
  active=p;
  if(p) {
    if(p.id!==last) chrome.storage.local.set({projectLast4:p.id}).catch(()=>{});
    if(location.hash!=='#'+p.id) history.replaceState(null,'',projectURL(p));
  } else history.replaceState(null,'','projects.html');
  assets=new Map([...shots.map(x=>({...x,kind:'image'})),...recs.map(x=>({...x,kind:'video'}))].map(x=>[x.id,x]));
  $('#total').textContent=projects.length;
  $('#projects').replaceChildren(...projects.map(item=>h('button',{class:'project-nav','aria-current':item===p,onclick:()=>switchTo(item)},
    icon('layers'),h('b',{},item.name),h('span',{class:'nr tnum'},item.ids.length))));
  document.title=(p?.name || 'Projects')+' · Attention';
  release();
  if(!p) return content.replaceChildren(empty('Your first project','Keep related captures together and give them a shared style. Restore a backup or start with a new project.',button('New project','plus',make,'primary')));
  const list=p.ids.map(id=>assets.get(id)||{id,kind:'missing',name:'Missing capture'});
  const q=h('input',{type:'search',class:'field','aria-label':'Find project assets',placeholder:'Find an asset',value:search, oninput:()=>{search=q.value;renderCards();}});
  const grid=h('section',{class:'asset-grid','aria-label':'Project assets'});
  const more=button('','ellipsis',e=>menu(e.currentTarget,[
    {label:'Edit project',icon:'pencil',run:run(()=>edit(p))},
    {label:'Import reference images',icon:'image-plus',run:run(()=>importImages(p))},
    'sep',{label:'Delete project',icon:'trash-2',danger:true,run:run(()=>removeProject(p))}],{end:true}),'icon');
  more.setAttribute('aria-label','Project actions');more.setAttribute('aria-haspopup','menu');
  const filter=h('div',{class:'filter',role:'group','aria-label':'Asset type'});
  const summaryText=list.length+' '+(list.length===1?'asset':'assets')+' · '+bytes(list.reduce((n,x)=>n+(x.size||0)+(x.camSize||0),0));
  const styleText=[p.kit?.name,p.format!=='auto'?p.format:null].filter(Boolean).join(' · ');
  const missing=list.filter(x=>x.kind==='missing').length;
  content.replaceChildren(
    h('div',{class:'head'},
      h('div',{style:'min-width:0;max-width:100%'},h('h2',{title:p.name},p.name),
        h('div',{class:'sub tnum'},summaryText,button(styleText || 'Set project style','palette',()=>edit(p),'ghost sm'))),
      h('div',{class:'actions'},button('Back up','download',()=>backup(p)),button('Add captures','plus',()=>pick(p),'primary'),more)),
    ...(p.notes?[h('p',{class:'note'},p.notes)]:[]),
    ...(missing?[h('p',{class:'note',role:'status'},missing+' missing. Remove broken links or restore a backup.')]:[]),
    h('div',{class:'controls'},filter,h('span',{class:'grow'}),q),grid);
  function renderCards(){
    release();
    filter.replaceChildren(...[['all','All'],['image','Screenshots'],['video','Recordings']].map(([id,label])=>{
      const b=button(label,null,()=>{category=id;renderCards(); filter.querySelector('[aria-pressed=true]')?.focus();},'sm ghost');
      b.setAttribute('aria-pressed',String(category===id)); return b;
    }));
    const shown=list.filter(a=>(category==='all'||category===a.kind) && (a.name||a.title||'Untitled').toLowerCase().includes(search.toLowerCase().trim()));
    if(!shown.length) {
      const blank=list.length ? empty('No matching assets','Try another name or select All.') :
        empty('Add your first capture','Choose from the Library or import reference images. You can change the project style whenever you like.',
          h('div',{class:'actions'},button('Choose captures','plus',()=>pick(p),'primary'),button('Import images','upload',()=>importImages(p))));
      blank.style.gridColumn='1 / -1';grid.replaceChildren(blank);
    } else grid.replaceChildren(...shown.map(a=>assetCard(p,a)));
  }
  renderCards();
}
function empty(title,desc,action) {
  return h('div',{class:'empty'},h('div',{class:'stack','aria-hidden':true},h('i'),h('i'),h('div',{},icon('layers'))),h('h2',{},title),h('p',{},desc),action);
}
const images=new IntersectionObserver(changes=>{
  for(const {target:img,isIntersecting} of changes){
    const row=assets.get(img.dataset.id);
    if(isIntersecting && img.isConnected && row?.thumb && !urls.has(img)){
      const src=URL.createObjectURL(row.thumb); urls.set(img,src); img.src=src;
    } else if(!isIntersecting && urls.has(img)){
      URL.revokeObjectURL(urls.get(img));urls.delete(img);img.removeAttribute('src');
    }
  }
},{root:$('main'),rootMargin:'380px'});
function release(){images.disconnect();for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();}
function assetCard(p,a) {
  const isVid=a.kind==='video',missing=a.kind==='missing', title=a.name||a.title||'Untitled';
  let img=icon(missing?'circle-alert':a.masked?'shield-check':isVid?'film':'image');
  if(a.thumb && !a.masked){img=h('img',{alt:'',decoding:'async',dataset:{id:a.id}});images.observe(img);}
  const link=h(missing?'div':'a',missing?{}:{href:(isVid?'editor':'studio')+'.html#'+a.id,target:'_blank',rel:'noopener','aria-label':(isVid?'Edit video ':'Edit screenshot ')+title},
    h('div',{class:'thumb'},img,h('span',{class:'chip'},icon(isVid?'video':missing?'triangle-alert':'image','i sm'),
      missing?'Missing':isVid?clock(a.duration||0):a.masked?'Edited':a.w+' × '+a.h)),
    h('b',{class:'asset-title',title},title),
    h('div',{class:'meta'},missing?'Source no longer in Library':bytes(a.size+(a.camSize||0)),a.camSize?' · Editable camera':null));
  const more=button('','ellipsis',e=>menu(e.currentTarget,[
    ...(!missing?[{label:'Open in '+(isVid?'video editor':'Studio'),icon:'external-link',run:()=>link.click()}]:[]),
    {label:'Remove from project',icon:'x',run:run(async()=>{
      if(!missing && !await confirmAction('Remove from project?','The capture stays in the Library. Automatic cleanup can apply again if this was its only project.','Remove')) return;
      await updateProject(p.id,row=>{row.ids=row.ids.filter(id=>a.id!==id);});
    })}],{end:true}),'ghost icon sm');
  more.setAttribute('aria-label','Actions for '+title);
  return h('article',{class:'asset'},link,more);
}
function confirmAction(title,text,label) {
  return dialog({title,text,actions:[{label:'Cancel',value:false},{label,value:true,primary:true}]});
}
async function edit(p) {
  const {attentionBrandKits=[]}=await chrome.storage.local.get('attentionBrandKits');
  const choices=[null,...(p.kit?[p.kit]:[]),...attentionBrandKits,...signatures];
  const title=h('input',{class:'field',maxLength:80,value:p.name});
  const notes=h('textarea',{class:'field',value:p.notes||'',maxLength:6000,rows:4,placeholder:'References, decisions and next steps'});
  const kit=h('select',{class:'field'},choices.map((k,i)=>h('option',{value:i,selected:i===(p.kit?1:0)},k===null?'No shared kit':k.name+(p.kit && i===1?' (current)':''))));
  const format=h('select',{class:'field'},['auto','16:9','9:16','1:1','4:5','3:2','4:3','3:4'].map(f=>h('option',{value:f,selected:p.format===f},f==='auto'?'Original aspect ratio':f)));
  const body=h('div',{class:'project-form'},[['Name',title],['Brand kit',kit],['Preferred format',format],['Notes',notes]].map(([t,c])=>h('label',{},t,c)));
  if(!await dialog({title:'Edit project',text:'Use project style in an editor to apply the saved kit and format. Existing edits stay as they are until you apply it.',body,
    actions:[{label:'Cancel',value:false},{label:'Save changes',primary:true,value:true}]})) return;
  if(!cleanName(title.value)) throw Error('A project needs a name.');
  await updateProject(p.id,row=>Object.assign(row,{name:cleanName(title.value),kit:choices[+kit.value],format:format.value,notes:notes.value.trim()}));
}
async function removeProject(p) {
  if(await confirmAction('Delete “'+p.name+'”?','This removes the project and notes. Captures remain in the Library under their existing cleanup settings.','Delete project'))
    await updateProject(p.id,()=>false);
}
async function pick(p){
  const current=new Set(p.ids), available=[...assets.values()].filter(a=>!current.has(a.id)).sort((a,b)=>b.created-a.created);
  if(!available.length){
    if(await confirmAction('No other captures','All available captures are already linked. You can also add reference images.','Import images')) importImages(p);
    return;
  }
  const selected=new Set(), q=h('input',{class:'field',type:'search',placeholder:'Find by name','aria-label':'Find by name'});
  const rows=h('div',{class:'rows'}), count=h('span',{class:'muted',role:'status'},'0 selected');
  function paint(limit=60){
    const visible=available.filter(a=>(a.name||a.title||'Untitled').toLowerCase().includes(q.value.toLowerCase()));
    rows.replaceChildren(...visible.slice(0,limit).map(a=>h('label',{class:'choice'},h('input',{type:'checkbox',checked:selected.has(a.id),onchange:e=>{
      if(e.target.checked)selected.add(a.id);else selected.delete(a.id);count.textContent=selected.size+' selected';
    }}),icon(a.kind),h('span',{},a.name||a.title||'Untitled'))));
    if(visible.length>limit) rows.append(button('Show more',null,()=>paint(limit+60),'ghost sm'));
    if(!visible.length) rows.textContent='No matching assets.';
  }
  q.oninput=()=>paint();paint();
  if(await dialog({title:'Add captures',body:h('div',{class:'picker'},q,rows,count),actions:[{label:'Cancel',value:false},{label:'Add to project',value:true,primary:true}]}) && selected.size)
    await updateProject(p.id,row=>{row.ids=[...new Set([...row.ids,...selected])];});
}
function importImages(p){
  const files=h('input',{type:'file',multiple:true,accept:'image/png,image/jpeg,image/webp'});
  files.onchange=run(async()=>{
    const records=[];
    for(const f of files.files){
      if(!['image/png','image/jpeg','image/webp'].includes(f.type)) throw Error('Choose PNG, JPEG or WebP images.');
      const bmp=await createImageBitmap(f);
      try {
        if(bmp.width*bmp.height>80000000) throw Error('A reference image exceeds 80 megapixels.');
        records.push({id:crypto.randomUUID(),src:f,name:f.name,title:f.name,created:Date.now(),w:bmp.width,h:bmp.height,dpr:1,thumb:await makeThumb(bmp),annotations:[]});
      } finally {bmp.close();}
    }
    if(records.length){
      await RecStore.importAssets(records);
      try{await updateProject(p.id,row=>{row.ids.push(...records.map(r=>r.id));});}
      catch(e){await Promise.allSettled(records.map(r=>DB.del(r.id)));throw e;}
    }
  });
  files.click();
}
async function operation(title, work){
  const ctl=new AbortController(),d=$('#operation'),bar=$('#progress'),cancel=$('#cancel'),note=$('#jobstatus');
  $('#jobtitle').textContent=title; note.textContent='Checking files…'; bar.removeAttribute('value');cancel.disabled=false;
  cancel.onclick=()=>ctl.abort();d.oncancel=e=>{e.preventDefault();if(!cancel.disabled) ctl.abort();};
  d.showModal();
  try{
    return await work(ctl.signal,(done,total)=>{
      if(total) bar.value=done/total;
      note.textContent=bytes(done)+' of '+bytes(total);
    },()=>{ctl.signal.throwIfAborted();cancel.disabled=true;note.textContent='Finishing…';});
  } catch(e){if(!ctl.signal.aborted) throw e;}
  finally{d.close();}
}
async function backup(p){
  if(!await confirmAction('Back up this project?','This private archive includes original media, camera tracks, text and editing history. It can reveal cropped or obscured details. Keep it somewhere safe.','Create backup')) return;
  const {packProject,collectProject}=await import('./project-archive.js');
  await operation('Creating backup',async(signal,report,finish)=>{
    const file=await packProject(await collectProject(p),signal,report);
    finish();await saveBlob(file,p.name+'.attention');
  });
}
$('#restore').onclick=()=>$('#source').click();
$('#source').onchange=run(async e=>{
  const file=e.target.files[0];e.target.value=''; if(!file)return;
  const {unpackProject,installProject}=await import('./project-archive.js');
  const data=await operation('Checking backup',(s,r)=>unpackProject(file,s,r));
  if(!data)return;
  const estimate=await navigator.storage.estimate().catch(()=>({}));
  if(estimate.quota && estimate.quota-estimate.usage<file.size) throw Error('Free up local storage before restoring this backup.');
  if(!await confirmAction('Restore “'+data.project.name+'”?','Only restore backups you trust. '+data.assets.length+' items will be added as separate copies. Existing projects stay unchanged.','Restore copies'))return;
  const p=await operation('Restoring project',async(s,r,finish)=>{finish();return installProject(data);});
  switchTo(p);toast('Restored as a new project.',{tone:'ok'});
});
initPalette({trigger:'#recover-exports',actions:()=>[{id:'project-new',group:'Projects',title:'New project',icon:'plus',run:make},
  ...projects.map(p=>({id:'project-'+p.id,group:'Projects',title:p.name,icon:'layers',run:()=>switchTo(p)}))]});
addEventListener('hashchange',run(refresh));
const changes=new BroadcastChannel('attention-library-v4');
let refreshTimer;
changes.onmessage=({data})=>{
  if(!active?.ids.includes(data?.id))return;
  for(const [img,url] of urls) if(img.dataset.id===data.id) {
    img.removeAttribute('src'); URL.revokeObjectURL(url); urls.delete(img);
  }
  const row=assets.get(data.id);
  if(row){row.thumb=null;row.masked=true;}
  clearTimeout(refreshTimer);
  if(!document.hidden) refreshTimer=setTimeout(()=>refresh().catch(fail),180);
};
addEventListener('pagehide',release);
addEventListener('pageshow',e=>{if(e.persisted)refresh().catch(fail);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh().catch(fail);});
chrome.storage.onChanged.addListener((change,area)=>{if(area==='local' && change.projects4)refresh().catch(fail);});
refresh().catch(fail);
