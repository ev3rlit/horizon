import assert from 'node:assert/strict'
import test from 'node:test'
import { availableParallelism } from 'node:os'
import * as execution from 'everlight-engine/execution'
import * as cpu from 'everlight-engine/cpu'
import { responder } from '../packages/engine/src/cpu/endpoint.js'
import { rootOf, createCpuPool } from '../packages/engine/src/cpu/internal.js'
import { nodeCpuPool, borrow } from '../packages/engine/src/cpu/node.js'
import { MiB } from '../packages/engine/src/cpu/wire.js'
import {
  clock,
  component,
  entity,
  event,
  emit,
  increment,
  payload,
  parallel,
  runtime,
  sequence,
  snapshot,
  when,
  world,
} from '../packages/engine/src/public.js'
import {
  preparePolicyWorld,
  setPublicationGuard,
} from '../packages/engine/src/worlds/resident-session.js'
import { residentWorker } from '../packages/engine/src/worlds/index.js'

function create(ids: string[]) {
  return runtime.compile(
    runtime.define(
      world.define(
        'Meter',
        clock.manual(1),
        entity.define(
          'Gauge',
          component('total', 0),
          when(event.received('add'), increment('total', payload()), emit('added', payload())),
        ),
      ),
      ids.map((name) => world.instance(name, 'Meter')),
    ),
  )
}
const run = (operation: runtime.Operation) => ({ verb: 'execute', operation }) as const
const inspect = (id: string) => ({ verb: 'query', query: world.inspect(world.ref(id)) }) as const
const worker = new URL('./policy-world-worker.ts', import.meta.url)
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }

test('world policy preflight joins current and future components without creating predicted worlds', async () => {
  const plan = create(['A', 'B', 'C'])
  const next = ['C', 'D', 'E', 'F']
  const input = preparePolicyWorld(
    plan,
    {
      coLocate: [
        ['A', 'B'],
        ['B', 'D'],
        ['E', 'F'],
      ],
    },
    next,
  )
  assert.equal(input.groups, 3)
  assert.deepEqual(input.order, [['A', 'B', 'D'], ['C'], ['E', 'F']])
  next[0] = 'late'
  assert.throws(() => preparePolicyWorld(plan, {}, ['A', 'A']), /world.duplicate/)
  assert.throws(() => preparePolicyWorld(plan, { mode: 'auto' } as never), /world.unsupported/)
  assert.equal(preparePolicyWorld(plan, { limits: { installBytes: 1 } }).cost(1), Infinity)
  const stage = await input.install()
  try {
    assert.deepEqual(stage.session.execution().owners, [])
    assert.equal(stage.session.execution().lastPublished, 0)
    await stage.start()
    assert.equal(stage.session.execution().lastPublished, 0)
    stage.publish()
    assert.equal(stage.session.execution().lastPublished, 1)
    assert.deepEqual(
      stage.session.execution().owners.map((o) => o.world.id),
      ['A', 'B', 'C'],
    )
    assert.throws(() => stage.publish(), /world.closed/)
    await assert.rejects(stage.start(), /world.closed/)
  } finally {
    await stage.close()
  }
})

test('admitted real world leases use one map for install, branches, checkpoint and recovery', async () => {
  const pool = nodeCpuPool(2, worker),
    root = rootOf(pool)
  const plan = create(['A', 'B'])
  const out: number[] = []
  const q = preparePolicyWorld(
    plan,
    {
      coLocate: [['A', 'C']],
      onPublished({ outputs }) {
        out.push(...outputs.map((o) => o.output.value))
        throw Error('observer')
      },
    },
    ['C', 'D', 'E'],
  )
  assert.deepEqual(q.order, [['A', 'C'], ['B'], ['D'], ['E']])
  assert.equal(q.groups, 3)
  const lease = root.claim(2, q.cost(2), 'world', undefined, true, q.transient(2))
  const stage = await q.install(lease, [1, 0, 0, 1], [8, 1, 1, 1])
  const sync = runtime.run(plan)
  try {
    const { session } = stage
    await stage.start()
    stage.publish()
    assert.deepEqual(
      session.execution().owners.map((o) => o.slot),
      [1, 0],
    )
    const op = run(
      sequence(
        snapshot.capture(world.ref('A'), 'fromA'),
        parallel(
          ...['C', 'D', 'E', 'F'].map((name) =>
            snapshot.restore(snapshot.ref('fromA'), world.instance(name, 'Meter')),
          ),
        ),
      ),
    )
    assert.deepEqual(await session.dispatch(op), runtime.dispatch(sync, op))
    assert.deepEqual(
      session.execution().owners.map((o) => o.slot),
      [1, 0, 1, 0, 1, 0],
    )
    const step = run(sequence(event.post(world.ref('C'), 'add', 7), world.step(world.ref('C'))))
    assert.deepEqual(await session.dispatch(step), runtime.dispatch(sync, step))
    assert.deepEqual(out, [7])
    const before = await session.dispatch(inspect('C'))
    const saved = await session.checkpoint()
    assert.equal(lease.launched, 2)
    await stage.close()
    assert.deepEqual(pool.inspect(), empty)
    assert.equal(root.idle, 2)
    const resumed = preparePolicyWorld(plan, { resume: saved })
    const next = root.claim(2, resumed.cost(2), 'world', undefined, true, resumed.transient(2))
    const restored = await resumed.install(next, [0, 1, 0, 1, 0, 1])
    try {
      await restored.start()
      restored.publish()
      assert.deepEqual(restored.placement, [1, 0, 1, 0, 1, 0])
      assert.equal(next.reused, 2)
      assert.equal(next.launched, 0)
      assert.deepEqual(await restored.session.dispatch(inspect('C')), before)
      assert.deepEqual(out, [7])
    } finally {
      await restored.close()
    }
    const single = await resumed.install(
      root.claim(1, resumed.cost(1), 'world', undefined, true, resumed.transient(1)),
      [0, 0, 0, 0, 0, 0],
    )
    try {
      await single.start()
      single.publish()
      assert.deepEqual(await single.session.dispatch(inspect('C')), before)
      assert(single.session.execution().owners.every((o) => o.slot === 0))
    } finally {
      await single.close()
    }
    saved.data[6] ^= 1
    assert.throws(() => preparePolicyWorld(plan, { resume: saved }), /world.snapshot/)
  } finally {
    runtime.close(sync)
    await stage.close()
    await pool.close()
    assert.deepEqual(pool.inspect(), empty)
  }
})

