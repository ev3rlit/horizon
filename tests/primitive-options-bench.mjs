import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  algebra,
  compileGame,
  derive,
  entity,
  game,
  ref,
  sampleAt,
  standardAlgebra,
} from 'everlight-engine/composition'
import { axis, lattice, point, scalarField, space } from 'everlight-engine/field'

// Compare with a separately registered host operation calling the exact
// same public binder. Both plans carry both signatures and the same data.
const op = standardAlgebra.resolve('field.sample')
const external = Object.freeze({ ...op, id: 'survey.sample' })
const options = { algebra: algebra({ operation: external }) }
const width = 256
const local = space('Range', 'm')
const line = axis(0, width - 1, width)
const values = Array.from({ length: width * width }, (_, i) => i)
const field = scalarField(lattice(local, line, line), 'm', values)
const sample = sampleAt(field, point(local, 12.5, 45))
const scenes = [external.id, op.id].map((id) =>
  game(entity('Station', derive('height', { ...sample, id }))),
)
const times = [[], []]
const height = ref('Station', 'height')
for (let round = 0; round < 6; round++) {
  for (const i of [0, 1, 1, 0]) {
    const start = performance.now()
    const plan = compileGame(scenes[i], options)
    const elapsed = performance.now() - start
    const run = plan.create()
    assert.equal(run.read(height), 45 * width + 12.5)
    run.dispose()
    if (round) times[i].push(elapsed)
  }
}
function report(samplesMs) {
  const sorted = samplesMs.toSorted((a, b) => a - b)
  return { samplesMs, medianMs: (sorted[4] + sorted[5]) / 2 }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      cells: values.length,
      warmupsPerPlan: 2,
      external: report(times[0]),
      internal: report(times[1]),
    },
    null,
    2,
  ),
)
