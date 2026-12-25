import assert from 'node:assert/strict'
import test from 'node:test'
import {
  above,
  add,
  atomic,
  attach,
  compileGame,
  compileGameResult,
  component,
  compose,
  constraint,
  count,
  derive,
  despawn,
  detach,
  divide,
  emit,
  entity,
  event,
  game,
  increment,
  multiply,
  not,
  numeric,
  override,
  property,
  ref,
  relationType,
  rule,
  sequence,
  set,
  spawn,
  struct,
  targeted,
  type ValueType,
  values,
  when,
} from '../packages/engine/src/composition/index.js'

test('a shared Health definition supplies separate inputs for Rowan and Mira', () => {
  const Health = component('Health', {
    type: 'struct',
    fields: {
      current: { type: 'number', default: 100 },
      maximum: { type: 'number', default: 100 },
    },
  })
  const Character = entity('Character', Health)
  const Elite = entity('Elite', Character, {
    kind: 'values',
    component: 'Health',
    value: { current: 150, maximum: 150 },
  })
  const Rowan = entity('Rowan', Elite, { kind: 'values', component: 'Health', value: { current: 120 } })
  const Mira = entity('Mira', Elite)
  const sim = compileGame(game(Rowan, Mira)).create()
  assert.deepEqual(sim.query('Health'), ['Rowan', 'Mira'])
  assert.equal(sim.read(ref('Rowan', 'Health', 'current')), 120)
  assert.equal(sim.read(ref('Rowan', 'Health', 'maximum')), 150)
  assert.equal(sim.read(ref('Mira', 'Health', 'current')), 150)
})

const current = ref('Health', ['current'])
const maximum = ref('Health', ['maximum'])
const Health = component('Health', {
  type: 'struct',
  fields: {
    current: { type: 'number', default: 100, min: 0 },
    maximum: { type: 'number', default: 100, exclusiveMin: 0 },
    ratio: { type: 'number', computed: divide(current, maximum) },
    nested: { type: 'struct', fields: { original: { type: 'number', initialize: current } } },
  },
  constraints: [not(above(current, maximum))],
})
const Character = entity(
  'Character',
  Health,
  component('Alive', { type: 'tag' }),
  when(targeted(event('lower')), increment(current, -20)),
  when(event('bad'), increment(current, 100)),
  when(event('both'), atomic(sequence(set(current, 170), set(maximum, 200)))),
)
const Elite = entity('Elite', Character, values(Health, { current: 150, maximum: 150 }))
const Rowan = entity('Rowan', Elite, values(Health, { current: 120 }))
const Mira = entity('Mira', Elite)
test('creation expressions run once, derived fields follow commits and generation invalidates handles', () => {
  const source = game(Rowan, Mira)
  const original = structuredClone(source)
  const plan = compileGame(source)
  const one = plan.create(),
    two = plan.create()
  const key = ref('Rowan', 'Health', 'current')
  const read = one.reader(key)
  const handle = one.handle('Rowan')
  const notified: number[] = []
  one.subscribe(key, (value) => notified.push(value))
  assert.deepEqual(plan.sourceOf(key), {
    ref: key,
    definition: ['types', 'Health', 'fields', 'current'],
    bases: ['Character', 'Elite', 'Rowan'],
    placement: ['entities', 0],
    inputs: [
      ['templates', 'Elite', 'values', 'Health', 'current'],
      ['entities', 0, 'values', 'Health', 'current'],
    ],
  })
  assert.equal(
    compileGame(game(Elite))
      .create()
      .read(ref('Elite', 'Health', 'current')),
    150,
  )
  assert.deepEqual(one.query('Alive', 'Health'), ['Rowan', 'Mira'])
  assert.equal(one.tryRead(ref('Rowan', 'Alive')).ok, false)
  one.send('lower', 1, handle)
  assert.equal(one.read(ref('Rowan', 'Health', 'ratio')), 100 / 150)
  assert.equal(one.read(ref('Rowan', 'Health', 'nested', 'original')), 120)
  assert.equal(one.trySend('bad', 1, 'Rowan').ok, false)
  assert.equal(read(), 100)
  assert.equal(two.read(key), 120)
  assert.equal(one.read(ref('Mira', 'Health', 'current')), 150)
  one.send('both', 1, 'Rowan')
  assert.equal(one.read(ref('Rowan', 'Health', 'ratio')), 0.85)
  assert.equal(one.edit(despawn('Rowan'), spawn(Rowan)).ok, true)
  assert.equal(one.alive(handle), false)
  assert.throws(read)
  assert.equal(one.trySend('lower', 1, handle).ok, false)
  one.send('lower', 1, 'Rowan')
  assert.deepEqual(notified, [100, 170])
  assert.deepEqual(source, original)
})

