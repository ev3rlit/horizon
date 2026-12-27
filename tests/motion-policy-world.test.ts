import test from 'node:test'
import assert from 'node:assert/strict'
import { compileWorlds } from 'everlight-engine/worlds'
import {
  game,
  entity,
  component,
  field,
  numberInput,
  when,
  event,
  set,
  payload,
  ref,
  emit,
} from 'everlight-engine/composition'
import { policy, type AsyncProvider, type Provider } from '@everlight/motion-policy'

const plan = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'arena',
      game: game(
        entity(
          'Robot',
          component('sensor', 0),
          component('effort', 0),
          when(event('impact'), set('sensor', payload())),
          when(event('drive'), set('effort', payload()), emit('sent', payload())),
        ),
      ),
    },
  ],
})
const net = policy.recurrent([[1]], [[0.5]], [[1]])
const spec = policy.define({ revision: 'v1', inputs: 1, hidden: 1, limits: [[0, 1]], deadline: 10 })
const effort = ref('Robot', 'effort')
function fixture() {
  const live = plan.create()
  function open(id: string) {
    const w = live.instantiate('arena', id)
    live.start(w)
    live.pause(w)
    return w
  }
  let time = 0
  const jobs = new Set<() => void>()
  const clock = {
    now: () => time,
    schedule: (ms: number, fn: () => void) => {
      assert.equal(ms, 10)
      jobs.add(fn)
      return () => {
        jobs.delete(fn)
      }
    },
  }
  const binding = { entity: 'Robot', inputs: [ref('Robot', 'sensor')], event: 'drive', clock }
  return {
    live,
    open,
    binding,
    jobs,
    advance: (dt: number) => {
      time += dt
    },
    expire: () => {
      time += 10
      for (const job of jobs) job()
    },
  }
}
function waiting() {
  let resolve!: (v: ReturnType<Provider>) => void
  const pending = new Promise<ReturnType<Provider>>((r) => {
    resolve = r
  })
  let signal: AbortSignal | undefined
  const provider: AsyncProvider = (x, h, context) => {
    signal = context.signal
    return pending.then(() => net(x, h))
  }
  return {
    provider,
    finish: () => resolve({ action: [1], hidden: [1] }),
    aborted: () => signal?.aborted,
  }
}
test('U | simultaneous native worlds commit in opposite order and replay without invoking the provider', async () => {
  const { live, open, binding, jobs } = fixture()
  const a = open('west'),
    b = open('east')
  const logA = live.record(a),
    logB = live.record(b)
  const west = waiting(),
    east = waiting()
  const A = policy.connect(live, a, binding, { spec, provider: west.provider })
  const B = policy.connect(live, b, binding, { spec, provider: east.provider })
  live.post(a, 'impact', 1)
  live.step(a)
  live.step(b)
  const first = A.request(),
    second = B.request()
  await Promise.resolve()
  assert.equal(live.stats().inputs, 0)
  assert.equal(A.read().memory, undefined)
  east.finish()
  assert.deepEqual((await second).controls, [0])
  assert.equal(live.inspect(b).pending, 1)
  assert.equal(live.inspect(a).pending, 0)
  west.finish()
  const left = await first
  assert.deepEqual(left.controls, [1])
  assert.equal(left.ticket.scope.generation, a.generation)
  await assert.rejects(A.request(), /policy.stale/)
  live.post(a, 'impact', 0)
  live.step(a)
  live.step(b)
  assert.equal(live.read(a, effort), 1)
  const [r, s] = await Promise.all([A.request(), B.request()])
  assert.deepEqual([r.controls, s.controls], [[0.5], [0]])
  live.step(a)
  live.step(b)
  assert.deepEqual([live.read(a, effort), live.read(b, effort)], [0.5, 0])
  assert.equal(jobs.size, 0)
  A.dispose()
  B.dispose()
  for (const [world, log] of [
    [a, logA],
    [b, logB],
  ] as const) {
    const tape = log.finish(),
      saved = live.snapshot(world)
    const replay = live.replay(tape.initial, JSON.parse(JSON.stringify(tape.replay)))
    assert.deepEqual(replay.requests, tape.requests)
    assert.deepEqual(replay.snapshot.simulation, saved.simulation)
    assert.equal(replay.requests.length, 2)
  }
  live.close()
})
test('U | replacement cancels uncooperative inference, preserves the tick and resets hidden state', async () => {
  const { live, open, binding, jobs } = fixture()
  const w = open('bot'),
    provider = waiting()
  const controller = policy.connect(live, w, binding, { spec, provider: provider.provider })
  const old = controller.request()
  await Promise.resolve()
  await assert.rejects(controller.request(), /policy.pending/)
  assert.throws(
    () => controller.replace({ spec: { ...spec, inputs: 2 }, provider: net }),
    /policy.binding/,
  )
  assert.equal(provider.aborted(), false)
  controller.replace({
    spec: { ...spec, revision: 'rule', hidden: 0 },
    provider: () => ({ hidden: [], action: [0.3] }),
  })
  await assert.rejects(old, /policy.cancelled/)
  assert.equal(provider.aborted(), true)
  assert.equal((await controller.request()).revision, 'rule')
  provider.finish()
  await Promise.resolve()
  assert.equal(live.inspect(w).pending, 1)
  live.step(w)
  assert.equal(live.read(w, effort), 0.3)
  controller.replace({ spec, provider: net })
  assert.equal(controller.read().memory, undefined)
  assert.deepEqual((await controller.request()).next?.hidden, [0])
  assert.equal(jobs.size, 0)
  controller.dispose()
  live.close()
})
test('U | timeout and nonfinite provider route to a bounded rule once without publishing recurrent state', async () => {
  const { live, open, binding, expire, jobs } = fixture()
  const w = open('bot'),
    provider = waiting()
  const fallback = { revision: 'balance', controls: [1.5] }
  const controller = policy.connect(live, w, binding, { spec, provider: provider.provider, fallback })
  const response = controller.request()
  await Promise.resolve()
  expire()
  const result = await response
  assert.equal(result.kind, 'rule')
  assert.equal(result.reason, 'policy.deadline')
  assert.equal(result.revision, 'balance')
  assert.deepEqual(result.controls, [1])
  assert.equal(controller.read().memory, undefined)
  assert.ok(provider.aborted())
  provider.finish()
  live.step(w)
  controller.replace({
    spec: { ...spec, revision: 'bad' },
    provider: () => ({ action: [Infinity], hidden: [1] }),
    fallback,
  })
  assert.equal((await controller.request()).reason, 'policy.dimension')
  assert.equal(live.inspect(w).pending, 1)
  assert.equal(jobs.size, 0)
  controller.dispose()
  live.close()
})
test('U | tick changes, wrong generations, cancellation and elapsed deadlines cannot post to a replacement world', async () => {
  const { live, open, binding, jobs, advance } = fixture()
  const w = open('bot'),
    provider = waiting()
  const controller = policy.connect(live, w, binding, { spec, provider: provider.provider })
  const p = controller.request()
  await Promise.resolve()
  live.step(w)
  provider.finish()
  await assert.rejects(p, /policy.stale/)
  const late = controller.request()
  advance(11)
  await assert.rejects(late, /policy.deadline/)
  const blocked = waiting()
  controller.replace({ spec: { ...spec, revision: 'v2' }, provider: blocked.provider })
  const cancelled = controller.request()
  await Promise.resolve()
  controller.cancel()
  await assert.rejects(cancelled, /policy.cancelled/)
  const stale = controller.request()
  await Promise.resolve()
  live.dispose(w)
  const current = open('bot')
  blocked.finish()
  await assert.rejects(stale, /world.stale/)
  assert.equal(live.inspect(current).pending, 0)
  assert.equal(jobs.size, 0)
  controller.dispose()
  live.close()
})
test('U | a vector command posts atomically and a rejected event leaves the memory unpublished', async () => {
  const { binding, jobs, live: other } = fixture()
  other.close()
  const live = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'dual',
        game: game(
          entity(
            'Robot',
            component('sensor', 1),
            component('left', 0),
            component('right', 0),
            when(
              event('move', field('left', numberInput(0, 1)), field('right', numberInput(0, 1))),
              set('left', payload('left')),
              set('right', payload('right')),
            ),
          ),
        ),
      },
    ],
  }).create()
  const world = live.instantiate('dual', 'twin')
  live.start(world)
  live.pause(world)
  const model = {
    spec: {
      ...spec,
      limits: [
        [0, 1],
        [0, 1],
      ] as const,
    },
    provider: policy.recurrent([[1]], [[0.5]], [[1], [0.25]]),
  }
  const target = { ...binding, event: 'move', fields: ['left', 'right'] }
  const invalid = policy.connect(live, world, { ...target, fields: ['left', 'other'] }, model)
  await assert.rejects(invalid.request())
  assert.deepEqual(invalid.read(), { revision: 'v1', memory: undefined, pending: false, lastTick: -1 })
  assert.equal(live.inspect(world).pending, 0)
  invalid.dispose()
  const controller = policy.connect(live, world, target, model)
  await controller.request()
  assert.equal(live.inspect(world).pending, 1)
  live.step(world)
  assert.equal(live.read(world, ref('Robot', 'left')), 1)
  assert.equal(live.read(world, ref('Robot', 'right')), 0.25)
  assert.equal(jobs.size, 0)
  controller.dispose()
  await assert.rejects(controller.request(), /policy.closed/)
  live.close()
})
