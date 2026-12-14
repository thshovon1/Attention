// Finds Playwright: a project install first, then $PLAYWRIGHT_PATH, then common global locations.
import { createRequire } from 'module';
const req = createRequire(import.meta.url);
const tries = ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node-tools/node_modules/playwright', '/opt/npm-tools/node_modules/playwright'].filter(Boolean);
let pw;
for (const t of tries) { try { pw = req(t); break; } catch { } }
if (!pw) throw new Error('Playwright not found. Install it or set PLAYWRIGHT_PATH.');
export const { chromium } = pw;
// TEMP (studio debugging): print the message of an uncaught failure so CI logs show it.
process.on('uncaughtException', e => { console.log('Error: ' + String(e?.message || e).split('\n').slice(0, 16).join(' | ')); process.exit(1); });