test('invalid fields, cycles, dimensions and placements are rejected at their declaration', () => {
  const mass = component('Mass', { type: 'number', unit: 'kg', exclusiveMin: 0 })
  const rock = entity('Rock', mass)
  const missing = compileGameResult(game(rock))
  assert.ok(!missing.ok)
  assert.deepEqual(missing.error.context.placement, ['entities', 0])
  assert.deepEqual(missing.error.context.definition, ['types', 'Mass'])
  const sim = compileGame(game(entity('Stone', rock, values(mass, 10)))).create()
  const before = sim.snapshot()
  assert.equal(sim.edit(spawn(rock)).ok, false)
  assert.deepEqual(sim.snapshot(), before)
  for (const invalid of [
    entity('X', Character, values(Health, { current: 101 })),
    entity('X', Character, values(Health, { ratio: 1 })),
    entity('X', Character, when(event('cheat'), set(ref('Health', ['ratio']), 1))),
    entity('X', component('Stock', { type: 'integer', default: 1.5 })),
    entity(
      'X',
      component('A', { type: 'number', initialize: ref('B') }),
      component('B', { type: 'number', initialize: ref('A') }),
    ),
    entity(
      'X',
      component('Mass', { type: 'number', unit: 'kg', default: 1 }),
      component('Length', { type: 'number', unit: 'm', default: 1 }),
      derive('nonsense', add(ref('Mass'), ref('Length'))),
    ),
  ])
    assert.ok(!compileGameResult(game(invalid)).ok, JSON.stringify(invalid))
})

test('declaration sorting never sorts effects or changes override failure', () => {
  const x = ref('n')
  const plus = increment(x, 3)
  const times = set(x, multiply(x, 4))
  const start = component('n', 2)
  assert.throws(() => entity('X', override(start)))
  const world = game(
    entity('A', start, when(event('go'), sequence(compose(plus, times)))),
    entity('B', start, when(event('go'), sequence(compose(times, plus)))),
  )
  const sim = compileGame(world).create()
  sim.send('go')
  assert.deepEqual([sim.read(ref('A', 'n')), sim.read(ref('B', 'n'))], [20, 11])
})

function permutations<T>(parts: T[]): T[][] {
  if (!parts.length) return [[]]
  return parts.flatMap((part, i) =>
    permutations(parts.filter((_, j) => j !== i)).map((rest) => [part, ...rest]),
  )
}

test('24 independent orders share one IR, with two locations for conflicting defaults', () => {
  const parts = [{ type: 'number' as const }, { min: 0 }, { max: 1 }, { default: 0.5 }]
  const orders = permutations(parts)
  assert.equal(orders.length, 24)
  const build = (parts: (typeof orders)[number]) =>
    compileGame(game(entity('Panel', component('Opacity', numeric(compose(parts)))))).ir
  const first = build(parts)
  for (const order of orders) assert.deepEqual(build(order), first)
  assert.throws(
    () => numeric(parts, { default: 0.7 }),
    (error: unknown) => {
      assert.ok(error instanceof Error && 'data' in error)
      assert.deepEqual(error.data, {
        code: 'field.duplicate',
        phase: 'validation',
        kind: 'failure',
        path: ['parts', 4, 'default'],
        context: { previous: ['parts', 3, 'default'] },
      })
      return true
    },
  )
  assert.equal(numeric(parts, override({ default: 0.8 })).default, 0.8)
  assert.throws(() => numeric({ type: 'number' }, override({ default: 1 })))
  assert.throws(() => numeric(parts, override({ default: 0.2 }), override({ default: 0.3 })))
})

test('the same resource fields bind to Health or Mana, including nested computation and constraints', () => {
  const Resource = (id: string) => {
    const value = ref(id, ['current']),
      limit = ref(id, ['maximum'])
    return compose(
      property('current', numeric({ type: 'number' }, { min: 0 }, { default: 100 })),
      property('maximum', { type: 'number', exclusiveMin: 0, default: 100 }),
      property('ratio', { type: 'number', computed: divide(value, limit) }),
      constraint(not(above(value, limit))),
    )
  }
  const cost: ValueType = { type: 'number', min: 0, default: 0 }
  const Life = component('Health', struct(Resource('Health'), property('regeneration', cost)))
  const Mana = component('Mana', struct(Resource('Mana')))
  const sim = compileGame(
    game(entity('Mage', Life, Mana, when(event('pay'), increment(ref('Mana', ['current']), -25)))),
  ).create()
  sim.send('pay')
  assert.equal(sim.read(ref('Mage', 'Health', 'ratio')), 1)
  assert.equal(sim.read(ref('Mage', 'Mana', 'ratio')), 0.75)
})

