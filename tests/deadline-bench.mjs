import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  compileGame,
  component,
  deadline,
  entity,
  event,
  frequency,
  game,
  increment,
  matching,
  payload,
  ref,
  set,
  system,
  when,
} from 'everlight-engine/composition'

// An alarm on each machine, one station reading at a time. No rendering,
// observer or JSON cost in the timed region. Check every counter afterwards.
const updates = 8192
const withBeat = !process.argv.includes('--alarms-only')
function measure(size) {
  const names = Array.from({ length: size }, (_, i) => 'Machine' + i)
  const plan = compileGame(
    game(
      names.map((id) => entity(id, component('due', 0), component('hits', 0))),
      withBeat
        ? [entity('Clock', component('ticks', 0), when(frequency(1000), increment('ticks', 1)))]
        : [],
      system(
        'Alarm',
        matching('due', 'hits'),
        when(event('adjust'), set('due', payload())),
        when(deadline(ref('due')), increment('hits', 1)),
      ),
    ),
  )
  const samplesMs = []
  for (let round = 0; round < 7; round++) {
    const sim = plan.create()
    const start = performance.now()
    for (let i = 0; i < updates; i++) {
      const station = names[(i * 257) % size]
      sim.send('adjust', i + 500, station)
      sim.send('adjust', i + 1, station)
      sim.advanceToTick(i + 1)
    }
    const elapsed = performance.now() - start
    if (round > 1) samplesMs.push(elapsed)
    for (const name of names) assert.equal(sim.read(ref(name, 'hits')), updates / size)
    if (withBeat) assert.equal(sim.read(ref('Clock', 'ticks')), 8)
    assert.equal(sim.nextTick, withBeat ? 9000 : null)
    assert.deepEqual(
      sim.snapshot().timers.map((timer) => timer.due),
      withBeat ? [9000] : [],
    )
    sim.dispose()
  }
  return { size, samplesMs, medianMs: samplesMs.toSorted((a, b) => a - b)[2] }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      updates,
      withBeat,
      warmups: 2,
      data: [64, 1024, 4096].map(measure),
    },
    null,
    2,
  ),
)
