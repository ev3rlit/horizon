import assert from 'node:assert/strict'
import { once } from 'node:events'
import { compileTrials, trial, trials } from 'everlight-engine/trials'
import { nodeTrialPool } from 'everlight-engine/trials/node'
import { task, timeout } from 'everlight-engine/tasks'
import {
  seconds,
  game,
  compileGame,
  entity,
  component,
  spawn,
  system,
  matching,
  event,
  when,
  increment,
  ref,
  derive,
  multiply,
  cue,
  payload,
} from 'everlight-engine/composition'
import { manifest } from './trials-fixture.mjs'

const plan = compileTrials(manifest)
const reference = plan.run()
assert.ok(reference.ok)
function check(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  assert.equal(result.value.schedule.selected, 'parallel')
  assert.deepEqual(result.value.report, reference.value)
}
assert.throws(() => nodeTrialPool(0))
for (const size of [2, 4]) {
  const pool = nodeTrialPool(size)
  const force = { mode: 'parallel', pool }
  try {
    assert.equal((await plan.schedule({ pool })).value.schedule.selected, 'serial')
    assert.equal(pool.inspect().length, 0)
    check(await plan.schedule(force))
    const threads = pool
      .inspect()
      .map((l) => l.threadId)
      .sort()
    assert.equal(new Set(threads).size, size)
    assert.ok(threads.every((n) => n > 0))
    assert.equal(plan.select(force).value.resident, true)
    check(await plan.schedule(force))
    assert.deepEqual(
      pool
        .inspect()
        .map((l) => l.threadId)
        .sort(),
      threads,
    )
    assert.ok(pool.inspect().every((l) => !l.busy && l.completed === 2 && l.reused === 1))
    const different = compileTrials({ ...manifest, runs: manifest.runs.slice(0, 4) })
    const switched = await different.schedule(force)
    assert.deepEqual(switched.value.report, different.run().value)
    assert.equal(plan.select(force).value.resident, false)
    check(await plan.schedule(force))
    assert.ok(pool.inspect().every((l) => l.completed === 4 && l.reused === 1))
  } finally {
    await pool.close()
    await pool.close()
  }
  assert.deepEqual(pool.inspect(), [])
  assert.equal((await plan.schedule(force)).error.cause.code, 'worker.closed')
}

for (const outcome of ['cancelled', 'timeout', 'failure', 'close', 'concurrent']) {
  const pool = nodeTrialPool(2)
  const controller = new AbortController()
  const sim = compileGame(game(entity('Depot', component('n', 0)))).create()
  const before = sim.snapshot()
  const dispatched = once(process, 'worker')
  const force = { mode: 'parallel', pool }
  try {
    const options = {
      ...force,
      signal: controller.signal,
      ...(outcome === 'timeout' && { task: task('grid', timeout(seconds(0.001))) }),
    }
    const current =
      outcome === 'concurrent'
        ? plan.schedule(options)
        : plan.edit(sim, () => [spawn(entity('Cargo'))], options)
    const [worker] = await dispatched
    if (outcome === 'cancelled') controller.abort()
    if (outcome === 'failure') await worker.terminate()
    if (outcome === 'close') await pool.close()
    if (outcome === 'concurrent') {
      const collision = await plan.schedule(force)
      assert.equal(collision.error.cause.code, 'worker.busy')
      check(await current)
    } else {
      const result = await current
      assert.equal(
        result.error.code,
        ['cancelled', 'timeout'].includes(outcome) ? 'task.' + outcome : 'trial.worker',
      )
      assert.deepEqual(sim.snapshot(), before)
    }
    if (outcome !== 'close') check(await plan.schedule(force))
  } finally {
    sim.dispose()
    await pool.close()
  }
  assert.equal(pool.inspect().length, 0)
}
console.log(
  'PASS reusable threads, resident plans, cancellation, timeouts, failed and simultaneous joins',
)

const rows = game(
  Array.from({ length: 1025 }, (_, i) =>
    entity('Meter' + i, component('reading', i), derive('double', multiply(2, ref('reading')))),
  ),
  system('Receive', matching('reading'), when(event('sample'), increment('reading', payload()))),
)
const stream = trial('Line', {
  through: 2,
  inputs: Array.from({ length: 128 }, (_, i) => cue(seconds(i / 64), 'sample', 1)),
})
const batch = compileTrials(trials(rows, ref('Meter1024', 'double'), ref('Meter0', 'reading'), stream))
const serial = batch.run()
assert.ok(serial.ok)
assert.equal(serial.value[0].result.value.values['Meter1024.double'].at(-1), 2304)
for (const size of [2, 3]) {
  const pool = nodeTrialPool(size)
  try {
    const split = await batch.schedule({ pool, mode: 'parallel' })
    assert.ok(split.ok)
    assert.deepEqual(split.value.report, serial.value)
    assert.equal(split.value.schedule.jobs[0].rows.start, 0)
    assert.equal(split.value.schedule.jobs.at(-1).rows.end, 1025)
    const automatic = await batch.schedule({ pool })
    assert.equal(automatic.value.schedule.reason, 'independent-rows')
    assert.deepEqual(automatic.value.report, serial.value)
    const jobs = pool.inspect()
    assert.equal(new Set(jobs.map((j) => j.threadId)).size, size)
    assert.ok(jobs.every((j) => j.threadId > 0 && j.reused === 1 && j.completed === 2))
  } finally {
    await pool.close()
  }
}
console.log('PASS one game, one recording, independent entity ranges on 2 and 3 resident workers')
