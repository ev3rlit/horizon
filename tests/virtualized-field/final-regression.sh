#!/usr/bin/env bash
# Run from the verification worktree. No timing or GPU work here.
set -eu
case "${1:-regression}" in
regression)
  node --import tsx --test --test-concurrency=2 \
  tests/composition-field-{batch,surface}.test.ts tests/composition-{vfx-profile,streaming}.test.ts \
  tests/motion-{composition,extended-sampling}.test.ts tests/deformation.test.ts \
  tests/execution-clock.test.ts tests/execution-{batch,worker-reply}.test.mjs \
  tests/operation-{domains,execution,opening,projection,v3-baseline}.test.ts tests/progressive.test.ts \
  tests/multi-world-{execution-restore,execution-inputs,fork,workers,resident}.test.ts \
  examples/rendering/copperbend/ecology.test.ts \
  packages/rendering/tests/{field-program,field,cloud,atmosphere,water,device-recording}.test.ts \
  packages/rendering/tests/representation-{contract,stream,domains-statistics,domains-voxel,planner,residency,session}.test.ts \
  packages/rendering/tests/{procedural-runtime-fields,procedural-domain-state,procedural-runtime-state}.test.ts \
  packages/rendering/tests/offline-{transport,material}.test.ts packages/rendering/tests/virtualized-gi/p0.test.ts
  node --import tsx --test --test-concurrency=2 tests/cinematic/{observe,observe-assets,observe-fence,plan,presentation,host,retake-effects,sequence}.test.ts tests/multicore/{cpu,execution-guards,wire,resident-publication}.test.ts tests/composition-{observation,observation-rate,signal-observation,declaration-boundaries}.test.ts tests/execution-boundary.test.mjs tests/virtualized-field/score.test.mjs
  ;;
installed)
  npm run package:core
  npm run check:public-api
  node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/field#linkTransfers,everlight-engine/field#checkpoint,everlight-engine/field#recover,everlight-engine/field#tiles,everlight-engine/field#periodicX' --read-only
  consumer=$(mktemp -d)
  cp tests/virtualized-field/{installed,final-world,final-numeric}.mjs "$consumer/"
  printf '{"private":true,"type":"module"}\n' > "$consumer/package.json"
  npm install --prefix "$consumer" --no-fund --no-audit --offline --ignore-scripts "$PWD/artifacts/everlight-engine-0.2.0.tgz"
  node "$consumer/installed.mjs"
  for i in world numeric; do
    node "$consumer/final-$i.mjs" > "$consumer/$i.json"
    cmp "$consumer/$i.json" "docs/features/virtualized-field/evidence/05/$i.json"
    echo "$i OK"
  done
  ;;
adjacent)
  # Optional mixed checkout test. Only the following seven aliases use the sibling.
  sibling=${2:?provide the checkout with the local physics tests}
  scratch=$(mktemp -d)
  printf '{"private":true,"type":"module"}\n' > "$scratch/package.json"
  cp "$sibling/tests/physics-program-domains.test.ts" "$scratch/"
  node --input-type=module - "$sibling" "$scratch" <<'JS'
import {resolve} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
const [sibling, scratch] = process.argv.slice(2)
const aliases = root => JSON.parse(readFileSync(resolve(root,'tsconfig.json'),'utf8')).compilerOptions.paths
const paths = Object.fromEntries(Object.entries(aliases('.')).map(([k,v])=>[k,v.map(p=>resolve(p))]))
const extra = aliases(sibling)
for (const id of ['everlight-engine/physics','@everlight/physical-control/coupling',
  '@everlight/physics-rapier','@everlight/cloth','@everlight/dynamics','@everlight/tissue','@everlight/strands']) {
  paths[id]=extra[id].map(p=>resolve(sibling,p))
}
writeFileSync(resolve(scratch,'adjacent.json'),JSON.stringify({compilerOptions:{paths}}))
JS
  TSX_TSCONFIG_PATH="$scratch/adjacent.json" node --import tsx --test "$scratch/physics-program-domains.test.ts"
  ;;
*)
  echo 'usage: bash tests/virtualized-field/final-regression.sh [regression|installed|adjacent <checkout>]' >&2
  exit 2
  ;;
esac
