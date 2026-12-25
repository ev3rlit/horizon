import assert from 'node:assert/strict'
import test from 'node:test'
import {
  after,
  at,
  chance,
  component,
  emit,
  entity,
  event,
  every,
  frequency,
  game,
  increment,
  P,
  ref,
  seconds,
  targeted,
  when,
  type Processor,
} from '../packages/engine/src/composition'
import { compileMotion, verticalBody } from '../packages/engine/src/domains'
import { cadence } from '../packages/engine/src/signals'
import { accelerationRange, distance, meters, quantity } from '../packages/engine/src/units'
import { EngineFault } from '../packages/engine/src/result'
import { set } from '../packages/engine/src/context'
import { compileWorlds, type WorldOutput } from '../packages/engine/src/worlds'

const falling = compileMotion(
  verticalBody('Crate', cadence('physics', frequency(60)), {
    height: distance(meters(100)),
    velocity: quantity('m/s', 3),
    gravity: quantity('m/s2', 4),
    accepts: accelerationRange(0, 10),
  }),
)
const battle = game(
  falling.entity,
  entity(
    'Knight',
    component('hp', 100),
    when(at(seconds(0)), emit('started')),
    when(every(seconds(0.1)), chance(P(0.5), increment('hp', -1), emit('hit'))),
    when(targeted(event('equip')), increment('hp', 10), emit('equipped')),
    when(event('windup'), after(seconds(0.5), emit('impact'))),
  ),
)
const door = game(
  entity(
    'Door',
    component('opened', 0),
    when(at(seconds(0)), emit('placed')),
    when(event('open'), increment('opened', 1), emit('opened')),
    when(at(seconds(1)), emit('close')),
  ),
)
const model = {
  version: 1,
  contexts: { version: 1, inputs: [{ id: 'language', type: 'string', default: 'ko' }] },
  definitions: [{ id: 'battle', game: battle, capacity: 2, clock: { hz: 60, scale: 0.75 } }],
  scenes: [{ id: 'gate', game: door }],
}
const project = compileWorlds(model)
const describe = ({ scene, output }: WorldOutput) => ({ scene: scene?.id, output })

test('Snapshot Test: JSON in a fresh runtime preserves physics, RNG streams, waits, entity and scene messages', () => {
  const live = project.create(),
    copy = compileWorlds(JSON.parse(JSON.stringify(model))).create()
  const a = live.instantiate('battle', 'A', 317)
  live.start(a)
  live.post(a, 'windup')
  live.advance(1 / 3)
  const gate = live.place(a, 'gate', 'east')
  live.advance(1 / 120)
  live.pause(a)
  live.applyContext([set('language', 'ja')], a)
  live.post(a, 'equip', 1, live.entity(a, 'Knight'))
  live.postScene(gate, 'open')
  const saved = live.snapshot(a)
  assert.ok(saved.simulation.streams.length)
  assert.ok(saved.clock.fraction)
  assert.ok(saved.clock.submicro)
  const b = copy.restore(JSON.parse(JSON.stringify(saved)), 'B')
  assert.deepEqual(copy.snapshot(b), saved)
  assert.equal(copy.inspectContext('language', b).value, 'ja')
  assert.equal(copy.profile(b).outputs, 0)
  const source: WorldOutput[] = [],
    restored: WorldOutput[] = []
  live.subscribe(a, (msg) => source.push(msg))
  copy.subscribe(b, (msg) => restored.push(msg))
  live.resume(a)
  copy.resume(b)
  for (const dt of [1 / 120, 0.3, 1 / 3, 0.85, 1]) {
    live.advance(dt)
    copy.advance(dt)
    assert.deepEqual(copy.snapshot(b), live.snapshot(a))
    assert.deepEqual(restored.map(describe), source.map(describe))
  }
  const names = restored.map((o) => o.output.name)
  assert.deepEqual(names.slice(0, 2), ['equipped', 'opened'])
  assert.ok(names.includes('impact') && names.includes('hit') && names.includes('close'))
  assert.ok(!names.includes('started') && !names.includes('placed'))
  // The motion law samples rational beats. The host reports their nearest microsecond.
  const t = copy.inspect(b).steps / 60
  assert.equal(copy.snapshot(b).simulation.tick, Math.round(t * 1e6))
  assert.ok(Math.abs(copy.read(b, ref('Crate', 'velocity')) - (3 - 4 * t)) < 1e-8)
  assert.ok(Math.abs(copy.read(b, ref('Crate', 'height')) - (100 + 3 * t - 2 * t * t)) < 1e-8)
  live.close()
  copy.close()
})

