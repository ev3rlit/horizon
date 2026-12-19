import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  component,
  compileGame,
  cue,
  entity,
  event,
  game,
  increment,
  matching,
  payload,
  ref,
  seconds,
  system,
  when,
} from 'everlight-engine/composition'

// Only preparation is timed. Apply every cue on every pass to detect replay
// cursors, pending inputs or state that were accidentally shared across runs.
const stations = 4096
const rows = Array.from({ length: stations }, (_, n) => entity('Post' + n, component('orders', 0)))
const plan = compileGame(
  game(
    rows,
    system('Receive', matching('orders'), when(event('deliver'), increment('orders', payload()))),
  ),
)
const source = {
  seed: 37,
  inputs: rows.map((row, i) => cue(seconds(i), 'deliver', 1 + (i % 8), row.id)),
}
const begin = performance.now()
const linked = plan.withInputs(source)
const linkMs = performance.now() - begin
assert.ok(linked.ok)
const direct = [],
  bound = []
for (let pass = 0; pass < 10; pass++) {
  for (const mode of ['direct', 'bound', 'bound', 'direct']) {
    const start = performance.now()
    const run = mode === 'bound' ? linked.value.prepare() : plan.prepare(source)
    const elapsed = performance.now() - start
    assert.equal(run.replayCursor, 0)
    run.advanceTo(stations)
    assert.equal(run.replayCursor, stations)
    for (const [i, row] of rows.entries()) assert.equal(run.read(ref(row.id, 'orders')), 1 + (i % 8))
    run.dispose()
    if (pass >= 2) (mode === 'bound' ? bound : direct).push(elapsed)
  }
}
function report(samplesMs) {
  const order = samplesMs.toSorted((a, b) => a - b)
  const mid = order.length / 2
  return { samplesMs, medianMs: (order[mid - 1] + order[mid]) / 2 }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      stations,
      inputs: source.inputs.length,
      linkMs,
      warmupsPerMode: 4,
      direct: report(direct),
      bound: report(bound),
    },
    null,
    2,
  ),
)
