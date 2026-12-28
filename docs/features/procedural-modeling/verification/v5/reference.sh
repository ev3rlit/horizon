#!/bin/sh
# Produce the reference in a separate tree. No candidate engine or sample imports.
set -eu
cd "$(git rev-parse --show-toplevel)"
v=docs/features/procedural-modeling/verification/v5
ref=$(mktemp -d "${TMPDIR:-/tmp}/talus-reference.XXXXXXXX")
git archive 6493ad43 package.json tsconfig.json packages/engine packages/rendering/src packages/capability examples/procedural-modeling/pickup | tar -xf - -C "$ref"
mkdir -p "$ref/$v"
git show "1f63d1ad:$v/design.probe.mts" > "$ref/$v/design.probe.mts"
ln -s "$PWD/node_modules" "$ref/node_modules"
(cd "$ref" && node --import tsx "$v/design.probe.mts") > "$ref/receipt.json"
cmp "$v/baseline.json" "$ref/receipt.json"
echo "$ref/receipt.json"
cp "$v/sweep.mts" "$v/receipt.mts" "$ref/$v/"
(cd "$ref" && node --import tsx "$v/sweep.mts") > "$ref/sweep.jsonl"
echo "$ref/sweep.jsonl"
