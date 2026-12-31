#!/usr/bin/env bash
# Run from the checkout root. Write into a fresh directory, never into the input fixtures.
set -eu -o pipefail
out=${1:?pass a new output directory}
mkdir "$out"
docs=docs/features/rendering
{
  git rev-parse HEAD
  git status --short -- packages/rendering packages/reference packages/cinematic-production packages/engine examples/rendering/spatial-scan examples/rendering/demos/reference tests/cinematic tests/reference-*.test.ts
  node -p 'JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,cpu:require("node:os").cpus()[0].model,threads:require("node:os").cpus().length,ram:require("node:os").totalmem(),tsx:require("tsx/package.json").version})'
  shasum -a 256 "$docs"/offline-path-tracing.ko.md "$docs"/offline-path-tracing/{development,prompt}.ko.md \
    docs/features/examples/spatial-fui/scans/renders/film/*.png examples/rendering/demos/reference/{reference.json,comparison.png}
} > "$out/environment.txt"
fail=0
run() {
  local file=$1 status=0
  shift
  "$@" > "$out/$file" 2>&1 || status=$?
  printf '%s %s\n' "$status" "$file" | tee -a "$out/exit.txt"
  if (( status != 0 )); then fail=1; fi
}
probe() {
  awk '/^```js$/{code=1; next} /^```$/{code=0} code' "$1" | node --import tsx --input-type=module
}
run assembly.txt probe "$docs/offline-path-tracing.ko.md"
run wear.txt probe "$docs/offline-path-tracing/development.ko.md"
run reference.tap npm run test:reference
run scans.tap node --import tsx --test examples/rendering/spatial-scan/*.test.ts
run composition.tap node --import tsx --test packages/rendering/tests/{compose,field,material-graph,material-displacement,material-adaptive}.test.ts
run consumers.tap node --import tsx --test --test-concurrency=2 packages/rendering/tests/{geometry,integration,host,material}.test.ts tests/cinematic/{renderer,production-files}.test.ts
exit "$fail"
