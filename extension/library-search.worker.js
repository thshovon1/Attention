import { DB, REC } from './db.js';
import { buildIndex } from './library-index.js';

let index;
self.onmessage = async ({data:{seq, terms}}) => {
  try {
    index ||= Promise.all([DB.searchText(), REC.searchText()]).then(([shots, videos]) =>
      buildIndex([...shots.filter(r => r.visibleV4), ...videos]));
    const content = await index;
    self.postMessage({seq, results:terms?.length ? content.search(terms) : null});
  } catch {
    index=null;
    self.postMessage({seq,error:true});
  }
};
