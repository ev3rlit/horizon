import { runFixture, type CoreFixture } from './fixture-runner.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  AbilitySystem,
  DefinitionRegistry,
  EventSource,
  AbilityRuntime,
  Scope,
  WaitEventTask,
  evaluateQuery,
  parseDefinitionJSON,
  query,
  tag,
  validateBundle,
  type AbilityContext,
  type AbilityImplementation,
  type Handle,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'
function ok<T>(result: Result<T>): T {
  assert.equal(result.status, 'Succeeded', JSON.stringify(result))
  if (result.status !== 'Succeeded') throw Error('Unreachable')
  return result.value
}
function code<T>(result: Result<T>, expected: string) {
  assert.notEqual(result.status, 'Succeeded')
  assert.equal(result.failures[0]?.code, expected, JSON.stringify(result))
}
const scalar = (value: number) => ({ kind: 'Scalar', value })
const mod = (attribute: string, value: number, operation = 'Add') => ({
  attribute,
  operation,
  magnitude: scalar(value),
})
const effect = (id: string, data: Record<string, unknown>) => ({
  schemaVersion: 1,
  kind: 'Effect',
  id,
  data,
})
const attributes = {
  schemaVersion: 1,
  kind: 'AttributeSet',
  id: 'Stats',
  data: {
    attributes: [
      { id: 'Health', base: 100, min: 0, max: 100 },
      { id: 'Attack', base: 10 },
      { id: 'Mana', base: 8, min: 0 },
    ],
  },
}
const ability = (id: string, data: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  kind: 'Ability',
  id,
  data: {
    implementation: { kind: 'Ability', id: 'test.ability', version: 1 },
    ...data,
  },
})
function setup(
  definitions: unknown[] = [],
  implementation: AbilityImplementation = () => {},
  options = {},
) {
  const registry = new DefinitionRegistry()
  for (const d of [attributes, ...definitions]) ok(registry.prepare(d))
  const session = ok(AbilityRuntime.create(registry, { 'test.ability': implementation }, options))
  return { registry, session, actor: ok(session.createSystem(['Stats'])) }
}
function current(actor: AbilitySystem, attribute = 'Health') {
  return actor.snapshot().attributes[attribute]!.current
}
function added(actor: AbilitySystem, id: string) {
  const r = ok(actor.apply(id))
  assert.equal(r.kind, 'Added')
  if (r.kind !== 'Added') throw Error()
  return r.effectHandle
}

