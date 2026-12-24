// Optional real Chromium smoke check. Work only in a new temporary test profile.
import { chromium } from './pw.mjs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'dist');
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,
  args:['--disable-extensions-except='+root,'--load-extension='+root]});
const errors=[];
try {
  const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker');
  const origin=sw.url().split('/').slice(0,3).join('/');
  const page=ctx.pages()[0]||await ctx.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/projects.html');
  await page.getByRole('button',{name:'New project',exact:true}).first().click();
  await page.getByRole('textbox',{name:'Project name'}).fill('Quality check');
  await page.getByRole('button',{name:'Create project'}).click();
  await page.getByRole('heading',{name:'Quality check'}).waitFor();
  const shot=await page.evaluate(async()=>{
    const {DB}=await import('./db.js');
    const canvas=new OffscreenCanvas(640,360),c=canvas.getContext('2d');
    c.fillStyle='#116eff';c.fillRect(0,0,640,360);
    const id=crypto.randomUUID(),src=await canvas.convertToBlob();
    await DB.put({id,src,thumb:src,title:'Smoke test',name:'Smoke test',created:Date.now(),w:640,h:360,dpr:1,annotations:[],text:[{x:12,y:32,w:80,h:16,s:'island'}]});
    return id;
  });
  await page.reload();
  await page.getByRole('button',{name:'Add captures'}).click();
  await page.getByRole('checkbox',{name:'Smoke test'}).check();
  await page.getByRole('button',{name:'Add to project'}).click();
  await page.getByRole('link',{name:'Edit screenshot Smoke test'}).waitFor();
  await page.goto(origin+'/library.html');
  await page.locator('#q').fill('island');
  await page.locator('.hit mark').first().waitFor();
  await page.goto(origin+'/studio.html#'+shot);
  await page.getByRole('button',{name:'Formats and framing'}).click();
  assert.equal(await page.locator('.variant-card').count(),6);
  await page.keyboard.press('Escape');
  await page.goto(origin+'/popup.html');
  await page.waitForSelector('#recent img');
  await page.locator('#density').click();
  assert.equal(await page.locator('#density').getAttribute('aria-pressed'),'true');
  assert.deepEqual(errors,[]);
  console.log('PASS temporary Chromium profile, Projects, search worker, Studio formats and compact popup');
} finally {await ctx.close();}
