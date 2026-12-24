#!/usr/bin/env bash
# Attention 1.0.0 end-to-end screenshot tests. Usage: tests/run_all.sh <extension-dir>
# Needs Playwright's Chromium (headless, real extension loaded) and Python with Pillow.
set -u; EXT="$(cd "${1:?extension dir}" && pwd)"; cd "$(dirname "$0")"; PASS=0; FAIL=0
python3 -I server.py 8765 >/dev/null 2>&1 & SRV=$!; trap 'kill $SRV' EXIT; sleep 1
U=http://127.0.0.1:8765
check() { local name="$1"; shift; if out=$("$@" 2>&1) && ! grep -q '"ok":false\|bad_rows.: [1-9]\|mismatches.: [1-9]' <<<"$out"; then PASS=$((PASS+1)); echo "PASS $name"; else FAIL=$((FAIL+1)); echo "FAIL $name"; echo "$out" | tail -5; fi; }
expect() { local name="$1" want="$2"; shift 2; out=$("$@" 2>&1); if grep -q -- "$want" <<<"$out"; then PASS=$((PASS+1)); echo "PASS $name"; else FAIL=$((FAIL+1)); echo "FAIL $name (wanted $want)"; echo "$out" | tail -3; fi; }
T=/tmp/attn-tests; mkdir -p $T
check "full page, long, 1x" node harness.mjs "$EXT" "$U/long.html?n=10" full $T/long.png 1280 800 1 0
check "  rows match the page (no seams/repeats/gaps)" python3 -I verify.py seam $T/long.png 10
check "full page, very tall, 2x, tiled" node harness.mjs "$EXT" "$U/long.html?n=60" full $T/long2x.png 1280 800 2 0
check "  rows match across tile joins" python3 -I verify.py seam $T/long2x.png 60
check "full page, endless page cut and scaled" node harness.mjs "$EXT" "$U/long.html?n=200" full $T/long200.png 1280 800 1 0
check "  rows match (first 80,000 px)" python3 -I verify.py seam $T/long200.png 160
expect "full page restores scroll position" '"scrollBefore":1000,"scrollAfter":1000' node harness.mjs "$EXT" "$U/sticky.html" full $T/sticky.png 1280 800 1 1000
expect "  sticky header appears exactly once" "'rows': 60, 'runs': \[(0, 60)\]" python3 -I verify.py count $T/sticky.png 640 255,0,255
expect "  fixed button appears exactly once" "'rows': 50," python3 -I verify.py count $T/sticky.png -35 0,255,255
check "full page with lazy images" node harness.mjs "$EXT" "$U/images.html" full $T/img.png
expect "  all 18 lazy images loaded (native + JS lazy)" "'rows': 10800," python3 -I verify.py count $T/img.png 400 255,140,0
check "full page on a scrolling <body>" node harness.mjs "$EXT" "$U/bodyscroll.html" full $T/body.png
check "  rows match" python3 -I verify.py seam $T/body.png 10
expect "inner scrolling panel" '"w":1080,"h":5000' node harness.mjs "$EXT" "$U/inner.html" full $T/inner.png
expect "fallback stitching when the debugger is unavailable" '"h":5000' env STUB_DEBUGGER=1 node harness.mjs "$EXT" "$U/long.html?n=10" full $T/fb.png 1280 800 1 300
check "  fallback rows match" python3 -I verify.py seam $T/fb.png 10
expect "select & scroll region beyond the screen" '"w":500,"h":2800' node harness.mjs "$EXT" "$U/long.html?n=10" region $T/region.png
expect "visible area: copied at its own size, card shown" '"card":true,"clip":{"w":1280,"h":713}' node harness.mjs "$EXT" "$U/long.html?n=10" visible $T/vis.png 1280 800 1 700
echo; echo "$PASS passed, $FAIL failed"; [ $FAIL -eq 0 ]
