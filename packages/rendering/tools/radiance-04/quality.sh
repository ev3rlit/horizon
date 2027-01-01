#!/bin/bash
# Keep each set of raw TAP diagnostics and verify the external IES identity.
set -euo pipefail
out=${2:?expected output directory}
mkdir -p "$out"
for i in 1 2 3; do
  log="$out/$1-$i"
  case "$1" in
    cpu)
      test "$(shasum -a 256 "${EVERLIGHT_RADIANCE_IES:?expected original .ies}" | cut -d' ' -f1)" = 904c25a329a1dd38d00c1c5985ec56aae9cbf43cc45a00e2d48a77de98941925
      files=(packages/rendering/tests/radiance/*.test.ts tests/virtualized-field/*.test.ts packages/rendering/tests/{virtualized-field,virtualized-gi}/*.test.ts packages/rendering/tests/representation-*.test.ts)
      concurrency=2 ;;
    gpu)
      export EVERLIGHT_SCREEN_DIR="$out/film-$i"
      files=(packages/rendering/tests/gpu/{field,representation,radiance,radiance-band,radiance-gi,radiance-scale,radiance-transport,radiance-receiver,radiance-recovery,radiance-screen,radiance-sequence,radiance-optical-screen}.test.ts)
      concurrency=1 ;;
    film)
      if test -s "$log.json"; then continue; fi
      node --import tsx packages/rendering/tools/radiance-screen-film.ts "$out/film-$i" > "$log.partial"
      mv "$log.partial" "$log.json"
      continue ;;
    *) exit 2 ;;
  esac
  if test -s "$log.tap"; then continue; fi
  if ! node --import tsx --test --test-reporter=tap --test-concurrency="$concurrency" "${files[@]}" > "$log.partial"; then
    grep -E '(not ok|error:|GPU lock is held|A GPU test or headless browser is already)' "$log.partial" >&2 || true
    exit 1
  fi
  grep -q '^# skipped 0$' "$log.partial"
  mv "$log.partial" "$log.tap"
  tail -8 "$log.tap"
done