test('disjoint input leaves compose, duplicates identify both sites, and explicit replacement is local', () => {
  const from = { current: 45 }
  const separate = entity('Medic', Health, values(Health, from), values(Health, { maximum: 50 }))
  const together = entity('Medic', Health, values(Health, { maximum: 50, current: 45 }))
  assert.deepEqual(game(separate), game(together))
  assert.deepEqual(from, { current: 45 })
  assert.throws(
    () => entity('Medic', Health, values(Health, from), values(Health, from)),
    (e: unknown) => {
      assert.ok(e instanceof Error && 'data' in e)
      const data = e.data as { path: unknown; context: { previous: unknown } }
      assert.deepEqual(data.path, ['parts', 2, 'value', 'current'])
      assert.deepEqual(data.context.previous, ['parts', 1, 'value', 'current'])
      return true
    },
  )
  const configured = entity('Medic', override(values(Health, { current: 47 })), separate)
  assert.equal(
    compileGame(game(configured))
      .create()
      .read(ref('Medic', 'Health', 'current')),
    47,
  )
  assert.deepEqual(separate.values?.Health, { current: 45, maximum: 50 })
  assert.throws(() => entity('Medic', Health, override(values(Health, { current: 10 }))))
  assert.throws(() =>
    entity('Medic', separate, override(values(Health, from)), override(values(Health, from))),
  )
})

test('an unrelated base cannot supply an edit, and independent ancestors need a local resolution', () => {
  const Unit = entity('Unit', Health)
  const Scout = entity('Scout', Unit, values(Health, { current: 60 }))
  const Bard = entity('Bard', Unit, values(Health, { current: 80 }))
  const Heavy = entity('Heavy', component('Weight', { type: 'number', default: 10 }))
  for (const bases of [
    [Scout, Bard],
    [Bard, Scout],
  ]) {
    const failed = compileGameResult(game(entity('Hybrid', bases)))
    assert.ok(!failed.ok && failed.error.code === 'field.ambiguous')
    const plan = compileGame(game(entity('Hybrid', bases, Heavy, values(Health, { current: 70 }))))
    const key = ref('Hybrid', 'Health', 'current')
    assert.equal(plan.create().read(key), 70)
    assert.ok(!plan.sourceOf(key)?.bases.includes('Heavy'))
    assert.throws(() => plan.withInitial({ target: key, template: 'Heavy', value: 5 }))
  }
})

test('a missing spawn input identifies the request, the generated placement and the original type', () => {
  const Citizen = entity('Citizen', component('Name', { type: 'string', minLength: 2 }))
  const run = compileGame(game(entity('Guide', Citizen, values('Name', 'Ari')))).create()
  const failure = run.edit(spawn(Citizen))
  assert.ok(!failure.ok)
  assert.deepEqual(failure.error.context.request, ['changes', 0, 'entity'])
  assert.deepEqual(failure.error.context.placement, ['entities', 1])
  assert.deepEqual(failure.error.context.definition, ['types', 'Name'])
  assert.deepEqual(run.query('Name'), ['Guide'])
})

test('a declared effect accounts for an increment reading the old value as well as writing the new one', () => {
  const Energy = component('Energy', { type: 'integer', default: 5, min: 0 })
  const spend = (reads: ReturnType<typeof ref>[]) =>
    game(
      entity(
        'Unit',
        Energy,
        rule('Spend', when(event('spend'), increment('Energy', -1)), {
          reads,
          writes: [ref('Energy')],
          emits: [],
        }),
      ),
    )
  const missing = compileGameResult(spend([]))
  assert.ok(!missing.ok && missing.error.code === 'rule.access')
  assert.equal(missing.error.context.access, 'reads')
  const plan = compileGame(spend([ref('Energy')]))
  assert.deepEqual(plan.graph.rules[0].reads, ['Unit.Energy'])
})

test('a declared relation count cannot be hidden from the rule contract', () => {
  const edge = relationType('Contains', [], [])
  const signal = when(event('inspect'), emit('Items', count(edge)))
  const build = (relations: string[]) =>
    game(
      edge,
      entity(
        'Bag',
        rule('Inspect', signal, {
          reads: [],
          writes: [],
          emits: ['Items'],
          relations,
        }),
      ),
    )
  const invalid = compileGameResult(build([]))
  assert.ok(!invalid.ok && invalid.error.code === 'rule.access')
  assert.deepEqual(compileGame(build(['Contains'])).graph.rules[0].relationReads, ['Contains'])
})

