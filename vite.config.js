// Builds the extension into dist/: every page is an entry, shared code becomes shared chunks,
// and files Chrome loads by name (manifest, icons, the injected tools.js) are copied from extension/public as-is.
import { defineConfig } from 'vite';
import { resolve } from 'path';
import { readFileSync } from 'fs';

const src = resolve(import.meta.dirname, 'extension');
// MediaPipe's runtime for camera backgrounds ships inside the extension (the Chrome Web Store forbids remote code).
// Only the SIMD build is copied, straight from node_modules, so the 15 MB wasm never enters the repository.
const mediapipe = {
  name: 'mediapipe-wasm',
  generateBundle() {
    const dir = resolve(import.meta.dirname, 'node_modules/@mediapipe/tasks-vision/wasm');
    for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) this.emitFile({ type: 'asset', fileName: `mediapipe/${f}`, source: readFileSync(resolve(dir, f)) });
  },
};
const pages = ['popup', 'projects', 'story', 'studio', 'editor', 'recorder', 'library', 'welcome', 'options', 'help', 'offscreen'];

export default defineConfig(({ mode }) => ({
  root: src,
  base: './',
  plugins: [mediapipe],
  worker: { format: 'es' }, // the media and preview workers load the codec library only when they need it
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
        'mix.worklet': resolve(src, 'mix.worklet.js'),
      },
      output: {
        // The service worker must keep the name the manifest gives it, and the sound worklet the one the pages load it by.
        entryFileNames: c => ['background', 'mix.worklet'].includes(c.name) ? '[name].js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
}));
