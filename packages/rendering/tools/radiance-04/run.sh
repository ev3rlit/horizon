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
  courses=(descent turn district blackout)
  storage=(retain discard)
  lifetimes=(idle hold reopen)
  methods=(full summaries mean)
  sizes=(1000 10000 100000 110000 1000000 10000000)
  applications=(editor standalone)
  if test "$trial" = 2; then
    apis=(webgl2 webgpu)
    phases=(still motion)
    courses=(blackout district turn descent)
    sizes=(10000000 1000000 110000 100000 10000 1000)
    storage=(discard retain)
    lifetimes=(reopen hold idle)
    methods=(mean summaries full)
    applications=(standalone editor)
  fi
  case "$1" in
    generation)
      measure "$out/generation-$trial.json" node_ts "$scripts/generation.ts" "$trial" ;;
    profile)
      measure "$out/profile-$trial.json" node_ts "$scripts/profile.ts" "$trial" ;;
    retention)
      for api in "${apis[@]}"; do
        for action in "${lifetimes[@]}"; do
          measure "$out/retention-$api-$trial-$action.json" node_ts "$scripts/retention.ts" "$api" "$trial" "$action"
        done
      done ;;
    lifetime)
      for api in "${apis[@]}"; do
        measure "$out/lifetime-$api-$trial.json" node_ts "$scripts/lifetime.ts" "$api" "$trial"
      done ;;
    trace)
      mkdir -p "$out/trace"
      for api in "${apis[@]}"; do
        measure "$out/trace/$api-$trial-trace.done" node_ts "$tools/radiance-continuous.ts" "$api" "$trial" "$out/trace" trace
      done ;;
    foreground|replacement|contest)
      routes=(default)
      if test "$1" = replacement; then routes=(replace); fi
      if test "$1" = contest; then
        case "$trial" in
          1) routes=(default patch replace) ;;
          2) routes=(replace default patch) ;;
          3) routes=(patch replace default) ;;
        esac
      fi
      for api in "${apis[@]}"; do
        for host in "${applications[@]}"; do
          for course in "${courses[@]}"; do
            for route in "${routes[@]}"; do
              target=foreground-$api-$trial-$host-$course.json
              if test "$route" = default; then
                measure "$out/$target" node_ts "$scripts/hosts.ts" "$api" "$trial" "$host" motion "$course"
              else
                mkdir -p "$out/$route"
                measure "$out/$route/$target" node_ts "$scripts/hosts.ts" "$api" "$trial" "$host" motion "$course" "$route"
              fi
            done
          done
        done
      done ;;
    continuous)
      for api in "${apis[@]}"; do
        for mode in "${phases[@]}"; do
          target="$out/continuous"
          if test "$mode" = still && test "$trial" != 1; then target="$out/still-$trial"; fi
          mkdir -p "$target"
          measure "$target/$api-$trial-$mode.done" node_ts "$tools/radiance-continuous.ts" "$api" "$trial" "$target" "$mode"
        done
      done ;;
    heap)
      for api in "${apis[@]}"; do
        for keep in "${storage[@]}"; do
          measure "$out/heap-$api-$trial-$keep.json" node_ts "$scripts/heap.ts" "$api" "$trial" "$keep"
        done
      done ;;
    hosts)
      for api in "${apis[@]}"; do
        for host in "${applications[@]}"; do
          for mode in "${phases[@]}"; do
            measure "$out/hosts-$api-$trial-$host-$mode.json" node_ts "$scripts/hosts.ts" "$api" "$trial" "$host" "$mode"
          done
        done
      done ;;
    device)
      for api in "${apis[@]}"; do
        for mode in "${methods[@]}"; do
          measure "$out/device-$api-$trial-$mode.json" node_ts "$scripts/device.ts" "$api" "$trial" "$mode"
        done
      done ;;
    recovery)
      for api in "${apis[@]}"; do
        measure "$out/recovery-$api-$trial.json" node_ts "$scripts/recovery.ts" "$api" "$trial"
      done ;;
    controls)
      for viewer in screen band; do
        measure "$out/$viewer-$trial.jsonl" env RADIANCE_TRIAL="$trial" node --import tsx "$tools/radiance-$viewer-hosts.ts"
      done ;;
    static|motion|cache)
      measure "$out/$1-$trial.json" node --expose-gc --import tsx "$scripts/$1.ts" "$trial" ;;
    travel)
      for n in "${sizes[@]}"; do
        if test "$n" = 110000; then continue; fi
        measure "$out/travel-$n-$trial.json" node_ts "$scripts/travel.ts" "$trial" "$n"
      done ;;
    paired)
      # Experiment-only ceiling for the live JS staging arrays. The product
      # budget for packed staging is unchanged. Run this cohort on its own.
      for n in "${sizes[@]}"; do
        measure "$out/edits-$n-$trial.json" env RADIANCE_STAGING_BYTES=4294967296 node --expose-gc --max-old-space-size=8192 --import tsx "$scripts/edits.ts" "$trial" "$n" paired
      done ;;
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
