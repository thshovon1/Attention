// Makes the files that are handed over, from an explicit list of what belongs in them, and never from "everything in the folder".
// node scripts/package.mjs <folder for the ZIPs> [--candidate] [--rollback Attention-4.0.0.zip] [--qa <folder with evidence>]
// The same files always give the same ZIP: entries are sorted and carry a fixed date.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), take = k => { const i = args.indexOf(k); return i < 0 ? '' : args.splice(i, 2)[1]; }, flag = k => { const i = args.indexOf(k); return i >= 0 && !!args.splice(i, 1); };
const rollback = take('--rollback'), qa = take('--qa'), tag = flag('--candidate') ? '-candidate' : '', out = resolve(args[0] || 'release'), { version } = JSON.parse(readFileSync(join(root, 'extension/public/manifest.json'), 'utf8')), name = `Attention-${version}`;
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : (() => { throw Error('Not a plain file: ' + join(dir, e.name)); })());
export function zip(list) { // [[name in the ZIP, bytes]]
  const parts = [], index = []; let at = 0;
  for (const [n, data] of [...list].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    const file = Buffer.from(n, 'utf8'), packed = deflateRawSync(data, { level: 9 }), small = packed.length < data.length, body = small ? packed : data, h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(small ? 8 : 0, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE((2026 - 1980) << 9 | 12 << 5 | 24, 12); h.writeUInt32LE(crc32(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(file.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20 | 3 << 8, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(((/\.sh$/.test(n) ? 0o100755 : 0o100644) << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    parts.push(h, file, body); index.push(c, file); at += 30 + file.length + body.length;
  }
  const dir = Buffer.concat(index), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length, 8); e.writeUInt16LE(list.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...parts, dir, e]);
}
const entries = (dir, prefix = '', keep = () => true) => walk(dir).map(p => [relative(dir, p).split('\\').join('/'), p]).filter(([n]) => keep(n)).map(([n, p]) => [prefix + n, readFileSync(p)]);
const SOURCE = ['.gitignore', '.github', 'CHANGELOG.md', 'DESIGN.md', 'README.md', 'docs', 'extension', 'index.html', 'offline', 'package-lock.json', 'package.json', 'privacy.html', 'scripts', 'tests', 'vite.config.js'];
// Nothing personal, no media, no archives and no leftovers of a run may get in, whatever the list says.
const FORBIDDEN = /(^|\/)(node_modules|\.git|dist|release|\.DS_Store|Thumbs\.db)(\/|$)|\.(zip|attention|webm|mp4|log|tmp|bak|orig|swp|pem|key|env)$/i, check = (list, what) => { const bad = list.filter(([n]) => FORBIDDEN.test(n)).map(([n]) => n); if (bad.length) throw Error(`${what} would hold ${bad.join(', ')}`); return list; };
mkdirSync(out, { recursive: true }); const made = [], put = (file, data) => { writeFileSync(join(out, file), data); made.push(file); };
const dist = join(root, 'dist'); if (!existsSync(join(dist, 'manifest.json'))) throw Error('Build first: node scripts/offline.mjs');
const built = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8')); if (built.version !== version) throw Error('dist/ holds another version. Build again.');
put(`${name}${tag}.zip`, zip(check(entries(dist), 'The extension')));
put(`${name}-source${tag}.zip`, zip(check(SOURCE.filter(p => existsSync(join(root, p))).flatMap(p => statSync(join(root, p)).isDirectory() ? entries(join(root, p), `${name}/${p}/`) : [[`${name}/${p}`, readFileSync(join(root, p))]]), 'The source')));
if (qa) put(`${name}-QA${tag}.zip`, zip(entries(resolve(qa), `${name}-QA/`, n => !/(^|\/)(node_modules|\.git|\.DS_Store)(\/|$)|\.(attention|pem|key|env)$/.test(n))));
if (rollback) { copyFileSync(resolve(rollback), join(out, 'Attention-4.0.0-rollback.zip')); made.push('Attention-4.0.0-rollback.zip'); }
if (existsSync(join(out, 'README-FIRST.md'))) made.push('README-FIRST.md');
const sums = made.sort().map(f => `${createHash('sha256').update(readFileSync(join(out, f))).digest('hex')}  ${basename(f)}`).join('\n') + '\n'; writeFileSync(join(out, 'SHA256SUMS.txt'), sums); console.log(sums.trimEnd());
