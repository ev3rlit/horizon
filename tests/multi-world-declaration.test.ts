import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  runtime,
  component,
  entity,
  world,
  clock,
  event,
  scene,
  compose,
  override,
} from '../packages/engine/src/public'
import { a, b, room, project } from './multi-world-declaration-fixture'

test('pure, reusable component groups, explicit override, and shared vector schema', () => {
  const base = compose(component.health(100), component.position(1, 2, 3))
  const asset = compose(base, component.defense(2))
  const first = entity.define('one', asset)
  const second = entity.derive('two', first, override(component.health(500), component.defense(50)))
  const third = entity.define('three', component.position(10, 20, 30))
  assert.throws(() => compose(base, component.health(1)), /override/)
  assert.throws(() => entity.define('bad', base, component.health(1)), /override/)
  assert.throws(() => entity.define('bad', override(component.mana(1))))
  assert.throws(() => world.instance('A', 'room', world.running(), world.paused()))
  assert.throws(() => world.instance('A', 'room', clock.fixed(10), clock.fixed(20)))
  assert.equal(Object.isFrozen(first.components), true)
  const session = runtime.run(
    runtime.define(world.instance('A', 'demo'), world.define('demo', first, second, third)),
  )
  try {
    const { values } = runtime.query(session, world.inspect(a))
    assert.equal(values['one.health'], 100)
    assert.equal(values['two.health'], 500)
    assert.equal(values['two.defense'], 50)
    assert.equal(values['two.position.z'], 3)
    assert.equal(values['three.position.z'], 30)
  } finally {
    runtime.close(session)
  }
})

test('component groups support explicit placement overrides on a derived entity without rewriting its base', () => {
  const first = entity.define('first', component.position(1, 2, 3), component.health(10))
  const second = entity.derive(
    'second',
    first,
    override(component.position(4, 5, 6)),
    override(component.health(20)),
  )
  const third = entity.derive('third', second, override(component.position(7, 8, 9)))
  const session = runtime.run(
    runtime.define(world.define('room', first, second, third), world.instance('A', 'room')),
  )
  try {
    const { values } = runtime.query(session, world.inspect(a))
    assert.deepEqual(
      ['first', 'second', 'third'].map((row) => [values[row + '.position.x'], values[row + '.health']]),
      [
        [1, 10],
        [4, 20],
        [7, 20],
      ],
    )
  } finally {
    runtime.close(session)
  }
})

test('JSON shorthand, YAML and typed declarations produce the same versioned IR, hash and simulation', () => {
  const source = {
    kind: 'runtime',
    version: 1,
    definitions: [
      {
        kind: 'world',
        id: 'room',
        entities: [
          {
            kind: 'entity',
            id: 'player',
            components: {
              position: { x: 1, y: 2, z: 3 },
              health: 100,
            },
          },
        ],
      },
    ],
    instances: [
      {
        kind: 'world.instance',
        id: 'A',
        definition: 'room',
        clock: { mode: 'fixed', hz: 60 },
        state: 'running',
      },
    ],
  }
  const typed = runtime.define(
    world.define('room', entity.define('player', component.position(1, 2, 3), component.health(100))),
    world.instance('A', 'room', clock.fixed(60), world.running()),
  )
  const plan = runtime.compile(typed)
  assert.ok(Object.isFrozen(plan.ir.instances.A.clock))
  assert.deepEqual(plan.dependencies, [
    { path: ['instances', 'A', 'definition'], target: ['definitions', 'room'] },
  ])
  for (const input of [
    source,
    parse(stringify(typed)),
    runtime.parse(runtime.serialize(typed)),
    JSON.parse(JSON.stringify(typed)),
  ]) {
    const other = runtime.compile(input)
    assert.deepEqual(other.ir, plan.ir)
    assert.equal(other.hash, plan.hash)
    const s = runtime.run(other)
    try {
      runtime.execute(s, runtime.advance(1))
      assert.equal(runtime.query(s, world.inspect(a)).steps, 60)
    } finally {
      runtime.close(s)
    }
  }
  assert.ok(!Object.isFrozen(source.instances))
  assert.throws(() => runtime.compile({ ...source, version: 2 }))
})

test('reject getters, cycles, non-finite numbers, functions and invalid refs without creating a world', () => {
  let accessed = 0
  const bad = {
    get kind() {
      accessed++
      return 'runtime'
    },
  }
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  for (const input of [
    bad,
    cyclic,
    { ...project, meta: Infinity },
    { ...project, hook: () => {} },
    new Date(),
  ]) {
    const result = runtime.validate(input)
    assert.equal(result.ok, false)
    if (!result.ok) assert.match(result.error.code, /^declaration\./)
  }
  assert.equal(accessed, 0)
  assert.equal(runtime.validate(runtime.define(room, world.instance('A', 'missing'))).ok, false)
  assert.equal(runtime.validate(runtime.define(room, room)).ok, false)
  assert.equal(
    runtime.validate(runtime.define(room, world.instance('A', 'room'), world.instance('A', 'room'))).ok,
    false,
  )
  assert.equal(
    runtime.validate(runtime.define(world.define('x', scene.place('unknown', 'place')))).ok,
    false,
  )
  const missing = runtime.validate(
    runtime.define(
      room,
      world.instance('A', 'room'),
      event.route('damage', event.from(a, 'hit'), event.to(b, 'damage')),
    ),
  )
  assert.ok(!missing.ok)
  assert.deepEqual(missing.error.path, ['routes', 0, 'to', 'world', 'id'])
})

