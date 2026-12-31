#!/bin/bash
# Inspect CLI and documentation. Use a private capability output so a parallel
# local API generation cannot be overwritten by this verification.
set -eu
label=${1:?provide a fresh run id}
p=docs/features/virtualized-gi/v1
d="$p/fixtures/02"
e="$p/evidence/04"
b=docs/features/rendering/precomputed-lighting
x=examples/rendering/spatial-scan
a=artifacts/virtualized-gi/03/20261231-v0
out="artifacts/virtualized-gi/04/logs/$label"
test ! -e "$out" && mkdir -p "$out" || exit 2
log="$e/tests/$label-interfaces"
mkdir "$log"
all=0
task_check() {
  local name="$1" status=0
  shift
  "$@" >"$log/$name.log" 2>&1 || status=$?
  printf '%s %d\n' "$name" "$status" | tee -a "$log/status.txt"
  if [ "$status" -ne 0 ]; then all=1; tail -6 "$log/$name.log"; fi
}
task_check source node "$p/evidence/01/scope.mjs" .
task_check original node --import tsx "$p/evidence/03/receipt.mjs" "$a"
task_check originalEqual cmp "$log/original.log" "$p/evidence/03/v0.json"
task_check clock node --import tsx "$d/frames.mts"
task_check guide node --import tsx "$b/evidence/04/guide.mjs"
task_check scene node_modules/.bin/tsc --noEmit -p "$x/tsconfig.json"
task_check editor node_modules/.bin/tsc --noEmit -p packages/editor/tsconfig.json
task_check fixtures node_modules/.bin/tsc --noEmit -p "$d/tsconfig.json"
task_check api node --import tsx packages/capability/src/main.ts --output "$out/api.json"
task_check public node --import tsx scripts/check-public-api.mjs
task_check gi node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#virtualized'
task_check representation node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/representation#published'
if test -f "$out/api.json"; then
 task_check build node --import tsx "$d/build.mjs" "$out/api.json" --report
else
 echo 'build not run' >>"$log/status.txt"
fi
task_check capability node --import tsx --test --test-concurrency=2 tests/everlight-skill-representation.test.mjs examples/rendering/copperbend/*.test.ts
task_check docs node --import tsx --test tests/docs.test.ts
exit "$all"
