import assert from 'node:assert/strict'
import test from 'node:test'
import {
  at,
  component,
  emit,
  entity,
  event,
  fail,
  game,
  increment,
  payload,
  ref,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds } from '../packages/engine/src/worlds'
import {
  bindWorldInputs,
  captureWorld,
  type WorldInputHooks,
} from '../packages/engine/src/worlds/capture'

const charge = ref('Beacon', 'charge')
const beacon = game(
  entity(
    'Beacon',
    component('charge', 0),
    when(event('charge'), increment('charge', payload()), emit('charged', payload())),
    when(at(seconds(0.01)), emit('pulse')),
  ),
)

function setup(failAt = 1) {
  const live = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'Station',
        game: beacon,
        clock: { source: 'manual', hz: 10 },
        capacity: 4,
        scenes: [{ id: 'panel', scene: 'Panel' }],
      },
    ],
    scenes: [
      {
        id: 'Panel',
        game: game(
          entity(
            'Light',
            component('level', 0),
            when(event('flash'), emit('flash')),
            when(at(seconds(failAt)), fail('panel.fault')),
          ),
        ),
      },
    ],
  }).create()
  const world = live.instantiate('Station', 'station', 71)
  live.start(world)
  const capture = captureWorld(live, world, [charge], () => {})
  const log: unknown[] = []
  const ports: Parameters<WorldInputHooks<number>['consume']>[1][] = []
  const hooks: WorldInputHooks<number> = {
    consume(amount, port, inputUs) {
      ports.push(port)
      log.push(['input', inputUs, port.read(charge)])
      assert.ok(port.trySend('charge', amount, 'Beacon').ok)
    },
    commit: (point) => log.push(['commit', point.steps, point.positionUs]),
    fail: () => log.push('failed'),
  }
  const inputs = bindWorldInputs(live, world, hooks)
  live.subscribe(world, ({ output }) => log.push([output.name, output.value]))
  return { live, world, capture, log, ports, hooks, inputs }
}

test('Hosted commands share the FIFO and capacity of ordinary posts and scene posts', () => {
  const { live, world, capture, log, ports, inputs } = setup()
  try {
    live.post(world, 'charge', 1)
    assert.deepEqual(inputs.enqueue(2), { step: 1, order: 2 })
    live.postScene(live.scenes(world)[0], 'flash')
    assert.deepEqual(inputs.enqueue(4), { step: 1, order: 4 })
    assert.throws(() => inputs.enqueue(8), /world.capacity/)
    assert.throws(() => live.post(world, 'charge'), /world.capacity/)
    assert.equal(live.inspect(world).pending, 4)
    assert.equal(live.profile(world).accepted, 4)
    assert.deepEqual(capture.read().values, [0])
    assert.deepEqual(log, [])
    live.step(world)
    assert.deepEqual(log, [
      ['input', 0, 1],
      ['input', 0, 3],
      ['commit', 1, 100000],
      ['charged', 1],
      ['charged', 2],
      ['flash', 1],
      ['charged', 4],
      ['pulse', 1],
    ])
    assert.equal(live.inspect(world).pending, 0)
    assert.deepEqual(capture.read().values, [7])
    assert.throws(() => ports[0].read(charge), /world.stale/)
    assert.throws(() => ports[1].trySend('charge', 1), /world.stale/)
    assert.deepEqual(inputs.enqueue(8), { step: 2, order: 1 })
    live.step(world)
    assert.deepEqual(log.slice(-3), [
      ['input', 100000, 7],
      ['commit', 2, 200000],
      ['charged', 8],
    ])
  } finally {
    live.close()
  }
})

test('A failed placement withholds even earlier regular, approved and scheduled outputs', () => {
  const { live, world, log, inputs, capture } = setup(0.02)
  try {
    live.post(world, 'charge', 1)
    inputs.enqueue(2)
    live.postScene(live.scenes(world)[0], 'flash')
    assert.throws(() => live.step(world), /panel.fault/)
    assert.equal(live.inspect(world).status, 'failed')
    assert.deepEqual(log, [['input', 0, 1], 'failed'])
    assert.equal(live.read(world, charge), 3)
    assert.deepEqual(capture.read(), { steps: 0, positionUs: 0, halted: true, values: [0] })
    assert.throws(() => inputs.enqueue(3), /world.transition/)
  } finally {
    live.close()
  }
})

test('Each step commits independently and delivery holds the idle gate even for retained ports', () => {
  const { live, world, log, inputs, capture } = setup(0.12)
  try {
    live.subscribe(world, () => inputs.check())
    const observed: number[] = []
    live.subscribe(world, () => observed.push(live.inspect(world).steps))
    inputs.enqueue(2)
    assert.throws(() => live.step(world, 2), /panel.fault/)
    assert.deepEqual(log, [
      ['input', 0, 0],
      ['commit', 1, 100000],
      ['charged', 2],
      ['pulse', 1],
      'failed',
    ])
    assert.deepEqual(observed, [1, 1])
    assert.deepEqual(
      live.diagnostics().map((problem) => problem.cause?.code),
      ['world.busy', 'world.busy'],
    )
    assert.deepEqual(capture.read(), { steps: 1, positionUs: 100000, halted: true, values: [2] })
  } finally {
    live.close()
  }
})

test('Opaque commands cannot enter a v1 snapshot or disappear from a recording', () => {
  const { live, world, inputs } = setup()
  try {
    const recording = live.record(world)
    assert.throws(() => inputs.enqueue(2), /world.unsupported/)
    assert.deepEqual(recording.finish().replay.inputs, [])
    inputs.enqueue(2)
    assert.throws(() => live.snapshot(world), /world.unsupported/)
    assert.throws(() => live.record(world), /world.unsupported/)
    live.step(world)
    const saved = live.snapshot(world)
    assert.deepEqual(saved.inbox, [])
    assert.equal(live.read(live.fork(saved, 'shadow'), charge), 2)
  } finally {
    live.close()
  }
})

test('Releasing a capture removes just its pending commands and revokes each stale channel', () => {
  const { live, world, inputs, capture, hooks, log } = setup()
  try {
    assert.throws(() => bindWorldInputs(live, world, hooks), /world.owner/)
    assert.throws(() => live.place(world, 'Panel', 'extra'), /world.unsupported/)
    assert.throws(() => live.unload(live.scenes(world)[0]), /world.unsupported/)
    assert.throws(() => live.connect('route', world, world), /world.unsupported/)
    inputs.enqueue(2)
    live.post(world, 'charge', 4)
    inputs.enqueue(8)
    capture.close()
    assert.throws(() => inputs.check(), /world.stale/)
    assert.equal(live.inspect(world).pending, 1)
    captureWorld(live, world, [charge], () => {})
    const next = bindWorldInputs(live, world, hooks)
    assert.throws(() => inputs.enqueue(16), /world.stale/)
    live.step(world)
    assert.equal(live.read(world, charge), 4)
    assert.deepEqual(log, [
      ['commit', 1, 100000],
      ['charged', 4],
      ['pulse', 1],
    ])
    next.enqueue(32)
    const replacement = live.reset(world)
    assert.throws(() => next.enqueue(64), /world.stale/)
    assert.equal(live.inspect(replacement).pending, 0)
  } finally {
    live.close()
  }
})
