// Test the standalone, serializable preparation routine without a browser.
// Simulates a document, paints and timers. This checks scheduling, not elapsed time.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('async function prepPage('), source.indexOf('const b64blob'));
const run = async ({ scripted = false, slow = false, cancel = false } = {}) => {
  const timers = [], scrolls = [];
  const lazy = { loading: 'lazy', naturalWidth: 80, currentSrc: 'photo', complete: false, async decode(){ this.complete = true; } };
  const bar = { style:{} };
  const document = {
    documentElement:{ scrollHeight:15000 }, scripts:scripted ? [{}] : [], fonts:{status:'loaded', ready:Promise.resolve()},
    readyState:'complete', images:slow ? [lazy] : [],
    querySelectorAll: () => slow ? [lazy] : [], querySelector: k => k.includes('attn-prog') ? {children:[null,{firstChild:bar}]} : null,
    getAnimations: () => [{ playState:'running', effect:{ target:{ closest:()=>true }, getTiming:() => ({iterations:1}) } }]
  };
  const window = {
    scrollTo({top}) {
      scrolls.push(top);
      if (top > 0 && slow) assert.equal(lazy.loading, 'eager');
      if (top > 0 && cancel) window.__attnStop = true;
    }
  };
  const prep = runInNewContext(code + '\nprepPage', {
    performance, window, document, innerHeight:900,
    setTimeout(fn, t) { timers.push(t); setImmediate(fn); },
    requestAnimationFrame(fn) { queueMicrotask(fn); }
  });
  const result = await prep(6000, 80000);
  assert.equal(result.h, 15000);
  assert.equal(result.stopped, cancel);
  assert.equal(lazy.loading, 'lazy');
  assert.equal(scrolls.at(-1), 0);
  if (slow && !cancel) assert(lazy.complete);
  return {timers, scrolls};
};
const plain = await run(), scripted = await run({scripted:true}), lazy = await run({slow:true}), cancelled = await run({scripted:true,cancel:true});
assert.deepEqual(plain.scrolls,[0]);
assert(scripted.scrolls.length > 10);
assert(!scripted.timers.some(t => [70,200,250].includes(t)));
assert(lazy.timers.includes(70)); assert(lazy.timers.includes(250));
assert.equal(cancelled.scrolls.length,2);
console.log('Page preparation passed. Static fast path, scripted viewport sweep, lazy resources, animation filtering and early stop.');
