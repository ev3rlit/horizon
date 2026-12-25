import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  AbilityRuntime,
  type AbilitySystem,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'
import {
  createGasProfiles,
  GAS_PROFILES,
  consume,
  consumeUpTo,
  planBonusThenBase,
} from '../../packages/engine/src/gameplay/index.js'
function ok<T>(r: Result<T>): T {
  assert.equal(r.status, 'Succeeded', JSON.stringify(r))
  if (r.status !== 'Succeeded') throw Error()
  return r.value
}
function code(r: Result<unknown>, expected: string) {
  assert.notEqual(r.status, 'Succeeded')
  assert.ok(
    r.failures.some((f) => f.code === expected),
    JSON.stringify(r),
  )
}
const scalar = (value: number) => ({ kind: 'Scalar', value })
const ref = (kind: string, id: string, parameters: Record<string, unknown> = {}) => ({
  kind,
  id,
  version: 1,
  parameters,
})
const effect = (id: string, data: Record<string, unknown>) => ({
  schemaVersion: 1,
  kind: 'Effect',
  id,
  data,
})
const mod = (attribute: string, value: number, operation = 'Add') => ({
  attribute,
  operation,
  magnitude: scalar(value),
})
const custom = (id: string, p: Record<string, unknown>) => ({
  kind: 'Custom',
  extension: ref('MagnitudeCalculation', id, p),
})
const hit = (id = 'Hit', parameters: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  effect(id, {
    durationType: 'Instant',
    executions: [
      ref('ExecutionCalculation', 'gas.damage', {
        output: 'Damage',
        amount: 20,
        ...parameters,
      }),
    ],
    ...data,
  })
const heal = (id = 'Heal', parameters: Record<string, unknown> = {}) =>
  effect(id, {
    durationType: 'Instant',
    executions: [
      ref('ExecutionCalculation', 'gas.heal', {
        output: 'Healing',
        amount: 20,
        ...parameters,
      }),
    ],
  })
function setup(
  defs: unknown[] = [],
  settings: {
    health?: Record<string, unknown>
    mitigation?: Record<string, unknown>
    attributes?: unknown[]
    random?: () => number
  } = {},
) {
  const profiles = createGasProfiles(GAS_PROFILES),
    registry = new DefinitionRegistry()
  const rules = [
    ref('AttributeRule', 'gas.health', {
      health: 'Health',
      damage: 'Damage',
      healing: 'Healing',
      shield: 'Shield',
      damagedEvent: 'Damage.Taken',
      damageDealtEvent: 'Damage.Dealt',
      depletedEvent: 'Health.Depleted',
      restoredEvent: 'Health.Restored',
      ...settings.health,
    }),
    ...(settings.mitigation
      ? [
          ref('AttributeRule', 'gas.damage-mitigation', {
            damage: 'Damage',
            ...settings.mitigation,
          }),
        ]
      : []),
  ]
  const base = [
    { id: 'Health', base: 100, min: 0, max: 100 },
    { id: 'Shield', base: 0, min: 0, max: 50 },
    { id: 'Mana', base: 10, min: 0, max: 100 },
    { id: 'Attack', base: 10 },
    { id: 'Armor', base: 100 },
    { id: 'Penetration', base: 0 },
    { id: 'Reduction', base: 0 },
    { id: 'Flat', base: 0 },
    { id: 'Chance', base: 0 },
    { id: 'Critical', base: 2 },
    { id: 'Lifesteal', base: 0.2 },
    { id: 'Damage', kind: 'Meta', rules },
    { id: 'Healing', kind: 'Meta' },
  ]
  const overrides = new Map((settings.attributes ?? []).map((a) => [(a as { id: string }).id, a]))
  const attributes = [
    ...base.map((a) => overrides.get(a.id) ?? a),
    ...(settings.attributes ?? []).filter((a) => !base.some((b) => b.id === (a as { id: string }).id)),
  ]
  ok(
    registry.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: { attributes },
    }),
  )
  for (const d of defs) ok(registry.prepare(d))
  const session = ok(
    AbilityRuntime.create(registry, profiles.abilities, {
      extensions: profiles.extensions,
      random: settings.random,
    }),
  )
  return { registry, session, actor: ok(session.createSystem(['Stats'])) }
}
const value = (a: AbilitySystem, id = 'Health') => a.snapshot().attributes[id]!.current
function added(a: AbilitySystem, id: string) {
  const r = ok(a.apply(id))
  if (r.kind !== 'Added') throw Error('Expected persistent effect')
  return r
}

