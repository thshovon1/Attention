#!/usr/bin/env bash
# Engine benchmarks with regression guards: export frame merging on a realistic screen recording, and Studio on very tall captures.
# Usage: tests/bench.sh <extension-dir> [out-dir]   (prints the full results; fails if a guard is crossed)
set -u; EXT="$(cd "${1:?extension dir}" && pwd)"; OUT="${2:-/tmp/attn-bench}"; mkdir -p "$OUT"; cd "$(dirname "$0")"
python3 -I server.py 8765 >/dev/null 2>&1 & SRV=$!; trap 'kill $SRV' EXIT; sleep 1
node engine.mjs "$EXT" --scene screen --json "$OUT/engine.json" >/dev/null || { echo "engine benchmark failed"; exit 1; }
node studio-big.mjs "$EXT" --json "$OUT/studio.json" >/dev/null || { echo "studio benchmark failed"; exit 1; }
python3 -I - "$OUT" <<'PY'
import json, sys
o = sys.argv[1]; e = json.load(open(o + '/engine.json')); s = json.load(open(o + '/studio.json')); bad = []
print('recording:', e['recording']['frames'], 'frames,', e['recording']['realFps'], 'fps,', e['recording']['fileMB'], 'MB')
for k in ('exportMp4', 'exportWebm', 'exportGif'):
    r = e[k]; print(f"{k}: {r.get('seconds')} s, {r.get('xRealtime', '-')}x real time, drew {r['framesDrawn']}, {r['file']}")
    d, n = (int(x) for x in r['framesDrawn'].split(' of '))
    if d > n * .6: bad.append(f'{k}: drew {d} of {n} frames; still frames are not being merged')
for name, r in s.items():
    print(f"studio {name}: drag step {r['dragMoveMs']} ms (p90 {r['dragMoveP90Ms']}), redraw {r['redrawMs']} ms, canvas {r['canvas']}")
    # the median: the 90th percentile swings with whatever else the machine is doing
    if r['dragMoveMs'] > 10: bad.append(f'studio {name}: drag step median {r["dragMoveMs"]} ms > 10 ms')
    if r['errs']: bad.append(f'studio {name}: errors {r["errs"]}')
if e['errors']: bad.append('engine errors: %s' % e['errors'])
print('\n'.join(['OVER LIMIT'] + bad) if bad else 'Within limits'); sys.exit(1 if bad else 0)
PY