test('restore validates all data before replacing an instance, its scopes, bindings and views', async () => {
  const live = project.create()
  const a = live.instantiate('battle', 'A', 87)
  live.start(a)
  const scene = live.place(a, 'gate', 'west')
  live.advance(0.75)
  live.post(a, 'equip', 1, live.entity(a, 'Knight'))
  live.postScene(scene, 'open')
  const saved = live.snapshot(a)
  let draws = 0,
    disposed = 0
  const view = await live.openView(
    a,
    { id: 'map', camera: 'top', target: 'display', assets: [] },
    () => ({
      draw() {
        draws++
      },
      dispose() {
        disposed++
      },
    }),
  )
  const before = live.stats()
  for (const bad of [
    { ...saved, version: 2 },
    { ...saved, profile: 'unknown' },
    { ...saved, clock: { ...saved.clock, steps: saved.clock.steps + 1 } },
    { ...saved, policy: { ...saved.policy, clock: { ...saved.policy.clock, hz: 30 } } },
    { ...saved, simulation: { ...saved.simulation, base: [] } },
    { ...saved, scenes: [...saved.scenes, ...saved.scenes] },
    { ...saved, scenes: [{ ...saved.scenes[0], origin: 1 }] },
    {
      ...saved,
      scenes: [{ ...saved.scenes[0], simulation: { ...saved.scenes[0].simulation, seed: 1 } }],
    },
    { ...saved, inbox: [...saved.inbox, ...saved.inbox] },
    { ...saved, inbox: [{ ...saved.inbox[0], target: { id: 'Knight', generation: 502 } }] },
    { ...saved, inbox: [{ event: 'open', value: 1, scene: 'missing' }] },
    { ...saved, context: { missing: 'bad' } },
  ]) {
    assert.throws(() => live.restore(bad, 'A', a))
    assert.equal(live.list()[0], a)
    assert.deepEqual(live.snapshot(a), saved)
    assert.deepEqual(live.stats(), before)
    assert.equal(disposed, 0)
  }
  live.render(view)
  assert.equal(draws, 1)
  const next = live.restore(saved, 'A', a)
  assert.equal(disposed, 1)
  assert.throws(() => live.restore(saved, 'A', a), /world.stale/)
  assert.throws(() => live.postScene(scene, 'open'), /world.stale/)
  assert.deepEqual(live.snapshot(next), saved)
  live.close()
})

test('ready time zero is delivered once, stopped saves stay stopped and variable clocks keep their origin', () => {
  const live = compileWorlds({
    ...model,
    definitions: [{ id: 'battle', game: battle, clock: { mode: 'variable' } }],
  }).create()
  const a = live.instantiate('battle', 'A', 0)
  const b = live.restore(live.snapshot(a), 'B')
  const names: string[] = []
  live.subscribe(b, (msg) => names.push(msg.output.name))
  live.start(b)
  live.advance(0.321)
  const c = live.restore(live.snapshot(b), 'C')
  live.advance(0.25)
  assert.deepEqual(live.snapshot(c), live.snapshot(b))
  assert.equal(names.filter((n) => n === 'started').length, 1)
  live.stop(b)
  assert.equal(live.inspect(live.restore(live.snapshot(b), 'D')).status, 'stopped')
  live.close()
})
test('unknown external processor state reports the missing deterministic contract by system', () => {
  const external: Processor = {
    id: 'Socket',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: ['send'] },
      open: () => ({
        api: {},
        save() {
          throw Error('must not serialize a socket')
        },
        dispose() {},
      }),
    }),
  }
  const source = { ...battle, processors: [{ id: 'Socket', version: 1, parameters: {} }] }
  const live = compileWorlds(
    { version: 1, definitions: [{ id: 'live', game: source }] },
    { processors: [external] },
  ).create()
  const h = live.instantiate('live', 'A')
  live.start(h)
  assert.throws(
    () => live.snapshot(h),
    (error: unknown) =>
      error instanceof EngineFault &&
      error.data?.code === 'world.unsupported' &&
      error.data.context.system === 'Socket',
  )
  assert.equal(live.inspect(h).status, 'running')
  live.close()
})

