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
