import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  component,
  compileGame,
  derive,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  ref,
  system,
  when,
} from 'everlight-engine/composition'

// A shared Wind system receives both broadcast inputs and single-station readings.
// No rendering or I/O in timed regions. Every pass verifies the full state.
const count = 8192
function measure(size) {
  const ids = Array.from({ length: size }, (_, i) => 'Station' + i)
  const scene = game(
    ids.map((id) => entity(id, component('samples', 0), derive('gust', multiply(ref('samples'), 2)))),
    system('Wind', matching('samples'), when(event('reading'), increment('samples', 1))),
  )
  const begin = performance.now()
  const plan = compileGame(scene)
  const compileMs = performance.now() - begin
  const times = []
  for (let i = 0; i < 6; i++) {
    const sim = plan.create()
    sim.send('reading')
    const start = performance.now()
    for (let j = 0; j < count; j++) sim.send('reading', 1, ids[(j * 257) % size])
    const elapsed = performance.now() - start
    if (i > 0) times.push(elapsed)
    for (const id of ids) assert.equal(sim.read(ref(id, 'gust')), 2 * (1 + count / size))
  }
  return { size, compileMs, samplesMs: times, medianMs: times.toSorted((a, b) => a - b)[2] }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      targetedEvents: count,
      warmups: 1,
      data: [64, 1024, 4096].map(measure),
    },
    null,
    2,
  ),
)
