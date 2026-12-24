// Run with node tests/library3.mjs. Uses Node's Blob and Web Crypto and a
// standard ZIP reader. No browser, personal data or network is needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DB, REC, makeName } from '../extension/db.js';
import { fingerprint } from '../extension/library.duplicates.js';
import { zipBlobs } from '../extension/zip.js';

const camera = new Blob(['independent camera']), source = new Blob(['main']);
const rec = REC.summary({id:'v', blob:source, camBlob:camera, transcript:[{t0:0, text:'test'}], events:[{x:.1}], created:12});
assert.equal(rec.size, source.size);
assert.equal(rec.camSize, camera.size);
assert.equal(rec.hasTranscript,true);
for (const key of ['camBlob','blob','events','transcript']) assert.equal(key in rec, false);
const shot = DB.summary({id:'s', src:source, versions:[{src:source}], text:[{s:'test'}], live:{sel:'h1'}});
assert.equal(shot.versions,1);
assert.equal(shot.live,true);
for(const key of ['src','settings','text','annotations']) assert.equal(key in shot,false);
assert.equal(makeName('{title}',{title:'A/B'}),'A-B');

const batch = new AbortController(), cancelled = AbortSignal.abort();
const a = new Uint8Array(1048576);
const left = new Blob([a, 'x']), right = new Blob([a,'y']);
assert.equal(await fingerprint(left, batch.signal), await fingerprint(left.slice(), batch.signal));
assert.notEqual(await fingerprint(left, batch.signal), await fingerprint(right, batch.signal));
await assert.rejects(fingerprint(left, cancelled), {name:'AbortError'});

const progress = [];
async function* files() {
  yield {name:'শুরু.png', blob:source};
  yield {name:'শুরু.png', blob:camera};
  yield {name:'../other', blob:left};
}
const archive = await zipBlobs(files(), {progress: n => progress.push(n)});
assert.deepEqual(progress, [1,2,3]);
const verify = spawnSync('python3', ['-c', `import io,sys,zipfile
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
assert z.namelist()==['শুরু.png','শুরু (2).png','-other'],z.namelist()
assert z.read('শুরু.png')==b'main'
assert z.read('শুরু (2).png')==b'independent camera'
assert z.read('-other')==bytes(1048576)+b'x'
`], {input:Buffer.from(await archive.arrayBuffer())});
assert.equal(verify.status, 0, String(verify.stderr));
await assert.rejects(zipBlobs(files(),{signal:cancelled}), {name:'AbortError'});
await assert.rejects(zipBlobs(files(),{signal:batch.signal, progress:()=>batch.abort()}),{name:'AbortError'});
console.log('PASS Library 3 lightweight summaries, separate media, hashes, ZIP integrity, Unicode, names and cancellation');
