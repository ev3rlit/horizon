#!/bin/sh
# Bundle the generic player, then run it from an empty directory with no sample tree.
set -eu
cd "$(git rev-parse --show-toplevel)"
v=docs/features/procedural-modeling/verification/v5
tmp=$(mktemp -d "${TMPDIR:-/tmp}/talus-player.XXXXXXXX")
node_modules/.bin/esbuild "$v/replay.mts" --bundle --main-fields=module,main --conditions=import --platform=node --format=cjs --outfile="$tmp/player.cjs" --metafile="$tmp/dependencies.json"
node -e "const m = require(process.argv[1]); require('node:assert/strict')(!Object.keys(m.inputs).some(p=>p.includes('examples/')||p.endsWith('talus.model.json')))" "$tmp/dependencies.json"
cp examples/procedural-modeling/pickup/talus.model.json "$tmp/"
cp "$v/baseline.json" "$tmp/"
if test -n "${1:-}"; then cp "$1" "$tmp/sweep.jsonl"; fi
cd "$tmp"
echo "$tmp"
node player.cjs talus.model.json baseline.json
node player.cjs talus.model.json - edit.model.json > first.txt
node player.cjs edit.model.json > second.txt
cmp first.txt second.txt
node player.cjs talus.model.json modules modules.model.json > function-edit.txt
node player.cjs modules.model.json > reopened.txt
cmp function-edit.txt reopened.txt
if test -f sweep.jsonl; then node player.cjs talus.model.json sweep.jsonl; fi
