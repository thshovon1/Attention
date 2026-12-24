#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/offline.mjs
node --experimental-vm-modules tests/package3.mjs
for suite in capture-preparation quick3 studio3 library3 recorder3 motion3 export3 kits3 studio4 library4 library5 tiles5 library-preview4 motion4 motion5 director5 compare5 visual4 projects4 projects5 scan5 privacy5 sound5 parts5 story5 arrange5 living5 retention4
do
  echo "Checking $suite"
  node "tests/$suite.mjs"
done
node tests/export4.mjs --media
node tests/capture3.mjs --large
node tests/capture4.mjs --large
