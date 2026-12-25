import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ability,
  attribute,
  tag,
  component,
  world,
  scene,
  entity,
  runtime,
  clock,
  system,
  event,
  compose,
  sequence,
  parallel,
  when,
  and,
  not,
  integerInput,
} from '../packages/engine/src/public'

const attacker = world.ref('battle')
const defender = world.ref('target')
const attack = ability.define(
  'attack',
  when(
    and(attribute.above('health', 0), attribute.atLeast('mana', 10), not(tag.has('stunned'))),
    sequence(attribute.subtract('mana', 10), parallel(event.emit('swing'), event.emit('hit', 20))),
  ),
)
const actor = entity.define(
  'player',
  compose(component.position(0, 0, 0), component.health(100), component.mana(15)),
  tag.add('player'),
  tag.define('stunned'),
  ability.grant(attack),
  when(event.received('stun'), tag.set('stunned', true)),
  when(event.received('recover'), tag.remove('stunned')),
)
const victim = entity.define('wolf', component.health(50))
const damage = system.define(
  'combat',
  system.matching('health'),
  when(
    event.received('damage', event.field('amount', integerInput(0, 100))),
    attribute.subtract('health', event.value('amount')),
  ),
)

test('a reusable ability compiles to a guarded Game rule, consumes mana once and routes its amount', () => {
  const project = runtime.define(
    world.define('castle', actor),
    world.define('forest', victim, damage),
    world.instance('battle', 'castle', clock.manual()),
    world.instance('target', 'forest', clock.manual()),
    event.route('deal', event.from(attacker, 'hit'), event.to(defender, 'damage', { field: 'amount' })),
  )
  const input = JSON.parse(runtime.serialize(project))
  const plan = runtime.compile(input)
  assert.deepEqual(plan, runtime.compile(project))
  const results: string[] = []
  const session = runtime.run(plan, { onOutput: (m) => results.push(m.output.name) })
  try {
    const use = sequence(
      ability.activate(attacker, 'attack', 'player'),
      world.step(attacker),
      world.step(defender),
    )
    const read = () => [
      runtime.query(session, world.inspect(attacker)).values['player.mana'],
      runtime.query(session, world.inspect(defender)).values['wolf.health'],
    ]
    runtime.execute(session, sequence(event.post(attacker, 'stun', 1, entity.ref('player')), use))
    assert.deepEqual(read(), [15, 50])
    runtime.execute(session, sequence(event.post(attacker, 'recover'), use))
    assert.deepEqual(read(), [5, 30])
    runtime.execute(session, use)
    assert.deepEqual(read(), [5, 30])
    assert.deepEqual(results, ['swing', 'hit'])
    assert.equal(runtime.explain(plan, 'player').definitions[0].id, 'castle')
    assert.throws(() => runtime.execute(session, ability.activate(attacker, 'missing', 'player')))
    assert.throws(() => ability.define('invalid', when(event.received('attack'), event.emit('bad'))))
  } finally {
    runtime.close(session)
  }
})

test('scene inputs are local, generations survive stale edits and a failed suffix cannot unload a scene', () => {
  const town = scene.define('village', actor)
  const market = scene.place(scene.ref('village'), 'market')
  const project = runtime.define(
    town,
    world.define('map', market, scene.place('village', 'dock')),
    world.instance('battle', 'map', clock.manual()),
  )
  const session = runtime.run(project)
  try {
    const copies = () => runtime.query(session, world.inspect(attacker)).scenes
    const before = copies()
    const generation = before[0].handle.generation
    assert.throws(() =>
      runtime.execute(
        session,
        sequence(scene.unload(attacker, 'market', generation), scene.post(attacker, 'market', 'attack')),
      ),
    )
    assert.deepEqual(copies(), before)
    runtime.execute(
      session,
      sequence(scene.post(attacker, 'market', 'attack', 1, generation), world.step(attacker)),
    )
    assert.deepEqual(
      copies().map((s) => s.values['player.mana']),
      [5, 15],
    )
    runtime.execute(
      session,
      sequence(scene.unload(attacker, 'market', generation), scene.load(attacker, market)),
    )
    assert.throws(() => runtime.execute(session, scene.unload(attacker, 'market', generation)), /stale/)
    assert.deepEqual(
      copies().map((s) => s.values['player.mana']),
      [15, 15],
    )
    assert.throws(() => runtime.execute(session, scene.load(attacker, scene.place('missing', 'park'))))
    assert.throws(() => runtime.execute(session, scene.post(attacker, 'market', 'unknown')))
    assert.equal(copies().length, 2)
  } finally {
    runtime.close(session)
  }
})

test('preflight releases only the inputs consumed by funded ticks and unloaded scenes', () => {
  const room = world.define(
    'room',
    actor,
    scene.place('village', 'market'),
    scene.place('village', 'square'),
  )
  const session = runtime.run(
    runtime.define(
      scene.define('village', actor),
      { ...room, capacity: 1 },
      world.instance('battle', 'room', clock.fixed(10)),
    ),
  )
  try {
    const market = scene.post(attacker, 'market', 'attack')
    const square = scene.post(attacker, 'square', 'attack')
    const read = () => runtime.query(session, world.inspect(attacker))
    const before = read()
    assert.throws(
      () => runtime.execute(session, sequence(market, runtime.advance(0.09), square)),
      /capacity/,
    )
    assert.throws(
      () =>
        runtime.execute(
          session,
          sequence(market, scene.unload(attacker, 'square'), event.post(attacker, 'attack')),
        ),
      /capacity/,
    )
    assert.deepEqual(read(), before)
    runtime.execute(
      session,
      sequence(
        market,
        scene.unload(attacker, 'market'),
        square,
        runtime.advance(0.1),
        event.post(attacker, 'attack'),
      ),
    )
    assert.equal(read().steps, 1)
    assert.equal(read().pending, 1)
    assert.equal(read().values['player.mana'], 15)
    assert.equal(read().scenes[0].values['player.mana'], 5)
    runtime.execute(session, runtime.advance(0.1))
    assert.equal(read().values['player.mana'], 5)
  } finally {
    runtime.close(session)
  }
})

test('diagnostics identify a bad field in the nested operation before posting its valid prefix', () => {
  const project = runtime.define(
    world.define('forest', victim, damage),
    world.instance('target', 'forest', clock.manual()),
  )
  const session = runtime.run(project)
  try {
    const result = runtime.dispatch(session, {
      verb: 'execute',
      operation: sequence(
        event.post(defender, 'damage', { amount: 10 }),
        parallel(event.post(defender, 'damage', { amount: 101 })),
      ),
    })
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'input.field')
    assert.deepEqual(result.error.path, [
      'operation',
      'operations',
      1,
      'operations',
      0,
      'value',
      'amount',
    ])
    assert.equal(runtime.query(session, world.inspect(defender)).pending, 0)
    const time = runtime.dispatch(session, {
      verb: 'execute',
      operation: sequence(world.pause(defender), runtime.advance(Number.MAX_SAFE_INTEGER)),
    })
    assert.ok(!time.ok)
    assert.deepEqual(time.error.path, ['operation', 'operations', 1, 'seconds'])
    assert.equal(runtime.query(session, world.inspect(defender)).status, 'running')
  } finally {
    runtime.close(session)
  }
})
