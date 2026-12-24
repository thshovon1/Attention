// The browser suites that came with 4.0, unchanged, several at a time. Same rules for passing as tests/all.sh.
// Five of them end differently from what they were written for, and that is known:
//   viewport   wants the selected mark 24 px from the edge of the stage. 5.0 keeps 32 px, as its specification asks.
//   live       expects an update from the page to replace the picture at once. 5.0 shows it for review first; living5-ui.mjs covers that.
//   ui, rec    fail on an untouched 4.0 as well in this kind of machine (progress/evidence/baseline).
//   library    fails on an untouched 4.0 as well: it looks for the 3.0 release notes. 5.0 has new notes too.
// Anything else that fails is a fault.
// Usage: node tests/all4.mjs [dist] [--only ui,rec] [--at 3] [--log folder]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i < 0 ? null : args.splice(i, 2)[1]; }, only = opt('--only')?.split(','), at = +(opt('--at') || 3), log = opt('--log'), dist = resolve(args[0] || 'dist'), here = fileURLToPath(new URL('.', import.meta.url));
const names = 'ui ui2 audit priv clipfail palette merge viewport selbar capture2 diff editor2 ledger colors live track capstyle popup studio2 editor3 rec library'.split(' ').filter(n => !only || only.includes(n)); if (log) mkdirSync(log, { recursive: true });
const server = spawn('python3', ['-I', 'server.py', '8765'], { cwd: here, stdio: 'ignore' }); await new Promise(r => setTimeout(r, 900)); const out = {};
const one = name => new Promise(done => { const t = Date.now(), p = spawn('node', [name + '.mjs', dist], { cwd: here }); let s = ''; p.stdout.on('data', d => s += d); p.stderr.on('data', d => s += d); const limit = setTimeout(() => p.kill('SIGKILL'), 300000);
  p.on('close', code => { clearTimeout(limit); const bad = s.split('\n').filter(l => /\[(error|warning|pageerror)\]|triggerUncaught|Error: /.test(l) && !/status of 404|No tab to record|at acquire|recorder[-a-zA-Z0-9_]*\.js:\d+/.test(l)); out[name] = { ok: !code && !bad.length, code, secs: Math.round((Date.now() - t) / 1000), bad: bad.slice(0, 6) }; if (log) writeFileSync(`${log}/${name}.log`, s); console.log(out[name].ok ? 'PASS' : 'FAIL', name, out[name].secs + ' s', bad[0]?.slice(0, 200) || (code ? 'exit ' + code : '')); done(); }); });
try { let i = 0; await Promise.all(Array.from({ length: at }, async () => { while (i < names.length) await one(names[i++]); })); } finally { server.kill(); }
if (log) writeFileSync(log + '/summary.json', JSON.stringify(out, null, 1)); const failed = Object.keys(out).filter(n => !out[n].ok); console.log(failed.length ? 'FAILED ' + failed.join(', ') : `all ${names.length} passed`); process.exitCode = failed.length ? 1 : 0;