test('detaching a newly spawned component suppresses the base and a fresh attachment starts from defaults', () => {
  const Stats = component(
    'Stats',
    struct(
      property('power', { type: 'integer', default: 10 }),
      property('title', { type: 'string', default: 'rookie' }),
    ),
  )
  const Veteran = entity('Veteran', Stats, values(Stats, { power: 25, title: 'captain' }))
  const Ana = entity('Ana', Veteran, values(Stats, { power: 30 }))
  const run = compileGame(game(entity('Bea', Veteran))).create()
  assert.ok(run.edit(spawn(Ana), detach('Ana', 'Stats')).ok)
  assert.deepEqual(run.query('Stats'), ['Bea'])
  assert.ok(run.edit(attach('Ana', Stats)).ok)
  for (let i = 0; i < 2; i++) {
    assert.equal(run.value(ref('Ana', 'Stats', 'power')), 10)
    assert.equal(run.value(ref('Ana', 'Stats', 'title')), 'rookie')
    assert.equal(run.value(ref('Bea', 'Stats', 'power')), 25)
    assert.deepEqual(compileGame(run.ir).sourceOf(ref('Ana', 'Stats', 'title'))?.bases, ['Ana'])
    assert.ok(run.edit(detach('Ana', 'Stats'), attach('Ana', Stats)).ok)
  }
  assert.ok(run.edit(spawn(entity('Cam', Veteran)), detach('Cam', 'Stats'), attach('Cam', Stats)).ok)
  assert.equal(run.value(ref('Cam', 'Stats', 'power')), 10)
})

test('equal inherited inputs agree after the overrides of each independent base are resolved', () => {
  const speed = component('Speed', { type: 'integer', default: 1 })
  const walk = entity('Walk', speed, values(speed, 3))
  const run = entity('Run', walk, values(speed, 5))
  const ride = entity('Ride', speed, values(speed, 5))
  for (const bases of [
    [run, ride],
    [ride, run],
  ])
    assert.equal(
      compileGame(game(entity('Scout', bases)))
        .create()
        .read(ref('Scout', 'Speed')),
      5,
    )
})

test('a default and an initializer occupy the same supply position and can explicitly replace each other', () => {
  const initial = { initialize: ref('Speed') }
  const base = numeric({ type: 'integer' }, { default: 2 })
  assert.throws(() => numeric(base, initial))
  assert.deepEqual(numeric(override(initial), base), { type: 'integer', ...initial })
  assert.deepEqual(numeric({ type: 'integer' }, initial, override({ default: 2 })), base)
  assert.throws(() => numeric(base, override(initial), override({ default: 3 })))
})

test('a placement override cannot change a leaf into a record or a record into a leaf', () => {
  for (const [left, right] of [
    [{ current: 10 }, 10],
    [10, { current: 10 }],
  ]) {
    assert.throws(
      () => entity('Box', Health, values(Health, left), override(values(Health, right))),
      (e: unknown) =>
        e instanceof Error && 'data' in e && (e.data as { code: string }).code === 'field.invalid',
    )
  }
})

test('unused bases can lack required inputs but cannot refer to absent or repeated component definitions', () => {
  const source = game(entity('Stone', component('Mass', { type: 'number', min: 0 }), values('Mass', 10)))
  const fragment = { ...source, templates: { Rock: { components: ['Mass'] } } }
  assert.deepEqual(compileGame(fragment).create().query('Mass'), ['Stone'])
  for (const [names, bad] of [
    [['Unknown'], 0],
    [['Mass', 'Mass'], 1],
  ] as const) {
    const result = compileGameResult({ ...source, templates: { Rock: { components: names } } })
    assert.ok(!result.ok)
    assert.deepEqual(result.error.path, ['templates', 'Rock', 'components', bad])
  }
})

test('an inherited row has the same membership limit as one declared directly', () => {
  const names = Array.from({ length: 129 }, (_, i) => 'Flag' + i)
  const source = game(entity('Stone'))
  source.types = Object.fromEntries(names.map((name) => [name, { type: 'tag' }]))
  source.templates = { All: { components: names } }
  source.entities[0].bases = ['All']
  const result = compileGameResult(source)
  assert.ok(!result.ok && result.error.code === 'ecs.capacity')
})

test('a deep chain is resolved once per layer without using the JavaScript call stack', () => {
  const source = game(entity('Guide'))
  source.types = { Role: { type: 'string', default: 'Scout' } }
  source.templates = { First: { components: ['Role'] } }
  let base = 'First'
  for (let i = 0; i < 5000; i++) {
    const name = 'Level' + i
    source.templates[name] = { components: [], bases: [base] }
    base = name
  }
  source.entities[0].bases = [base]
  const plan = compileGame(source)
  assert.equal(plan.create().value(ref('Guide', 'Role')), 'Scout')
  assert.equal(plan.sourceOf(ref('Guide', 'Role'))?.bases.length, 5002)
})
