import assert from 'node:assert/strict'
import test from 'node:test'
import { responder } from '../../packages/engine/src/cpu/endpoint.js'
import { createCpuPool } from '../../packages/engine/src/cpu/internal.js'
import { MiB } from '../../packages/engine/src/cpu/wire.js'
import {
  clock,
  component,
  emit,
  entity,
  event,
  increment,
  payload,
  runtime,
  when,
  world,
} from '../../packages/engine/src/public.js'
import { asWorldPool, residentWorker } from '../../packages/engine/src/worlds/index.js'
import type { Image, Reply } from '../../packages/engine/src/worlds/resident-worker.js'

const project = runtime.define(
  world.define(
    'Meter',
    clock.manual(1),
    entity.define(
      'Gauge',
      component('total', 0),
      when(event.received('add'), increment('total', payload()), emit('added', payload())),
    ),
  ),
  ['A', 'B', 'C'].map((id) => world.instance(id, 'Meter')),
)
const post = (id: string, value: number) =>
  ({ verb: 'execute', operation: event.post(world.ref(id), 'add', value) }) as const
const step = (id: string) => ({ verb: 'execute', operation: world.step(world.ref(id)) }) as const
const inspect = (id: string) => ({ verb: 'query', query: world.inspect(world.ref(id)) }) as const

// Keep the worker, codec and coordinator intact. Inject an owner failure at
// acknowledgement time or a well-framed but inconsistent checkpoint image.
async function session() {
  const faults: {
    lose: boolean
    damage?: (image: Image) => void
    change?: (reply: Reply) => void
  } = { lose: false }
  const root = createCpuPool(3, 256 * MiB, (slot, receive, fail) => {
    const owner = residentWorker()
    const handle = responder(
      {
        resident: async (data, index) => {
          const result = (await owner(data, index)) as
            { phase: 'checkpoint'; value: Image } | { phase: 'run'; value: Reply[] }
          if (slot === 0 && result.phase === 'checkpoint') faults.damage?.(result.value)
          if (slot === 0 && result.phase === 'run' && faults.change) {
            faults.change(result.value[0])
            delete faults.change
          }
          return result
        },
      },
      (message) => {
        const phase = (message as { value?: { value?: { phase?: string } } }).value?.value?.phase
        if (faults.lose && slot === 0 && (phase === 'finish' || phase === 'install'))
          return fail(new Error('lost owner'))
        receive(structuredClone(message))
      },
    )
    return {
      send(message) {
        void handle(structuredClone(message)).catch(fail)
      },
      async terminate() {},
    }
  })
  const pool = asWorldPool(root)
  const published: number[] = []
  const live = await runtime.runAsync(project, {
    pool,
    mode: 'parallel',
    limits: { checkpointInterval: 1 },
    onPublished: (batch) => published.push(...batch.outputs.map((record) => record.output.value)),
  })
  return {
    live,
    faults,
    published,
    async close() {
      await live.close()
      await pool.close()
      await root.close()
      assert.deepEqual(root.inspect(), { bytes: 0, pending: 0, used: 0, retiring: 0 })
    },
  }
}

test('R1 • failed finish recovery fences unpublished writes and preserves unrelated owners', async () => {
  const { live, faults, published, close } = await session()
  try {
    assert((await live.dispatch(post('B', 7))).ok)
    const before = live.execution()
    faults.lose = true
    const failed = await live.dispatch(step('B'))
    faults.lose = false
    assert(!failed.ok)
    assert.equal(failed.error.code, 'world.workerRecovery')
    assert.equal(failed.error.context.lastPublished, before.lastPublished)
    assert.equal(live.execution().lastPublished, before.lastPublished)
    for (const id of ['A', 'B']) {
      const result = await live.dispatch(inspect(id))
      assert(!result.ok)
      assert.equal(result.error.code, 'world.workerRecovery')
    }
    assert.deepEqual(published, [])
    assert((await live.dispatch(post('C', 11))).ok)
    assert((await live.dispatch(step('C'))).ok)
    assert((await live.dispatch(inspect('C'))).ok)
    assert.deepEqual(live.execution().owners[2], before.owners[2])
    assert.deepEqual(published, [11])
    await assert.rejects(live.checkpoint(), /world.workerRecovery/)
  } finally {
    await close()
  }
})

test('R1 • a reply cannot omit a stepped world, change its tick or mutate a different owner', async () => {
  const { live, faults, published, close } = await session()
  try {
    assert((await live.dispatch(post('A', 13))).ok)
    const before = live.execution()
    const damage: ((reply: Reply) => void)[] = [
      (reply) => reply.changed.pop(),
      (reply) => {
        reply.changed[0].clock.steps++
      },
      (reply) => {
        reply.changed.push({ ...reply.changed[0], handle: before.owners[1].world })
      },
    ]
    for (const change of damage) {
      faults.change = change
      const result = await live.dispatch(step('A'))
      assert(!result.ok)
      assert.equal(result.error.code, 'world.workerProtocol')
      assert.equal(live.execution().lastPublished, before.lastPublished)
      assert((await live.dispatch(inspect('A'))).ok)
      assert((await live.dispatch(inspect('B'))).ok)
      assert.deepEqual(published, [])
    }
    assert((await live.dispatch(step('A'))).ok)
    assert.deepEqual(published, [13])
  } finally {
    await close()
  }
})

test('R1 • explicit and periodic checkpoints reject inconsistent images before truncating the journal', async () => {
  const { live, faults, published, close } = await session()
  try {
    await live.checkpoint()
    assert((await live.dispatch(post('A', 9))).ok)
    const before = live.execution()
    const damage: ((image: Image) => void)[] = [
      (image) => image.worlds.pop(),
      (image) => image.worlds.push(image.worlds[0]),
      ({ worlds: [row] }) => {
        row.handle = { ...row.handle, generation: 99 }
      },
      ({ worlds: [row] }) => {
        row.saved = { ...row.saved, clock: { ...row.saved.clock, steps: 99 } }
      },
    ]
    for (const change of damage) {
      faults.damage = change
      await assert.rejects(live.checkpoint(), /world.workerProtocol/)
      const result = await live.dispatch(step('A'))
      assert(!result.ok)
      assert.equal(result.error.code, 'world.workerProtocol')
      assert.equal(live.execution().lastPublished, before.lastPublished)
      assert.equal(live.execution().bytes, before.bytes)
      assert.equal(live.execution().owners[0].world, before.owners[0].world)
      assert.deepEqual(published, [])
    }
    delete faults.damage
    assert((await live.dispatch(step('A'))).ok)
    assert.deepEqual(published, [9])
    const restored = await runtime.runAsync(project, { mode: 'serial', resume: await live.checkpoint() })
    try {
      assert.deepEqual(await restored.dispatch(inspect('A')), await live.dispatch(inspect('A')))
    } finally {
      await restored.close()
    }
  } finally {
    await close()
  }
})
