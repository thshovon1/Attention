// Finds Playwright: a project install first, then $PLAYWRIGHT_PATH, then common global locations.
import { createRequire } from 'module';
const req = createRequire(import.meta.url);
const tries = ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node-tools/node_modules/playwright', '/opt/npm-tools/node_modules/playwright'].filter(Boolean);
let pw;
for (const t of tries) { try { pw = req(t); break; } catch { } }
if (!pw) throw new Error('Playwright not found. Install it or set PLAYWRIGHT_PATH.');
export const { chromium } = pw;
