#!/usr/bin/env bash
# From the repository root. Never overlap the CPU and GPU stages.
set -euo pipefail
root=${1:?absolute run directory}
stage=${2:?choose cpu, gpu, check or inspect}
[[ "$root" = /* && "$root" != / ]]
d=docs/features/rendering/offline-path-tracing/evidence
f="$d/04"
tools=packages/rendering/tools/offline
mkdir -p "$root"
case "$stage" in
  cpu)
    clang -Wall -Wextra -Werror -O2 "$tools/budget-rss.c" -o "$root/rss"
    node "$tools/budget-cpu.mjs" "$root" "$d/03-resume" "$root/rss" "${STOP_UTC:-}"
    node "$f/verify.mjs" "$root" cpu > "$root/cpu-only.json"
    ;;
  gpu)
    node "$f/verify.mjs" "$root" cpu > "$root/cpu-only.json"
    for round in 0 1 2 3; do
      for api in webgpu webgl2; do
        for name in structure desert detail; do
          if [[ -n "${STOP_UTC:-}" ]]; then
            node -e 'if (!(Date.now()+90000<Date.parse(process.argv[1]))) process.exit(1)' "$STOP_UTC"
          fi
          record="$root/gpu/$api.$name.$round.json"
          if [[ -f "$record" ]]; then
            # A failed job is never repeated or overwritten by this script.
            node --input-type=module - "$f" "$root" "$api" "$name" "$round" <<'EOF'
const [path, root, api, name, round] = process.argv.slice(2)
const { checkDevice } = await import('./' + path + '/evaluate.mjs')
checkDevice(root, api, name, Number(round))
EOF
            continue
          fi
          node --import tsx "$tools/budget-device.mjs" "$root/gpu" "$api" "$name" "$round"
        done
      done
    done
    ;;
  check)
    node --import tsx --test "$f/check.test.mjs"
    node "$f/verify.mjs" "$root" > "$root/summary.json"
    node -e 'const result=require(process.argv[1]);console.log(result.trials,result.missed);if(result.missed.length)process.exit(1)' "$root/summary.json"
    ;;
  inspect)
    production=${3:?03 output directory with still, edits and evidence}
    node --import tsx "$f/plates.mjs" "$production" "$root" "$root/plates" > "$root/plates.json"
    node "$f/inspect.mjs" "$root" "$root/samples.html"
    ;;
  *) echo "Unknown stage $stage" >&2; exit 2 ;;
esac
