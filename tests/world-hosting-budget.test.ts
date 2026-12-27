import assert from 'node:assert/strict'
import test from 'node:test'
import type { Notice, Owner } from '../packages/engine/src/hosting/execution-port'
import type { Result } from '../packages/engine/src/result'
import { available, exercise } from './world-hosting/h2-execution'
import { createTime } from '../packages/engine/src/hosting/time'
import { compileWorlds } from '../packages/engine/src/worlds'
import { bindWorldInputs, captureWorld } from '../packages/engine/src/worlds/capture'
import { cash } from './network-counter'
import { shopDefinition, take } from './world-hosting/h2-fixed'
import { boundary } from './world-hosting/h2-partition'

const budgetNs = 8333000
const budget = { budgetMs: budgetNs / 1e6 }
const sample = { source: 'virtual' as const, seq: 1, atUs: 100000 }

// Only finished work consumes the injected host clock. Both worlds still
// receive exactly one 100 ms sample irrespective of the number of drains.
function run(costNs: number, perRoom: boolean, originNs = 0) {
  let wallNs = originNs
  const { project } = shopDefinition('virtual')
  const definitions = project.definitions.map((d) => (perRoom ? { ...d, execution: budget } : d))
  const live = compileWorlds({ ...project, definitions }).create({ now: () => wallNs / 1e6 })
  try {
    const stores = ['North', 'South'].map((name) => {
      const handle = live.instantiate('Shop', name, 71)
      live.start(handle)
      const snapshot = captureWorld(live, handle, [cash], () => {})
      const outputs: unknown[] = []
      const inbox = bindWorldInputs<unknown, number>(live, handle, {
        source: 'virtual',
        batch(orders, port, inputUs, step) {
          assert.equal(inputUs, boundary(step - 1))
          for (const n of orders) take(port.trySend('purchaseItem', n, 'Counter'))
        },
        commit(point, messages) {
          wallNs += costNs
          for (const { output } of messages) outputs.push([point.steps, output.name, output.value])
        },
        fail() {
          assert.fail('unexpected shop failure')
        },
      })
      inbox.enqueue(2, 1)
      inbox.enqueue(1, 2)
      return { handle, snapshot, outputs }
    })
    const clock = createTime(
      live,
      stores.map((s) => s.handle),
      'virtual',
      () => 0,
    )
    const limit = perRoom ? {} : budget
    const costs: number[] = []
    const capacity = Math.ceil(budgetNs / costNs) * (perRoom ? 2 : 1)
    for (let count = 0; count < 24;) {
      const before = wallNs
      const report = take(count ? clock.drain(limit) : clock.sample(sample, limit))
      assert.deepEqual(report.failures, [])
      const used = wallNs - before
      const steps = Math.min(24 - count, capacity)
      assert.equal(used, steps * costNs, 'work at call ' + (costs.length + 1))
      count += steps
      costs.push(used)
      assert.deepEqual(
        report.rooms.map((r) => [r.elapsedUs, r.steps]),
        [
          [100000, Math.ceil(count / 2)],
          [100000, Math.floor(count / 2)],
        ],
      )
      const paid = wallNs
      take(clock.sample(sample))
      assert.equal(wallNs, paid)
    }
    for (const { snapshot, outputs } of stores) {
      assert.deepEqual(snapshot.read().values, [8])
      assert.deepEqual(outputs, [
        [1, 'supplied', 2],
        [2, 'supplied', 1],
      ])
    }
    return costs
  } finally {
    live.close()
  }
}

test('H2-A · stop at the shared deadline even if the last whole step landed exactly on it', () => {
  assert.equal(run(budgetNs, false).length, 24)
  assert.equal(run(budgetNs, false, 16666000).length, 24)
  assert.equal(run(budgetNs / 2, false).length, 12)
})
test('H2-A · the per-room cap sums only the time each owner spent', () => {
  assert.equal(run(budgetNs, true).length, 12)
  assert.equal(run(budgetNs / 2, true).length, 6)
})
test('H2-A · work may finish late but the next step can only start before the deadline', () => {
  for (const delta of [-1000, -1, 1, 1000]) {
    const costs = run(budgetNs + delta, false)
    const count = delta > 0 ? 1 : 2
    assert.deepEqual(costs, Array(24 / count).fill(count * (budgetNs + delta)))
  }
})

test(
  'H2-D · a shared work deadline never divides a simultaneous Execution turn',
  { skip: available ? false : 'optional Execution runtime absent' },
  async () => {
    const { runtime, room } = await exercise()
    let wallNs = 0
    const spec = room('Arena', false, (id) => {
      // 120 Hz is present exactly once per turn, including triple turns.
      if (id === 'step120') wallNs += budgetNs
    })
    const owner = take<Owner>(runtime.openExecutionWorld(spec.plan, spec.program))
    try {
      type Scheduler = {
        advance(
          seconds: number,
          source: 'virtual',
          limits: typeof budget,
        ): Result<{ notices: readonly Notice[]; failures: readonly unknown[] }>
      }
      const scheduler = take<Scheduler>(
        runtime.createExecutionScheduler([{ world: owner, clock: spec.clock }], () => wallNs / 1e6),
      )
      for (let step = 1; step <= 12; step++) {
        const { notices, failures } = take(scheduler.advance(step === 1 ? 0.1 : 0, 'virtual', budget))
        assert.deepEqual(failures, [])
        assert.equal(notices.length, 1, 'call ' + step)
        const { turn, outputs } = notices[0]
        assert.equal(turn.length, 1 + Number(step % 2 === 0) + Number(step === 12))
        assert.ok(turn.every((job) => job.ticket.at === boundary(step)))
        assert.deepEqual(
          outputs.map((o) => o.revision),
          [step],
        )
      }
      assert.deepEqual(owner.read().state, { step120: 12, step60: 6, step10: 1 })
      assert.deepEqual(take(scheduler.advance(0, 'virtual', budget)).notices, [])
    } finally {
      owner.dispose()
    }
  },
)
