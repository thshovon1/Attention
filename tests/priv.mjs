import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'fs';
const ext = process.argv[2];
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,800'], permissions: ['clipboard-read', 'clipboard-write'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const page = ctx.pages()[0]; await page.goto('http://127.0.0.1:8765/privacy.html'); await page.bringToFront();
for (const [priv, mode] of [[false, 'visible'], [true, 'visible'], [true, 'full']]) {
  await sw.evaluate(p => chrome.storage.local.set({ privacy: p }), priv);
  const n0 = await sw.evaluate(async () => (await DB.all()).length);
  await sw.evaluate(m => go(m), mode);
  let f; for (let i = 0; i < 60 && !f; i++) { await page.waitForTimeout(250); f = await sw.evaluate(async n0 => { const a = await DB.all(); if (a.length <= n0) return null; a.sort((x, y) => y.created - x.created); const b = new Uint8Array(await a[0].src.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); }, n0); }
  fs.writeFileSync(`/tmp/priv_${priv}_${mode}.png`, Buffer.from(f, 'base64')); await page.waitForTimeout(1200);
}
console.log('leftover overlays:', await page.evaluate(() => document.querySelectorAll('[data-attn]:not([data-attn-card])').length));
await ctx.close();
