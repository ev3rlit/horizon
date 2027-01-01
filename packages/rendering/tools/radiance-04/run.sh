#!/bin/bash
# Run from the worktree root, one cohort at a time. Never overwrite completed trials.
set -euo pipefail
out=${2:?expected a fresh output directory}
tools=packages/rendering/tools
scripts="$tools/radiance-04"
mkdir -p "$out"
node_ts() { node --import tsx "$@"; }
measure() {
  local target=$1
  shift
  if test -e "$target"; then
    echo "keeping $target"
    return
  fi
  echo "starting $target"
  "$@" > "$target.partial"
  mv "$target.partial" "$target"
}
for trial in 1 2 3; do
  apis=(webgpu webgl2)
  phases=(motion still)
  sizes=(1000 10000 100000 110000 1000000 10000000)
  if test "$trial" = 2; then
    apis=(webgl2 webgpu)
    phases=(still motion)
    sizes=(10000000 1000000 110000 100000 10000 1000)
  fi
  case "$1" in
    continuous)
      for api in "${apis[@]}"; do
        for mode in "${phases[@]}"; do
          target="$out/continuous"
          if test "$mode" = still && test "$trial" != 1; then target="$out/still-$trial"; fi
          mkdir -p "$target"
          measure "$target/$api-$trial-$mode.done" node_ts "$tools/radiance-continuous.ts" "$api" "$trial" "$target" "$mode"
        done
      done ;;
    static)
      measure "$out/$1-$trial.json" node_ts "$scripts/$1.ts" "$trial" ;;
    edits)
      for n in "${sizes[@]}"; do
        measure "$out/edits-$n-$trial.json" node --expose-gc --max-old-space-size=8192 --import tsx "$scripts/edits.ts" "$trial" "$n"
      done ;;
    archives)
      names=(radiance-motion scale-radiance radiance-policy)
      if test "$trial" = 2; then names=(radiance-policy scale-radiance radiance-motion); fi
      for name in "${names[@]}"; do
        measure "$out/$name-$trial.jsonl" node_ts "$tools/$name.ts"
      done ;;
    *) echo 'Unknown series' >&2; exit 2 ;;
  esac
done
