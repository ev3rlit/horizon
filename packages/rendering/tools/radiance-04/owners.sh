#!/bin/bash
# Reproducible control for context pressure. The shared GPU guard remains active.
set -euo pipefail
out=${1:?expected a fresh output folder}
mkdir -p "$out"
for i in 1 2 3; do
  order=(discard pinned borrowed)
  if test "$i" = 2; then order=(borrowed discard pinned); fi
  if test "$i" = 3; then order=(pinned borrowed discard); fi
  for policy in "${order[@]}"; do
    file="$out/owner-$i-$policy.json"
    if test -s "$file"; then continue; fi
    echo "starting $file"
    node --import tsx packages/rendering/tools/radiance-04/owners.ts "$i" "$policy" > "$file.partial"
    mv "$file.partial" "$file"
  done
done
