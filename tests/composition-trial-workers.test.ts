import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chance,
  component,
  cue,
  emit,
  entity,
  event,
  game,
  increment,
  P,
  ref,
  seconds,
  sequence,
  when,
  reject,
  issue,
  err,
  type Result,
} from '../packages/engine/src/composition'
import { task, timeout, retry } from '../packages/engine/src/tasks'
import {
  compileTrials,
  executeTrials,
  seeds,
  trials,
  trial,
  type TrialPool,
  type TrialReport,
} from '../packages/engine/src/trials'

function value<T>(res: Result<T>): T {
  if (!res.ok) assert.fail(JSON.stringify(res.error))
  return res.value
}
function failed<T>(result: Result<T>, code: string) {
  if (result.ok) assert.fail('expected ' + code)
  assert.equal(result.error.code, code)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
  return result.error
}

const stock = ref('Port', 'stock')
const harbor = game(
  entity(
    'Port',
    component('stock', 2),
    when(event('late'), reject('port.late')),
    when(event('load'), sequence(chance(P(0.75), increment('stock', 3)), emit('receipt', ref('stock')))),
  ),
)
const record = {
  through: 2,
  step: 1,
  samples: [0.75, 1.25],
  inputs: [cue(seconds(0.25), 'late'), cue(seconds(0.25), 'load'), cue(seconds(3), 'load')],
}
const source = trials(harbor, stock, seeds('route', record, 1, 2, 3, 4, 5, 6, 7))
const plan = compileTrials(source)

test('Each slot receives its own frozen partition and results follow source order despite reversed completions', async () => {
  const slots: string[][] = [],
    done: number[] = [],
    releases: number[] = []
  const finish: (() => void)[] = []
  const result = plan.dispatch({
    size: 3,
    async run(part, ctx, slot) {
      ctx.defer(async () => {
        releases.push(slot)
      })
      assert.ok(Object.isFrozen(part.runs))
      slots[slot] = part.runs.map((x) => x.id)
      const answer = executeTrials(structuredClone(part))
      await new Promise<void>((resolve) => {
        finish[slot] = resolve
      })
      done.push(slot)
      return structuredClone(answer)
    },
  })
  assert.deepEqual(slots, [
    ['route-1', 'route-4', 'route-7'],
    ['route-2', 'route-5'],
    ['route-3', 'route-6'],
  ])
  for (const resolve of finish.reverse()) resolve()
  const report = value(await result)
  assert.deepEqual(report, value(plan.run()))
  assert.ok(Object.isFrozen(value(report[6].result).events))
  assert.deepEqual(done, [2, 1, 0])
  assert.deepEqual(releases, [2, 1, 0])
  assert.deepEqual(value(report[0].result).cursors, [0, 1, 2, 2, 2, 2, 2])
})

test('Slot-local capture errors are rebased to the global run and do not terminate neighboring trials', async () => {
  const large = compileTrials(trials(source, trial('dense', { through: 1, step: 0.000001 })))
  const pool: TrialPool = { size: 3, run: async (part) => executeTrials(part) }
  const report = value(await large.dispatch(pool))
  assert.deepEqual(report, value(large.run()))
  assert.deepEqual(failed(report[7].result, 'trial.captureLimit').path, ['runs', 7])
  let calls = 0
  const short = compileTrials(trials(harbor, stock, trial('only', record)))
  assert.deepEqual(
    await short.dispatch({
      size: 16,
      async run(part) {
        calls++
        return executeTrials(part)
      },
    }),
    short.run(),
  )
  assert.equal(calls, 1)
})

