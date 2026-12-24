// One worker per active Library search. Query tokens prevent older keystrokes
// from replacing newer results. Terminate it when idle: the index is on disk.
// A long search reports what it has so far through `more`.
export function searchClient(failed) {
  let worker, idle, seq=0, pending=null, found=new Map(), known=null, quotes=new Map();
  const release = () => {
    clearTimeout(idle); worker?.terminate(); worker=null; known=null; for (const q of quotes.values()) q.done(new Map()); quotes.clear();
    pending?.(null); pending=null;
  };
  const error = () => {
    pending?.(new Map()); pending=null;
    release(); failed();
  };
  let further=null;
  // `order` is { mark, keys() }: the list as it is shown. It only travels when its mark is new to this worker.
  function start() {
    if (worker) return worker;
    const w=worker=new Worker(new URL('./library-search.worker.js',import.meta.url),{type:'module'});
    w.onerror=e=>{e.preventDefault(); if(worker===w) error();};
    w.onmessageerror=()=>{if(worker===w) error();};
    w.onmessage=({data})=>{
      if (data.quote) { const q=quotes.get(data.quote[0]); quotes.delete(data.quote[0]); q?.done(data.words); return; }
      if (worker!==w || data.seq!==seq) return;
      if (data.error) { error(); return; }
      if (data.ids) for (const id of data.ids.split('\n')) found.set(id,data.words?.get(id) || null);
      for (const [id,m] of data.results || []) found.set(id,m);
      if (data.partial) { if (data.draw) further?.(found); return; }
      for (const id of data.gone || []) found.delete(id);
      pending?.(found); pending=null; rest();
    };
    return w;
  }
  const rest=()=>{clearTimeout(idle); idle=setTimeout(release,90000);};
  // The words around a match, for results that came without them.
  function quote(keys, terms) {
    if (!keys.length) return Promise.resolve(new Map());
    return new Promise(done=>{ quotes.set(keys[0],{done}); try { start().postMessage({quote:keys,terms}); if (!pending) rest(); } catch { quotes.delete(keys[0]); done(new Map()); } });
  }
  function search(terms, more=null, {order=null, heads=null}={}) {
    clearTimeout(idle);
    pending?.(null); further=more; found=new Map();
    return new Promise(resolve => {
      pending=resolve;
      try {
        start(); const m={terms,seq:++seq}; if (heads) m.heads=heads;
        if (order && order.mark!==known) { m.order=order.keys(); known=order.mark; }
        worker.postMessage(m);
      } catch { error(); }
    });
  }
  return {search, quote, release};
}
export function matchesTerms(terms, head, result) {
  return terms.every((t,bit)=>head.includes(t) || result?.hits.includes(bit));
}