test('only a settled boundary may be saved and a malformed transport identifies its exact field', () => {
  const live = project.create()
  const h = live.instantiate('battle', 'A')
  let rejected = false
  live.subscribe(h, () => {
    try {
      live.snapshot(h)
    } catch (error) {
      rejected = error instanceof EngineFault && error.data.code === 'world.busy'
    }
  })
  live.start(h)
  assert.ok(rejected)
  const data = live.snapshot(h)
  for (const field of ['version', 'profile']) {
    assert.throws(
      () => live.restore({ ...data, [field]: 0 }, 'A', h),
      (error: unknown) => {
        assert.ok(error instanceof EngineFault)
        assert.equal(error.data.context.id, 'A')
        assert.equal(error.data.context.committed, false)
        assert.deepEqual(error.data.path, [field])
        return true
      },
    )
  }
  assert.deepEqual(live.snapshot(h), data)
  live.close()
})

test('a saved lifecycle cannot skip or repeat time zero in the world or any placement', () => {
  const runtime = project.create()
  try {
    const h = runtime.instantiate('battle', 'A', 91)
    runtime.place(h, 'gate', 'north')
    const ready = runtime.snapshot(h)
    runtime.start(h)
    const running = runtime.snapshot(h)
    for (const [bad, path] of [
      [{ ...ready, simulation: running.simulation }, ['simulation', 'timers']],
      [{ ...running, simulation: ready.simulation }, ['simulation', 'timers']],
      [{ ...ready, scenes: running.scenes }, ['scenes', 0, 'simulation', 'timers']],
      [{ ...running, scenes: ready.scenes }, ['scenes', 0, 'simulation', 'timers']],
    ] as const) {
      assert.throws(
        () => runtime.restore(bad, 'A', h),
        (error: unknown) => {
          assert.ok(error instanceof EngineFault)
          assert.deepEqual(error.data.path, path)
          assert.equal(error.data.context.committed, false)
          return true
        },
      )
      assert.deepEqual(runtime.snapshot(h), running)
    }
    const events: string[] = []
    const b = runtime.restore(ready, 'B')
    runtime.subscribe(b, ({ output }) => events.push(output.name))
    runtime.start(b)
    runtime.advance(0.01)
    assert.deepEqual(events, ['started', 'placed'])
    assert.deepEqual(runtime.snapshot(b), runtime.snapshot(h))
  } finally {
    runtime.close()
  }
})

test('restoring a manual clock rejects automatic debt, fractional carry and impossible step times', () => {
  const runtime = compileWorlds({
    version: 1,
    definitions: [
      { id: 'battle', game: battle, clock: { mode: 'variable', source: 'manual', scale: 0.75 } },
    ],
  }).create()
  try {
    const h = runtime.instantiate('battle', 'A')
    runtime.start(h)
    runtime.step(h, 4)
    const saved = runtime.snapshot(h)
    for (const [field, value] of Object.entries({
      elapsed: saved.clock.elapsed + 1,
      steps: 3,
      submicro: 0.25,
      fraction: 1,
      deferred: 1,
      discarded: 1,
    })) {
      const bad = { ...saved, clock: { ...saved.clock, [field]: value } }
      assert.throws(
        () => runtime.restore(bad, 'A', h),
        (error: unknown) => {
          assert.ok(error instanceof EngineFault)
          assert.deepEqual(error.data.path, ['clock', field])
          return true
        },
      )
      assert.deepEqual(runtime.snapshot(h), saved)
    }
    const b = runtime.restore(saved, 'B')
    runtime.step(h, 56)
    runtime.step(b, 56)
    assert.deepEqual(runtime.snapshot(h), runtime.snapshot(b))
    assert.equal(runtime.inspect(b).time, 1)
  } finally {
    runtime.close()
  }
})

test('the half-microsecond boundary survives JSON without crediting the same instant twice', () => {
  const runtime = project.create()
  try {
    const a = runtime.instantiate('battle', 'A')
    runtime.start(a)
    runtime.advance(0.0000005)
    const saved = runtime.snapshot(a)
    assert.equal(saved.clock.submicro, -0.5)
    const b = runtime.restore(JSON.parse(JSON.stringify(saved)), 'B')
    const bad = { ...saved, clock: { ...saved.clock, submicro: 0.5 } }
    assert.throws(
      () => runtime.restore(bad, 'A', a),
      (error: unknown) => {
        assert.ok(error instanceof EngineFault)
        assert.deepEqual(error.data.path, ['clock', 'submicro'])
        return true
      },
    )
    runtime.advance(0.0000005)
    assert.deepEqual(runtime.snapshot(a), runtime.snapshot(b))
    assert.equal(runtime.inspect(a).fraction, 750000)
    assert.equal(runtime.inspect(a).submicro, 0)
  } finally {
    runtime.close()
  }
})
