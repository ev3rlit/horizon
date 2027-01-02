#!/bin/bash
# No GPU, network or regeneration. Fail for any missing set or nonidentical summary.
set -euo pipefail
s=packages/rendering/tools/radiance-04
folder=docs/features/virtualized-radiance
node --import tsx packages/rendering/tools/radiance-continuous-replay.ts "$folder/continuous-03.json.gz" | cmp - "$folder/continuous-03.json"
verify(){
  local series=$1
  local tool=$2
  shift 2
  node --import tsx "$s/$tool-replay.ts" "$@" "$folder/04/$series.json.gz" | cmp - "$folder/04/$series.json"
  echo "verified $series"
}
verify continuous screen continuous
verify hosts screen hosts
verify edits edit
verify paired edit
for series in cpu static generation controls device heap lifetime retention owners trace quality profile foreground
do
  verify "$series" "$series"
done
verify foreground-replace foreground
node --import tsx "$s/compare-live.ts" | cmp - "$folder/04/live.json"
node --import tsx "$s/audit.ts" | cmp - "$folder/04/audit.json"
echo 'verified 04A comparisons'

# 04B uses the same input and separate, counterbalanced route controls.
verify choice-b choice
verify edits-b edit
verify paired-b edit
for series in cpu static generation profile foreground controls device heap lifetime
do
  verify "$series-b" "$series"
done
verify foreground-b-patch foreground
verify foreground-b-replace foreground
verify continuous-b screen continuous
verify hosts-b screen hosts
node --import tsx "$s/compare-live.ts" -b | cmp - "$folder/04/live-b.json"
echo 'verified 04B edit and foreground comparisons'
verify retention-b retention
verify trace-b trace
verify quality-b quality
verify owners-b owners
node --import tsx "$s/audit.ts" -b | cmp - "$folder/04/audit-b.json"
echo 'verified 04B comparisons (including failures and missing evidence)'
