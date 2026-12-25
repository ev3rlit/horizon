import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  AbilityRuntime,
  type Result,
  type SessionOptions,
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
const policy = (amount = 20, removeCooldown = true) => ({
  kind: 'CompensationPolicy',
  id: 'refund',
  version: 1,
  parameters: { amount, removeCooldown },
})
function setup(divider = false, options: SessionOptions = {}) {
  const registry = new DefinitionRegistry()
  for (const d of [
    {
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: {
        attributes: [
          { id: 'Health', base: 100, min: 0 },
          { id: 'Attack', base: 10 },
        ],
      },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Cooldown',
      data: {
        durationType: 'Duration',
        duration: { kind: 'Scalar', value: 2 },
        grantedTags: ['Cooldown.A'],
        modifiers: divider
          ? [
              {
                attribute: 'Attack',
                operation: 'DivideAdditive',
                magnitude: { kind: 'Scalar', value: 2 },
              },
            ]
          : [],
      },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Zero',
      data: {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Attack',
            operation: 'DivideAdditive',
            magnitude: { kind: 'Scalar', value: 0 },
          },
        ],
      },
    },
    {
      schemaVersion: 1,
      kind: 'Ability',
      id: 'A',
      data: {
        implementation: { kind: 'Ability', id: 'A', version: 1 },
        costs: [{ attribute: 'Health', amount: 20 }],
        cooldown: 'Cooldown',
        compensation: policy(),
      },
    },
  ])
    ok(registry.prepare(d))
  const session = ok(
    AbilityRuntime.create(
      registry,
      { A: () => {} },
      {
        ...options,
        extensions: {
          compensations: {
            refund: {
              validate: (p) => {
                if (typeof p.amount !== 'number') throw Error('amount')
              },
              plan: (c) => ({
                base: { Health: c.parameters.amount as number },
                removeCooldown: c.parameters.removeCooldown as boolean,
              }),
            },
          },
        },
      },
    ),
  )
  const actor = ok(session.createSystem(['Stats'])),
    grant = ok(actor.grant('A')),
    activation = ok(actor.tryActivate(grant))
  return { session, actor, grant, activation }
}
test('ABILITY-03 compensation is idempotent, bounded by receipt, and available after activation ends', () => {
  const { actor, activation } = setup()
  ok(actor.commit(activation, 'Shot'))
  assert.equal(actor.snapshot().attributes.Health!.base, 80)
  ok(actor.end(activation))
  const receipt = ok(actor.compensate(activation, 'Shot', 'Refund'))
  assert.equal(receipt.appliedBase.Health, 20)
  assert.equal(receipt.removedCooldown, true)
  const version = actor.commitVersion
  assert.deepEqual(ok(actor.compensate(activation, 'Shot', 'Refund')), receipt)
  assert.equal(actor.commitVersion, version)
  code(actor.compensate(activation, 'Shot', 'RefundAgain', policy(1, false)), 'CompensationLimit')
  assert.equal(actor.snapshot().attributes.Health!.base, 100)
})
test('ABILITY-03 compensation key binds policy identity and parameters', () => {
  const { actor, activation } = setup()
  ok(actor.commit(activation, 'Shot'))
  ok(actor.compensate(activation, 'Shot', 'Half', policy(10, false)))
  code(actor.compensate(activation, 'Shot', 'Half', policy(5, false)), 'CompensationKeyConflict')
  ok(actor.compensate(activation, 'Shot', 'OtherHalf', policy(10, true)))
  assert.equal(actor.snapshot().attributes.Health!.base, 100)
})
test('STATE-01 invalid cooldown removal rolls back base restoration and compensation ledger', () => {
  const { actor, activation } = setup(true)
  ok(actor.commit(activation, 'Shot'))
  const zero = ok(actor.apply('Zero'))
  if (zero.kind !== 'Added') throw Error()
  const before = actor.snapshot()
  code(actor.compensate(activation, 'Shot', 'Refund'), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.removeEffect(zero.effectHandle))
  ok(actor.compensate(activation, 'Shot', 'Refund'))
  assert.equal(actor.snapshot().attributes.Health!.base, 100)
})
test('ABILITY-03 refund owns only its cooldown contribution, not a later shared-tag effect', () => {
  const { actor, grant, activation } = setup()
  ok(actor.commit(activation, 'Shot'))
  ok(actor.apply('Cooldown'))
  ok(actor.compensate(activation, 'Shot', 'Refund'))
  assert.equal(ok(actor.getCooldown(grant)).length, 1)
})
test('ERROR-01 observer failure cannot lose a successful compensation key', () => {
  const { actor, activation } = setup()
  ok(actor.commit(activation, 'Shot'))
  ok(
    actor.observe((n) => {
      if (n.tag === 'Compensated') throw Error('observer')
    }),
  )
  const result = actor.compensate(activation, 'Shot', 'Refund')
  ok(result)
  assert.ok(result.notificationErrors.length)
  const version = actor.commitVersion
  ok(actor.compensate(activation, 'Shot', 'Refund'))
  assert.equal(actor.commitVersion, version)
  assert.equal(actor.snapshot().attributes.Health!.base, 100)
})
test('QUERY-01 effect filters and cooldown progress expose immutable snapshots', () => {
  const { actor, session, grant, activation } = setup()
  ok(actor.commit(activation, 'Shot'))
  ok(session.advance(0.5))
  const rows = ok(
    actor.findEffects({
      tag: 'Cooldown',
      sourceId: actor.id,
      includeInhibited: false,
    }),
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.progress, 0.25)
  assert.equal(rows[0]!.remaining, 1.5)
  assert.ok(Object.isFrozen(rows))
  assert.equal(ok(actor.getCooldown(grant)).length, 1)
  ok(actor.removeEffects({ grantedTag: 'Cooldown' }))
  assert.equal(actor.snapshot().effects.length, 0)
})
test('QUERY-01 bulk removal stages the whole selection rather than invalid intermediate subsets', () => {
  const { actor, activation } = setup(true)
  ok(actor.commit(activation, 'Shot'))
  ok(actor.apply('Zero'))
  ok(actor.removeEffects())
  assert.equal(actor.snapshot().attributes.Attack!.current, 10)
  assert.equal(actor.snapshot().effects.length, 0)
})
test('QUERY-01 diagnostics are observational and their failures preserve committed results', () => {
  let time = 0
  const records: unknown[] = []
  const { actor } = setup(false, {
    diagnostics: {
      now: () => time++,
      observe: (r) => {
        records.push(r)
      },
    },
  })
  const before = records.length
  ok(actor.setBase('Health', 90))
  assert.ok(records.length > before)
  const failing = setup(false, {
    diagnostics: {
      observe: () => {
        throw Error('profiler')
      },
    },
  })
  const result = failing.actor.setBase('Health', 90)
  ok(result)
  assert.equal(failing.actor.snapshot().attributes.Health!.base, 90)
  assert.ok(result.notificationErrors.length)
})
test('ABILITY-03 cooldown application honors immunity without spending cost', () => {
  const registry = new DefinitionRegistry()
  for (const d of [
    {
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: { attributes: [{ id: 'Mana', base: 10, min: 0 }] },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Cooldown',
      data: {
        durationType: 'Duration',
        duration: { kind: 'Scalar', value: 1 },
        grantedTags: ['Cooldown.A'],
      },
    },
    {
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Immune',
      data: {
        durationType: 'Infinite',
        immunity: { op: 'Any', tags: ['Cooldown'] },
      },
    },
    {
      schemaVersion: 1,
      kind: 'Ability',
      id: 'A',
      data: {
        implementation: { kind: 'Ability', id: 'A', version: 1 },
        costs: [{ attribute: 'Mana', amount: 2 }],
        cooldown: 'Cooldown',
      },
    },
  ])
    ok(registry.prepare(d))
  const session = ok(AbilityRuntime.create(registry, { A: () => {} })),
    actor = ok(session.createSystem(['Stats']))
  ok(actor.apply('Immune'))
  const activation = ok(actor.tryActivate(ok(actor.grant('A')))),
    before = actor.snapshot()
  code(actor.commit(activation, 'Shot'), 'Immune')
  assert.deepEqual(actor.snapshot(), before)
  code(actor.getReceipt(activation, 'Shot'), 'MissingReceipt')
})
test('QUERY-01 diagnostic observers cannot mutate gameplay or freeze their caller configuration', () => {
  let actor: ReturnType<typeof setup>['actor'] | undefined
  const diagnostic = {
    observe: () => {
      actor?.setBase('Health', 0)
    },
  }
  const state = setup(false, { diagnostics: diagnostic })
  actor = state.actor
  assert.equal(Object.isFrozen(diagnostic), false)
  const result = actor.setBase('Health', 90)
  ok(result)
  assert.equal(actor.snapshot().attributes.Health!.base, 90)
  assert.ok(result.notificationErrors.some((e) => e.code === 'MutationDuringDiagnostics'))
})
test('ATTR-03 custom spend plans are shared by checks and commit; receipts track actual debits', () => {
  const registry = new DefinitionRegistry()
  ok(
    registry.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: { attributes: [{ id: 'Mana', base: 10, min: 0 }] },
    }),
  )
  ok(
    registry.prepare({
      schemaVersion: 1,
      kind: 'Ability',
      id: 'A',
      data: {
        implementation: { kind: 'Ability', id: 'A', version: 1 },
        costs: [{ attribute: 'Mana', amount: 8 }],
        spendPolicy: {
          kind: 'ResourceSpendPolicy',
          id: 'discount',
          version: 1,
        },
      },
    }),
  )
  const session = ok(
    AbilityRuntime.create(
      registry,
      { A: () => {} },
      {
        extensions: {
          spending: {
            discount: {
              validate: () => {},
              plan: (c) => ({ Mana: (c.requested.Mana ?? 0) / 2 }),
            },
          },
        },
      },
    ),
  )
  const actor = ok(session.createSystem(['Stats'])),
    grant = ok(actor.grant('A'))
  ok(actor.setBase('Mana', 5))
  assert.equal(ok(actor.canActivate(grant)).allowed, true)
  const a = ok(actor.tryActivate(grant)),
    receipt = ok(actor.commit(a, 'Cost', ['Cost']))
  assert.equal(actor.snapshot().attributes.Mana!.base, 1)
  assert.equal(receipt.costs[0]!.baseSpent, 4)
  ok(actor.end(a))
  assert.equal(ok(actor.canActivate(grant)).allowed, false)
})
