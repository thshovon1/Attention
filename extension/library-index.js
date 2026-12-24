// The worker holds plain visible text. An inverted 3-character index narrows
// substring queries without changing partial-word matches. Common chunks are
// skipped when their lists get long. Exact verification always runs afterward.
const MAX_POSTINGS = 1_500_000, MAX_CHUNKS = 90000, PER_CHUNK = 1800;
function excerpt(rec,term) {
  const lines = rec.transcript || [{text:rec.words}];
  for (const line of lines) {
    const p = line.text.toLowerCase().indexOf(term);
    if (p < 0) continue;
    const from = Math.max(0,p-32), end = from+132;
    return {snippet:(from ? '…' : '') + line.text.slice(from,end).replace(/\s+/g,' ') + (line.text.length>end ? '…' : ''), t0:line.t0, term};
  }
  return {};
}

export function buildIndex(records, budget=MAX_POSTINGS) {
  const postings = new Map(), docs = [];
  let available=budget, firstUnindexed=0;
  for (const rec of records) {
    if (!rec.transcript && !rec.visibleV4) continue;
    const text = (rec.words || rec.transcript?.map(t=>t.text).join('\n') || '').toLowerCase();
    if (!text) continue;
    const id = docs.length;
    docs.push({text,rec});
    // On very large Libraries, index a bounded prefix of the corpus and
    // scan only the remainder inside the worker. Never drop a result.
    if (available <= 0 || postings.size >= MAX_CHUNKS) continue;
    for (let i=0; i+2<text.length; i++) {
      const tri = text.slice(i,i+3);
      let list = postings.get(tri);
      if (list === null) continue;
      if (!list) {
        if (postings.size >= MAX_CHUNKS || available <= 0) break;
        postings.set(tri,list=[]);
      }
      if (list.at(-1) === id) continue;
      if (list.length >= PER_CHUNK) postings.set(tri,null);
      else { list.push(id); available--; }
      if (available <= 0 || postings.size >= MAX_CHUNKS) break;
    }
    if (available > 0 && postings.size < MAX_CHUNKS) firstUnindexed++;
  }
  function search(terms) {
    const matches = new Map();
    for (let bit=0;bit<terms.length;bit++) {
      const t = terms[bit];
      let best = null;
      for (let i=0;i+2<t.length;i++) {
        const list = postings.get(t.slice(i,i+3));
        if (list === null) continue;
        if (!list) { best=[]; break; }
        if (!best || best.length>list.length) best=list;
      }
      const visit = i => {
        const {text,rec}=docs[i];
        if (!text.includes(t)) return;
        let result=matches.get(rec.id);
        if (!result) matches.set(rec.id,result={hits:[],...excerpt(rec,t)});
        result.hits.push(bit);
      };
      if (best) for (const index of best) { if (index < firstUnindexed) visit(index); }
      for(let i=best ? firstUnindexed : 0; i<docs.length; i++) visit(i);
    }
    return matches;
  }
  return { search, size:docs.length, indexed:firstUnindexed };
}
