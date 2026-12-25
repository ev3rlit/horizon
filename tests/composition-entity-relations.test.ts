import test from 'node:test'
import assert from 'node:assert/strict'
import {
  above,
  add,
  atRevision,
  batch,
  changes,
  compileGame,
  compileGameResult,
  component,
  connect,
  count,
  despawn,
  disconnect,
  emit,
  entity,
  event,
  game,
  increment,
  message,
  multiply,
  not,
  query,
  ref,
  relation,
  relationType,
  requireLink,
  restoreGame,
  seconds,
  sequence,
  spawn,
  targeted,
  type Output,
  updateLink,
  values,
  wait,
  when,
} from '../packages/engine/src/composition/index.js'

test('distinct edges of one type coexist and a repeated pair cannot be linked twice', () => {
  const Station = component('Station', { type: 'tag' })
  const source = game(
    entity('A', Station, relation('Feed', 'B'), relation('Feed', 'C')),
    entity('B', Station),
    entity('C', Station),
  )
  const plan = compileGame({
    ...source,
    relationTypes: [
      {
        kind: 'relationType',
        id: 'Feed',
        from: ['Station'],
        to: ['Station'],
        onSourceDelete: 'detach',
        onTargetDelete: 'detach',
      },
    ],
  })
  assert.equal(plan.graph.relations.length, 2)
})

test('a transfer guard resolves the opposite endpoint of a named inverse before any edit', () => {
  const Owns = relationType('Owns', [], [], { inverse: 'owner', owned: true })
  const run = compileGame(
    game(Owns, entity('A', relation(Owns, 'Sword')), entity('B'), entity('Sword')),
  ).create()
  const move = (from: string, to: string) =>
    changes(disconnect(from, 'Owns', 'Sword'), connect(to, relation(Owns, 'Sword')))
  const owner = (id: string) => requireLink('Sword', 'owner', id)
  const before = run.snapshot()
  for (const wrong of ['B', 'Sword']) {
    const result = run.edit(owner(wrong), move('A', 'B'))
    assert.ok(!result.ok && result.error.code === 'relation.required')
    assert.deepEqual(run.snapshot(), before)
  }
  assert.ok(run.edit(owner('A'), move('A', 'B')).ok)
  assert.deepEqual(run.traverse('Sword', 'owner'), ['B', 'Sword'])
  assert.ok(!run.edit(owner('A'), move('B', 'A')).ok)
  assert.ok(run.edit(owner('B'), move('B', 'A')).ok)
})

