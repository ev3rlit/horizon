import assert from 'node:assert/strict'
import test from 'node:test'
import { clock, event, runtime, sequence, world } from '../packages/engine/src/public.ts'
import {
  roomWorkers,
  publishWorldControl,
  type WorldControl,
  type WorkerRoom,
  type WorldPublication,
} from '../packages/engine/src/hosting/workers.ts'
import type { Result } from '../packages/engine/src/result.ts'
import type { WorldHandle } from '../packages/engine/src/worlds/index.ts'

const program = new URL('./world-hosting/worker-world-control.ts', import.meta.url)
const assignment = { type: 'counter', roomId: 'Plant', mode: 'create', recovery: 'volatile' } as const
const target = world.ref(assignment.roomId)
function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function failed(result: Result<unknown>, code: string) {
  assert.ok(!result.ok)
  assert.equal(result.error.code, code)
}
const dispatch = (request: runtime.Request): WorldControl => ({ kind: 'dispatch', request })
const execute = (operation: runtime.Operation) => dispatch({ verb: 'execute', operation })
const inspect = dispatch({ verb: 'query', query: world.inspect(target) })
const drive = (h: WorldHandle): WorldControl => ({
  kind: 'drive',
  input: { targets: [h], inputs: { [h.id]: 3 }, projection: { name: 'probe', targets: [h] } },
})

test('R3 · an existing room worker owns the serial world, applies registered controls and rolls back excess pressure', async () => {
  const pool = roomWorkers({ program, size: 1, limits: { maxSteps: 1, pending: 1, outputs: 1 } })
  const published: WorldPublication[] = []
  try {
    const room = take(await pool.open(assignment))
    const submit = (command: WorldControl) =>
      publishWorldControl(pool, room, command, (row) => published.push(row))
    failed(await room.join('player', 'X'), 'hosting.authority')
    failed(
      await room.control({ kind: 'dispatch', request: { verb: 'observe' }, pool: 'other' }),
      'hosting.invalid',
    )
    const start = take(await submit(inspect))
    const h = start.worlds[0]
    failed(await submit(drive({ ...h, generation: h.generation + 1 })), 'world.stale')
    failed(await submit(execute(sequence(world.step(target), world.step(target)))), 'hosting.capacity')
    const first = take(await submit(drive(h)))
    const result = take(first.result) as {
      shown: { count: number; threadId: number; state: number }[]
      records: number[]
    }
    assert.equal(result.shown[0].count, 3)
    assert.equal(result.shown[0].state, 1)
    assert.ok(result.shown[0].threadId > 0)
    assert.deepEqual(result.records, [1])
    assert.deepEqual(
      first.outputs.map((m) => m.output.value),
      [3],
    )
    assert.equal(pool.inspect().workers, 1)
    assert.equal(published.length, 2)
    const queued = take(await submit(execute(event.post(target, 'count', 7))))
    failed(await submit(execute(event.post(target, 'count', 11))), 'hosting.capacity')
    const read = take(await submit(inspect))
    assert.equal(read.commit, queued.commit)
    assert.equal((take(read.result) as { pending: number }).pending, 1)
    const tick = take(await submit(execute(world.step(target))))
    assert.deepEqual(
      tick.outputs.map((m) => m.output.value),
      [7],
    )
    failed(
      await submit(execute(sequence(event.post(target, 'burst'), world.step(target)))),
      'hosting.capacity',
    )
    const checked = take(await submit(inspect))
    assert.equal(checked.commit, tick.commit)
    const after = take(checked.result) as {
      pending: number
      steps: number
      values: Record<string, number>
    }
    assert.equal(after.pending, 0)
    assert.equal(after.steps, 2)
    assert.equal(after.values['Meter.n'], 10)
    assert.deepEqual(
      published.flatMap((r) => r.outputs.map((x) => x.output.name)),
      ['receipt', 'receipt'],
    )
    take(await room.close())
  } finally {
    await pool.close()
  }
  assert.equal(pool.inspect().workers, 0)
  assert.equal(pool.inspect().outstanding, 0)
})

test('R3 · replacing the address after receipt fences a real successful reply at publication', async () => {
  const pool = roomWorkers({ program, size: 1 })
  let delivered = 0
  try {
    const old = take(await pool.open(assignment))
    let replacement: WorkerRoom | undefined
    const delayed: WorkerRoom = {
      ...old,
      async control(input) {
        const reply = await old.control(input)
        assert.ok(reply.ok)
        take(await old.close())
        replacement = take(await pool.open(assignment))
        return reply
      },
    }
    const response = await publishWorldControl(pool, delayed, inspect, () => {
      delivered++
    })
    failed(response, 'hosting.stale')
    assert.equal(delivered, 0)
    assert.ok(replacement)
    assert.ok(!pool.current(old.address))
    assert.ok(pool.current(replacement.address))
    assert.notEqual(old.address.generation, replacement.address.generation)
    failed(
      await publishWorldControl(pool, old, inspect, () => {
        delivered++
      }),
      'hosting.stale',
    )
    const first = take(
      await publishWorldControl(pool, replacement, inspect, () => {
        delivered++
      }),
    )
    assert.equal(delivered, 1)
    const failure = await publishWorldControl(pool, replacement, drive(first.worlds[0]), () => {
      delivered++
      throw Error('delivery interrupted')
    })
    failed(failure, 'hosting.delivery')
    assert.equal(delivered, 2)
    const end = take(await publishWorldControl(pool, replacement, inspect, () => {}))
    assert.equal((take(end.result) as { steps: number }).steps, 1)
    take(await replacement.close())
  } finally {
    await pool.close()
  }
})

test('R3 · an automatic advance above the server budget discards the tentative first tick', async () => {
  const pool = roomWorkers({ program, size: 1, limits: { maxSteps: 1 } })
  try {
    const room = take(await pool.open(assignment))
    const submit = (command: WorldControl) => publishWorldControl(pool, room, command, () => {})
    const configured = take(
      await submit(dispatch({ verb: 'apply', change: world.configure(target, clock.fixed(1)) })),
    )
    failed(await submit(execute(runtime.advance(2))), 'hosting.capacity')
    const read = take(await submit(inspect))
    assert.equal(read.commit, configured.commit)
    assert.equal((take(read.result) as { steps: number }).steps, 0)
    take(await submit(execute(runtime.advance(1))))
    assert.equal((take(take(await submit(inspect)).result) as { steps: number }).steps, 1)
    take(await room.close())
  } finally {
    await pool.close()
  }
})