test('A worker reply is detached and structurally and semantically checked before publication', async () => {
  const baseline = value(plan.run())
  let getterReads = 0
  const corruptions: ((rows: TrialReport) => unknown)[] = [
    (rows) => rows.pop(),
    (rows) => rows.reverse(),
    (rows) => {
      rows[0].id = rows[1].id
    },
    (rows) => {
      value(rows[1].result).ticks[0] = 1
    },
    (rows) => {
      value(rows[1].result).ticks[5] = 0
    },
    (rows) => {
      value(rows[1].result).ticks[4] = 900000
    },
    (rows) => {
      value(rows[1].result).cursors[0] = 1
    },
    (rows) => {
      value(rows[1].result).cursors.pop()
    },
    (rows) => {
      value(rows[1].result).cursors[4] = 0
    },
    (rows) => {
      value(rows[1].result).cursors[6] = 3
    },
    (rows) => {
      value(rows[1].result).values['Port.stock'].pop()
    },
    (rows) => {
      value(rows[1].result).values['Extra.stock'] = Array(7).fill(42)
    },
    (rows) => {
      value(rows[1].result).events[1].frame = 10
    },
    (rows) => {
      value(rows[1].result).events.reverse()
    },
    (rows) => {
      value(rows[1].result).complete = false
    },
    (rows) => {
      value(rows[1].result).ticks.pop()
    },
    (rows) => {
      value(rows[1].result).values['Port.stock'][2] = Infinity
    },
    (rows) =>
      Object.defineProperty(rows[1], 'id', {
        get() {
          getterReads++
          return 'route-2'
        },
      }),
    (rows) => Object.assign(rows[1], { cycle: rows }),
    (rows) => {
      rows[1].result = err(issue('trial.captureLimit', { path: ['runs', 4] }))
    },
  ]
  for (const corrupt of corruptions) {
    const rows = structuredClone(baseline)
    corrupt(rows)
    const error = failed(
      await plan.dispatch({
        size: 1,
        async run() {
          return { ok: true, value: rows }
        },
      }),
      'trial.response',
    )
    assert.equal(error.kind, 'invariant')
    assert.equal(error.context.slot, 0)
  }
  assert.equal(getterReads, 0)
  const rows = structuredClone(baseline)
  const received = value(
    await plan.dispatch({
      size: 1,
      async run() {
        return { ok: true, value: rows }
      },
    }),
  )
  rows[0].id = 'renamed'
  assert.deepEqual(received, baseline)
})

test('Cancellation, a lost worker and a failed finalizer never publish partial partitions', async () => {
  const stop = new AbortController()
  const releases: number[] = []
  const pending: TrialPool = {
    size: 2,
    async run(_, ctx, slot) {
      ctx.defer(() => {
        releases.push(slot)
      })
      return new Promise(() => {})
    },
  }
  const running = plan.dispatch(pending, { signal: stop.signal })
  stop.abort()
  assert.equal(failed(await running, 'task.cancelled').kind, 'cancelled')
  assert.deepEqual(releases, [1, 0])
  failed(await plan.dispatch(pending, { signal: stop.signal }), 'task.cancelled')
  assert.deepEqual(releases, [1, 0])
  failed(await plan.dispatch(pending, { task: task('watch', timeout(seconds(0.01))) }), 'task.timeout')
  assert.deepEqual(releases, [1, 0, 1, 0])
  const broken: TrialPool = {
    size: 2,
    async run(part, ctx, slot) {
      if (slot === 0) return pending.run(part, ctx, slot)
      ctx.defer(() => {
        throw Error('close')
      })
      throw Error('lost')
    },
  }
  const error = failed(await plan.dispatch(broken), 'task.release')
  assert.equal(error.cause?.code, 'trial.worker')
  assert.deepEqual(releases, [1, 0, 1, 0, 0])
})

test('Explicit retry starts after all previous slots close, and invalid pool widths start no work', async () => {
  const order: string[] = []
  const pool: TrialPool = {
    size: 2,
    async run(part, ctx, slot) {
      order.push(ctx.attempt + '+' + slot)
      ctx.defer(async () => {
        await Promise.resolve()
        order.push(ctx.attempt + '-' + slot)
      })
      if (ctx.attempt === 1 && slot === 1) throw Error('lost')
      return executeTrials(part)
    },
  }
  for (const size of [0, -1, 0.5, NaN, 17]) {
    failed(await plan.dispatch({ ...pool, size }), 'trial.size')
  }
  assert.deepEqual(order, [])
  assert.deepEqual(
    await plan.dispatch(pool, { task: task('analysis', timeout(seconds(3)), retry(2, 'trial.worker')) }),
    plan.run(),
  )
  assert.deepEqual(order, ['1+0', '1+1', '1-1', '1-0', '2+0', '2+1', '2-1', '2-0'])
  const limit = issue('trial.reportLimit', { kind: 'rejection' })
  assert.deepEqual(
    await plan.dispatch({
      size: 2,
      async run() {
        return err(limit)
      },
    }),
    err(limit),
  )
})
