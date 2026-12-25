import assert from 'node:assert/strict'
import test from 'node:test'
import {
  add,
  component,
  compileGame,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  frequency,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  seconds,
  set,
  spawn,
  system,
  when,
  type Result,
} from '../packages/engine/src/composition'
import {
  compileTrials,
  executeTrials,
  trial,
  trials,
  trialScheduleSchema,
  type TrialPool,
} from '../packages/engine/src/trials'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const stations = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    entity('Station' + i, component('velocity', i), derive('distance', multiply(ref('velocity'), 0.1))),
  )
const weather = system(
  'Wind',
  matching('velocity'),
  when(event('gust'), increment('velocity', add(payload(), -1))),
)
const inputs = [
  cue(seconds(0), 'gust', 3),
  cue(seconds(0.13), 'gust', 2),
  cue(seconds(0.13), 'gust', -2),
  cue(seconds(1), 'gust', 8),
  cue(seconds(2), 'gust', 4),
]
const run = trial('Flight', { seed: 8, through: 1, inputs, step: frequency(3), samples: [0, 0.5, 1] })
const one = ref('Station0', 'velocity')
const plan = compileTrials(trials(game(stations(11), weather), ref('Station10', 'distance'), one, run))

test('a single game and one recording split over disjoint row ranges, independent of worker completion order', async () => {
  const reference = value(plan.run())
  assert.deepEqual(value(reference[0].result).cursors, [1, 3, 3, 3, 3, 4])
  for (const size of [2, 3, 4, 16]) {
    const completed: number[] = []
    const seen: string[] = []
    const releases: (() => void)[] = []
    const pool: TrialPool = {
      size,
      async run(part, _ctx, slot) {
        assert.ok(Object.isFrozen(part.game.entities))
        assert.deepEqual(part.runs, [run])
        seen.push(...part.game.entities.map((e) => e.id))
        await new Promise<void>((resolve) => {
          releases.push(resolve)
          if (releases.length === Math.min(size, 11))
            queueMicrotask(() => {
              for (const f of releases.reverse()) f()
            })
        })
        completed.push(slot)
        return executeTrials(part)
      },
    }
    assert.equal(value(plan.select({ pool })).reason, 'small-workload')
    const batch = value(await plan.schedule({ pool, mode: 'parallel' }))
    const schedule = trialScheduleSchema.parse(batch.schedule)
    assert.equal(schedule.selected, 'parallel')
    assert.equal(schedule.jobs.length, Math.min(11, size))
    assert.deepEqual(completed, schedule.jobs.map((j) => j.slot).reverse())
    assert.deepEqual(
      seen,
      plan.ir.game.entities.map((row) => row.id),
    )
    let cursor = 0
    for (const job of schedule.jobs) {
      assert.deepEqual(job.runs, [0])
      assert.equal(job.rows?.start, cursor)
      cursor = job.rows!.end
    }
    assert.equal(cursor, 11)
    assert.deepEqual(batch.report, reference)
    assert.deepEqual(Object.keys(value(batch.report[0].result).values), [
      'Station10.distance',
      'Station0.velocity',
    ])
  }
})
test('a row slice cannot hide a shared read, a finite-number failure, a targeting constraint or an effect', async () => {
  const pool: TrialPool = {
    size: 2,
    async run() {
      return assert.fail('unsafe dispatch')
    },
  }
  const withOther = game(
    [0, 1].map((i) =>
      entity('Station' + i, component('velocity', i), derive('distance', ref('Station0', 'velocity'))),
    ),
    weather,
  )
  const unsafe = [
    trials(withOther, one, run),
    trials(
      game(
        stations(2),
        system(
          'Wind',
          matching('velocity'),
          when(event('gust'), increment(ref('Station0', 'velocity'), 1)),
        ),
      ),
      one,
      run,
    ),
    trials(
      game(stations(2), weather),
      one,
      trial('Solo', { through: 1, inputs: [cue(seconds(0), 'gust', 2, 'Station0')] }),
    ),
    trials(game(stations(2), weather), one, trial('Dense', { through: 1, step: 0.000001, inputs })),
    ...[
      emit('sounded', payload()),
      increment('velocity', divide(1, payload())),
      set('velocity', multiply(payload(), Number.MAX_VALUE)),
      increment('velocity', ref('velocity')),
    ].map((effect) =>
      trials(
        game(stations(2), system('Wind', matching('velocity'), when(event('gust'), effect))),
        one,
        run,
      ),
    ),
  ]
  for (const declaration of unsafe) {
    const spec = compileTrials(declaration)
    const choice = value(spec.select({ pool, mode: 'parallel' }))
    assert.equal(choice.selected, 'serial')
    assert.equal(choice.jobs[0].rows, undefined)
  }
})
test('a malformed row reply cannot publish anything. One valid merge yields one structural commit', async () => {
  const sim = compileGame(game(entity('Depot', component('n', 0)))).create()
  const before = sim.snapshot()
  let projections = 0
  const changes = () => {
    projections++
    return [spawn(entity('Marker'))]
  }
  const pool: TrialPool = {
    size: 3,
    async run(part, _ctx, slot) {
      const result = structuredClone(executeTrials(part))
      if (slot === 1) value(value(result)[0].result).ticks[1]++
      return result
    },
  }
  const failed = await plan.edit(sim, changes, { pool, mode: 'parallel' })
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'trial.response')
  assert.equal(projections, 0)
  assert.deepEqual(sim.snapshot(), before)
  value(
    await plan.edit(sim, changes, {
      pool: {
        size: 2,
        async run(part) {
          return executeTrials(part)
        },
      },
      mode: 'parallel',
    }),
  )
  assert.equal(projections, 1)
  assert.equal(sim.generation, 2)
  sim.dispose()
})
test('same replay with automatically selected resident lanes retains all checkpoints', async () => {
  const many = Array.from({ length: 128 }, (_, i) => cue(seconds((i + 1) / 128), 'gust', i))
  const wide = compileTrials(
    trials(game(stations(1024), weather), one, trial('Front', { through: 1, inputs: many })),
  )
  const pool: TrialPool = {
    size: 2,
    prepared: () => true,
    async run(part) {
      return executeTrials(part)
    },
  }
  const selected = value(await wide.schedule({ pool }))
  assert.equal(selected.schedule.reason, 'independent-rows')
  assert.equal(selected.schedule.selected, 'parallel')
  assert.deepEqual(selected.report, value(wide.run()))
})
