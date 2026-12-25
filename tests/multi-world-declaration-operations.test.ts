import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { readFileSync } from 'node:fs'
import {
  runtime,
  component,
  entity,
  world,
  clock,
  event,
  scene,
  snapshot,
  random,
  query,
  sequence,
  parallel,
  when,
  increment,
  seconds,
  at,
  every,
  chance,
  P,
  emit,
} from '../packages/engine/src/public'
import { compileWorlds } from '../packages/engine/src/worlds'
import { a, b, player, room, project } from './multi-world-declaration-fixture'

test('place scenes, link by instance before time zero, and keep one queue per generation', () => {
  const game = runtime.define(
    event.route('damage', event.from(a, 'hit'), event.to(b, 'damage')),
    world.instance('B', 'receiver', world.paused()),
    world.instance('A', 'sender'),
    world.define('receiver', player, scene.place('village', 'town')),
    world.define('sender', entity.define('wolf', when(at(seconds(0)), emit('hit')))),
    scene.define('village', entity.define('merchant', component.health(100))),
  )
  const plan = runtime.compile(game)
  assert.equal(plan.dependencies.length, 5)
  const session = runtime.run(plan)
  const live = runtime.host(session)
  try {
    const initial = runtime.query(session, world.inspect(b))
    assert.equal(initial.scenes[0].values['merchant.health'], 100)
    assert.equal(initial.pending, 1)
    runtime.execute(session, world.step(b))
    assert.equal(runtime.query(session, world.inspect(b)).values['player.health'], 90)
    assert.equal(runtime.query(session, world.inspect(b)).pending, 0)
    assert.equal(runtime.query(session, query.stats()).connections, 1)
    assert.throws(() => runtime.query(session, world.inspect(world.ref('B', 99))), /stale/)
  } finally {
    runtime.close(session)
    runtime.close(session)
  }
  assert.ok(Object.values(live.stats()).every((n) => n === 0))
  assert.throws(() => runtime.observe(session), /closed/)
})

test('operation preflight checks the entire program and detects parallel conflicts before any write', () => {
  const s = runtime.run(project)
  try {
    const before = runtime.observe(s)
    for (const operation of [
      sequence(world.pause(a), world.step(world.ref('none'), 10)),
      sequence(world.pause(a), world.step(a, 0)),
      sequence(world.pause(a), event.post(a, 'absent')),
      sequence(world.pause(a), parallel(world.step(a, 10), world.step(a, 1))),
      sequence(
        snapshot.capture(a, 'turn'),
        parallel(
          runtime.advance(1),
          snapshot.restore(snapshot.ref('turn'), world.instance('C', 'room')),
        ),
      ),
      sequence(
        world.pause(a),
        parallel(
          snapshot.capture(a, 'turn'),
          snapshot.restore(snapshot.ref('turn'), world.instance('C', 'room')),
        ),
      ),
      sequence(world.pause(a), snapshot.restore(snapshot.ref('absent'), world.instance('C', 'room'))),
    ]) {
      assert.throws(() => runtime.execute(s, operation))
      assert.deepEqual(runtime.observe(s), before)
    }
  } finally {
    runtime.close(s)
  }
})

test('branch seeds restart future streams only, while an unseeded copy is identical', () => {
  const coin = world.define(
    'coin',
    entity.define(
      'coin',
      component.value(0),
      when(every(seconds(1)), chance(P(0.5), increment('value', 1))),
    ),
  )
  const s = runtime.run(
    runtime.define(coin, world.instance('A', 'coin', clock.manual(1), random.seed(55))),
  )
  try {
    runtime.execute(
      s,
      sequence(
        world.step(a, 20),
        snapshot.capture(a, 'base'),
        parallel(
          snapshot.restore(snapshot.ref('base'), world.instance('B', 'coin')),
          snapshot.restore(snapshot.ref('base'), world.instance('C', 'coin', random.seed(0))),
        ),
      ),
    )
    const original = runtime.execute(s, snapshot.capture(a))
    assert.ok(original.simulation.streams.length)
    assert.deepEqual(runtime.execute(s, snapshot.capture(b)), original)
    const reseeded = runtime.execute(s, snapshot.capture(world.ref('C')))
    assert.deepEqual(reseeded.simulation.base, original.simulation.base)
    assert.deepEqual(reseeded.simulation.streams, [])
    assert.equal(reseeded.simulation.seed, 0)
    runtime.execute(s, snapshot.forget(snapshot.ref('base')))
    assert.throws(() => runtime.query(s, snapshot.read(snapshot.ref('base'))))
  } finally {
    runtime.close(s)
  }
})