test('outgoing counts and inverse indexes change once with the event, even after an aborted candidate', () => {
  const used = count('Contains')
  const capacity = ref('Storage', ['capacity'])
  const Storage = component('Storage', {
    type: 'struct',
    fields: {
      capacity: { type: 'integer', min: 1, default: 1 },
      used: { type: 'integer', computed: used },
      free: { type: 'integer', computed: add(capacity, multiply(-1, used)) },
    },
    constraints: [not(above(used, capacity))],
  })
  const Item = component('Item', { type: 'tag' })
  const stock = component('Stock', { type: 'integer', default: 6, min: 0, max: 10 })
  const Contains = relationType('Contains', ['Storage'], ['Item'], {
    owned: true,
    inverse: 'owner',
    incoming: { max: 1 },
    onTargetDelete: 'detach',
    onSourceDelete: 'cascade',
  })
  const inventory = (name: string, amount: number, has?: string) =>
    entity(
      name,
      Storage,
      stock,
      values(stock, amount),
      has ? [relation(Contains, has)] : [],
      when(
        targeted(event('ship')),
        sequence(increment('Stock', -1), emit('Shipped'), wait(seconds(1)), emit('Receipt')),
      ),
      when(targeted(event('overflow')), increment('Stock', 2)),
    )
  const source = game(
    Contains,
    inventory('A', 6, 'S'),
    inventory('B', 9, 'T'),
    inventory('C', 1),
    entity('S', Item),
    entity('T', Item),
    query('Busy', ['Storage'], { where: above(used, 0) }),
  )
  const events: Output[] = [],
    seen: number[] = []
  const run = compileGame(source).create({ onEmit: (e) => events.push(e) })
  run.subscribe(ref('A', 'Stock'), (value) => seen.push(value))
  function transfer(target: string) {
    return changes(
      atRevision(run.generation),
      requireLink('A', 'Contains', 'S'),
      disconnect('A', 'Contains', 'S'),
      connect(target, relation('Contains', 'S')),
      batch(message('ship', 1, 'A')),
    )
  }
  const first = run.snapshot()
  assert.equal(run.edit(transfer('B')).ok, false)
  assert.deepEqual(run.snapshot(), first)
  assert.equal(events.length, 0)
  assert.ok(run.edit(disconnect('B', 'Contains', 'T')).ok)
  const toB = transfer('B'),
    toC = transfer('C')
  const before = run.snapshot()
  assert.ok(!run.edit(toB, batch(message('overflow', 1, 'B'))).ok)
  assert.deepEqual(run.snapshot(), before)
  assert.deepEqual([events, seen], [[], []])
  assert.deepEqual(
    run.relations('S', 'owner').map((e) => e.from),
    ['A'],
  )
  assert.ok(run.edit(toB).ok)
  assert.deepEqual(run.select('Busy'), ['B'])
  assert.equal(run.read(ref('B', 'Storage', 'free')), 0)
  assert.equal(run.read(ref('A', 'Storage', 'free')), 1)
  assert.deepEqual(
    run.relations('S', 'owner').map((e) => e.from),
    ['B'],
  )
  assert.equal(run.edit(toC).ok, false)
  assert.equal(run.edit(toB).ok, false)
  assert.equal(run.edit(transfer('C')).ok, false)
  assert.deepEqual(seen, [5])
  assert.deepEqual(
    events.map((e) => e.name),
    ['Shipped'],
  )
  run.advanceTo(1)
  assert.deepEqual(
    events.map((e) => e.name),
    ['Shipped', 'Receipt'],
  )
  assert.ok(run.edit(despawn('B')).ok)
  assert.equal(
    run.ir.entities.some((e) => e.id === 'S'),
    false,
  )
})

test('relation fields and composite keys survive checkpoints, and delete policies have distinct meanings', () => {
  const Pilot = component('Pilot', { type: 'tag' }),
    Vehicle = component('Vehicle', { type: 'tag' })
  const Seats = relationType('In', ['Pilot'], ['Vehicle'], {
    unique: [['target', 'seat']],
    outgoing: { max: 1 },
    fields: {
      seat: { type: 'integer', min: 0, max: 3 },
      rating: { type: 'number', min: 0, max: 1, default: 0 },
    },
    onSourceDelete: 'detach',
    onTargetDelete: 'restrict',
  })
  const a = relation('In', 'Car', { seat: 0 })
  const run = compileGame(
    game(Seats, entity('A', Pilot, a), entity('B', Pilot), entity('Car', Vehicle)),
  ).create()
  for (const change of [
    connect('B', a),
    connect('Car', a),
    despawn('Car'),
    updateLink('A', 'In', 'Car', { rating: 2 }),
  ]) {
    const before = run.snapshot()
    assert.ok(!run.edit(change).ok)
    assert.deepEqual(run.snapshot(), before)
  }
  assert.ok(run.edit(updateLink('A', 'In', 'Car', { rating: 0.7 })).ok)
  assert.deepEqual(
    restoreGame(JSON.parse(JSON.stringify(run.snapshot()))).relations('A', 'In')[0].fields,
    { seat: 0, rating: 0.7 },
  )
  const Feed = relationType('Feed', [], [], { owned: true })
  const cycle = game(Feed, entity('X', relation('Feed', 'Y')), entity('Y', relation('Feed', 'X')))
  const refusal = compileGameResult(cycle)
  assert.ok(!refusal.ok && refusal.error.code === 'relation.cycle')
})

