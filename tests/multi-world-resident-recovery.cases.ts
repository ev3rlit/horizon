import type { createCpuPool } from '../packages/engine/src/cpu/internal.js'
import { type Header } from '../packages/engine/src/cpu/wire.js'
import {
  clock,
  component,
  emit,
  entity,
  event,
  increment,
  parallel,
  payload,
  runtime,
  when,
  world,
} from '../packages/engine/src/public.js'
import type { asWorldPool } from '../packages/engine/src/worlds/index.js'
import type { Reply } from '../packages/engine/src/worlds/resident-worker.js'

type Response = {
  header: Header
  size: number
  chunk?: Uint8Array
  value: { ok: boolean; value: { phase: string; value: Reply[] } }
}
export type Intercept = (packet: Response, release: () => void, kill: () => void) => void

export function recoveryCases(
  test: (name: string, run: () => Promise<void>) => void,
  assert: typeof import('node:assert/strict'),
  ports: (size: number) => {
    root: ReturnType<typeof createCpuPool>
    pool: ReturnType<typeof asWorldPool>
    route(hook?: Intercept): void
  },
) {
  const meter = world.define(
    'Meter',
    clock.manual(1),
    entity.define(
      'Gauge',
      component('total', 0),
      when(event.received('add'), increment('total', payload()), emit('added', payload())),
    ),
  )
  const project = runtime.define(
    meter,
    ['A', 'B', 'C'].map((id) => world.instance(id, meter.id)),
  )
  const a = world.ref('A')
  const step = { verb: 'execute', operation: world.step(a) } as const
  const inspect = { verb: 'query', query: world.inspect(a) } as const
  const run = (packet: Response) => !packet.chunk && packet.value.value.phase === 'run'

  test('R1 a damaged periodic image preserves the confirmed journal and a retry publishes once', async () => {
    const { root, pool, route } = ports(2)
    const published: number[] = []
    const live = await runtime.runAsync(project, {
      pool,
      mode: 'parallel',
      limits: { checkpointInterval: 1 },
      onPublished: (batch) => published.push(...batch.outputs.map((item) => item.output.value)),
    })
    const reference = runtime.run(project)
    const compare = async (request: runtime.Request) =>
      assert.deepEqual(await live.dispatch(request), runtime.dispatch(reference, request))
    try {
      // Keep an older good image and a newer journal entry with pending mail.
      const previous = await live.checkpoint()
      previous.data.fill(0)
      await compare({ verb: 'execute', operation: event.post(a, 'add', 7) })
      const before = live.execution()
      let corrupted = false
      route((packet, send) => {
        if (packet.header.phase === 'checkpoint' && packet.header.slot === 0) {
          route()
          assert(packet.chunk && packet.chunk.length === packet.size)
          packet.chunk[0] = 255
          corrupted = true
        }
        send()
      })
      const result = await live.dispatch(step)
      assert(corrupted && !result.ok)
      assert.equal(result.error.code, 'world.workerProtocol')
      assert.equal(live.execution().lastPublished, before.lastPublished)
      assert.equal(live.execution().bytes, before.bytes)
      assert.deepEqual(published, [])
      await compare(inspect)
      const checkpoints: number[] = []
      route((packet, send, kill) => {
        if (packet.header.phase === 'checkpoint') checkpoints.push(packet.header.slot)
        if (run(packet)) {
          route()
          return kill()
        }
        send()
      })
      // This loss must recover from the newly installed periodic checkpoint.
      const lost = await live.dispatch(step)
      assert(!lost.ok)
      assert.equal(lost.error.code, 'world.workerExit')
      assert.deepEqual(checkpoints.sort(), [0, 1])
      assert.equal(live.execution().lastPublished, before.lastPublished)
      await compare(inspect)
      await compare(step)
      await compare({ verb: 'observe' })
      assert.deepEqual(published, [7])
      assert.equal(live.execution().owners[0].world, before.owners[0].world)
    } finally {
      runtime.close(reference)
      await live.close()
      await pool.close()
      await root.close()
    }
    assert.deepEqual(root.inspect(), { used: 0, retiring: 0, pending: 0, bytes: 0 })
  })

  test('R1 reversed replies, cancellation, physical owner loss and lost finish ack publish once', async () => {
    const { root, pool, route } = ports(3)
    const published: number[] = []
    const live = await runtime.runAsync(project, {
      pool,
      mode: 'parallel',
      onPublished: (b) => published.push(...b.outputs.map((p) => p.output.value)),
    })
    const reference = runtime.run(project)
    const send = (request: runtime.Request) => live.dispatch(request)
    const compare = async (request: runtime.Request) =>
      assert.deepEqual(await send(request), runtime.dispatch(reference, request))
    try {
      const entered = live.execution().owners
      const pending = new Map<number, () => void>()
      const order: number[] = []
      route((packet, release) => {
        if (!run(packet)) return release()
        pending.set(packet.header.slot, release)
        if (pending.size === 3) {
          route()
          for (const index of [2, 1, 0]) {
            order.push(index)
            pending.get(index)!()
          }
        }
      })
      await compare({
        verb: 'execute',
        operation: parallel(['A', 'B', 'C'].map((id) => world.step(world.ref(id)))),
      })
      assert.deepEqual(order, [2, 1, 0])
      await live.checkpoint()
      await compare({ verb: 'execute', operation: event.post(a, 'add', 9) })
      const before = live.execution().lastPublished
      for (const point of ['before', 'cancel', 'exit', 'missing', 'duplicate', 'generation'] as const) {
        const controller = new AbortController()
        if (point === 'before') controller.abort()
        else
          route((packet, release, kill) => {
            if (!run(packet)) return release()
            route()
            if (point === 'exit') return kill()
            if (point === 'cancel') {
              controller.abort()
              return release()
            }
            const rows = packet.value.value.value
            if (point === 'missing') rows.pop()
            if (point === 'duplicate') rows.push(rows[0])
            if (point === 'generation') rows[0].generation = 42
            release()
          })
        const result = await live.dispatch(step, { signal: controller.signal })
        assert(!result.ok, point)
        assert.equal(
          result.error.code,
          point === 'before' || point === 'cancel'
            ? 'world.cancelled'
            : point === 'exit'
              ? 'world.workerExit'
              : 'world.workerProtocol',
          point,
        )
        assert.equal(live.execution().lastPublished, before)
        assert.deepEqual(published, [])
        await compare(inspect)
      }
      const late = new AbortController()
      route((packet, release, kill) => {
        if (!packet.chunk && packet.header.slot === 0 && packet.value.value.phase === 'finish') {
          route()
          late.abort()
          return kill()
        }
        release()
      })
      assert.deepEqual(
        await live.dispatch(step, { signal: late.signal }),
        runtime.dispatch(reference, step),
      )
      assert.deepEqual(published, [9])
      const after = live.execution().owners
      assert.equal(entered[0].world, after[0].world)
      assert(after[0].ownerGeneration > entered[0].ownerGeneration)
      assert.deepEqual(after.slice(1), entered.slice(1))
      await compare({ verb: 'execute', operation: world.step(a, 100) })
      await compare({ verb: 'observe' })
      assert.deepEqual(published, [9])
    } finally {
      runtime.close(reference)
      await live.close()
      await pool.close()
      await root.close()
    }
  })

  test('R1 a diverging replacement is fenced and a healthy slot can still answer', async () => {
    const { root, pool, route } = ports(2)
    const live = await runtime.runAsync(project, { pool, mode: 'parallel' })
    try {
      await live.checkpoint()
      await live.dispatch({ verb: 'execute', operation: event.post(a, 'add', 2) })
      let failed = false
      route((packet, release, kill) => {
        if (!run(packet)) return release()
        if (!failed) {
          failed = true
          return kill()
        }
        route()
        packet.value.value.value[0].value = 'replay mismatch'
        release()
      })
      const result = await live.dispatch(step)
      assert(!result.ok)
      assert.equal(result.error.code, 'world.workerRecovery')
      assert.equal((await live.dispatch(inspect)).ok, false)
      assert.equal(
        (await live.dispatch({ verb: 'query', query: world.inspect(world.ref('B')) })).ok,
        true,
      )
      assert.equal(
        (await live.dispatch({ verb: 'execute', operation: world.step(world.ref('B')) })).ok,
        true,
      )
    } finally {
      await live.close()
      await pool.close()
      await root.close()
    }
  })
}
