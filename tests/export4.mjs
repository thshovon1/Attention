// Run with Node 22+. Pass --media when ffmpeg with libx264 and libvpx is available.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {verifyExport} from '../extension/export-verify.js';
import {makeZip} from '../extension/zip.js';
import {framesAt} from '../extension/export-reader.js';
import {mixMusic} from '../extension/export-audio.js';
import {claimExport, checkpointOf, restoreExport} from '../extension/export-journal.js';

const rec={id:'abc', created:10, blob:new Blob(['screen']), camBlob:new Blob(['camera']),
  music:new File(['music'],'music.mp3',{lastModified:200})};
const state = { rec, camera:{show:true}, formats:{custom:{width:1000,height:600}}, music:{vol:.4,duck:true},
  segs:[{s:8,e:20,rate:1}], tr:[{text:'hello',t0:0,t1:1}] };
const job = {type:'job',uid:'xyz',state,kind:'mp4',name:'Test',options:{view:'custom'},noMerge:false};
const checkpoint = structuredClone(checkpointOf(job,500));
assert.equal(checkpoint.body.state.rec, undefined);
assert.equal(checkpoint.body.state.blob, undefined);
assert.equal(checkpoint.head.recording,'abc');
assert.deepEqual(restoreExport(checkpoint,rec,600),job);
job.state.tr[0].text='changed';
assert.equal(restoreExport(checkpoint,rec,600).state.tr[0].text,'hello');
assert.throws(()=>restoreExport(checkpoint,rec,500+86400000),/no longer/);
assert.throws(()=>restoreExport(checkpoint,{...rec,created:11},600),/recording/);
assert.throws(()=>restoreExport(checkpoint,{...rec,camBlob:null},600),/recording/);
assert.throws(()=>restoreExport(checkpoint,{...rec,music:null},600),/music/);
assert.throws(()=>restoreExport(checkpoint,null,600),/recording/);
assert.throws(()=>restoreExport({body:checkpoint.body},rec,600),/no longer/);
if(navigator.locks){
  const release=await claimExport('mock');
  assert.equal(await claimExport('mock'),null);
  release();
}
console.log('PASS immutable job restart, missing and replaced sources, expiry, no duplicated media');

for (const mode of ['seek','bad-index','late']) {
  const starts=[],times=[],closed=[];
  let opened=0;
  class Sink {
    async *samples(t) {
      starts.push(t);
      if (mode==='bad-index' && t!=null) throw Error('missing key');
      for(let i=t==null?0:Math.floor(t)+(mode==='late'?1:0);i<60;i++){
        opened++; let disposed=false;
        yield {timestamp:i,close(){assert(!disposed);disposed=true;closed.push(i)}};
      }
    }
  }
  for await (const sample of framesAt({VideoSampleSink:Sink},{},[35.25,35.6,20.6,21.25,40.7,.4])) times.push(sample.timestamp);
  assert.deepEqual(times,[35,35,20,21,40,0]);
  assert.equal(closed.length,opened);
  if(mode==='seek'){assert.deepEqual(starts,[35.25,20.6,40.7,undefined]);assert(opened<=10);}
  else assert.deepEqual(starts,[35.25,undefined,undefined,undefined]);
}
console.log('PASS indexed decoder jumps, fallback for bad or late ranges, frame release');

const rate=1000,count=4000;
function audio(n,impl){
  const bands=[0,1].map(i=>Float32Array.from({length:n},(_,k)=>impl(k,i)));
  return {numberOfChannels:2,length:n,getChannelData:i=>bands[i]};
}
const music=audio(100,()=>.4);
async function mix(duck,size) {
  async function* source(){
    for(let p=0;p<count;p+=size) yield audio(Math.min(size,count-p),(k,i)=>i===0&&p+k<600?.15:0);
  }
  const out=[];
  for await (const b of mixMusic(source(),rate,2,music,.5,count,duck)) out.push(...b.getChannelData(1));
  return out;
}
const left=await mix(true,17), right=await mix(false,25);
assert.deepEqual(left,await mix(true,count));
assert.equal(left.length,count);
assert(Math.abs(left[500]-.044)<.001);
assert(Math.abs(right[500]-.2)<.001);
assert(left[700]<.05 && left[2400]>.198 && left.at(-1)<.001);
console.log('PASS stereo music ducking, attack, hold, release, fade and block continuity');

const video=()=>{throw Error('No media should be opened in this test');};
const check=(blob,kind,stats)=>verifyExport({blob,stats},kind,video);
await assert.rejects(check(new Blob(),'png',{}));
await assert.rejects(check(new Blob(['oops']),'captions',{cues:2}));
await assert.rejects(check(new Blob(['not a GIF']),'gif',{}));
await check(new Blob(['<!doctype html><html></html>']),'html',{});
await assert.rejects(check(new Blob(['<!doctype html><html>']),'html',{}));
const guide=makeZip([{name:'guide.md',data:new Uint8Array([42])},{name:'images/step-01.jpg',data:new Uint8Array(60)}]);
await check(guide,'guide',{steps:1});
await assert.rejects(check(guide,'guide',{steps:2}));
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKqwAAAAASUVORK5CYII=', 'base64')]);
await check(png,'png',{w:1,h:1});
await assert.rejects(check(png,'png',{w:5,h:1}));
await assert.rejects(check(png.slice(0,png.size-12),'png',{w:1,h:1}));
console.log('PASS checks for missing, malformed and truncated artifacts');

if(process.argv.includes('--media')){
  const mb=()=>import('../extension/mb.min.js');
  for(const type of ['mp4','webm']) {
    const args=['-v','error','-f','lavfi','-i','color=size=160x120:rate=24:duration=1','-f','lavfi','-i','sine=d=1','-c:v',type==='mp4'?'libx264':'libvpx',
      ...type==='mp4'?['-movflags','frag_keyframe+empty_moov']:[],'-f',type,'pipe:1'];
    const data=execFileSync('ffmpeg',args);
    const blob=new Blob([data],{type:'video/'+type});
    const stats={width:160,height:120,duration:1,audio:true};
    await verifyExport({blob,stats},type,mb);
    await assert.rejects(verifyExport({blob,stats:{...stats,width:1}},type,mb),/size/);
    await assert.rejects(verifyExport({blob,stats:{...stats,duration:11}},type,mb),/duration/);
    await assert.rejects(verifyExport({blob:blob.slice(0,48,blob.type),stats},type,mb));
    console.log('PASS real',type,'container reinspection with audio, dimensions, duration, corruption');
  }
}
