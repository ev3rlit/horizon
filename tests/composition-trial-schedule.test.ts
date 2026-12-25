import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  after,
  algebra,
  batch,
  compileGame,
  component,
  cue,
  derive,
  emit,
  entity,
  event,
  game,
  increment,
  message,
  payload,
  primitive,
  ref,
  reject,
  seconds,
  sequence,
  spawn,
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
function error(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}

const stock = ref('Mill', 'flour')
const source = game(
  entity(
    'Mill',
    component('flour', 0),
    when(event('grind'), sequence(increment('flour', payload()), emit('ready', stock))),
    when(event('closed'), reject('mill.closed')),
  ),
)
const runs = [1, 2, 3, 4, 5].map((n) =>
  trial('Day' + n, { through: 1, inputs: [cue(seconds(0.5), 'grind', n)] }),
)
const base = trials(source, stock, runs)
const plan = compileTrials(base)
const pool: TrialPool = {
  size: 2,
  async run(part) {
    return executeTrials(part)
  },
}

test('Independent recordings have private writers and a checked ordered join. No pool, a single job, and small work stay local', async () => {
  const reference = value(plan.run())
  assert.equal(value(plan.select()).reason, 'no-workers')
  const local = value(await plan.schedule({ pool }))
  assert.equal(local.schedule.selected, 'serial')
  assert.equal(local.schedule.reason, 'small-workload')
  assert.deepEqual(local.report, reference)
  assert.equal(
    value(compileTrials(trials(source, stock, runs[0])).select({ pool, mode: 'parallel' })).reason,
    'single-job',
  )
  assert.equal(value(plan.select({ pool, mode: 'serial' })).reason, 'requested')
  error(plan.select({ pool: { ...pool, size: 17 } }), 'trial.size')
  error(await plan.schedule({ mode: 'concurrent' as never }), 'schema.invalid')
  const { schedule, report } = value(await plan.schedule({ pool, mode: 'parallel' }))
  assert.deepEqual(trialScheduleSchema.parse(JSON.parse(JSON.stringify(schedule))), schedule)
  assert.deepEqual(
    schedule.jobs.map((row) => row.runs),
    [
      [0, 2, 4],
      [1, 3],
    ],
  )
  assert.equal(schedule.estimate.activations, 5)
  assert.deepEqual(report, reference)
  assert.ok(Object.isFrozen(report[0].result))
})

test('An external operation prevents physical partitioning even on forced schedules', async () => {
  const scale = primitive({
    id: 'weather.scale',
    version: 1,
    parameters: ['reading'],
    options: z.null(),
    bind: () => (x) => 3 * x,
  })
  const input = game(entity('Gauge', component('input', 1), derive('scaled', scale(null, ref('input')))))
  const host = compileTrials(
    trials(input, ref('Gauge', 'scaled'), trial('A', { through: 0 }), trial('B', { through: 0 })),
    { algebra: algebra(scale) },
  )
  const { schedule, report } = value(await host.schedule({ mode: 'parallel', pool }))
  assert.equal(schedule.reason, 'unknown-host-access')
  assert.equal(schedule.selected, 'serial')
  assert.deepEqual(report, value(host.run()))
  error(await host.dispatch(pool), 'trial.hostOperation')
})

function world() {
  const outputs: string[] = []
  const sim = compileGame(
    game(
      entity(
        'Shop',
        component('stock', 0),
        when(
          event('sold'),
          sequence(increment('stock', 1), emit('sale'), after(seconds(1), emit('close'))),
        ),
      ),
    ),
  ).create({ onEmit: (e) => outputs.push(e.name) })
  return { sim, outputs }
}
function reverse() {
  let release!: () => void
  const later = new Promise<void>((resolve) => {
    release = resolve
  })
  const completed: number[] = []
  const pool: TrialPool = {
    size: 2,
    async run(part, ctx, slot) {
      if (slot === 0) await later
      completed.push(slot)
      if (slot === 1) release()
      assert.ok(!ctx.signal.aborted)
      return executeTrials(part)
    },
  }
  return { pool, completed }
}

test('A reversed finish produces one structural edit, one revision and declaration-ordered events', async () => {
  const { sim, outputs } = world()
  const { pool, completed } = reverse()
  const before = sim.generation
  const rows: string[] = []
  const report = value(
    await plan.edit(
      sim,
      (trace, id) => {
        rows.push(id)
        return [
          spawn(entity(id, component('flour', trace.values['Mill.flour'].at(-1)!))),
          batch(message('sold')),
        ]
      },
      { pool, mode: 'parallel' },
    ),
  )
  assert.deepEqual(completed, [1, 0])
  assert.deepEqual(
    rows,
    runs.map((row) => row.id),
  )
  assert.deepEqual(report.spawned, rows)
  assert.equal(sim.generation, before + 1)
  assert.deepEqual(
    rows.map((day) => sim.read(ref(day, 'flour'))),
    [1, 2, 3, 4, 5],
  )
  assert.deepEqual(outputs, Array(5).fill('sale'))
  sim.advanceTo(1)
  assert.deepEqual(outputs, Array(5).fill('sale').concat(Array(5).fill('close')))
  sim.dispose()
})

test('No worker failure, cancellation, incomplete result, structure conflict or stale revision leaks a candidate', async () => {
  const { sim, outputs } = world()
  const before = sim.snapshot()
  const project = () => [batch(message('sold')), spawn(entity('Duplicate'))]
  error(await plan.edit(sim, project, { mode: 'parallel', pool }), 'ecs.duplicate')
  const broken: TrialPool = {
    ...pool,
    async run(_part, _ctx, slot) {
      if (slot === 1) throw Error('worker lost')
      return executeTrials(_part)
    },
  }
  error(
    await plan.edit(sim, () => assert.fail('late mapping'), { mode: 'parallel', pool: broken }),
    'trial.worker',
  )
  const controller = new AbortController()
  error(
    await plan.edit(
      sim,
      () => {
        controller.abort()
        return [batch(message('sold'))]
      },
      {
        pool,
        mode: 'parallel',
        signal: controller.signal,
      },
    ),
    'task.cancelled',
  )
  const incomplete = compileTrials(
    trials(base, trial('Storm', { through: 1, inputs: [cue(seconds(0.5), 'closed')] })),
  )
  error(
    await incomplete.edit(sim, () => assert.fail('incomplete mapping'), { pool, mode: 'parallel' }),
    'trial.incomplete',
  )
  assert.deepEqual(sim.snapshot(), before)
  const pending = plan.edit(sim, () => [batch(message('sold'))], { pool, mode: 'parallel' })
  value(sim.edit(spawn(entity('Neighbor'))))
  error(await pending, 'ecs.staleRevision')
  assert.equal(sim.generation, 2)
  sim.advanceTo(2)
  assert.deepEqual(outputs, [])
  assert.equal(sim.read(ref('Shop', 'stock')), 0)
  sim.dispose()
})