test('validation preserves machine-readable declaration paths', () => {
  const broken = runtime.validate(runtime.define(room, world.instance('A', 'nope')))
  assert.ok(!broken.ok)
  assert.deepEqual(broken.error.path, ['instances', 0, 'definition'])
})

test('typed fragments stay detached, respect option shapes and never invoke getters', () => {
  let count = 0
  const trap = {
    get target() {
      count++
      return 'player'
    },
    get id() {
      count++
      return 'town'
    },
  }
  assert.throws(() => event.to(a, 'damage', trap))
  assert.throws(() =>
    event.route('hit', event.from(b, 'hit'), event.to(a, 'damage'), {
      get scale() {
        count++
        return 1
      },
    }),
  )
  assert.throws(() => scene.place(trap as ReturnType<typeof scene.ref>, 'test'))
  assert.equal(count, 0)
  assert.throws(() => event.to(a, 'damage', JSON.parse('{"event":"different"}')))
  assert.throws(() => world.configure(a))
  assert.throws(() => runtime.define({ ...project, version: 2 } as unknown as runtime.Project))
  const external = { ...component.health(4) }
  const group = compose(external)
  external.initial = 80
  assert.equal(group[0].initial, 4)
  assert.ok(Object.isFrozen(group[0]) && !Object.isFrozen(external))
  assert.ok(Object.isFrozen(event.received('attack')))
  const attrs = { type: 'number' as const, default: 0 }
  const field = component.property('amount', attrs)
  assert.ok(Object.isFrozen(field.schema) && !Object.isFrozen(attrs))
})

test('stable ID order gives equal clocks, generations, fingerprints and diagnostics through round trips', () => {
  const reverse = { ...project, instances: project.instances.toReversed() }
  const ir = runtime.normalize(reverse)
  const dictionary = { ...ir, instances: { B: ir.instances.B, A: ir.instances.A } }
  for (const copy of [project, reverse, dictionary, runtime.parse(runtime.serialize(dictionary))]) {
    assert.equal(runtime.hash(copy), runtime.hash(project))
    assert.deepEqual(
      runtime.simulate(copy).frame.worlds.map((w) => w.handle),
      [
        { id: 'A', generation: 1 },
        { id: 'B', generation: 2 },
      ],
    )
  }
  const invalid = runtime.validate({
    ...dictionary,
    instances: { B: { ...ir.instances.B, definition: 'missing' } },
  })
  assert.ok(!invalid.ok)
  assert.deepEqual(invalid.error.path, ['instances', 'B', 'definition'])
  const broken = runtime.validate({
    kind: 'runtime',
    version: 1,
    instances: [],
    definitions: [
      {
        kind: 'world',
        id: 'room',
        entities: [{ kind: 'entity', id: 'player', components: { health: false } }],
      },
    ],
  })
  assert.ok(!broken.ok)
  assert.deepEqual(broken.error.path, ['definitions', 0, 'entities', 0, 'components', 'health'])
  const s = runtime.run(project)
  try {
    const failure = runtime.dispatch(s, {
      verb: 'apply',
      change: {
        baseRevision: 0,
        patch: [
          { op: 'replace', path: '/instances/A/state', value: 'paused' },
          { op: 'replace', path: '/instances/B/clock/hz', value: 0 },
        ],
      },
    })
    assert.ok(!failure.ok)
    assert.deepEqual(failure.error.path, ['change', 'patch', 1, 'value'])
    assert.equal(runtime.observe(s).revision, 0)
    assert.equal(runtime.query(s, world.inspect(a)).status, 'running')
  } finally {
    runtime.close(s)
  }
})

test('nested record insertion order cannot change the declaration text or fingerprint', () => {
  const withLayout = (layout: unknown) => ({
    ...project,
    contexts: { version: 1, inputs: [{ id: 'layout', type: 'json', default: layout }] },
  })
  const left = withLayout({
    title: '지도',
    panels: [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ],
  })
  const right = withLayout({
    panels: [
      { y: 2, x: 1 },
      { y: 4, x: 3 },
    ],
    title: '지도',
  })
  const reversed = withLayout({
    title: '지도',
    panels: [
      { x: 3, y: 4 },
      { x: 1, y: 2 },
    ],
  })
  assert.deepEqual(runtime.diff(left, right).changes, [])
  assert.equal(runtime.serialize(left), runtime.serialize(right))
  assert.equal(runtime.compile(left).hash, runtime.hash(right))
  assert.deepEqual(runtime.parse(runtime.serialize(left)), runtime.normalize(right))
  assert.notEqual(runtime.serialize(left), runtime.serialize(reversed))
  assert.notEqual(runtime.diff(left, reversed).changes.length, 0)
})
