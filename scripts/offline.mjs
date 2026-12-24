// Installs the browser-native ES modules together with the original MediaPipe bundle.
// This target is reproducible with Node alone; Vite can also rebuild the camera worker from source.
import {cpSync, readFileSync, writeFileSync, readdirSync, rmSync, mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..'), dist=join(root,'dist'), src=join(root,'extension');
const verify=JSON.parse(readFileSync(join(root,'offline/checksums.json')));
for(const [n,digest] of Object.entries(verify)) if(createHash('sha256').update(readFileSync(join(root,'offline',n))).digest('hex')!==digest) throw new Error('Unexpected runtime contents in '+n);
rmSync(dist,{recursive:true,force:true});
mkdirSync(dist);
cpSync(join(src,'public'),dist,{recursive:true});
cpSync(join(root,'offline/mediapipe'),join(dist,'mediapipe'),{recursive:true});
cpSync(join(root,'offline/camfx.worker.js'),join(dist,'camfx.worker.js'));
for(const entry of readdirSync(src)){
  if(entry==='camfx.worker.js'||!entry.match(/\.(html|js|css)$/))continue;
  const body=readFileSync(join(src,entry),'utf8');
  writeFileSync(join(dist,entry),body);
}
const manifest=JSON.parse(readFileSync(join(dist,'manifest.json')));
console.log('Built',manifest.name,manifest.version,'using offline runtime.');