test('world release must prove owner disposal on every lane before reuse', async () => {
  let retired = 0
  let damaged = true
  const pool = createCpuPool(2, 256 * MiB, (slot, receive, fail) => {
    const owner = residentWorker()
    const answer = responder(
      {
        resident: async (data, index) => {
          const r = (await owner(data, index)) as { phase: string; value: unknown }
          if (damaged && slot === 1 && r.phase === 'release') r.value = false
          return r
        },
      },
      (message) => receive(structuredClone(message)),
      true,
    )
    return {
      send(message) {
        void answer(structuredClone(message)).catch(fail)
      },
      async terminate() {
        retired++
      },
    }
  })
  const root = rootOf(pool)
  const q = preparePolicyWorld(create(['A', 'B']))
  try {
    const lease = root.claim(2, q.cost(2), 'world', undefined, true, q.transient(2))
    const stage = await q.install(lease, [0, 1])
    await stage.start()
    stage.publish()
    await assert.rejects(stage.close(), /policy.cleanup/)
    assert.equal(retired, 2)
    assert.equal(root.idle, 0)
    assert.deepEqual(pool.inspect(), empty)
    if (availableParallelism() >= 3) {
      const host = execution.host(execution.policy(cpu.fixed(2)), borrow(pool))
      const plan = create(['A', 'B'])
      try {
        const first = await host.open(plan)
        assert(first.ok)
        await assert.rejects(first.value.close(), /policy.cleanup/)
        damaged = false
        // The notification failed, but the physical retirements succeeded.
        // A second open must be able to use the same plan budget.
        const again = await host.open(plan)
        assert(again.ok)
        assert.equal(again.value.decision().actual, 2)
        await again.value.close()
      } finally {
        await host.close()
      }
    }
  } finally {
    await pool.close()
  }
})

test(
  'successful recovery of a lost finish acknowledgement leaves adaptive history unchanged',
  { skip: availableParallelism() < 3 && 'two allocatable worker slots required' },
  async () => {
    let lose = false
    const pool = createCpuPool(2, 256 * MiB, (slot, receive, fail) => {
      const handle = responder({ resident: residentWorker() }, (message) => {
        const phase = (message as { value?: { value?: { phase?: string } } }).value?.value?.phase
        if (lose && !slot && phase === 'finish') {
          lose = false
          return fail(new Error('lost finish acknowledgement'))
        }
        receive(structuredClone(message))
      })
      return {
        send(message) {
          void handle(structuredClone(message)).catch(fail)
        },
        async terminate() {},
      }
    })
    const host = execution.host(undefined, borrow(pool))
    const plan = create(['A', 'B'])
    const outputs: number[] = []
    const request = execution.request(plan, {
      world: { onPublished: (r) => outputs.push(...r.outputs.map((o) => o.output.value)) },
    })
    try {
      const opened = await host.open(request)
      assert(opened.ok)
      const live = opened.value
      const before = live.execution()
      lose = true
      const step = run(sequence(event.post(world.ref('A'), 'add', 7), world.step(world.ref('A'))))
      assert((await live.dispatch(step)).ok)
      assert.deepEqual(outputs, [7])
      assert.equal(live.execution().lastPublished, before.lastPublished + 1)
      assert.equal(live.execution().owners[0].ownerGeneration, before.owners[0].ownerGeneration + 1)
      await live.close()
      assert.deepEqual(pool.inspect(), empty)
      assert.equal(live.decision().learning, 'failure')
      assert.deepEqual(live.decision().scores, {})
      const again = await host.open(request)
      assert(again.ok)
      assert.equal(again.value.decision().actual, 2)
      assert((await again.value.dispatch(step)).ok)
      await again.value.close()
      assert.equal(again.value.decision().learning, 'observed')
      assert.deepEqual(outputs, [7, 7])
    } finally {
      await host.close()
      await pool.close()
    }
  },
)

test('the policy session retains the hosted publication guard', async () => {
  const host = execution.host()
  try {
    const result = await host.open(create(['A']))
    assert(result.ok)
    const live = result.value
    let calls = 0
    setPublicationGuard(live, () => {
      calls++
      throw Error('unpublished')
    })
    const before = live.execution().lastPublished
    const step = run(world.step(world.ref('A')))
    assert(!(await live.dispatch(step)).ok)
    assert.equal(calls, 1)
    assert.equal(live.execution().lastPublished, before)
    setPublicationGuard(live, () => {})
    assert((await live.dispatch(step)).ok)
    assert.equal(live.execution().lastPublished, before + 1)
  } finally {
    await host.close()
  }
})
