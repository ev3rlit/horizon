#!/bin/bash
# Run from the repository root. One receipt per invocation. No native job is launched by this check.
set -eu
label=${1:?provide a new test label}
p=docs/features/virtualized-gi/v1
d="$p/fixtures/02"
x=examples/rendering/spatial-scan
e="$p/evidence/04"
tests=packages/rendering/tests
mkdir -p "$e/tests"
run_check(){
  local code="$1"; shift
  local path="$e/tests/$label-$code.tap"
  if test -e "$path"; then printf 'Refusing to overwrite %s\n' "$path"; exit 2; fi
  if ! "$@" > "$path" 2>&1; then tail -50 "$path"; exit 1; fi
  printf '%s\n' "$path"
  tail -9 "$path"
}
check_suite(){
  local key="$1" jobs="$2"
  shift 2
  run_check "$key" node --import tsx --test --test-concurrency="$jobs" "$@"
}
export EVERLIGHT_GI_SCENE_PROBES=1
check_suite p 1 "$tests"/virtualized-gi/p*.test.ts
check_suite fixtures 1 "$d"/{surface,energy,lifetime,metrics,sources}.mjs "$d/residency.mts" "$p/evidence/03/collect.test.mjs" "$e/measurement.test.mjs"
check_suite h 2 "$tests"/representation-*.test.ts "$tests"/hybrid-lighting/h*.test.ts "$x/trace-policy.test.ts"
check_suite r 1 "$tests"/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts "$x"/{aerial,trace-policy,offline,trace-shutter,scans}.test.ts tests/composition-units.test.ts
run_check type node_modules/.bin/tsc --noEmit -p packages/rendering/tsconfig.json
