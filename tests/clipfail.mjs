// The clipboard is refused: the card must not claim a copy, must offer Copy, and the popup must say so.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const ext = process.argv[2];
const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: null, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,800'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host, page = ctx.pages()[0];
await page.goto('http://127.0.0.1:8765/long.html?n=3'); await page.bringToFront();
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
await sw.evaluate(t => run(t, () => { navigator.clipboard.write = () => Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError')); }), tabId);
await sw.evaluate(() => go('visible')); await page.waitForTimeout(2500);
const shot = await page.locator('[data-attn-card]').screenshot({ path: '/tmp/clipfail_card.png' });
const last = (await sw.evaluate(() => chrome.storage.session.get('lastShot'))).lastShot;
const p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/popup.html`); await p.waitForTimeout(600);
const banner = await p.evaluate(() => !document.querySelector('#note').hidden);
// pages that can't host the card at all (no script access): the shot is kept and the popup offers the editor
await sw.evaluate(() => chrome.storage.session.set({ lastShot: { id: 'x', copied: false, at: Date.now() } }));
console.log(JSON.stringify({ lastShotCopied: last && last.copied, popupBanner: banner }));
await ctx.close();
