import test from 'node:test'
import assert from 'node:assert/strict'
import {
  component,
  derive,
  entity,
  game,
  event,
  increment,
  matching,
  multiply,
  payload,
  ref,
  system,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds } from '../packages/engine/src/worlds'
import { nodeWorldPool } from '../packages/engine/src/worlds/node.ts'
import { clock, runtime, world, event as command } from '../packages/engine/src/public.ts'

test('B1/B3 · posting queues input, a live journal temporarily disables batching for the whole world', () => {
  const source = game(
    Array.from({ length: 32 }, (_, i) =>
      entity('Tank' + i, component('mass', i), derive('twice', multiply(2, ref('mass')))),
    ),
    system('Transfer', matching('mass'), when(event('load'), increment('mass', payload()))),
  )
  const project = {
    version: 1,
    definitions: [{ id: 'Plant', game: source, clock: { source: 'manual', hz: 60 } }],
  }
  const plan = compileWorlds(project, { optimizations: { batchBroadcast: true } })
  const live = plan.create()
  try {
    const h = live.instantiate('Plant', 'A')
    live.start(h)
    live.post(h, 'load', 3)
    assert.equal(live.read(h, ref('Tank1', 'twice')), 2)
    assert.equal(live.profile(h).broadcasts.batch, 0)
    live.step(h)
    assert.equal(live.profile(h).broadcasts.batch, 1)
    assert.equal(live.read(h, ref('Tank1', 'twice')), 8)
    const first = live.record(h)
    live.post(h, 'load', 2)
    live.step(h)
    assert.equal(live.profile(h).broadcasts.excluded?.reason, 'observer')
    const recorded = first.finish()
    assert.equal(recorded.replay.inputs.length, 1)
    const second = live.record(h)
    first.cancel()
    live.post(h, 'load', 1)
    live.step(h)
    assert.equal(live.profile(h).broadcasts.scalar, 2)
    second.cancel()
    live.post(h, 'load', 1)
    live.step(h)
    assert.equal(live.profile(h).broadcasts.batch, 2)
    assert.equal(live.read(h, ref('Tank1', 'twice')), 16)
  } finally {
    live.close()
  }
})

test('B4 · the same declaration hash relinks with independent scalar and batched worker options', async () => {
  const declaration = runtime.define(
    world.define(
      'Plant',
      clock.manual(1),
      Array.from({ length: 32 }, (_, i) =>
        entity('Tank' + i, component('mass', i), derive('twice', multiply(2, ref('mass')))),
      ),
      system('Transfer', matching('mass'), when(event('load'), increment('mass', payload()))),
    ),
    world.instance('A', 'Plant'),
  )
  const scalar = runtime.compile(declaration)
  const batch = runtime.compile(declaration, { optimizations: { batchBroadcast: true } })
  assert.equal(scalar.hash, batch.hash)
  assert.deepEqual(scalar.ir, batch.ir)
  const target = world.ref('A')
  const pool = nodeWorldPool(1)
  try {
    for (const plan of [scalar, batch]) {
      const session = await runtime.runAsync(plan, { mode: 'parallel', pool })
      try {
        const send = async (request: runtime.Request) => {
          const result = await session.dispatch(request)
          if (!result.ok) assert.fail(JSON.stringify(result.error))
          return result.value
        }
        await send({ verb: 'execute', operation: command.post(target, 'load', 3) })
        await send({ verb: 'execute', operation: world.step(target) })
        const profile = (await send({ verb: 'query', query: world.profile(target) })) as {
          broadcasts: { last: string }
        }
        assert.equal(profile.broadcasts.last, plan === scalar ? 'scalar' : 'batch')
        const read = (await send({ verb: 'query', query: world.inspect(target) })) as {
          values: Record<string, number>
        }
        assert.equal(read.values['Tank31.twice'], 68)
      } finally {
        await session.close()
      }
    }
  } finally {
    await pool.close()
  }
})
