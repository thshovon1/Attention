// Run with node tests/motion3.mjs. No real webcam, browser or network required.
import assert from 'node:assert/strict';
import { cameraDefaults, cameraRect, cameraVisible, paintCamera, focusOf, putPoint, curve, FrameCache } from '../extension/editor-motion.js';

const rec = {camBlob:new Blob(['sample']), camera:{bubble:{x:.95,y:.01,size:'l'}}};
const cam = cameraDefaults(rec);
assert.equal(cameraDefaults({}), null);
assert.equal(cam.size,34);
assert(cam.mirror && cam.show);
for (const shape of ['circle','square','wide']) {
  for (const [W,H] of [[1920,1080],[1080,1920],[256,256]]) {
    for (const x of [0,.1,.5,.9,1]) for (const y of [0,.1,.5,.9,1]) {
      const z=cameraRect({...cam,x,y,shape,size:65},W,H);
      assert(z.x>=0 && z.y>=0 && z.x+z.w<=W && z.y+z.h<=H);
    }
  }
}
const events=[{t:1,layout:'none'},{t:2,layout:'bubble'},{t:5,layout:'none'}];
assert.deepEqual([null,0,.99,1,1.9,2,2.8,5,100].map(t=>cameraVisible(cam,events,t)),[false,true,true,false,false,true,true,false,false]);
assert.equal(cameraVisible({...cam,show:false},events,3),false);
const calls=[];
const context = new Proxy({}, { get: (_,name) => (...args) => calls.push([name,...args]) });
assert.equal(paintCamera(context,cam,1920,1080,null),null);
const source={displayWidth:640,displayHeight:480};
assert.deepEqual(paintCamera(context,cam,1920,1080,source),cameraRect(cam,1920,1080));
assert.deepEqual(calls.find(row=>row[0]==='scale'), ['scale',-1,1]);
assert.equal(calls.find(row=>row[0]==='drawImage')[1],source);
assert.equal(calls.filter(row=>row[0]==='save').length,calls.filter(row=>row[0]==='restore').length);
for (const kind of ['linear','smooth','cinema','swift']) {
  assert.equal(curve(-1,kind),0);
  assert.equal(curve(2,kind),1);
  for (let i=1;i<=100;i++) assert(curve(i/100,kind)>=curve((i-1)/100,kind));
}
const z={t0:2,t1:4,fx:.5,fy:.5,glide:1,ease:'linear'};
putPoint(z,3,1,0,30); putPoint(z,10,0,1,30);
assert.deepEqual(z.pts.map(x=>x.t),[2,3,4]);
assert.deepEqual(focusOf(z,2.5),[.75,.25]);
assert.deepEqual(focusOf(z,3.5),[.5,.5]);
putPoint(z,3.01,.4,.4,30);
assert.equal(z.pts.length,3);
assert.deepEqual(focusOf(z,5),[0,1]);
const cache=new FrameCache(800), closed=[];
for(const t of [2,1,3,4]) {
  if (t===3) assert.equal(cache.near(2,.02).id,2);
  cache.put(t,{width:10,height:10,id:t,close(){closed.push(t);}});
}
assert.deepEqual(cache.t,[3,4]);
assert.equal(cache.bytes,800);
assert.deepEqual(closed,[1,2]);
assert.equal(cache.near(0,.01),null);
cache.clear(); assert.equal(cache.bytes,0); assert.deepEqual(closed,[1,2,3,4]);
console.log('PASS editable camera visibility, geometry, mirroring, focus curves, path editing and thumbnail cache');