test('unoccupied gear still validates slot keys, filter types and the end of the asset path', () => {
  const avatar = entity('A', component('Carrier', { type: 'tag' }))
  const equipped = relationType('Equipped', ['Carrier'], ['Stock'], {
    fields: { slot: { type: 'enum', choices: ['mainHand', 'offHand'] } },
  })
  const wearing = (slot: string) =>
    query('Wearing', ['Carrier'], {
      where: above(count('Equipped', { where: { slot } }), 0),
    })
  const valid = compileGame(game(avatar, equipped, wearing('mainHand')))
  assert.deepEqual(valid.create().select('Wearing'), [])
  const invalid = compileGameResult(game(avatar, equipped, wearing('mainHad')))
  assert.ok(!invalid.ok && invalid.error.code === 'field.invalid')
  assert.deepEqual(invalid.error.path.slice(-2), ['where', 'slot'])
  for (const policy of [
    { kind: 'allows' as const, key: 'sloot', asset: ref('Stock', ['definition']), property: 'slots' },
    {
      kind: 'excludes' as const,
      asset: ref('Stock', ['definition']),
      property: 'hands',
      equals: 2,
      where: { slott: 'offHand' },
    },
  ]) {
    const bad = compileGameResult(game(avatar, { ...equipped, constraints: [policy] }))
    assert.ok(!bad.ok && bad.error.code === 'relation.key')
  }
})

test('a vacant typed query distinguishes a real empty result from a misspelled predicate', () => {
  const Unit = component('Unit', { type: 'struct', fields: { hp: { type: 'number', default: 10 } } })
  const Rider = component('Rider', { type: 'tag' })
  const group = game(entity('A', Unit), entity('B', Rider))
  const select = (name: string) =>
    query('Mounted', ['Rider', 'Unit'], { where: above(ref('Unit', [name]), 0) })
  assert.deepEqual(
    compileGame(game(group, select('hp')))
      .create()
      .select('Mounted'),
    [],
  )
  const broken = compileGameResult(game(group, select('pp')))
  assert.ok(!broken.ok)
  assert.deepEqual(broken.error.path, ['queries', 0, 'where', 'left', 'path', 0])
})

test('distance uses the declared space and unit even before the first matching guild member arrives', () => {
  const Position = component('Position', {
    type: 'struct',
    fields: {
      x: { type: 'number', unit: 'm', space: 'world', default: 5 },
    },
  })
  const Member = component('Member', { type: 'tag' })
  const nearby = (space: string, unit: 'm' | 'kg') =>
    query('Nearby', ['Member', 'Position'], {
      within: { coordinates: [ref('Position', ['x'])], center: [0], radius: 5, space, unit },
      orderBy: [{ value: ref('Position', ['x']), direction: 'desc' }],
      limit: 2,
    })
  const group = game(entity('Road', Position), entity('Visitor', Member))
  const run = compileGame(game(group, nearby('world', 'm'))).create()
  assert.deepEqual(run.select('Nearby'), [])
  const join = (id: string, x: number) => spawn(entity(id, Member, Position, values(Position, { x })))
  assert.ok(run.edit(join('D', 4), join('C', 5), join('A', 6), join('B', 5)).ok)
  assert.deepEqual(run.select('Nearby'), ['B', 'C'])
  assert.ok(run.edit(despawn('B')).ok)
  assert.deepEqual(run.select('Nearby'), ['C', 'D'])
  for (const source of [group, game(group, entity('Rowan', Member, Position))]) {
    for (const [space, unit, code] of [
      ['local', 'm', 'query.space'],
      ['world', 'kg', 'unit.mismatch'],
    ] as const) {
      const invalid = compileGameResult(game(source, nearby(space, unit)))
      assert.ok(!invalid.ok && invalid.error.code === code)
      assert.deepEqual(invalid.error.path.slice(0, 5), ['queries', 0, 'within', 'coordinates', 0])
    }
  }
})
