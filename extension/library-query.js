// One worker per active Library search. Query tokens prevent older keystrokes
// from replacing newer results. Terminate it after indexing becomes idle.
export function searchClient(failed) {
  let worker, idle, seq=0, pending=null;
  const release = () => {
    clearTimeout(idle); worker?.terminate(); worker=null;
    pending?.(null); pending=null;
  };
  const error = () => {
    pending?.(new Map()); pending=null;
    release(); failed();
  };
  function search(terms) {
    clearTimeout(idle);
    pending?.(null);
    return new Promise(resolve => {
      pending=resolve;
      try {
        if (!worker) {
          const w=worker=new Worker(new URL('./library-search.worker.js',import.meta.url),{type:'module'});
          w.onerror=e=>{e.preventDefault(); if(worker===w) error();};
          w.onmessageerror=()=>{if(worker===w) error();};
          w.onmessage=({data})=>{
            if (worker!==w || data.seq!==seq) return;
            if (data.error) { error(); return; }
            pending?.(data.results || new Map()); pending=null;
            idle=setTimeout(release,90000);
          };
        }
        worker.postMessage({terms,seq:++seq});
      } catch { error(); }
    });
  }
  return {search, release};
}
export function matchesTerms(terms, head, result) {
  return terms.every((t,bit)=>head.includes(t) || result?.hits.includes(bit));
}
