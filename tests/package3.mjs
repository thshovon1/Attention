// Check the unbundled build without evaluating browser code.
import {SourceTextModule} from 'node:vm';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(process.argv[2] || 'dist'), modules = new Map(), files = new Set();
function check(path) {
  if (!path || /^(?:data:|https?:|#|mailto:|chrome:)/.test(path)) return;
  const file = join(root, path.split(/[?#]/)[0]);
  assert(statSync(file).isFile(), 'Missing resource ' + file);
  files.add(file);
}
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json')));
for (const path of [manifest.background.service_worker, manifest.action.default_popup, manifest.options_page,
  ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)]) check(path);
function get(file) {
  if (!modules.has(file)) modules.set(file, new SourceTextModule(readFileSync(file,'utf8'), {identifier:file}));
  return modules.get(file);
}
for (const name of readdirSync(root).filter(n => /\.(js|css|html)$/.test(n))) {
  const file = join(root,name), body = readFileSync(file,'utf8');
  if (name.endsWith('.js')) {
    const mod = get(file);
    if (mod.status === 'unlinked') await mod.link((spec,ref) => get(resolve(dirname(ref.identifier),spec)));
    for (const [,path] of body.matchAll(/(?:import\(|new URL\()\s*['"](\.\/[^'"]+)['"]/g)) check(path);
  } else if (name.endsWith('.html')) {
    for (const [,path] of body.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) check(path);
  } else {
    for (const [,path] of body.matchAll(/url\(\s*['"]?([^)'"]+)/g)) check(path);
  }
}
for (const mod of modules.values()) assert.equal(mod.status, 'linked',mod.identifier);
console.log(modules.size,'scripts parsed and linked,',files.size,'referenced files found.');
