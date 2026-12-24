// Small entry shared by Library and the dedicated project page.
import { h, dialog, toast, unsaved } from './ui.js';
import { newProject, addProject, updateProject, listProjects, cleanName } from './project-data.js';

export function projectActions(ids) {
  return ids.length ? [{icon:'layers',label:'Add to project…', run:()=>chooseProject(ids)}] : [];
}
export async function chooseProject(ids=[], forceNew=false) {
  try {
    const projects=forceNew?[]:await listProjects();
    const select=h('select',{class:'field','aria-label':'Destination project'},
      projects.map(p=>h('option',{value:p.id},p.name)),h('option',{value:''},'Create a new project'));
    const input=h('input',{class:'field',maxLength:80,placeholder:'Project name','aria-label':'Project name',autocomplete:'off'});
    const body=h('div',{style:'display:grid;gap:10px'},projects.length?select:null,input);
    function sync(){input.hidden=!!select.value;if(!input.hidden)input.focus();}
    select.onchange=sync;
    const answer=dialog({title:projects.length?'Add to project':'New project',
      text:ids.length?ids.length+' selected. Project assets are protected from automatic cleanup.':'Link screenshots and recordings, set a shared style and keep a local backup.',
      body,actions:[{label:'Cancel',value:false},{label:projects.length?'Add':'Create project',value:true,primary:true}]});
    sync();
    input.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing) input.closest('dialog').querySelector('.btn.primary').click();};
    if(!await answer) return;
    const into=select.value, named=cleanName(input.value), put=async()=>{
      const p=into ?
        await updateProject(into, row=>{row.ids=[...new Set([...row.ids,...ids])];}) :
        await addProject(newProject(named,ids));
      if(ids.length) toast('Added to '+p.name,{tone:'ok',action:{label:'Open',run:()=>location.assign('projects.html#'+p.id)}});
      return p;
    };
    // What was chosen is kept, so trying again needs no second trip through the dialog.
    const attempt=()=>put().catch(err=>{unsaved(err.message || 'Couldn’t save project.',attempt);});
    return await attempt();
  } catch(err) {toast(err.message || 'Couldn’t save project.',{tone:'err'});}
}
