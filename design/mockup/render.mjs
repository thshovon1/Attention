// Renders every mockup in dark and light at 2x into design/mockup/out/.
// Pages are served over a tiny local server (not file://) so the icon sprite and the bundled font load as they do in the extension.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '../..');
const out = join(here, 'out');
const pages = [
  { name: 'popup', w: 360, h: 600 },
  { name: 'library', w: 1440, h: 900 },
  { name: 'studio', w: 1440, h: 900 },
];
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

// /fonts/ is where theme.css expects the bundled font, as in the built extension.
const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (path.startsWith('/fonts/')) path = join('/extension/public', path);
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/design/mockup/`;

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
for (const { name, w, h } of pages) {
  for (const theme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme });
    await page.goto(`${base}${name}.html`, { waitUntil: 'networkidle' });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, `${name}_${theme}.png`) });
    await page.close();
  }
}
await browser.close();
server.close();
