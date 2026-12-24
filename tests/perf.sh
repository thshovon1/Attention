#!/usr/bin/env bash
# Runs the performance benchmarks against a build and checks them against tests/perf-budget.json.
# Usage: tests/perf.sh <extension-dir> [extra perf.mjs args, e.g. --json out.json]
set -u; EXT="$(cd "${1:?extension dir}" && pwd)"; shift; cd "$(dirname "$0")"
python3 -I server.py 8765 >/dev/null 2>&1 & SRV=$!; trap 'kill $SRV' EXIT; sleep 1
node perf.mjs "$EXT" --budget perf-budget.json "$@"