test('DATA-02/03 strict schema, duplicate JSON keys and unsupported features', () => {
  const registry = new DefinitionRegistry()
  code(registry.prepare({ ...attributes, schemaVersion: 2 }), 'UnsupportedSchemaVersion')
  code(registry.prepare({ ...attributes, surprise: true }), 'UnknownField')
  code(parseDefinitionJSON('{"schemaVersion":1,"schemaVersion":1}'), 'DuplicateKey')
  code(parseDefinitionJSON('{"data":{"a":1,"\\u0061":2}}'), 'DuplicateKey')
  code(parseDefinitionJSON('{"data": [1,]}'), 'InvalidJSON')
  code(
    registry.prepare(effect('Bad', { durationType: 'Instant', grantedTags: [] })),
    'InvalidInstantField',
  )
  code(
    registry.prepare(
      effect('Stack', {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Health',
            operation: 'Add',
            magnitude: { kind: 'Custom' },
          },
        ],
      }),
    ),
    'InvalidObject',
  )
  code(
    registry.prepare(
      effect('Nan', {
        durationType: 'Instant',
        modifiers: [mod('Health', NaN)],
      }),
    ),
    'InvalidNumber',
  )
  ok(registry.prepare(attributes))
  code(registry.prepare(attributes), 'DuplicateDefinition')
  ok(AbilityRuntime.create(registry))
  code(registry.prepare(effect('After', { durationType: 'Instant' })), 'RegistrySealed')
})
test('DATA-01 prepared definitions and parameters are defensively copied', () => {
  const input = effect('Buff', {
    durationType: 'Infinite',
    modifiers: [mod('Attack', 4)],
  })
  const { actor } = setup([input])
  ;(input.data.modifiers as { magnitude: { value: number } }[])[0]!.magnitude.value = 999
  added(actor, 'Buff')
  assert.equal(current(actor, 'Attack'), 14)
  assert.ok(Object.isFrozen(actor.snapshot().attributes))
})
test('TAG-01 Unicode 15.0, hierarchy, empty nested queries and owned token isolation', () => {
  for (const t of ['상태.화염', '𐐀.Tag', 'A_1']) assert.equal(tag(t), t)
  for (const t of ['', '.A', 'A.', 'A..B', 'e\u0301', '\ud800', '\u{1C89}']) assert.throws(() => tag(t)) // Unicode 16 Cyrillic letter must stay rejected.
  assert.equal(
    evaluateQuery(query({ op: 'All' }), () => false),
    true,
  )
  assert.equal(
    evaluateQuery(query({ op: 'Any' }), () => true),
    false,
  )
  assert.equal(
    evaluateQuery(query({ op: 'None' }), () => true),
    true,
  )
  const { actor } = setup()
  const one = ok(actor.addTag('State.Fire.Burning')),
    two = ok(actor.addTag('State.Fire.Burning'))
  assert.equal(actor.snapshot().tags.State, 2)
  assert.equal(actor.snapshot().tags['State.F'], undefined)
  ok(actor.removeTag(one))
  assert.equal(actor.snapshot().tags.State, 1)
  ok(actor.removeTag(one))
  assert.equal(actor.snapshot().tags.State, 1)
  ok(actor.removeTag(two))
  assert.equal(actor.snapshot().tags.State, undefined)
})
test('DATA-01 foreign and forged generation handles cannot remove effects', () => {
  const { actor, session } = setup([
    effect('Buff', { durationType: 'Infinite', modifiers: [mod('Attack', 1)] }),
  ])
  const handle = added(actor, 'Buff'),
    other = ok(session.createSystem(['Stats']))
  code(other.removeEffect(handle), 'ForeignHandle')
  code(actor.removeEffect({ ...handle, generation: 2 }), 'StaleHandle')
  ok(actor.removeEffect(handle))
  const version = actor.commitVersion
  assert.equal(ok(actor.removeEffect(handle)).changed, false)
  assert.equal(actor.commitVersion, version)
})
test('ATTR-01 six operations, Base/Current and Override still validate divisor', () => {
  const { actor } = setup([
    effect('All', {
      durationType: 'Infinite',
      modifiers: [
        mod('Attack', 2),
        mod('Attack', 2, 'Multiply'),
        mod('Attack', 1.5, 'MultiplyAdditive'),
        mod('Attack', 2, 'DivideAdditive'),
        mod('Attack', 3, 'AddFinal'),
      ],
    }),
    effect('Override', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 4, 'Override'), mod('Attack', 7, 'Override')],
    }),
    effect('Invalid', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 0, 'DivideAdditive'), mod('Attack', 1, 'Override')],
    }),
  ])
  const handle = added(actor, 'All')
  assert.equal(current(actor, 'Attack'), 21)
  assert.equal(actor.snapshot().attributes.Attack!.base, 10)
  ok(actor.setBase('Attack', 20))
  assert.equal(current(actor, 'Attack'), 36)
  const over = added(actor, 'Override')
  assert.equal(current(actor, 'Attack'), 7)
  ok(actor.removeEffect(over))
  ok(actor.removeEffect(handle))
  const version = actor.commitVersion
  code(actor.apply('Invalid'), 'InvalidDivisor')
  assert.equal(actor.commitVersion, version)
})
test('STATE-01 invalid multi-attribute application changes nothing, including tags and handles', () => {
  const { actor } = setup([
    effect('Bad', {
      durationType: 'Infinite',
      grantedTags: ['State.Bad'],
      modifiers: [mod('Health', -10), mod('Attack', -1, 'DivideAdditive')],
    }),
  ])
  const before = actor.snapshot()
  code(actor.apply('Bad'), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
})
test('STATE-02 removal validates complete result; dispose bypasses invalid intermediate removals', () => {
  const { actor } = setup([
    effect('Two', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 2, 'DivideAdditive')],
    }),
    effect('Zero', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 0, 'DivideAdditive')],
    }),
  ])
  const two = added(actor, 'Two')
  added(actor, 'Zero')
  assert.equal(current(actor, 'Attack'), 10)
  const before = actor.snapshot()
  code(actor.removeEffect(two), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.dispose())
  assert.equal(actor.status, 'Disposed')
  assert.equal(actor.snapshot().effects.length, 0)
  code(actor.addTag('Late'), 'InvalidTarget')
})
test('ATTR-01 dynamic maximum DAG and KeepRatio; missing/cyclic definitions reject atomically', () => {
  const d = {
    schemaVersion: 1,
    kind: 'AttributeSet',
    id: 'Dynamic',
    data: {
      attributes: [
        {
          id: 'Hp',
          base: 50,
          min: 0,
          maximumAttribute: 'Max',
          maximumChange: 'KeepRatio',
        },
        { id: 'Max', base: 100, min: 0 },
      ],
    },
  }
  const { session } = setup([d])
  const actor = ok(session.createSystem(['Dynamic']))
  ok(actor.setBase('Max', 200))
  assert.equal(current(actor, 'Hp'), 100)
  ok(actor.setBase('Max', 0))
  assert.equal(current(actor, 'Hp'), 0)
  const cycle = {
    ...d,
    id: 'Cycle',
    data: {
      attributes: [
        { id: 'A', base: 1, maximumAttribute: 'B' },
        { id: 'B', base: 1, maximumAttribute: 'A' },
      ],
    },
  }
  const second = setup([cycle])
  code(second.session.createSystem(['Cycle']), 'MaximumCycle')
})
test('MAG-01/02 source snapshot, early capture, SetByCaller, level scale and no source', () => {
  const { actor, session } = setup([
    effect('Hit', {
      durationType: 'Instant',
      modifiers: [
        {
          attribute: 'Health',
          operation: 'Add',
          magnitude: {
            kind: 'Attribute',
            attribute: 'Attack',
            from: 'Source',
            coefficient: -1,
            levelScale: [1, 2],
          },
        },
      ],
    }),
    effect('Caller', {
      durationType: 'Instant',
      modifiers: [
        {
          attribute: 'Health',
          operation: 'Add',
          magnitude: { kind: 'SetByCaller', tag: 'Data.Damage' },
        },
      ],
    }),
  ])
  const source = ok(session.createSystem(['Stats'])),
    capture = ok(source.captureSource('Hit'))
  ok(source.setBase('Attack', 99))
  ok(source.dispose())
  ok(actor.apply('Hit', { sourceCapture: capture, level: 5 }))
  assert.equal(current(actor), 80)
  code(actor.apply('Hit'), 'InvalidSource')
  code(actor.apply('Caller'), 'MissingSetByCaller')
  ok(actor.apply('Caller', { setByCaller: { 'Data.Damage': -5 } }))
  assert.equal(current(actor), 75)
})
test('MAG-03 shared curves interpolate, hold end keys and are checked at seal', () => {
  const curve = (id: string, interpolation: string) => ({
    schemaVersion: 1,
    kind: 'Curve',
    id,
    data: {
      interpolation,
      keys: [
        { level: 1, value: 1 },
        { level: 3, value: 2 },
        { level: 5, value: 4 },
      ],
    },
  })
  const hit = (id: string, curveId: string) =>
    effect(id, {
      durationType: 'Instant',
      modifiers: [
        {
          attribute: 'Health',
          operation: 'Add',
          magnitude: { kind: 'Scalar', value: -10, curve: curveId },
        },
      ],
    })
  const { actor } = setup([
    curve('Curve.Linear', 'Linear'),
    curve('Curve.Step', 'Constant'),
    hit('Hit', 'Curve.Linear'),
    hit('Step', 'Curve.Step'),
    effect('Slow', {
      durationType: 'Duration',
      duration: { kind: 'Scalar', value: 2, curve: 'Curve.Linear' },
      grantedTags: ['State.Slow'],
    }),
  ])
  const damage = (id: string, level: number) => {
    ok(actor.setBase('Health', 100))
    ok(actor.apply(id, { level }))
    return 100 - current(actor)
  }
  assert.equal(damage('Hit', 1), 10)
  assert.equal(damage('Hit', 2), 15)
  assert.equal(damage('Hit', 4), 30)
  assert.equal(damage('Hit', 9), 40)
  assert.equal(damage('Step', 2), 10)
  assert.equal(damage('Step', 4), 20)
  assert.equal(damage('Step', 5), 40)
  const slow = ok(actor.apply('Slow', { level: 4 }))
  assert.equal(slow.kind, 'Added')
  assert.equal(actor.snapshot().effects[0]!.duration, 6)

  const registry = new DefinitionRegistry()
  code(
    registry.prepare({
      ...hit('Both', 'Curve.Linear'),
      data: {
        durationType: 'Instant',
        modifiers: [
          {
            attribute: 'Health',
            operation: 'Add',
            magnitude: {
              kind: 'Scalar',
              value: 1,
              levelScale: [1],
              curve: 'Curve.Linear',
            },
          },
        ],
      },
    }),
    'ConflictingLevelScale',
  )
  code(registry.prepare({ ...curve('Curve.Empty', 'Linear'), data: { keys: [] } }), 'EmptyCurve')
  code(
    registry.prepare({
      ...curve('Curve.Order', 'Linear'),
      data: {
        keys: [
          { level: 3, value: 1 },
          { level: 3, value: 2 },
        ],
      },
    }),
    'InvalidCurveKeys',
  )
  assert.deepEqual(
    validateBundle([attributes, hit('Missing', 'Curve.None')]).map((i) => [i.code, i.path]),
    [['UnknownDefinition', 'definitions[1].data.modifiers[0].magnitude.curve']],
  )
})
test('TAG-02 a tag dictionary rejects unregistered tags in definitions and runtime input', () => {
  const dictionary = {
    schemaVersion: 1,
    kind: 'TagDictionary',
    id: 'Tags.Core',
    data: { tags: ['State.Stunned', 'Event.Hit', 'Data.Damage'] },
  }
  const stun = (tags: string[]) => effect('Stun', { durationType: 'Infinite', grantedTags: tags })
  assert.deepEqual(
    validateBundle([attributes, dictionary, stun(['State.Stuned'])]).map((i) => [i.code, i.path]),
    [['UnknownTag', 'definitions[2].data.grantedTags[0]']],
  )
  assert.deepEqual(validateBundle([attributes, stun(['State.Stuned'])]), [])
  assert.deepEqual(
    validateBundle(
      [attributes, dictionary, stun(['State.Stunned'])],
      {},
      {
        tagRelationships: [{ abilityQuery: { op: 'Any', tags: ['Ability.Fire'] } }],
      },
    ).map((i) => [i.code, i.path]),
    [['UnknownTag', 'tagRelationships[0].abilityQuery.tags[0]']],
  )

  const { actor, registry } = setup([dictionary, stun(['State.Stunned'])])
  assert.equal(registry.tags.enabled, true)
  ok(actor.addTag('State.Stunned'))
  code(actor.addTag('State.Stuned'), 'UnknownTag')
  assert.equal(ok(actor.hasTag('State')), true)
  assert.equal(ok(actor.hasTag('Stats')), false)
  assert.equal(ok(actor.findEffects({ tag: 'Stun' })).length, 0)
  code(actor.hasTag('State.Rooted'), 'UnknownTag')
  code(actor.send({ tag: 'Event.Miss' }), 'UnknownTag')
  ok(actor.send({ tag: 'Event.Hit' }))
  code(actor.apply('Stun', { setByCaller: { 'Data.Damag': 1 } }), 'UnknownTag')
  code(actor.addTagStack('Charge'), 'UnknownTag')
})
test('ATTR-01 range updates preserve effects, cooldown and subscriptions', () => {
  const { actor, session } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      modifiers: [mod('Health', 30)],
    }),
    effect('Clock', {
      durationType: 'Duration',
      duration: scalar(2),
      grantedTags: ['Cooldown.X'],
    }),
  ])
  const buff = added(actor, 'Buff')
  added(actor, 'Clock')
  let notices = 0
  ok(actor.observe(() => notices++))
  ok(actor.setAttributeRange('Health', 0, 150))
  assert.equal(current(actor), 130)
  ok(actor.setBase('Health', 140))
  assert.equal(current(actor), 150)
  ok(actor.removeEffect(buff))
  assert.equal(current(actor), 140)
  assert.equal(actor.snapshot().tags.Cooldown, 1)
  ok(session.advance(2))
  assert.equal(actor.snapshot().tags.Cooldown, undefined)
  assert.ok(notices > 0)
})
for (const steps of [1, 3, 10])
  test(`TIME-01 independent periods include expiry across ${steps} subdivisions`, () => {
    const { actor, session } = setup([
      effect('Burn', {
        durationType: 'Duration',
        duration: scalar(1),
        period: scalar(0.1),
        modifiers: [mod('Health', -1)],
      }),
    ])
    const events: string[] = []
    ok(
      actor.observe((n) => {
        if (n.tag === 'Executed' || n.tag === 'EffectRemoved') events.push(n.tag)
      }),
    )
    added(actor, 'Burn')
    for (let i = 0; i < steps; i++) ok(session.advance(1 / steps))
    assert.equal(current(actor), 90)
    assert.equal(actor.snapshot().effects.length, 0)
    assert.deepEqual(events, [...Array(10).fill('Executed'), 'EffectRemoved'])
  })
