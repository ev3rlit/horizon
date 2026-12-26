#!/usr/bin/env bash
# Run from the repository root or a project with both local tarballs installed.
set -euo pipefail

if [[ -f packages/cli/src/main.ts && -f works/expedition.compose.yaml ]]; then
  command_line=(node --import tsx packages/cli/src/main.ts)
  engine=$PWD
  worlds="$PWD/examples/studio/worlds"
  examples="$PWD/packages/cli/examples"
elif [[ -x node_modules/.bin/everlight && -d node_modules/everlight-engine/works ]]; then
  command_line=("$PWD/node_modules/.bin/everlight")
  engine="$PWD/node_modules/everlight-engine"
  worlds="$engine/worlds"
  examples="$PWD/node_modules/@everlight/cli/examples"
else
  echo 'Run at the root of a checkout or an installed Everlight project.' >&2
  exit 1
fi

# Everything written below lives in this new directory. Keep it for inspection.
project=$(mktemp -d "${TMPDIR:-/tmp}/everlight-demo.XXXXXXXX")
echo "Demo project  $project" >&2
cp "$engine/works/expedition.compose.yaml" "$project/game.yaml"
cp "$engine/works/expedition.replay.json" "$project/inputs.json"
cp "$worlds/01-boreal.json" "$project/boreal.json"
cp "$examples/boreal.edit.yaml" "$project/edit.yaml"

everlight_demo() {
  "${command_line[@]}" "$@" --project "$project"
}

everlight_demo inspect entity Scout -f game.yaml --replay inputs.json --at 5.5s \
  --request-id inspect-scout --emit-command > "$project/scout.command.json"
everlight_demo --request scout.command.json --read-only --json > "$project/inspection.json"

everlight_demo validate game -f game.yaml --pass-through |
  everlight_demo compile game --stdin --pass-through |
  everlight_demo replay game --stdin --replay inputs.json --at 5.5s --json > "$project/replay.json"

everlight_demo plan -f edit.yaml --pass-through > "$project/planned.json"
everlight_demo apply -f planned.json --read-only --dry-run --json > "$project/preview.json"
everlight_demo apply -f planned.json --json > "$project/applied.json"

everlight_demo create session summit -f game.yaml --replay inputs.json --at 5s --json > "$project/start.json"
revision=$(node -p "JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')).value.revision" "$project/start.json")
everlight_demo step session summit --at 5.5s --expected-revision "$revision" --json > "$project/step.json"
everlight_demo watch events --session summit --filter 'output.*' --format ndjson > "$project/events.ndjson"

everlight_demo create project trip --with game.yaml --replay inputs.json --json > "$project/created.json"
everlight_demo build -f trip.project.json --output peak.json --json > "$project/built.json"
everlight_demo run world -f peak.json --at 5.5s --json > "$project/frame.json"
everlight_demo test world -f peak.json --json > "$project/verification.json"

node --input-type=module - "$project" <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const directory = process.argv[2]
const read = file => readFileSync(join(directory, file), 'utf8')
const value = file => JSON.parse(read(file + '.json')).value
const speed = value('inspection').status.values.speed
assert.equal(speed, 3.2)
assert.equal(value('replay').state.values['Scout.speed'], speed)
assert.equal(value('start').state.values['Scout.speed'], 4)
assert.equal(value('step').state.values['Scout.speed'], speed)
assert.equal(value('frame').simulation.values['Scout.speed'], speed)
const event = JSON.parse(read('events.ndjson'))
assert.equal(event.event, 'output.cold')
assert.equal(event.data.value, speed)
assert.deepEqual(value('applied'), {...value('preview'), applied: true})
const features = JSON.parse(read('boreal.json')).architecture.features
const height = id => features.find(f => f.id === id).height
const [east, west] = [height('east-guard'), height('west-guard')]
assert.deepEqual([east, west], [510, 470])
assert.equal(JSON.parse(read('verification.json')).ok, true)
console.log(JSON.stringify({directory, speed, east, west, event: event.event}))
NODE