test('portable operations restore a changed clock in a new owner and reject damaged saves before a prefix', () => {
  const left = runtime.run(project),
    right = runtime.run(runtime.define(room))
  try {
    runtime.execute(left, runtime.advance(1))
    runtime.apply(left, world.configure(a, clock.fixed(24), world.paused()))
    runtime.execute(left, sequence(world.step(a, 6), event.post(a, 'damage')))
    const saved = JSON.parse(JSON.stringify(runtime.execute(left, snapshot.capture(a))))
    assert.deepEqual(saved.clock.epoch, { step: 60, tick: 1000000 })
    const damaged = structuredClone(saved)
    damaged.simulation.game.entities[0].components[0].id = 'unknown'
    assert.throws(() =>
      runtime.execute(
        left,
        sequence(world.resume(b), snapshot.restore(damaged, world.instance('duplicate', 'room'))),
      ),
    )
    assert.equal(runtime.query(left, world.inspect(b)).status, 'paused')
    runtime.execute(right, snapshot.restore(saved, world.instance('B', 'room')))
    assert.equal(runtime.query(right, world.inspect(b)).clock.hz, 24)
    assert.deepEqual(runtime.execute(right, snapshot.capture(b)), saved)
    const result = runtime.host(right).replay(saved, { steps: 18, inputs: [] })
    runtime.execute(right, world.step(b, 18))
    assert.equal(runtime.query(right, world.inspect(b)).time, 2)
    assert.equal(runtime.query(right, world.inspect(b)).values['player.health'], 90)
    assert.deepEqual(result.snapshot.simulation, runtime.execute(right, snapshot.capture(b)).simulation)
    saved.clock.epoch.step = 4
    assert.equal(runtime.query(right, world.inspect(b)).epoch?.step, 60)
    assert.deepEqual(
      runtime.observe(right).worlds.map((w) => w.handle.id),
      ['B'],
    )
  } finally {
    runtime.close(left)
    runtime.close(right)
  }
})

test('manager pins remote references, shares slots, and never retargets a recycled managed ID', () => {
  const session = runtime.run(project)
  const manager = runtime.manage(session)
  const send = (verb: string, input: object) =>
    manager.dispatch({ op: 'runtime', request: { verb, ...input } }, 'cli')
  try {
    const [current] = manager.frame().worlds
    const pinned = world.ref('A', current.handle.generation)
    for (const bad of [
      send('query', { query: world.inspect(a) }),
      send('apply', { change: world.configure(a, world.paused()) }),
      send('execute', { operation: sequence(world.pause(pinned), world.step(a)) }),
    ]) {
      assert.ok(!bad.ok)
      assert.equal(bad.error.code, 'runtime.unpinned')
    }
    assert.equal(manager.frame().worlds[0].status, 'running')
    assert.ok(send('execute', { operation: snapshot.capture(pinned, 'checkpoint') }).ok)
    assert.equal(
      manager.saved('checkpoint'),
      runtime.query(session, snapshot.read(snapshot.ref('checkpoint'))),
    )
    assert.ok(manager.dispatch({ op: 'forget', slot: 'checkpoint' }).ok)
    assert.throws(() => runtime.query(session, snapshot.read(snapshot.ref('checkpoint'))))
    assert.ok(manager.dispatch({ op: 'reset', target: current.handle }).ok)
    const next = manager.frame().worlds[0]
    assert.notEqual(next.handle.generation, current.handle.generation)
    assert.ok(manager.dispatch({ op: 'start', target: next.handle }).ok)
    assert.ok(!send('execute', { operation: world.pause(pinned) }).ok)
    const result = send('apply', {
      change: {
        baseRevision: 0,
        patch: [
          { op: 'replace', path: '/instances/B/state', value: 'running' },
          { op: 'replace', path: '/instances/A/state', value: 'paused' },
        ],
      },
    })
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'world.stale')
    assert.deepEqual(
      runtime.observe(session).worlds.map((w) => w.status),
      ['running', 'paused'],
    )
    assert.equal(runtime.describe(session).revision, 0)
  } finally {
    runtime.close(session)
  }
})

for (const demo of ['project.yaml', 'portals/project.yaml']) {
  test('differential, legacy WorldProject versus JSON declaration, ' + demo, () => {
    const model = parse(
      readFileSync(new URL('../examples/multi-world-runtime/' + demo, import.meta.url), 'utf8'),
    )
    const old = compileWorlds(model)
    const original = old.create()
    const declarations = old.ir.definitions.map((d, i) =>
      world.instance('world' + i, d.id, random.seed(i + 1)),
    )
    const migrated = runtime.from(model, ...declarations)
    const session = runtime.run(JSON.parse(runtime.serialize(migrated)))
    try {
      const handles = old.ir.definitions.map((def, i) =>
        original.instantiate(def.id, 'world' + i, i + 1),
      )
      const find = (id: string) => handles[old.ir.definitions.findIndex((d) => d.id === id)]
      for (const edge of old.ir.routes) original.connect(edge.id, find(edge.from), find(edge.to))
      for (const h of handles) original.start(h)
      const target = handles[demo === 'project.yaml' ? 2 : 0]
      const name = demo === 'project.yaml' ? 'choose' : 'depart'
      original.post(target, name, 2)
      runtime.execute(session, event.post(world.ref(target.id), name, 2))
      for (let i = 0; i < 180; i++) {
        original.advance(1 / 60)
        runtime.execute(session, runtime.advance(1 / 60))
      }
      assert.deepEqual(original.connections(), runtime.observe(session).connections)
      for (const h of handles) {
        assert.deepEqual(
          runtime.execute(session, snapshot.capture(world.ref(h.id))),
          original.snapshot(h),
        )
      }
    } finally {
      original.close()
      runtime.close(session)
    }
  })
}