test('TIME-01 budget/invalid time rejects before any state change', () => {
  const { actor, session } = setup(
    [
      effect('Burn', {
        durationType: 'Infinite',
        period: scalar(0.1),
        modifiers: [mod('Health', -1)],
      }),
    ],
    undefined,
    { maxPeriodicExecutionsPerAdvance: 3 },
  )
  added(actor, 'Burn')
  const before = actor.snapshot()
  code(session.advance(1), 'TimeBudgetExceeded')
  code(session.advance(-1), 'NegativeTime')
  code(session.advance(Infinity), 'InvalidNumber')
  assert.deepEqual(actor.snapshot(), before)
})
test('TIME-01 later-owner new effects cannot consume this advance; paused owners keep time', () => {
  const { actor, session } = setup([
    effect('Burn', {
      durationType: 'Duration',
      duration: scalar(1),
      period: scalar(0.5),
      modifiers: [mod('Health', -1)],
    }),
  ])
  const later = ok(session.createSystem(['Stats']))
  let applied = false
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed' && !applied) {
        applied = true
        added(later, 'Burn')
      }
    }),
  )
  added(actor, 'Burn')
  ok(session.advance(1))
  assert.equal(current(actor), 98)
  assert.equal(current(later), 100)
  ok(actor.setPaused(true))
  ok(session.advance(0.5))
  assert.equal(current(later), 99)
  assert.equal(actor.time, 1)
})
test('STATE-02 automatic invalid expiry faults and cleans the entire session', () => {
  const { actor, session } = setup([
    effect('Two', {
      durationType: 'Duration',
      duration: scalar(1),
      modifiers: [mod('Attack', 2, 'DivideAdditive')],
    }),
    effect('Zero', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 0, 'DivideAdditive')],
    }),
  ])
  added(actor, 'Two')
  added(actor, 'Zero')
  code(session.advance(1), 'InvalidDivisor')
  assert.equal(session.status, 'Faulted')
  assert.equal(actor.time, 1)
  assert.equal(actor.snapshot().effects.length, 0)
})
test('EVENT-01 dispatch snapshots, unsubscribe, stable order and deferred additions', () => {
  const source = new EventSource<{ tag: string }>(),
    trace: string[] = []
  let unB = () => {}
  ok(
    source.subscribe(
      'E',
      () => {
        trace.push('a')
        unB()
        ok(source.subscribe('E', () => trace.push('new')))
      },
      -1,
    ),
  )
  unB = ok(source.subscribe('E', () => trace.push('b')))
  ok(source.subscribe('E', () => trace.push('c')))
  ok(source.publish({ tag: 'E.Child' }))
  assert.deepEqual(trace, ['a', 'c'])
  trace.length = 0
  ok(source.publish({ tag: 'E' }))
  assert.deepEqual(trace, ['a', 'c', 'new'])
})
test('ERROR-01 observer failure reports committed success and still calls later observers', () => {
  const { actor } = setup([effect('Hit', { durationType: 'Instant', modifiers: [mod('Health', -5)] })])
  let called = 0
  ok(
    actor.observe(() => {
      throw Error('observer')
    }),
  )
  ok(actor.observe(() => called++))
  const result = actor.apply('Hit')
  ok(result)
  assert.equal(result.stateCommitted, true)
  assert.ok(result.notificationErrors.length)
  assert.equal(current(actor), 95)
  assert.ok(called > 0)
})
test('ABILITY-02 Activated observers can cancel before body, including nested activation', () => {
  const trace: string[] = []
  const { actor } = setup([ability('Hit')], () => trace.push('body'))
  const grant = ok(actor.grant('Hit'))
  ok(
    actor.observe((n) => {
      trace.push(n.tag)
      if (n.tag === 'Activated')
        ok(actor.cancel((n.payload as { activation: Handle<'Activation'> }).activation))
    }),
  )
  ok(actor.tryActivate(grant))
  assert.equal(trace.includes('body'), false)
  assert.ok(trace.indexOf('Activated') < trace.indexOf('Ended'))
  trace.length = 0
  let nested = false
  ok(
    actor.observe((n) => {
      if (n.tag === 'TagCountChanged' && !nested) {
        nested = true
        ok(actor.tryActivate(grant))
        trace.push('after-request')
      }
    }),
  )
  ok(actor.addTag('State.Start'))
  assert.ok(trace.indexOf('after-request') < trace.indexOf('Activated'))
  assert.equal(trace.includes('body'), false)
})
test('ABILITY-03 explicit/partial Commit, cost and cooldown shortages collected independently', () => {
  let context!: AbilityContext
  const { actor, session } = setup(
    [
      effect('Cooldown', {
        durationType: 'Duration',
        duration: scalar(2),
        grantedTags: ['Cooldown.Hit'],
      }),
      ability('Hit', {
        costs: [{ attribute: 'Mana', amount: 5 }],
        cooldown: 'Cooldown',
      }),
    ],
    (c) => {
      context = c
    },
  )
  const grant = ok(actor.grant('Hit'))
  const activation = ok(actor.tryActivate(grant))
  assert.equal(current(actor, 'Mana'), 8)
  ok(context.commit('Shot', ['Cooldown']))
  assert.equal(current(actor, 'Mana'), 8)
  const receipt = ok(context.commit('Shot', ['Cost', 'Cooldown']))
  assert.equal(receipt.costs[0]!.baseSpent, 5)
  assert.equal(current(actor, 'Mana'), 3)
  const version = actor.commitVersion
  ok(context.commit('Shot'))
  assert.equal(actor.commitVersion, version)
  ok(context.end())
  const check = ok(actor.canActivate(grant))
  assert.deepEqual(
    check.failures.map((f) => f.code),
    ['InsufficientResource', 'Cooldown'],
  )
  ok(actor.commit(activation, 'Shot'))
  code(actor.commit(activation, 'Other'), 'InvalidActivation')
  ok(session.advance(2))
  assert.deepEqual(
    ok(actor.canActivate(grant)).failures.map((f) => f.code),
    ['InsufficientResource'],
  )
})
test('ABILITY-03 failed cooldown application cannot charge cost', () => {
  const { actor } = setup([
    effect('Cooldown', {
      durationType: 'Duration',
      duration: scalar(1),
      grantedTags: ['Cooldown.Hit'],
      modifiers: [mod('Attack', 0, 'DivideAdditive')],
    }),
    ability('Hit', {
      costs: [{ attribute: 'Mana', amount: 2 }],
      cooldown: 'Cooldown',
    }),
  ])
  const activation = ok(actor.tryActivate(ok(actor.grant('Hit'))))
  const before = actor.snapshot()
  code(actor.commit(activation, 'Shot'), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
})
test('ABILITY-04 revoke blocks late commands; RemoveOnEnd keeps the active execution', () => {
  let context!: AbilityContext
  const { actor } = setup(
    [
      ability('Hit'),
      effect('Damage', {
        durationType: 'Instant',
        modifiers: [mod('Health', -5)],
      }),
    ],
    (c) => {
      context = c
    },
  )
  const grant = ok(actor.grant('Hit'))
  ok(actor.tryActivate(grant))
  ok(actor.revoke(grant, 'RemoveOnEnd'))
  assert.equal(ok(actor.canActivate(grant)).allowed, false)
  ok(context.apply('Damage'))
  ok(context.end())
  assert.equal(actor.snapshot().abilities.length, 0)
  code(context.apply('Damage'), 'InvalidActivation')
})
test('LIFE-01 external repeated tasks clean up on revoke or source disposal', () => {
  let context!: AbilityContext
  const { actor } = setup([ability('Passive')], (c) => {
    context = c
  })
  const grant = ok(actor.grant('Passive'))
  ok(actor.tryActivate(grant))
  const source = new EventSource<{ tag: string }>()
  let received = 0
  const task = ok(context.waitEvent(source, 'Combat', () => received++, true))
  ok(source.publish({ tag: 'Combat.Hit' }))
  ok(source.publish({ tag: 'Combat.Hit' }))
  assert.equal(received, 2)
  ok(actor.revoke(grant))
  assert.equal(source.subscriptionCount, 0)
  assert.equal(task.state, 'Cancelled')
  const scope = new Scope(),
    single = new WaitEventTask(source, 'Combat', () => received++)
  ok(single.start(scope))
  ok(source.publish({ tag: 'Combat' }))
  assert.equal(single.state, 'Completed')
  assert.equal(scope.size, 0)
  const repeated = new WaitEventTask(source, 'Combat', () => {}, true)
  ok(repeated.start(scope))
  ok(source.dispose())
  assert.equal(repeated.state, 'Cancelled')
  assert.equal(scope.size, 0)
})
test('LIFE-01 failing cleanup cannot leak other resources', () => {
  const scope = new Scope(),
    trace: number[] = []
  ok(scope.own(() => trace.push(1)))
  ok(
    scope.own(() => {
      throw Error('cleanup')
    }),
  )
  ok(scope.own(() => trace.push(3)))
  assert.equal(scope.close().length, 1)
  assert.deepEqual(trace, [3, 1])
  assert.equal(scope.size, 0)
  assert.deepEqual(scope.close(), [])
})
test('CONF-01 language-independent fixture: final period before expiry', () => {
  const fixture: CoreFixture = JSON.parse(
    readFileSync(new URL('./fixtures/period-includes-expiry.json', import.meta.url), 'utf8'),
  )
  runFixture(fixture)
  runFixture({
    ...fixture,
    commands: [
      fixture.commands[0]!,
      { op: 'advance', seconds: 0.1, repeat: 99 },
      { op: 'expectTag', target: 'target', tag: 'State.Burning', count: 1 },
      { op: 'advance', seconds: 0.1 },
    ],
  })
})
test('ABILITY-02 rejected activation exposes every failure without parsing message text', () => {
  const { actor } = setup([
    effect('Cooldown', {
      durationType: 'Duration',
      duration: scalar(1),
      grantedTags: ['Cooldown.Hit'],
    }),
    ability('Hit', {
      costs: [{ attribute: 'Mana', amount: 9 }],
      cooldown: 'Cooldown',
    }),
  ])
  added(actor, 'Cooldown')
  const result = actor.tryActivate(ok(actor.grant('Hit')))
  assert.equal(result.status, 'Rejected')
  assert.deepEqual(
    result.failures.map((f) => f.code),
    ['InsufficientResource', 'Cooldown'],
  )
})
test('DATA-01 system identity is unique across sessions', () => {
  const definition = effect('Buff', { durationType: 'Infinite' })
  const a = setup([definition]),
    b = setup([definition])
  code(b.actor.removeEffect(added(a.actor, 'Buff')), 'ForeignHandle')
})
test('ATTR-01 lowering a static maximum persists through later mutations', () => {
  const { actor } = setup()
  ok(actor.setAttributeRange('Health', undefined, 50))
  ok(actor.setBase('Health', 99))
  assert.equal(current(actor), 50)
  ok(actor.setAttributeRange('Health', undefined, undefined))
  ok(actor.setBase('Health', -1))
  assert.equal(current(actor), -1)
})
test('DATA-02 non-JSON extension parameters cannot enter a prepared registry', () => {
  const registry = new DefinitionRegistry()
  code(
    registry.prepare(
      ability('Bad', {
        implementation: {
          kind: 'Ability',
          id: 'test.ability',
          version: 1,
          parameters: { n: Infinity },
        },
      }),
    ),
    'InvalidNumber',
  )
})
test('NUM-01 double precision and overflow are checked before publishing changes', () => {
  const { actor } = setup([
    effect('One', {
      durationType: 'Instant',
      modifiers: [mod('Health', -0.125)],
    }),
    effect('Overflow', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', Number.MAX_VALUE, 'Multiply')],
    }),
  ])
  ok(actor.setAttributeRange('Health'))
  ok(actor.setBase('Health', 1e12 + 0.125))
  ok(actor.apply('One'))
  assert.equal(current(actor), 1e12)
  const before = actor.snapshot()
  code(actor.apply('Overflow'), 'InvalidNumber')
  assert.deepEqual(actor.snapshot(), before)
})
test('TIME-01 removal during a periodic callback cancels cached recipients', () => {
  const { actor, session } = setup([
    effect('Burn', {
      durationType: 'Infinite',
      period: scalar(0.1),
      modifiers: [mod('Health', -1)],
    }),
  ])
  const first = added(actor, 'Burn'),
    second = added(actor, 'Burn')
  let executions = 0
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed') {
        executions++
        ok(actor.removeEffect(first))
        ok(actor.removeEffect(second))
      }
    }),
  )
  ok(session.advance(1))
  assert.equal(executions, 1)
  assert.equal(current(actor), 99)
})
test('TIME-01 reentrant advance is rejected without disrupting the outer command', () => {
  const { actor, session } = setup([
    effect('Burn', {
      durationType: 'Duration',
      duration: scalar(1),
      period: scalar(1),
      modifiers: [mod('Health', -1)],
    }),
  ])
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed') code(session.advance(1), 'ReentrantAdvance')
    }),
  )
  added(actor, 'Burn')
  ok(session.advance(1))
  assert.equal(actor.time, 1)
  assert.equal(current(actor), 99)
})
test('ABILITY-01 parallel activations own separate tasks and survive peer cancellation', () => {
  const contexts: AbilityContext[] = [],
    source = new EventSource<{ tag: string }>()
  const { actor } = setup([ability('Passive', { concurrency: 'Parallel' })], (c) => contexts.push(c))
  const grant = ok(actor.grant('Passive')),
    first = ok(actor.tryActivate(grant)),
    second = ok(actor.tryActivate(grant))
  let received = 0
  for (const c of contexts) ok(c.waitEvent(source, 'Hit', () => received++, true))
  ok(actor.cancel(first))
  assert.equal(source.subscriptionCount, 1)
  ok(source.publish({ tag: 'Hit' }))
  assert.equal(received, 1)
  ok(actor.end(second))
  assert.equal(source.subscriptionCount, 0)
})
test('ERROR-01 ability body failure ends its scope but does not undo committed cost', () => {
  const { actor } = setup(
    [
      ability('Hit', {
        costs: [{ attribute: 'Mana', amount: 2 }],
        ownedTags: ['State.Casting'],
      }),
    ],
    (c) => {
      ok(c.commit('Hit', ['Cost']))
      throw Error('body')
    },
  )
  const result = actor.tryActivate(ok(actor.grant('Hit')))
  ok(result)
  assert.equal(current(actor, 'Mana'), 6)
  assert.equal(actor.snapshot().tags['State.Casting'], undefined)
  assert.equal(actor.snapshot().activations.length, 0)
  assert.ok(result.notificationErrors.length)
})
test('ERROR-01 notification cycles terminate in a cleaned faulted session', () => {
  const { actor, session } = setup([], undefined, {
    maxNotificationsPerDrain: 12,
  })
  ok(
    actor.observe((n) => {
      if (n.tag === 'TagCountChanged') actor.addTag('Loop')
    }),
  )
  const result = actor.addTag('Loop')
  ok(result)
  assert.equal(session.status, 'Faulted')
  assert.deepEqual(actor.snapshot().tags, {})
  assert.ok(result.notificationErrors.some((e) => e.code === 'NotificationLimitExceeded'))
})
test('LIFE-01 synchronous completion releases the late subscription token', () => {
  class ImmediateSource extends EventSource<{ tag: string }> {
    override subscribe(
      eventTag: string,
      callback: (event: { tag: string }) => void,
      order = 0,
      close?: () => void,
    ) {
      const result = super.subscribe(eventTag, callback, order, close)
      callback({ tag: eventTag })
      return result
    }
  }
  const source = new ImmediateSource(),
    scope = new Scope()
  let received = 0
  const task = new WaitEventTask(source, 'Hit', () => received++)
  ok(task.start(scope))
  assert.equal(task.state, 'Completed')
  assert.equal(received, 1)
  assert.equal(scope.size, 0)
  assert.equal(source.subscriptionCount, 0)
})
test('LIFE-01 invalid subscriptions fail without leaving a running task', () => {
  const source = new EventSource<{ tag: string }>(),
    scope = new Scope()
  const task = new WaitEventTask(source, 'Bad..Tag', () => {})
  code(task.start(scope), 'InvalidTag')
  assert.equal(task.state, 'Failed')
  assert.equal(scope.size, 0)
})
test('MAG-02 target conditions are live while source tag conditions use their capture', () => {
  const { actor, session } = setup([
    effect('Conditional', {
      durationType: 'Infinite',
      modifiers: [
        {
          ...mod('Attack', 5),
          source: { op: 'All', tags: ['Source.Ready'] },
          target: { op: 'All', tags: ['Target.Ready'] },
        },
      ],
    }),
  ])
  const source = ok(session.createSystem(['Stats']))
  const sourceTag = ok(source.addTag('Source.Ready'))
  const capture = ok(source.captureSource('Conditional'))
  ok(source.removeTag(sourceTag))
  ok(actor.apply('Conditional', { sourceCapture: capture }))
  assert.equal(current(actor, 'Attack'), 10)
  const targetTag = ok(actor.addTag('Target.Ready'))
  assert.equal(current(actor, 'Attack'), 15)
  ok(actor.removeTag(targetTag))
  assert.equal(current(actor, 'Attack'), 10)
})

test('fixture aliases follow a grant through commit, cancellation, and revocation', () => {
  runFixture({
    schemaVersion: 1,
    profiles: [],
    randomValues: [],
    definitions: [
      {
        schemaVersion: 1,
        kind: 'Ability',
        id: 'Shot',
        data: {
          implementation: { kind: 'Ability', id: 'fixture.wait', version: 1 },
          costs: [{ attribute: 'Mana', amount: 2 }],
        },
      },
    ],
    initialState: {
      actors: [{ id: 'hero', attributes: [{ id: 'Mana', base: 5 }] }],
    },
    commands: [
      { op: 'grant', target: 'hero', definition: 'Shot', as: 'weapon' },
      { op: 'activate', target: 'hero', ability: 'weapon', as: 'shot' },
      { op: 'commit', target: 'hero', activation: 'shot', key: 'Fire' },
      { op: 'cancel', target: 'hero', activation: 'shot' },
      { op: 'revoke', target: 'hero', ability: 'weapon' },
    ],
    expected: {
      attributes: { hero: { Mana: { base: 3, current: 3 } } },
      activeEffects: [],
      traceProjection: ['shot:Activated', 'shot:Committed', 'shot:Ended'],
    },
  })
})
