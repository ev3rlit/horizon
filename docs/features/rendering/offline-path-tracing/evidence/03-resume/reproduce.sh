#!/usr/bin/env bash
# Run from the repository root with a fresh, absolute output directory.
# No controller retries or GPU parallelism. A failure stops the current stage.
set -euo pipefail
d=docs/features/rendering/offline-path-tracing
audit="$d/evidence/03-resume"
tools=packages/rendering/tools/offline
scan=examples/rendering/spatial-scan
root=${1:?pass a fresh output directory}
stage=${2:?choose basis, light, recovery, regression, devices, hosts, sequence, check}
[[ "$root" = /* && "$root" != / ]]
e="$root/evidence"
o="$root/oracle"
g="$root/gpu"
mkdir -p "$e" "$o" "$g"
run_tool() {
  local file=$1
  shift
  node --import tsx "$tools/$file.mjs" "$@"
}
case "$stage" in
  basis)
    mkdir "$e/stratified" "$e/triangles"
    run_tool oracle/triangles "$o" structure desert detail room
    cp "$o/"*.input.json "$e/stratified/"
    cp "$o/"*.input.json "$e/triangles/"
    shasum -a 256 "$tools"/oracle/{coats.hpp,estimate.cpp,geometry.hpp,seal.mjs,triangles.mjs} > "$e/stratified/sources.sha256"
    flags=(-std=c++20 -O3 -ffp-contract=off -pthread -Wall -Wextra -Werror)
    clang++ "${flags[@]}" "$tools/oracle/estimate.cpp" -o "$o/estimate"
    clang++ "${flags[@]}" "$tools/oracle/center-order.cpp" -o "$o/order"
    "$o/estimate" > "$e/stratified/analytic.txt"
    for name in structure room desert detail; do
      "$o/estimate" "$o/$name.input" 0 0 "$o/$name.center"
      "$o/order" "$o/$name.input" "$o/$name.center" "$o/$name.ordered"
      for seed in 50111 50123; do
        "$o/estimate" "$o/$name.input" 8192 "$seed" "$e/stratified/$name.$seed.f64"
      done
    done
    run_tool oracle/seal "$e/stratified" "$o"
    node --input-type=module - "$o" <<'EOF'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const raw=process.argv[2],names=['structure','desert','detail','room']
const hashes=names.map(k=>[k,createHash('sha256').update(readFileSync(join(raw,k+'.ordered'))).digest('hex')])
writeFileSync(join(raw,'center-order.json'),JSON.stringify(Object.fromEntries(hashes),null,2)+'\n')
EOF
    cp "$o/center-order.json" "$e/stratified/"
    ;;
  light)
    # Validate the newly computed halves before opening any product measurements.
    for mode in uniform grouped; do
      run_tool compare "$e/stratified" "$e/$mode" "$mode"
    done
    run_tool cross "$e/cross.json"
    run_tool lens "$e/lens.json"
    run_tool desert-light "$e/light"
    EVERLIGHT_REOPEN=1 run_tool desert-light "$e/light-reopened"
    diff -rq "$e/light" "$e/light-reopened"
    run_tool reject "$e/refusals.json"
    run_tool waves "$e/waves.json"
    run_tool rulers "$e/rulers.json"
    run_tool wave-rays "$e/wave-rays.json"
    run_tool wave-rays "$e/wave-rays-reopened.json" reopen
    cmp "$e/wave-rays.json" "$e/wave-rays-reopened.json"
    run_tool panel "$e/panel-motion.json"
    export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json
    node --import tsx "$audit/room-control.mjs" "$e/room-control.json"
    for probe in d06-visibility d06-mask; do
      args=()
      if [[ "$probe" = d06-visibility ]];then args=(--visibility);fi
      node --import tsx examples/rendering/demos/reference/offline-measure.ts ${args[@]+"${args[@]}"} > "$e/$probe.json"
      run_tool reopen-d06 ${args[@]+"${args[@]}"} > "$e/reopened-$probe.json"
      cmp "$e/$probe.json" "$e/reopened-$probe.json"
    done
    ;;
  recovery)
    run_tool recover "$root/recovery" "$e/recovery.json"
    run_tool shutter "$root/exposures" "$e/shutter.json"
    run_tool edit-plates "$root/edits" "$e/edits.json"
    run_tool stable-lights "$e/edits.json" "$e/stable-lights.json"
    node "$audit/inspect-edits.mjs" "$root" "$root/compare.html"
    node --import tsx "$scan/offline-export.ts" still all "$root" --spp 16 --seed 1306 --native > "$root/stills.log"
    run_tool published-stills "$root" "$e/stills.json"
    ;;
  regression)
    npm run build:core
    node "$audit/catalog.mjs" > "$e/catalog.json"
    bash "$d/evidence/01/baseline.sh" "$root/base"
    node "$d/fixtures/02/check.mjs"
    node --import tsx "$d/fixtures/02/composition.mts"
    node --import tsx "$d/evidence/01/material.mjs" > "$e/wear.json"
    for p in packages/rendering examples/rendering "$scan" packages/cinematic-production/tsconfig.build.json;do
      node_modules/.bin/tsc -p "$p" --noEmit --pretty false
    done
    node --import tsx --test packages/rendering/tests/procedural-domain-state.test.ts examples/rendering/materials/catalog/art.test.ts > "$root/base2.tap"
    node --import tsx --test --test-concurrency=1 packages/rendering/tests/offline-*.test.ts "$scan"/offline*.test.ts examples/rendering/demos/reference/offline.test.ts > "$root/offline.tap"
    (cd packages/rendering && node --import tsx --test --test-concurrency=2 tests/*.test.ts) > "$root/rendering-all.tap"
    node --input-type=module - "$root/offline.tap" <<'EOF' > "$e/transport.json"
import {readFileSync} from 'node:fs'
const rows=readFileSync(process.argv[2],'utf8').split('\n').filter(r=>r.startsWith('# {"name":')).map(r=>JSON.parse(r.slice(2))).filter(r=>r.spp===65536)
if(rows.length!==5) throw Error('Missing analytic measurements')
console.log(JSON.stringify(rows,null,2))
EOF
    node_modules/.bin/vite build -c "$scan/vite.config.ts" --outDir "$root/scan"
    node_modules/.bin/vite build -c packages/editor/vite.config.ts --outDir "$root/editor"
    node "$d/evidence/03/bundle.mjs" > "$e/bundle.json"
    awk '/^```js$/{flag=1;next} /^```$/{flag=0} flag' "$d/implementation.ko.md" | node --import tsx --input-type=module > "$e/guide.txt"
    node "$audit/regression.mjs" "$root"
    ;;
  devices)
    run_tool centers "$g" 1 structure desert detail room
    EVERLIGHT_REOPEN=1 run_tool centers "$g" 5 structure desert detail room
    for api in webgpu webgl2;do
      for name in structure desert detail room;do
        run_tool device "$g" "$api" "$name" center 6
        run_tool device "$g" "$api" "$name" center 7 reopen
        cmp "$g/$api.$name.center.6.hit" "$g/$api.$name.center.7.hit"
        cmp "$g/cpu.$name.observe.1.hit" "$g/cpu.$name.observe.5.hit"
      done
      for name in structure desert;do
        run_tool device "$g" "$api" "$name" coat 4
        run_tool device "$g" "$api" "$name" coat 5 reopen
        run_tool device "$g" "$api" "$name" wave 1
        run_tool device "$g" "$api" "$name" wave 2 reopen
        run_tool device "$g" "$api" "$name" motion 1
      done
      run_tool device "$g" "$api" structure grate 1 deck
      run_tool device "$g" "$api" structure grate 2 railMesh
    done
    run_tool visibility "$root" "$e/stratified" "$e/central-visibility.json" 6 1 center ordered
    run_tool visibility "$root" "$e/stratified" "$e/reopened-visibility.json" 7 5 center ordered
    run_tool channels "$g" 4 "$e/channels.json"
    run_tool channels "$g" 5 "$e/reopened-channels.json"
    run_tool holes "$g" "$e/holes-again.json"
    run_tool read-sensors "$g" "$e"
    run_tool observe-motion "$g" "$e/moving.json"
    ;;
  hosts)
    for api in webgpu webgl2;do
      for shot in 1 2;do
        for host in scan editor;do
          parts=(all)
          if [[ "$shot" = 2 ]]; then parts=(controls switch); fi
          for part in "${parts[@]}"; do
            node --import tsx "$audit/device.mjs" "$root/$host" "$api" "$host" "$shot" "$e" "$part"
          done
        done
      done
    done
    ;;
  sequence)
    run_tool clip-keys "$e"
    for name in structure desert;do
      proof=()
      if [[ "$name" = desert ]];then proof=(--proof=-4);fi
      node --import tsx "$scan/offline-export.ts" sequence "$name" "$root/clips" --spp 16 --seed 1306 --native --review --mux ${proof[@]+"${proof[@]}"} > "$root/$name.log"
      run_tool reel "$root/clips/sequence/$name" "$e"
      run_tool viewing-copy "$root/clips/sequence/$name" "$e" "$root/screening" "$name"
    done
    cp "$audit/screening.html" "$root/screening/screening.html"
    ;;
  check)
    node "$audit/verify-radiance.mjs" "$e" > "$e/radiance-review.json"
    node "$audit/verify-core.mjs" "$e" > "$e/core.json"
    node "$audit/verify-sequences.mjs" "$e" > "$e/sequences.json"
    cat "$e/core.json" "$e/sequences.json"
    ;;
  *) echo 'Unknown stage' >&2;exit 2;;
esac