test('X-REG-01 profiles are opt-in, selected independently and reject duplicates', () => {
  const empty = createGasProfiles()
  assert.deepEqual(Object.keys(empty.abilities), [])
  assert.deepEqual(Object.keys(empty.extensions.executions ?? {}), [])
  assert.throws(() => createGasProfiles(['gas.damage', 'gas.damage']))
  const only = createGasProfiles(['gas.heal'])
  assert.deepEqual(Object.keys(only.extensions.executions!), ['gas.heal'])
  const registry = new DefinitionRegistry()
  ok(registry.prepare(hit()))
  code(AbilityRuntime.create(registry), 'UnknownExtension')
})
test('X-REG-01 unknown parameters and invalid critical pairs fail before a session can run', () => {
  for (const parameters of [
    { unknown: 1 },
    { criticalChanceAttribute: 'Chance' },
    { criticalTag: 'Critical' },
    { minimum: -1 },
    { minimum: 10, maximum: 2 },
  ]) {
    const registry = new DefinitionRegistry(),
      profiles = createGasProfiles(['gas.damage'])
    ok(registry.prepare(hit('Bad', parameters)))
    assert.notEqual(
      AbilityRuntime.create(registry, {}, { extensions: profiles.extensions }).status,
      'Succeeded',
    )
  }
})
test('X-MAG-01 reciprocal validates denominator and applies outer clamp', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      modifiers: [
        {
          attribute: 'Mana',
          operation: 'Add',
          magnitude: {
            ...custom('gas.attribute-reciprocal', {
              attribute: 'Attack',
              from: 'Target',
              numerator: 10,
            }),
            minimum: 2,
          },
        },
      ],
    }),
    effect('Bad', {
      durationType: 'Instant',
      modifiers: [
        {
          attribute: 'Mana',
          operation: 'Add',
          magnitude: custom('gas.attribute-reciprocal', {
            attribute: 'Shield',
            from: 'Target',
          }),
        },
      ],
    }),
  ])
  added(actor, 'Buff')
  assert.equal(value(actor, 'Mana'), 12)
  const before = actor.snapshot()
  code(actor.apply('Bad'), 'InvalidDenominator')
  assert.deepEqual(actor.snapshot(), before)
})
test('X-MAG-02 Source tag and exact TagStack snapshots survive later source changes', () => {
  const { actor, session } = setup([
    effect('Counter', {
      durationType: 'Instant',
      modifiers: [
        {
          attribute: 'Mana',
          operation: 'Add',
          magnitude: custom('gas.tag-count', {
            tag: 'Ready',
            from: 'Source',
            perCount: 2,
          }),
        },
        {
          attribute: 'Mana',
          operation: 'Add',
          magnitude: custom('gas.tag-count', {
            tag: 'Ammo',
            from: 'Source',
            counter: 'Stack',
          }),
        },
      ],
    }),
  ])
  const source = ok(session.createSystem(['Stats']))
  const t = ok(source.addTag('Ready.Child'))
  ok(source.setTagStack('Ammo', 3))
  ok(source.setTagStack('Ammo.Child', 100))
  const capture = ok(source.captureSource('Counter'))
  ok(source.removeTag(t))
  ok(source.setTagStack('Ammo', 9))
  ok(actor.apply('Counter', { sourceCapture: capture }))
  assert.equal(value(actor, 'Mana'), 15)
})
test('X-MAG-01/02 AtExecution modifiers reevaluate while nonperiodic live captures are rejected', () => {
  const { actor, session } = setup([
    effect('Ticks', {
      durationType: 'Duration',
      duration: scalar(2),
      period: scalar(1),
      modifiers: [
        {
          attribute: 'Mana',
          operation: 'Add',
          magnitude: custom('gas.tag-count', {
            tag: 'Ammo',
            from: 'Target',
            counter: 'Stack',
            capture: 'AtExecution',
          }),
        },
      ],
    }),
  ])
  ok(actor.setTagStack('Ammo', 2))
  added(actor, 'Ticks')
  ok(session.advance(1))
  assert.equal(value(actor, 'Mana'), 12)
  ok(actor.setTagStack('Ammo', 3))
  ok(session.advance(1))
  assert.equal(value(actor, 'Mana'), 15)
  const registry = new DefinitionRegistry(),
    profiles = createGasProfiles(['gas.tag-count'])
  ok(
    registry.prepare(
      effect('Live', {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Mana',
            operation: 'Add',
            magnitude: custom('gas.tag-count', {
              tag: 'Ammo',
              from: 'Target',
              capture: 'AtExecution',
            }),
          },
        ],
      }),
    ),
  )
  code(AbilityRuntime.create(registry, {}, { extensions: profiles.extensions }), 'InvalidCaptureMode')
})
test('X-RESOURCE-01 capped Current consumption burns hidden Add before Base and never restores on removal', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      modifiers: [mod('Health', 30)],
    }),
  ])
  const buff = added(actor, 'Buff')
  const consumed = ok(consume(actor, 'Health', 10))
  assert.equal(consumed.consumed, 10)
  assert.equal(consumed.receipt.base.Health, 10)
  assert.equal(consumed.receipt.contributions[0]!.amount, 30)
  assert.equal(value(actor), 90)
  ok(actor.removeEffect(buff.effectHandle))
  assert.equal(value(actor), 90)
})
test('X-RESOURCE-01 consumed stack entries remain independent on removal and reapplication', () => {
  const { actor } = setup(
    [
      effect('Buff', {
        durationType: 'Infinite',
        stacking: { grouping: 'ByTarget', maxStacks: 3 },
        modifiers: [mod('Mana', 5)],
      }),
    ],
    { attributes: [{ id: 'Mana', base: 0, min: 0 }] },
  )
  const one = added(actor, 'Buff'),
    two = ok(actor.apply('Buff'))
  if (two.kind !== 'Stacked') throw Error()
  ok(consume(actor, 'Mana', 7))
  assert.equal(value(actor, 'Mana'), 3)
  ok(actor.removeContribution(one.contributionHandle))
  assert.equal(value(actor, 'Mana'), 3)
  ok(actor.apply('Buff'))
  assert.equal(value(actor, 'Mana'), 8)
  ok(actor.removeContribution(two.contributionHandle))
  assert.equal(value(actor, 'Mana'), 5)
})
test('X-RESOURCE-01 inhibition does not replenish consumed bonuses and identity multipliers are unsupported', () => {
  const { actor } = setup(
    [
      effect('Buff', {
        durationType: 'Infinite',
        ongoing: { op: 'All', tags: ['Ready'] },
        modifiers: [mod('Mana', 10)],
      }),
      effect('Multiply', {
        durationType: 'Infinite',
        modifiers: [mod('Mana', 1, 'Multiply')],
      }),
    ],
    { attributes: [{ id: 'Mana', base: 5, min: 0 }] },
  )
  const ready = ok(actor.addTag('Ready'))
  added(actor, 'Buff')
  ok(consume(actor, 'Mana', 7))
  assert.equal(value(actor, 'Mana'), 8)
  ok(actor.removeTag(ready))
  assert.equal(value(actor, 'Mana'), 5)
  ok(actor.addTag('Ready'))
  assert.equal(value(actor, 'Mana'), 8)
  added(actor, 'Multiply')
  const before = actor.snapshot()
  code(consume(actor, 'Mana', 1), 'UnsupportedSpend')
  assert.deepEqual(actor.snapshot(), before)
})
test('X-RESOURCE-01 partial consumption honors positive minimum and zero requests are no-ops', () => {
  const { actor } = setup(
    [
      effect('Buff', {
        durationType: 'Infinite',
        modifiers: [mod('Mana', 10)],
      }),
    ],
    { attributes: [{ id: 'Mana', base: 2, min: 2 }] },
  )
  added(actor, 'Buff')
  const before = actor.snapshot()
  code(consume(actor, 'Mana', 11), 'InsufficientResource')
  assert.deepEqual(actor.snapshot(), before)
  assert.equal(ok(consumeUpTo(actor, 'Mana', 100)).consumed, 10)
  assert.equal(value(actor, 'Mana'), 2)
  const version = actor.commitVersion
  ok(consumeUpTo(actor, 'Mana', 0))
  assert.equal(actor.commitVersion, version)
})
test('X-RESOURCE-01 multi-resource insufficient cost rolls back every contribution', () => {
  const ability = {
    schemaVersion: 1,
    kind: 'Ability',
    id: 'Spend',
    data: {
      implementation: { kind: 'Ability', id: 'noop', version: 1 },
      costs: [
        { attribute: 'Mana', amount: 12 },
        { attribute: 'Health', amount: 200 },
      ],
      spendPolicy: ref('ResourceSpendPolicy', 'gas.bonus-then-base'),
    },
  }
  const profiles = createGasProfiles(['gas.bonus-then-base']),
    r = new DefinitionRegistry()
  ok(
    r.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: {
        attributes: [
          { id: 'Mana', base: 5, min: 0 },
          { id: 'Health', base: 100, min: 0 },
        ],
      },
    }),
  )
  ok(
    r.prepare(
      effect('Buff', {
        durationType: 'Infinite',
        modifiers: [mod('Mana', 10)],
      }),
    ),
  )
  ok(r.prepare(ability))
  const s = ok(AbilityRuntime.create(r, { noop: () => {} }, { extensions: profiles.extensions })),
    a = ok(s.createSystem(['Stats']))
  added(a, 'Buff')
  const grant = ok(a.grant('Spend')),
    before = a.snapshot()
  code(a.tryActivate(grant), 'InsufficientResource')
  assert.deepEqual(a.snapshot(), before)
  assert.equal(ok(a.resources()).contributions[0]!.remaining, 10)
})
test('X-RESOURCE-01 BonusThenBase Commit and RestoreContributions distinguish live and expired owners', () => {
  const profiles = createGasProfiles(['gas.bonus-then-base']),
    r = new DefinitionRegistry()
  for (const d of [
    {
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: { attributes: [{ id: 'Mana', base: 5, min: 0 }] },
    },
    effect('Buff', { durationType: 'Infinite', modifiers: [mod('Mana', 10)] }),
    {
      schemaVersion: 1,
      kind: 'Ability',
      id: 'Spend',
      data: {
        implementation: { kind: 'Ability', id: 'noop', version: 1 },
        concurrency: 'Parallel',
        costs: [{ attribute: 'Mana', amount: 12 }],
        spendPolicy: ref('ResourceSpendPolicy', 'gas.bonus-then-base'),
        compensation: ref('CompensationPolicy', 'gas.restore-contributions'),
      },
    },
  ])
    ok(r.prepare(d))
  const s = ok(AbilityRuntime.create(r, { noop: () => {} }, { extensions: profiles.extensions })),
    a = ok(s.createSystem(['Stats'])),
    buff = added(a, 'Buff'),
    g = ok(a.grant('Spend')),
    act = ok(a.tryActivate(g))
  const paid = ok(a.commit(act, 'Cost', ['Cost']))
  assert.equal(value(a, 'Mana'), 3)
  assert.equal(paid.costs[0]!.baseSpent, 2)
  assert.equal(paid.contributionCosts[0]!.amount, 10)
  ok(a.removeEffect(buff.effectHandle))
  const refund = ok(a.compensate(act, 'Cost', 'Refund'))
  assert.equal(value(a, 'Mana'), 5)
  assert.equal(refund.unavailableContributions[0]!.amount, 10)
  assert.equal(refund.restoredContributions.length, 0)
  ok(a.compensate(act, 'Cost', 'Refund'))
  assert.equal(value(a, 'Mana'), 5)
  added(a, 'Buff')
  const other = ok(a.tryActivate(g))
  ok(a.commit(other, 'Cost', ['Cost']))
  ok(a.compensate(other, 'Cost', 'Refund'))
  assert.equal(value(a, 'Mana'), 15)
})
test('X-COMBAT-01 fixed/source/target/multiplier terms use exactly one stack and period scale', () => {
  const { actor, session } = setup([
    hit(
      'Dot',
      {
        amount: 2,
        sourceAttribute: 'Attack',
        sourceScale: 1,
        targetAttribute: 'Mana',
        targetScale: 1,
        multiplierAttributes: ['Critical'],
        scaleByPeriod: true,
      },
      {
        durationType: 'Duration',
        duration: scalar(1),
        period: scalar(0.5),
        stacking: { grouping: 'ByTarget', maxStacks: 2 },
      },
    ),
  ])
  const source = ok(session.createSystem(['Stats']))
  ok(actor.apply('Dot', { source }))
  ok(actor.apply('Dot', { source }))
  ok(session.advance(0.5))
  assert.equal(value(actor), 56)
  ok(session.advance(0.5))
  assert.equal(value(actor), 12)
})
test('X-COMBAT-01 source is captured, target capture mode explicitly selects snapshot or current', () => {
  const { actor, session } = setup([
    hit(
      'Snapshot',
      { amount: 0, sourceAttribute: 'Attack', targetAttribute: 'Mana' },
      { durationType: 'Duration', duration: scalar(1), period: scalar(1) },
    ),
    hit(
      'Live',
      { amount: 0, targetAttribute: 'Mana', targetCapture: 'AtExecution' },
      { durationType: 'Duration', duration: scalar(1), period: scalar(1) },
    ),
  ])
  const source = ok(session.createSystem(['Stats']))
  ok(actor.apply('Snapshot', { source }))
  ok(actor.apply('Live'))
  ok(source.setBase('Attack', 99))
  ok(actor.setBase('Mana', 20))
  ok(session.advance(1))
  assert.equal(value(actor), 60)
})
test('X-COMBAT-01 critical chances 0 and 1 each consume one RNG value and clamp after critical', () => {
  let rolls = 0
  const { actor, session } = setup(
    [
      hit('Critical', {
        amount: 20,
        criticalChanceAttribute: 'Chance',
        criticalMultiplierAttribute: 'Critical',
        criticalTag: 'Result.Critical',
        maximum: 30,
      }),
    ],
    {
      random: () => {
        rolls++
        return 0.5
      },
    },
  )
  const source = ok(session.createSystem(['Stats']))
  ok(actor.apply('Critical', { source }))
  assert.equal(value(actor), 80)
  ok(source.setBase('Chance', 1))
  let report: unknown
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed') report = n.payload
    }),
  )
  ok(actor.apply('Critical', { source }))
  assert.equal(value(actor), 50)
  assert.equal(rolls, 2)
  assert.ok((report as { resultTags: string[] }).resultTags.includes('Result.Critical'))
})
test('X-COMBAT-01 rejects negative Meta output signs and nonperiodic per-second definitions before mutation', () => {
  const { actor } = setup([
    hit('Negative', { outputSign: 'Negative' }),
    hit('Rate', { scaleByPeriod: true }),
  ])
  const before = actor.snapshot()
  code(actor.apply('Negative'), 'InvalidParameter')
  code(actor.apply('Rate'), 'InvalidParameter')
  assert.deepEqual(actor.snapshot(), before)
})
test('X-COMBAT-02 armor K halves damage; shielding and actual damage events include absorption', () => {
  const { actor, session } = setup([hit('Hit', { amount: 40 })], {
    mitigation: { armor: 'Armor' },
    attributes: [
      { id: 'Health', base: 30, min: 0, max: 100 },
      { id: 'Shield', base: 5, min: 0, max: 50 },
    ],
  })
  const source = ok(session.createSystem(['Stats']))
  let dealt = 0
  ok(
    source.events.subscribe('Damage.Dealt', (e) => {
      dealt = (e.payload as { magnitude: number }).magnitude
    }),
  )
  ok(actor.apply('Hit', { source }))
  assert.equal(value(actor), 15)
  assert.equal(value(actor, 'Shield'), 0)
  assert.equal(dealt, 20)
})
test('X-COMBAT-02 flat/penetration/reduction/floor composition and dynamic bypass tags', () => {
  const { actor, session } = setup([hit('Hit', { amount: 100 })], {
    mitigation: {
      armor: 'Armor',
      flatReduction: 'Flat',
      reduction: 'Reduction',
      penetration: 'Penetration',
      maxReduction: 0.5,
      bypassQuery: { op: 'Any', tags: ['Damage.True'] },
    },
    attributes: [
      { id: 'Flat', base: 10 },
      { id: 'Reduction', base: 0.2 },
    ],
  })
  const source = ok(session.createSystem(['Stats']))
  ok(source.setBase('Penetration', 0.5))
  ok(actor.apply('Hit', { source }))
  assert.ok(Math.abs(value(actor) - 52) < 1e-12)
  ok(actor.setBase('Health', 100))
  ok(actor.apply('Hit', { source, assetTags: ['Damage.True'] }))
  assert.equal(value(actor), 0)
})
test('X-COMBAT-02 minimumDamage cannot exceed incoming damage and duplicate mitigation is rejected', () => {
  const { actor } = setup([hit('Hit', { amount: 2 })], {
    mitigation: { flatReduction: 'Flat', minimumDamage: 5 },
    attributes: [{ id: 'Flat', base: 100 }],
  })
  ok(actor.apply('Hit'))
  assert.equal(value(actor), 98)
  const r = new DefinitionRegistry(),
    p = createGasProfiles(['gas.damage-mitigation'])
  ok(
    r.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'S',
      data: {
        attributes: [
          { id: 'Armor', base: 1 },
          {
            id: 'Damage',
            kind: 'Meta',
            rules: [
              ref('AttributeRule', 'gas.damage-mitigation', {
                damage: 'Damage',
                armor: 'Armor',
              }),
              ref('AttributeRule', 'gas.damage-mitigation', {
                damage: 'Damage',
                armor: 'Armor',
                armorConstant: 200,
              }),
            ],
          },
        ],
      },
    }),
  )
  const s = ok(AbilityRuntime.create(r, {}, { extensions: p.extensions }))
  code(s.createSystem(['S']), 'DuplicateRuleOwnership')
})
test('X-COMBAT-03 immunity prevents only damage and overkill reports actual available resources', () => {
  const { actor, session } = setup([hit('Hit', { amount: 1000 }), heal()], {
    health: { immunityQuery: { op: 'Any', tags: ['Immune'] } },
    attributes: [
      { id: 'Health', base: 30, min: 0, max: 100 },
      { id: 'Shield', base: 10, min: 0, max: 50 },
    ],
  })
  const source = ok(session.createSystem(['Stats']))
  let dealt = 0
  ok(
    source.events.subscribe('Damage.Dealt', (e) => {
      dealt = (e.payload as { magnitude: number }).magnitude
    }),
  )
  const immunity = ok(actor.addTag('Immune'))
  ok(actor.apply('Hit', { source }))
  assert.equal(value(actor), 30)
  ok(actor.apply('Heal'))
  assert.equal(value(actor), 50)
  ok(actor.removeTag(immunity))
  ok(actor.apply('Hit', { source }))
  assert.equal(value(actor), 0)
  assert.equal(dealt, 60)
})
test('X-COMBAT-03 overheal converts only unused healing and same-execution recovery avoids transient depletion', () => {
  const { actor } = setup(
    [
      heal('Heal', { amount: 30 }),
      effect('Both', {
        durationType: 'Instant',
        modifiers: [mod('Damage', 200), mod('Healing', 10)],
      }),
    ],
    {
      health: { overhealShield: 'Shield', overhealRatio: 0.5 },
      attributes: [{ id: 'Health', base: 90, min: 0, max: 100 }],
    },
  )
  ok(actor.apply('Heal'))
  assert.equal(value(actor), 100)
  assert.equal(value(actor, 'Shield'), 10)
  let depleted = 0
  ok(actor.events.subscribe('Health.Depleted', () => depleted++))
  ok(actor.apply('Both'))
  assert.equal(value(actor), 10)
  assert.equal(value(actor, 'Shield'), 0)
  assert.equal(depleted, 0)
})
test('X-COMBAT-03 unsupported resource modifiers reject the whole execution without faulting a period', () => {
  const { actor, session } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      modifiers: [mod('Health', 1, 'Multiply')],
    }),
    hit('Dot', { amount: 10 }, { durationType: 'Duration', duration: scalar(1), period: scalar(1) }),
  ])
  added(actor, 'Buff')
  added(actor, 'Dot')
  ok(session.advance(1))
  assert.equal(value(actor), 100)
  assert.equal(session.status, 'Alive')
})
const reaction = (
  id: string,
  trigger: string,
  parameters: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => ({
  schemaVersion: 1,
  kind: 'Ability',
  id,
  data: {
    implementation: ref('Ability', 'gas.event-effect', parameters),
    triggers: [{ kind: 'GameplayEvent', tag: trigger }],
    ...extra,
  },
})
test('X-ABILITY-01 lifesteal uses actual overkill-capped damage and never reapplies damage', () => {
  const { actor, session } = setup([
    hit('Hit', { amount: 200 }),
    heal('LifeHeal', { amount: 0, amountSetByCaller: 'Data.Event' }),
    reaction('Lifesteal', 'Damage.Dealt', {
      effect: 'LifeHeal',
      target: 'Self',
      magnitudeTag: 'Data.Event',
      scaleAttribute: 'Lifesteal',
    }),
  ])
  const source = ok(session.createSystem(['Stats']))
  ok(source.setBase('Health', 50))
  ok(actor.setBase('Health', 20))
  ok(source.grant('Lifesteal'))
  ok(actor.apply('Hit', { source, actionId: 'attack-1' }))
  assert.equal(value(actor), 0)
  assert.equal(value(source), 54)
  assert.equal(source.snapshot().activations.filter((a) => a.active).length, 0)
})
test('X-ABILITY-01 two reflectors terminate after one reflection and lifesteal preserves action lineage', () => {
  const { actor, session } = setup([
    hit('Hit'),
    hit('Reflected', { amount: 0, amountSetByCaller: 'Data.Event' }),
    heal('LifeHeal', { amount: 0, amountSetByCaller: 'Data.Event' }),
    reaction('Reflect', 'Damage.Taken', {
      effect: 'Reflected',
      target: 'EventSource',
      magnitudeTag: 'Data.Event',
      scale: 0.5,
      ignoreQuery: { op: 'Any', tags: ['Damage.Reflected'] },
      addAssetTags: ['Damage.Reflected'],
    }),
    reaction('Lifesteal', 'Damage.Dealt', {
      effect: 'LifeHeal',
      target: 'Self',
      magnitudeTag: 'Data.Event',
      scaleAttribute: 'Lifesteal',
    }),
  ])
  const source = ok(session.createSystem(['Stats']))
  ok(source.setBase('Health', 50))
  ok(actor.grant('Reflect'))
  ok(source.grant('Reflect'))
  ok(source.grant('Lifesteal'))
  const reports: {
    definition: string
    executionId: string
    parentExecutionId?: string
    actionId: string
    assetTags: string[]
  }[] = []
  for (const a of [actor, source])
    ok(
      a.observe((n) => {
        if (n.tag === 'Executed') reports.push(n.payload as (typeof reports)[number])
      }),
    )
  const result = actor.apply('Hit', { source, actionId: 'attack-7' })
  ok(result)
  assert.deepEqual(result.notificationErrors, [])
  assert.equal(value(actor), 80)
  assert.equal(value(source), 44)
  assert.equal(reports.filter((r) => r.definition === 'Reflected').length, 1)
  const original = reports.find((r) => r.definition === 'Hit')!,
    reflected = reports.find((r) => r.definition === 'Reflected')!
  assert.equal(reflected.parentExecutionId, original.executionId)
  assert.equal(reflected.actionId, 'attack-7')
  assert.ok(reflected.assetTags.includes('Damage.Reflected'))
  assert.notEqual(reflected.executionId, original.executionId)
  assert.ok(reports.every((r) => r.actionId === 'attack-7'))
})
test('X-COMBAT-03 source disposal after commit suppresses dealt events without blocking target results', () => {
  const { actor, session } = setup([hit()])
  const source = ok(session.createSystem(['Stats']))
  let dealt = 0
  ok(source.events.subscribe('Damage.Dealt', () => dealt++))
  ok(
    actor.observe((n) => {
      if (n.tag === 'AttributeChanged') source.dispose()
    }),
  )
  const result = actor.apply('Hit', { source })
  ok(result)
  assert.equal(value(actor), 80)
  assert.equal(dealt, 0)
  assert.deepEqual(result.notificationErrors, [])
})
test('X-ABILITY-01 missing target is checked before committing reaction cost', () => {
  const { actor } = setup([
    hit('Reflected', { amount: 0, amountSetByCaller: 'Data.Event' }),
    reaction(
      'Reflect',
      'External',
      {
        effect: 'Reflected',
        target: 'EventSource',
        magnitudeTag: 'Data.Event',
      },
      { costs: [{ attribute: 'Mana', amount: 2 }] },
    ),
  ])
  ok(actor.grant('Reflect'))
  const result = actor.send({
    tag: 'External',
    sourceId: 99999999,
    targetId: actor.id,
    actionId: 'action',
    payload: {
      magnitude: 10,
      effectId: 'Hit',
      assetTags: [],
      resultTags: [],
      executionId: 'external:1',
      actionId: 'action',
    },
  })
  ok(result)
  assert.equal(value(actor, 'Mana'), 10)
  assert.equal(value(actor), 100)
  assert.deepEqual(result.notificationErrors, [])
  assert.equal(actor.snapshot().activations.length, 0)
})
test('X-ABILITY-01 nonpositive events skip Commit; apply rejection after Commit does not refund', () => {
  const blocked = effect('BlockedHeal', {
    durationType: 'Instant',
    requirements: { op: 'All', tags: ['CanHeal'] },
    executions: [
      ref('ExecutionCalculation', 'gas.heal', {
        output: 'Healing',
        amountSetByCaller: 'Data.Event',
      }),
    ],
  })
  const { actor } = setup([
    blocked,
    reaction(
      'React',
      'External',
      { effect: 'BlockedHeal', target: 'Self', magnitudeTag: 'Data.Event' },
      { costs: [{ attribute: 'Mana', amount: 2 }] },
    ),
  ])
  ok(actor.grant('React'))
  const event = (magnitude: number) => ({
    tag: 'External',
    payload: {
      magnitude,
      effectId: 'Hit',
      assetTags: [],
      resultTags: [],
      executionId: 'external:1',
      actionId: 'action',
    },
  })
  ok(actor.send(event(0)))
  assert.equal(value(actor, 'Mana'), 10)
  ok(actor.send(event(5)))
  assert.equal(value(actor, 'Mana'), 8)
  assert.equal(value(actor), 100)
})
test('X-ABILITY-01 malformed magnitude is not guessed from unknown event payload', () => {
  const { actor } = setup([
    heal(),
    reaction('React', 'External', {
      effect: 'Heal',
      target: 'Self',
      magnitudeTag: 'Data.Event',
    }),
  ])
  ok(actor.grant('React'))
  const r = actor.send({
    tag: 'External',
    payload: {
      magnitude: '5',
      effectId: 'Hit',
      assetTags: [],
      resultTags: [],
      executionId: 'x',
      actionId: 'a',
    },
  })
  ok(r)
  assert.ok(r.notificationErrors.some((e) => e.code === 'InvalidNumber'))
  assert.equal(value(actor), 100)
  assert.equal(actor.snapshot().activations.length, 0)
})
test('X-MAG-01/02 early capture includes only relevant target rules, not unrelated mitigation dependencies', () => {
  const { actor, session } = setup(
    [
      heal('Heal', { amount: 0, sourceAttribute: 'Attack' }),
      {
        schemaVersion: 1,
        kind: 'AttributeSet',
        id: 'PlainSource',
        data: { attributes: [{ id: 'Attack', base: 10 }] },
      },
    ],
    { mitigation: { armor: 'Armor', penetration: 'Penetration' } },
  )
  const source = ok(session.createSystem(['PlainSource']))
  ok(actor.setBase('Health', 50))
  const capture = ok(source.captureSource('Heal', actor))
  ok(source.dispose())
  ok(actor.apply('Heal', { sourceCapture: capture }))
  assert.equal(value(actor), 60)
})
test('X-RESOURCE-01 negative Add participates in raw values but is never consumed', () => {
  const { actor } = setup([
    effect('Positive', {
      durationType: 'Infinite',
      modifiers: [mod('Mana', 10)],
    }),
    effect('Negative', {
      durationType: 'Infinite',
      modifiers: [mod('Mana', -5)],
    }),
  ])
  added(actor, 'Positive')
  const negative = added(actor, 'Negative')
  assert.equal(value(actor, 'Mana'), 15)
  const spend = ok(consume(actor, 'Mana', 12))
  assert.equal(spend.receipt.contributions.length, 1)
  assert.equal(spend.receipt.base.Mana, 2)
  assert.equal(value(actor, 'Mana'), 3)
  ok(actor.removeEffect(negative.effectHandle))
  assert.equal(value(actor, 'Mana'), 8)
})
test('X-RESOURCE-01 refreshing a consumed single stack cannot refill its remaining amount', () => {
  const { actor, session } = setup(
    [
      effect('Buff', {
        durationType: 'Duration',
        duration: scalar(1),
        stacking: { grouping: 'ByTarget', maxStacks: 1, overflow: 'Refresh' },
        modifiers: [mod('Mana', 5)],
      }),
    ],
    { attributes: [{ id: 'Mana', base: 0, min: 0 }] },
  )
  added(actor, 'Buff')
  ok(consume(actor, 'Mana', 5))
  ok(session.advance(0.5))
  assert.equal(ok(actor.apply('Buff')).kind, 'Refreshed')
  assert.equal(value(actor, 'Mana'), 0)
  ok(session.advance(1))
  assert.equal(value(actor, 'Mana'), 0)
})
test('X-RESOURCE-01 duplicate contribution refund requests cannot exceed original paid credit', () => {
  const profiles = createGasProfiles(['gas.bonus-then-base']),
    r = new DefinitionRegistry()
  for (const d of [
    {
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'S',
      data: { attributes: [{ id: 'Mana', base: 0, min: 0 }] },
    },
    effect('Buff', { durationType: 'Infinite', modifiers: [mod('Mana', 5)] }),
    {
      schemaVersion: 1,
      kind: 'Ability',
      id: 'Spend',
      data: {
        implementation: { kind: 'Ability', id: 'noop', version: 1 },
        costs: [{ attribute: 'Mana', amount: 3 }],
        spendPolicy: ref('ResourceSpendPolicy', 'gas.bonus-then-base'),
      },
    },
  ])
    ok(r.prepare(d))
  const session = ok(
      AbilityRuntime.create(
        r,
        { noop: () => {} },
        {
          extensions: {
            ...profiles.extensions,
            compensations: {
              duplicate: {
                validate: () => {},
                plan: (c) => ({
                  contributions: [...c.remainingContributions, ...c.remainingContributions],
                }),
              },
            },
          },
        },
      ),
    ),
    a = ok(session.createSystem(['S']))
  added(a, 'Buff')
  const act = ok(a.tryActivate(ok(a.grant('Spend'))))
  ok(a.commit(act, 'Cost', ['Cost']))
  const before = a.snapshot()
  code(a.compensate(act, 'Cost', 'Refund', ref('CompensationPolicy', 'duplicate')), 'CompensationLimit')
  assert.deepEqual(a.snapshot(), before)
  assert.equal(value(a, 'Mana'), 2)
})
test('X-COMBAT-03 shield-only hits still emit actual damage and reports capture final fields', () => {
  const { actor, session } = setup([hit('Hit', { amount: 10 })], {
    attributes: [{ id: 'Shield', base: 20, min: 0, max: 50 }],
  })
  const source = ok(session.createSystem(['Stats']))
  let event: Record<string, unknown> | undefined, report: Record<string, unknown> | undefined
  ok(
    source.events.subscribe('Damage.Dealt', (e) => {
      event = e.payload as Record<string, unknown>
    }),
  )
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed') report = n.payload as Record<string, unknown>
    }),
  )
  ok(actor.apply('Hit', { source }))
  assert.equal(value(actor), 100)
  assert.equal(value(actor, 'Shield'), 10)
  assert.equal(event?.magnitude, 10)
  const details = (report!.reports as { data: Record<string, unknown> }[])[0]!.data
  assert.equal(details.shieldAbsorbed, 10)
  assert.equal(details.healthLost, 0)
  assert.equal(details.requestedDamage, 10)
})
test('X-COMBAT-03 negative Meta cannot be hidden by mitigation; invalid ownership is rejected', () => {
  const { actor } = setup(
    [
      effect('Negative', {
        durationType: 'Instant',
        modifiers: [mod('Damage', -1)],
      }),
    ],
    { mitigation: { armor: 'Armor' } },
  )
  const before = actor.snapshot()
  code(actor.apply('Negative'), 'NegativeMeta')
  assert.deepEqual(actor.snapshot(), before)
  const profiles = createGasProfiles(['gas.health']),
    r = new DefinitionRegistry()
  ok(
    r.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'S',
      data: {
        attributes: [
          { id: 'Health', base: 10, min: 0 },
          {
            id: 'D1',
            kind: 'Meta',
            rules: [
              ref('AttributeRule', 'gas.health', {
                health: 'Health',
                damage: 'D1',
              }),
            ],
          },
          {
            id: 'D2',
            kind: 'Meta',
            rules: [
              ref('AttributeRule', 'gas.health', {
                health: 'Health',
                damage: 'D2',
              }),
            ],
          },
        ],
      },
    }),
  )
  const s = ok(AbilityRuntime.create(r, {}, { extensions: profiles.extensions }))
  code(s.createSystem(['S']), 'DuplicateRuleOwnership')
})
test('X-CONF-01 shared language-independent extension fixtures preserve numeric and ordering contracts', async () => {
  const { readFileSync } = await import('node:fs')
  const { runFixture } = await import('./fixture-runner.js')
  for (const name of ['shield-mitigation', 'bonus-capped-consumption'])
    runFixture(JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')))
})
test('X-COMBAT-03 missing healing maximum rolls back earlier shield consumption in the same execution', () => {
  const { actor } = setup(
    [
      effect('Both', {
        durationType: 'Instant',
        modifiers: [mod('Damage', 10), mod('Healing', 5)],
      }),
      effect('ShieldBuff', {
        durationType: 'Infinite',
        modifiers: [mod('Shield', 20)],
      }),
    ],
    { attributes: [{ id: 'Health', base: 50, min: 0 }] },
  )
  added(actor, 'ShieldBuff')
  const before = actor.snapshot(),
    resources = ok(actor.resources())
  code(actor.apply('Both'), 'MissingMaximum')
  assert.deepEqual(actor.snapshot(), before)
  assert.deepEqual(ok(actor.resources()), resources)
})
test('X-COMBAT-03 shield overflow is clamped once and depletion/restoration emit only at final boundaries', () => {
  const { actor } = setup([heal('Heal', { amount: 20 }), hit('Hit', { amount: 1000 })], {
    health: { overhealShield: 'Shield', overhealRatio: 1 },
    attributes: [{ id: 'Shield', base: 49, min: 0, max: 50 }],
  })
  let restored = 0,
    depleted = 0
  ok(actor.events.subscribe('Health.Restored', () => restored++))
  ok(actor.events.subscribe('Health.Depleted', () => depleted++))
  ok(actor.apply('Heal'))
  assert.equal(value(actor, 'Shield'), 50)
  ok(actor.apply('Hit'))
  assert.equal(depleted, 1)
  ok(actor.apply('Heal'))
  assert.equal(restored, 1)
  ok(actor.apply('Heal'))
  assert.equal(restored, 1)
})
test('X-COMBAT-01 fractional large-number damage retains binary64 precision', () => {
  const { actor } = setup([hit('Hit', { amount: 0.125 })], {
    attributes: [{ id: 'Health', base: 1e12 + 0.125, min: 0 }],
  })
  ok(actor.apply('Hit'))
  assert.equal(value(actor), 1e12)
})
test('X-RESOURCE-01 stale plans and unrepresentable positive costs cannot become free payments', () => {
  const { actor } = setup()
  const plan = planBonusThenBase(ok(actor.resources()), { Mana: 2 })
  ok(actor.setBase('Mana', 5))
  const before = actor.snapshot()
  code(actor.spendResources(plan), 'InsufficientResource')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.setAttributeRange('Mana', 0))
  ok(actor.setBase('Mana', 1e12))
  code(consume(actor, 'Mana', 1e-9), 'ResourceResolutionExceeded')
  assert.equal(value(actor, 'Mana'), 1e12)
})
test('X-COMBAT-01 profiles validate period restrictions and parameter ownership independently', () => {
  const registry = new DefinitionRegistry(),
    p = createGasProfiles(['gas.heal'])
  ok(
    registry.prepare(
      heal('Bad', {
        criticalChanceAttribute: 'Chance',
        criticalMultiplierAttribute: 'Critical',
      }),
    ),
  )
  code(AbilityRuntime.create(registry, {}, { extensions: p.extensions }), 'UnknownField')
  const r = new DefinitionRegistry(),
    q = createGasProfiles(['gas.attribute-reciprocal'])
  ok(
    r.prepare(
      effect('BadTime', {
        durationType: 'Duration',
        duration: custom('gas.attribute-reciprocal', {
          attribute: 'Attack',
          from: 'Source',
          capture: 'AtExecution',
        }),
      }),
    ),
  )
  code(AbilityRuntime.create(r, {}, { extensions: q.extensions }), 'InvalidCaptureMode')
})
test('X-RESOURCE-01 refunding costs and removing an owned cooldown stack preserves other restored stacks', () => {
  const profiles = createGasProfiles(['gas.bonus-then-base']),
    r = new DefinitionRegistry()
  for (const d of [
    {
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'S',
      data: { attributes: [{ id: 'Mana', base: 10, min: 0 }] },
    },
    effect('Cooldown', {
      durationType: 'Infinite',
      grantedTags: ['Cooldown.Active'],
      stacking: { grouping: 'ByTarget', maxStacks: 3 },
      modifiers: [mod('Mana', 5)],
    }),
    {
      schemaVersion: 1,
      kind: 'Ability',
      id: 'A',
      data: {
        implementation: { kind: 'Ability', id: 'noop', version: 1 },
        costs: [{ attribute: 'Mana', amount: 7 }],
        spendPolicy: ref('ResourceSpendPolicy', 'gas.bonus-then-base'),
        cooldown: 'Cooldown',
        compensation: ref('CompensationPolicy', 'gas.restore-contributions', {
          removeCooldown: true,
        }),
      },
    },
  ])
    ok(r.prepare(d))
  const session = ok(AbilityRuntime.create(r, { noop: () => {} }, { extensions: profiles.extensions })),
    a = ok(session.createSystem(['S'])),
    act = ok(a.tryActivate(ok(a.grant('A'))))
  ok(a.commit(act, 'Both', ['Cooldown']))
  ok(a.apply('Cooldown'))
  ok(a.setBase('Mana', 0))
  ok(a.commit(act, 'Both', ['Cost']))
  assert.equal(value(a, 'Mana'), 3)
  ok(a.compensate(act, 'Both', 'Refund'))
  assert.equal(value(a, 'Mana'), 5)
  assert.equal(a.snapshot().effects[0]!.stackCount, 1)
})

test('the caller coefficient scales only the source attribute term of damage', () => {
  const { actor } = setup([
    hit('Hit', {
      amount: 1,
      sourceAttribute: 'Attack',
      sourceScale: 2,
      scaleSetByCaller: 'Power',
    }),
  ])
  ok(actor.apply('Hit', { source: actor, setByCaller: { Power: 0.5 } }))
  assert.equal(actor.snapshot().attributes.Health!.base, 89)
  ok(actor.apply('Hit', { source: actor }))
  assert.equal(actor.snapshot().attributes.Health!.base, 68)
})
