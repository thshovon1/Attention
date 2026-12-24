#!/usr/bin/env bash
# Every end-to-end check: screenshot suite plus the UI, video, workflow, privacy and clipboard scripts.
# Usage: tests/all.sh <extension-dir>   (the source folder or a build in dist/)
set -u; EXT="$(cd "${1:?extension dir}" && pwd)"; cd "$(dirname "$0")"; FAIL=0
bash run_all.sh "$EXT" || FAIL=1
python3 -I server.py 8765 >/dev/null 2>&1 & SRV=$!; trap 'kill $SRV' EXIT; sleep 1
for t in ui ui2 audit priv clipfail palette merge viewport selbar capture2 diff editor2 ledger colors live track capstyle popup studio2 editor3 rec library; do
  out=$(timeout 300 node $t.mjs "$EXT" 2>&1); code=$?
  # Known-benign: the test page has no favicon (404); the recorder warns when no tab is chosen yet.
  bad=$(grep -E '\[(error|warning|pageerror)\]|triggerUncaught|Error: ' <<<"$out" | grep -vE 'status of 404|No tab to record|at acquire|recorder[-a-zA-Z0-9_]*\.js:[0-9]+')
  if [ $code -ne 0 ] || [ -n "$bad" ]; then
    FAIL=1; echo "FAIL $t"; echo "$out" > "/tmp/attn-fail-$t.txt"; echo "${bad:-$out}" | tail -25
  else echo "PASS $t"; fi
done
[ $FAIL -eq 0 ] && echo "ALL PASSED" || { echo "SOME FAILED"; exit 1; }
