// Builds the extension into dist/: every page is an entry, shared code becomes shared chunks,
// and files Chrome loads by name (manifest, icons, the injected tools.js) are copied from extension/public as-is.
import { defineConfig } from 'vite';
import { resolve } from 'path';

const src = resolve(import.meta.dirname, 'extension');
const pages = ['popup', 'studio', 'editor', 'recorder', 'recordings', 'library', 'welcome', 'options', 'help', 'offscreen'];

export default defineConfig(({ mode }) => ({
  root: src,
  base: './',
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'chrome135',
    modulePreload: { polyfill: false }, // preload every chunk a page needs in parallel instead of discovering imports one level at a time
    assetsInlineLimit: 0,
    minify: mode !== 'development',
    sourcemap: mode === 'development',
    reportCompressedSize: false,
    rollupOptions: {
      input: {
        ...Object.fromEntries(pages.map(p => [p, resolve(src, `${p}.html`)])),
        background: resolve(src, 'background.js'),
      },
      output: {
        // The service worker must keep the name the manifest gives it.
        entryFileNames: c => c.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
}));
