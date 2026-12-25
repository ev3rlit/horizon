import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  bindHost,
  bindAttribute,
  HostActionTask,
  validateBundle,
  type HostEvent,
  WaitNoticeTask,
  routeCues,
  TargetSelectionTask,
  type TargetSelectionHost,
  AbilityRuntime,
  type AbilityContext,
  type AbilityImplementation,
  type Handle,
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
const ability = (id: string, data: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  kind: 'Ability',
  id,
  data: { implementation: { kind: 'Ability', id, version: 1 }, ...data },
})
const effect = (id: string, data: Record<string, unknown>) => ({
  schemaVersion: 1,
  kind: 'Effect',
  id,
  data,
})
const set = (id: string, data: Record<string, unknown>) => ({
  schemaVersion: 1,
  kind: 'AbilitySet',
  id,
  data,
})
const scalar = (value: number) => ({ kind: 'Scalar', value })
function setup(
  definitions: unknown[],
  implementations: Record<string, AbilityImplementation> = {},
  options: SessionOptions = {},
) {
  const registry = new DefinitionRegistry()
  ok(
    registry.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: {
        attributes: [
          { id: 'Health', base: 100, min: 0 },
          { id: 'Mana', base: 10, min: 0 },
          { id: 'Attack', base: 10 },
        ],
      },
    }),
  )
  for (const d of definitions) {
    ok(registry.prepare(d))
    const row = d as { kind: string; id: string }
    if (row.kind === 'Ability' && !implementations[row.id]) implementations[row.id] = () => {}
  }
  const session = ok(AbilityRuntime.create(registry, implementations, options))
  return { session, actor: ok(session.createSystem(['Stats'])) }
}

test('ABILITY-05 Exclusive replaces only replaceable peers and keeps independent activations', () => {
  const { actor } = setup([
    ability('Independent'),
    ability('A', { group: 'ExclusiveReplaceable' }),
    ability('B', { group: 'ExclusiveReplaceable' }),
  ])
  const independent = ok(actor.tryActivate(ok(actor.grant('Independent')))),
    a = ok(actor.tryActivate(ok(actor.grant('A')))),
    b = ok(actor.tryActivate(ok(actor.grant('B'))))
  assert.equal(actor.snapshot().activations.find((x) => x.handle === independent)!.active, true)
  assert.equal(
    actor.snapshot().activations.some((x) => x.handle === a),
    false,
  )
  assert.equal(actor.snapshot().activations.find((x) => x.handle === b)!.active, true)
})
test('ABILITY-05 ExclusiveBlocking denies other exclusive but not independent abilities', () => {
  const { actor } = setup([
    ability('Block', { group: 'ExclusiveBlocking' }),
    ability('Replace', { group: 'ExclusiveReplaceable' }),
    ability('Independent'),
  ])
  ok(actor.tryActivate(ok(actor.grant('Block'))))
  const grant = ok(actor.grant('Replace')),
    before = actor.snapshot()
  code(actor.tryActivate(grant), 'BlockedByGroup')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.tryActivate(ok(actor.grant('Independent'))))
})
test('ABILITY-01 Restart validates cancellation before atomically replacing itself', () => {
  const contexts: AbilityContext[] = []
  const { actor } = setup(
    [
      ability('Restart', {
        concurrency: 'Restart',
        ownedTags: ['Busy'],
        group: 'ExclusiveBlocking',
      }),
    ],
    { Restart: (c) => contexts.push(c) },
  )
  const grant = ok(actor.grant('Restart')),
    first = ok(actor.tryActivate(grant))
  const task = ok(contexts[0]!.waitDelay(100))
  const trace: string[] = []
  ok(
    actor.observe((n) => {
      if (n.tag === 'Ended' || n.tag === 'Activated') trace.push(n.tag)
    }),
  )
  const second = ok(actor.tryActivate(grant))
  assert.notEqual(first, second)
  assert.equal(task.state, 'Cancelled')
  assert.equal(actor.snapshot().tags.Busy, 1)
  assert.deepEqual(trace, ['Ended', 'Activated'])
  assert.equal(contexts.length, 2)
})
test('ABILITY-04 cancellation denial affects explicit cancel and Restart, never forced revoke', () => {
  const { actor } = setup([ability('Locked', { concurrency: 'Restart', canCancel: false })])
  const grant = ok(actor.grant('Locked')),
    active = ok(actor.tryActivate(grant)),
    before = actor.snapshot()
  code(actor.cancel(active), 'NotCancelable')
  code(actor.tryActivate(grant), 'NotCancelable')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.revoke(grant))
  assert.equal(actor.snapshot().activations.length, 0)
})
test('STATE-01 failed replacement leaves old scopes and activation untouched', () => {
  let c!: AbilityContext
  const { actor } = setup(
    [
      ability('A', { group: 'ExclusiveReplaceable' }),
      ability('B', { group: 'ExclusiveReplaceable', ownedTags: ['Bad'] }),
      effect('Conditional', {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Attack',
            operation: 'DivideAdditive',
            magnitude: scalar(0),
            target: { op: 'All', tags: ['Bad'] },
          },
        ],
      }),
    ],
    {
      A: (context) => {
        c = context
      },
    },
  )
  ok(actor.apply('Conditional'))
  const first = ok(actor.tryActivate(ok(actor.grant('A')))),
    task = ok(c.waitDelay(20)),
    second = ok(actor.grant('B')),
    before = actor.snapshot()
  code(actor.tryActivate(second), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
  assert.equal(task.state, 'Running')
  assert.equal(actor.snapshot().activations.find((a) => a.handle === first)!.active, true)
})
test('ABILITY-05 tag block and cancel selectors include ability ID and AssetTags', () => {
  const { actor } = setup([
    ability('Cast', { assetTags: ['Action.Magic.Fire'] }),
    ability('Interrupt', {
      cancelQuery: { op: 'Any', tags: ['Action.Magic'] },
    }),
    ability('Silence', { blockQuery: { op: 'Any', tags: ['Action.Magic'] } }),
  ])
  const grant = ok(actor.grant('Cast')),
    cast = ok(actor.tryActivate(grant))
  ok(actor.tryActivate(ok(actor.grant('Interrupt'))))
  assert.equal(
    actor.snapshot().activations.some((a) => a.handle === cast),
    false,
  )
  ok(actor.tryActivate(ok(actor.grant('Silence'))))
  code(actor.tryActivate(grant), 'BlockedByAbility')
})
test('ABILITY-05 a failed cost check does not cancel replacement candidates', () => {
  const { actor } = setup([
    ability('A', { group: 'ExclusiveReplaceable' }),
    ability('B', {
      group: 'ExclusiveReplaceable',
      costs: [{ attribute: 'Mana', amount: 20 }],
    }),
  ])
  const a = ok(actor.tryActivate(ok(actor.grant('A')))),
    b = ok(actor.grant('B')),
    before = actor.snapshot()
  code(actor.tryActivate(b), 'InsufficientResource')
  assert.deepEqual(actor.snapshot(), before)
  assert.equal(actor.snapshot().activations.find((x) => x.handle === a)!.active, true)
})
test('ABILITY-04 custom cancellation requirement is pure and evaluates current state', () => {
  const { actor } = setup(
    [
      ability('A', {
        canCancel: { kind: 'Requirement', id: 'cancel', version: 1 },
      }),
    ],
    {},
    {
      extensions: {
        requirements: {
          cancel: { validate: () => {}, evaluate: (c) => !!c.tags.Allow },
        },
      },
    },
  )
  const a = ok(actor.tryActivate(ok(actor.grant('A'))))
  code(actor.cancel(a), 'NotCancelable')
  ok(actor.addTag('Allow'))
  ok(actor.cancel(a))
})
test('ABILITY-02 custom allow cannot override owner tag failure; requirements gather all failures', () => {
  const { actor } = setup(
    [
      ability('A', {
        requirements: { op: 'All', tags: ['Ready'] },
        customRequirements: [
          { kind: 'Requirement', id: 'allow', version: 1 },
          { kind: 'Requirement', id: 'deny', version: 1 },
        ],
      }),
    ],
    {},
    {
      extensions: {
        requirements: {
          allow: { validate: () => {}, evaluate: () => true },
          deny: { validate: () => {}, evaluate: () => false },
        },
      },
    },
  )
  const g = ok(actor.grant('A'))
  assert.deepEqual(
    ok(actor.canActivate(g)).failures.map((f) => f.code),
    ['OwnerRequirements', 'RequirementRejected'],
  )
})
test('ABILITY-05 tag relationship requirements and cancellation combine without priority overrides', () => {
  const { actor } = setup(
    [ability('Cast', { assetTags: ['Magic.Fire'] })],
    {},
    {
      tagRelationships: [
        {
          abilityQuery: { op: 'Any', tags: ['Magic'] },
          requirements: { op: 'All', tags: ['Ready'] },
          cancelWhenOwnerGainsTags: { op: 'Any', tags: ['Stunned'] },
        },
      ],
    },
  )
  const g = ok(actor.grant('Cast'))
  code(actor.tryActivate(g), 'OwnerRequirements')
  ok(actor.addTag('Ready'))
  const a = ok(actor.tryActivate(g))
  ok(actor.addTag('Stunned'))
  assert.equal(
    actor.snapshot().activations.some((x) => x.handle === a),
    false,
  )
})
test('ABILITY-05 OnGranted observes completed set and fires once, not on level updates', () => {
  const seen: number[] = []
  const { actor } = setup(
    [
      ability('Passive', {
        triggers: [{ kind: 'OnGranted' }],
        requirements: { op: 'All', tags: ['Ready'] },
      }),
      set('Kit', {
        tags: ['Ready'],
        abilities: [{ definition: 'Passive', level: 2 }],
      }),
    ],
    {
      Passive: (c) => {
        seen.push(c.level)
        ok(c.end())
      },
    },
  )
  ok(actor.applySet('Kit'))
  assert.deepEqual(seen, [2])
  ok(actor.setAbilityLevel(actor.snapshot().abilities[0]!.handle, 5))
  assert.deepEqual(seen, [2])
})
test('ABILITY-05 failed set cannot fire OnGranted', () => {
  let calls = 0
  const { actor } = setup(
    [
      ability('Passive', { triggers: [{ kind: 'OnGranted' }] }),
      effect('Bad', {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Attack',
            operation: 'DivideAdditive',
            magnitude: scalar(0),
          },
        ],
      }),
      set('Kit', {
        abilities: [{ definition: 'Passive' }],
        effects: [{ definition: 'Bad' }],
      }),
    ],
    {
      Passive: () => {
        calls++
      },
    },
  )
  const before = actor.snapshot()
  code(actor.applySet('Kit'), 'InvalidDivisor')
  assert.equal(calls, 0)
  assert.deepEqual(actor.snapshot(), before)
})
test('ABILITY-05 OwnedTagAdded fires on hierarchy zero-to-positive only', () => {
  let calls = 0
  const { actor } = setup([ability('P', { triggers: [{ kind: 'OwnedTagAdded', tag: 'Ready' }] })], {
    P: (c) => {
      calls++
      ok(c.end())
    },
  })
  const first = ok(actor.addTag('Ready.Child'))
  ok(actor.grant('P'))
  assert.equal(calls, 0)
  const second = ok(actor.addTag('Ready.Other'))
  assert.equal(calls, 0)
  ok(actor.removeTag(first))
  ok(actor.removeTag(second))
  ok(actor.addTag('Ready.Child'))
  assert.equal(calls, 1)
})
test('ABILITY-05 OwnedTagPresent starts when granted and cancels only the trigger-owned activation', () => {
  const { actor } = setup([
    ability('P', {
      concurrency: 'Parallel',
      triggers: [{ kind: 'OwnedTagPresent', tag: 'Ready' }],
    }),
  ])
  const ready = ok(actor.addTag('Ready')),
    grant = ok(actor.grant('P'))
  const automatic = actor.snapshot().activations.find((a) => a.active)!.handle,
    manual = ok(actor.tryActivate(grant))
  ok(actor.removeTag(ready))
  assert.equal(
    actor.snapshot().activations.some((a) => a.handle === automatic),
    false,
  )
  assert.equal(actor.snapshot().activations.find((a) => a.handle === manual)!.active, true)
})
test('ABILITY-05 release cancels only WhileInputActive executions and ignores duplicate presses', () => {
  const { actor } = setup([
    ability('Hold', {
      concurrency: 'Parallel',
      triggers: [{ kind: 'WhileInputActive', tag: 'Fire' }],
    }),
  ])
  const grant = ok(actor.grant('Hold')),
    manual = ok(actor.tryActivate(grant))
  ok(actor.pressInput('Fire.Primary'))
  const count = actor.snapshot().activations.length
  ok(actor.pressInput('Fire.Primary'))
  assert.equal(actor.snapshot().activations.length, count)
  ok(actor.releaseInput('Fire.Primary'))
  assert.deepEqual(
    actor
      .snapshot()
      .activations.filter((a) => a.active)
      .map((a) => a.handle),
    [manual],
  )
})
test('ABILITY-05 held input does not activate newly granted abilities; clearInput ends holds', () => {
  const { actor } = setup([ability('Hold', { triggers: [{ kind: 'WhileInputActive', tag: 'Fire' }] })])
  ok(actor.pressInput('Fire'))
  ok(actor.grant('Hold'))
  assert.equal(actor.snapshot().activations.length, 0)
  ok(actor.releaseInput('Fire'))
  ok(actor.pressInput('Fire'))
  assert.equal(actor.snapshot().activations.filter((a) => a.active).length, 1)
  ok(actor.clearInput())
  assert.equal(actor.snapshot().activations.filter((a) => a.active).length, 0)
})
test('ABILITY-05 InputTriggered is a one-shot edge, release does not cancel it', () => {
  const { actor } = setup([ability('Shot', { triggers: [{ kind: 'InputTriggered', tag: 'Fire' }] })])
  ok(actor.grant('Shot'))
  ok(actor.pressInput('Fire'))
  ok(actor.releaseInput('Fire'))
  assert.equal(actor.snapshot().activations.filter((a) => a.active).length, 1)
})
test('ABILITY-05 event triggers run before observers but body sees captured event after dispatch', () => {
  const order: string[] = [],
    events: unknown[] = []
  const { actor, session } = setup(
    [
      ability('React', {
        requiresTarget: true,
        triggers: [
          { kind: 'GameplayEvent', tag: 'Hit' },
          { kind: 'GameplayEvent', tag: 'Hit.Critical' },
        ],
      }),
    ],
    {
      React: (c) => {
        order.push('body')
        events.push(c.triggerEvent)
        ok(c.end())
      },
    },
  )
  ok(actor.grant('React'))
  const target = ok(session.createSystem(['Stats']))
  ok(
    actor.events.subscribe('Hit', () => {
      order.push('observer')
      assert.equal(actor.snapshot().activations.filter((a) => a.active).length, 1)
    }),
  )
  const event = {
    tag: 'Hit.Critical',
    targetId: target.id,
    payload: { damage: 5 },
  }
  ok(actor.send(event))
  event.payload.damage = 99
  assert.deepEqual(order, ['observer', 'body'])
  assert.equal((events[0] as typeof event).payload.damage, 5)
  assert.equal(actor.snapshot().activations.length, 0)
})
test('ABILITY-05 release during Activated cancels queued body before it can execute', () => {
  let calls = 0
  const { actor } = setup(
    [
      ability('Hold', {
        triggers: [{ kind: 'WhileInputActive', tag: 'Fire' }],
      }),
    ],
    {
      Hold: () => {
        calls++
      },
    },
  )
  ok(actor.grant('Hold'))
  ok(
    actor.observe((n) => {
      if (n.tag === 'Activated') ok(actor.releaseInput('Fire'))
    }),
  )
  ok(actor.pressInput('Fire'))
  assert.equal(calls, 0)
  assert.equal(actor.snapshot().activations.length, 0)
})
test('ABILITY-05 lost tag during Activated cancels before body and does not restart', () => {
  let calls = 0
  const { actor } = setup([ability('P', { triggers: [{ kind: 'OwnedTagPresent', tag: 'Ready' }] })], {
    P: () => {
      calls++
    },
  })
  ok(actor.grant('P'))
  let ready: Handle<'Tag'>
  ok(
    actor.observe((n) => {
      if (n.tag === 'Activated') ok(actor.removeTag(ready))
    }),
  )
  // Queue activation through an event so addTag returns its token before dispatch drains.
  ok(
    actor.events.subscribe('Start', () => {
      ready = ok(actor.addTag('Ready'))
    }),
  )
  ok(actor.send({ tag: 'Start' }))
  assert.equal(calls, 0)
  assert.equal(actor.snapshot().activations.length, 0)
})
test('ABILITY-05 rejected automatic activation does not retry on unrelated changes', () => {
  let calls = 0
  const { actor } = setup(
    [
      ability('P', {
        triggers: [{ kind: 'OnGranted' }],
        costs: [{ attribute: 'Mana', amount: 20 }],
      }),
    ],
    {
      P: () => {
        calls++
      },
    },
  )
  const rejects: string[] = []
  ok(
    actor.observe((n) => {
      if (n.tag === 'AbilityTriggerRejected') rejects.push(n.tag)
    }),
  )
  ok(actor.grant('P'))
  ok(actor.setBase('Mana', 100))
  ok(actor.addTag('Other'))
  assert.equal(calls, 0)
  assert.equal(rejects.length, 1)
})
test('ABILITY-01 level update affects next activation, not existing execution', () => {
  const contexts: AbilityContext[] = []
  const { actor } = setup([ability('P', { concurrency: 'Parallel' })], {
    P: (c) => contexts.push(c),
  })
  const g = ok(actor.grant('P', 2))
  ok(actor.tryActivate(g))
  ok(actor.setAbilityLevel(g, 5))
  ok(actor.tryActivate(g))
  assert.deepEqual(
    contexts.map((c) => c.level),
    [2, 5],
  )
  code(actor.setAbilityLevel(g, 0), 'InvalidInteger')
})
test('ABILITY-04 pending removal blocks auto reactivation but release still cleans its old hold', () => {
  const { actor } = setup([ability('Hold', { triggers: [{ kind: 'WhileInputActive', tag: 'Fire' }] })])
  const g = ok(actor.grant('Hold'))
  ok(actor.pressInput('Fire'))
  ok(actor.revoke(g, 'RemoveOnEnd'))
  ok(actor.releaseInput('Fire'))
  assert.equal(actor.snapshot().abilities.length, 0)
  ok(actor.pressInput('Fire'))
  assert.equal(actor.snapshot().activations.filter((a) => a.active).length, 0)
})
test('ABILITY-05 cleanup observes committed replacement and cannot mutate gameplay', () => {
  let first!: AbilityContext
  const { actor } = setup(
    [ability('A', { group: 'ExclusiveReplaceable' }), ability('B', { group: 'ExclusiveReplaceable' })],
    {
      A: (c) => {
        first = c
      },
    },
  )
  ok(actor.tryActivate(ok(actor.grant('A'))))
  const task = ok(first.waitDelay(10))
  task.onTerminal(() => {
    assert.equal(actor.snapshot().activations.filter((a) => a.active).length, 1)
    code(actor.setBase('Health', 0), 'MutationDuringCleanup')
  })
  ok(actor.tryActivate(ok(actor.grant('B'))))
  assert.equal(actor.snapshot().attributes.Health!.current, 100)
})
test('DATA-02 trigger schema rejects duplicates and missing trigger tags', () => {
  const registry = new DefinitionRegistry()
  code(
    registry.prepare(
      ability('P', {
        triggers: [{ kind: 'OnGranted' }, { kind: 'OnGranted' }],
      }),
    ),
    'DuplicateTrigger',
  )
  code(registry.prepare(ability('Q', { triggers: [{ kind: 'OwnedTagPresent' }] })), 'InvalidTag')
  code(
    registry.prepare(ability('R', { triggers: [{ kind: 'OnGranted', tag: 'Unexpected' }] })),
    'UnknownField',
  )
})
test('ABILITY-05 stale tag episodes and revoked grants cannot run queued automatic bodies', () => {
  let calls = 0
  const { actor } = setup(
    [
      ability('P', {
        concurrency: 'Parallel',
        triggers: [{ kind: 'OwnedTagPresent', tag: 'Ready' }],
      }),
      ability('Q', { triggers: [{ kind: 'OnGranted' }] }),
    ],
    {
      P: () => {
        calls++
      },
      Q: () => {
        calls += 100
      },
    },
  )
  ok(actor.grant('P'))
  ok(
    actor.events.subscribe('Batch', () => {
      const token = ok(actor.addTag('Ready'))
      ok(actor.removeTag(token))
      ok(actor.addTag('Ready'))
      const g = ok(actor.grant('Q'))
      ok(actor.revoke(g))
    }),
  )
  ok(actor.send({ tag: 'Batch' }))
  assert.equal(calls, 1)
})
test('ABILITY-05 OnGranted from an effect waits for successful application and runs once', () => {
  let count = 0
  const { actor } = setup(
    [
      ability('P', {
        triggers: [{ kind: 'OnGranted' }],
        requirements: { op: 'All', tags: ['Ready'] },
      }),
      effect('Aura', {
        durationType: 'Infinite',
        grantedTags: ['Ready'],
        grantedAbilities: [{ definition: 'P' }],
      }),
    ],
    {
      P: (c) => {
        count++
        ok(c.end())
      },
    },
  )
  ok(actor.apply('Aura'))
  assert.equal(count, 1)
  ok(actor.setBase('Mana', 11))
  assert.equal(count, 1)
})
test('ABILITY-05 automatic trigger cycles are bounded and clean up the session', () => {
  let actor!: ReturnType<typeof setup>['actor']
  const state = setup(
    [ability('P', { triggers: [{ kind: 'OnGranted' }] })],
    {
      P: () => {
        actor.grant('P')
      },
    },
    { maxNotificationsPerDrain: 30 },
  )
  actor = state.actor
  const result = actor.grant('P')
  ok(result)
  assert.equal(state.session.status, 'Faulted')
  assert.equal(actor.snapshot().abilities.length, 0)
  assert.ok(result.notificationErrors.some((e) => e.code === 'NotificationLimitExceeded'))
})
test('ABILITY-05 automatic cancellation honors rejection policy and emits a diagnostic notice', () => {
  const { actor } = setup([
    ability('Hold', {
      canCancel: false,
      triggers: [{ kind: 'WhileInputActive', tag: 'Fire' }],
    }),
  ])
  const grant = ok(actor.grant('Hold'))
  let rejected = 0
  ok(
    actor.observe((n) => {
      if (n.tag === 'AbilityCancellationRejected') rejected++
    }),
  )
  ok(actor.pressInput('Fire'))
  ok(actor.releaseInput('Fire'))
  assert.equal(actor.snapshot().activations[0]!.active, true)
  assert.equal(rejected, 1)
  ok(actor.revoke(grant))
  assert.equal(actor.snapshot().activations.length, 0)
})
test('ABILITY-04 mutation attempts in a cancellation predicate cannot affect checks', () => {
  let actor!: ReturnType<typeof setup>['actor']
  const state = setup(
    [
      ability('P', {
        canCancel: { kind: 'Requirement', id: 'bad', version: 1 },
      }),
    ],
    {},
    {
      extensions: {
        requirements: {
          bad: {
            validate: () => {},
            evaluate: () => {
              actor.setBase('Health', 0)
              return true
            },
          },
        },
      },
    },
  )
  actor = state.actor
  const a = ok(actor.tryActivate(ok(actor.grant('P')))),
    before = actor.snapshot()
  code(actor.cancel(a), 'MutationDuringCalculation')
  assert.deepEqual(actor.snapshot(), before)
})
test('ABILITY-02 unavailable target checks are marked notEvaluated while owner failures remain visible', () => {
  let calls = 0
  const { actor, session } = setup(
    [
      ability('P', {
        requiresTarget: true,
        costs: [{ attribute: 'Mana', amount: 20 }],
        customRequirements: [{ kind: 'Requirement', id: 'target', version: 1 }],
      }),
    ],
    {},
    {
      extensions: {
        requirements: {
          target: {
            requiresTarget: true,
            validate: () => {},
            evaluate: () => {
              calls++
              return true
            },
          },
        },
      },
    },
  )
  const target = ok(session.createSystem(['Stats']))
  ok(target.dispose())
  const grant = ok(actor.grant('P')),
    check = actor.canActivate(grant, target)
  ok(check)
  assert.deepEqual(check.notEvaluated, ['TargetRequirements', 'target'])
  assert.equal(calls, 0)
  const activation = actor.tryActivate(grant, target)
  code(activation, 'InvalidTarget')
  code(activation, 'InsufficientResource')
  assert.deepEqual(activation.notEvaluated, ['TargetRequirements', 'target'])
})
test('ABILITY-01 async ability implementations cannot silently outlive their execution scope', () => {
  const registry = new DefinitionRegistry()
  ok(registry.prepare(ability('P')))
  code(AbilityRuntime.create(registry, { P: async () => {} }), 'AsyncCallbackUnsupported')
  const state = setup([ability('Q')], {
    Q: () => Promise.reject(Error('late failure')),
  })
  const result = state.actor.tryActivate(ok(state.actor.grant('Q')))
  ok(result)
  assert.equal(state.actor.snapshot().activations.length, 0)
  assert.ok(result.notificationErrors.some((e) => e.code === 'AsyncCallbackUnsupported'))
})
test('ERROR-01 late-registered task terminal observer errors reach the enclosing command', () => {
  let context!: AbilityContext
  const { actor, session } = setup([ability('P')], {
    P: (c) => {
      context = c
    },
  })
  ok(actor.tryActivate(ok(actor.grant('P'))))
  const task = ok(context.waitDelay(1))
  task.onTerminal(() => {
    throw Error('late observer')
  })
  const result = session.advance(1)
  ok(result)
  assert.equal(task.state, 'Completed')
  assert.ok(result.notificationErrors.some((e) => e.code === 'CallbackError'))
})

test('remaining time and duration scaling preserve the tick phase and wait handle', () => {
  const contexts: AbilityContext[] = []
  const { actor, session } = setup(
    [
      ability('Record'),
      effect('Window', {
        durationType: 'Duration',
        duration: scalar(10),
        period: scalar(1),
        modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: scalar(-1) }],
      }),
    ],
    {
      Record: (c) => {
        contexts.push(c)
      },
    },
  )
  const window = ok(actor.apply('Window'))
  assert.ok(window.kind === 'Added')
  const g = ok(actor.grant('Record'))
  const a = ok(actor.tryActivate(g))
  const task = ok(contexts[0]!.waitEffectEnd(actor, window.effectHandle))
  ok(session.advance(2.5))
  ok(actor.scaleEffectDuration(window.effectHandle, 0.5))
  assert.equal(actor.snapshot().effects[0]!.progress, 0.25)
  ok(actor.setEffectRemaining(window.effectHandle, 0.5))
  ok(session.advance(0.5))
  assert.equal(actor.snapshot().attributes.Health!.base, 97)
  assert.equal(task.result, 'Expired')
  ok(actor.cancel(a))
  const second = ok(actor.apply('Window'))
  assert.ok(second.kind === 'Added')
  ok(actor.tryActivate(g))
  const next = ok(contexts[1]!.waitEffectEnd(actor, second.effectHandle))
  ok(actor.removeEffect(second.effectHandle))
  assert.equal(next.result, 'Explicit')
})
test('grant and cast state and cleanup follow their respective handles', () => {
  const contexts: AbilityContext[] = []
  const { actor, session } = setup([ability('Count')], {
    Count: (c) => {
      contexts.push(c)
    },
  })
  const first = ok(actor.grant('Count')),
    second = ok(actor.grant('Count'))
  const a = ok(actor.tryActivate(first)),
    b = ok(actor.tryActivate(second))
  let releases = 0
  ok(
    contexts[0]!.own(() => {
      releases++
    }),
  )
  ok(contexts[0]!.setState('Grant', { count: 2 }))
  ok(contexts[1]!.setState('Cast', { count: 9 }))
  ok(actor.cancel(a))
  assert.equal(releases, 1)
  assert.deepEqual(ok(actor.getAbilityState(first)), { count: 2 })
  assert.deepEqual(ok(actor.getAbilityState(second)), {})
  assert.deepEqual(ok(actor.getAbilityState(b)), { count: 9 })
  for (let i = 0; i < 200; i++) ok(actor.end(ok(actor.tryActivate(first))))
  assert.equal(actor.snapshot().activations.length, 1)
  ok(actor.revoke(first))
  code(actor.getAbilityState(first), 'RemovedAbility')
  ok(actor.dispose())
  assert.equal(session.resolveSystem(actor.id), undefined)
})

test('delayed hits retain cast provenance and application-specific modifiers', () => {
  let cast!: AbilityContext
  const { actor, session } = setup([ability('Shot'), effect('Impact', { durationType: 'Instant' })], {
    Shot: (c) => {
      cast = c
    },
  })
  const target = ok(session.createSystem(['Stats']))
  const weapon = ok(actor.grant('Shot', 1, { sourceObject: 'Bow' }))
  const fired = ok(actor.tryActivate(weapon, target))
  ok(actor.end(fired))
  const combat = {
    ...cast.combat,
    hit: { targetId: target.id, point: [1, 2, 3] as const },
  }
  const hit = ok(
    target.apply('Impact', {
      combat,
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: scalar(-7) }],
    }),
  )
  assert.ok(hit.kind === 'Executed')
  assert.equal(hit.report.combat?.activationId, fired.id)
  assert.equal(hit.report.combat?.sourceObject, 'Bow')
  assert.equal(hit.report.changes[0]?.after?.base, 93)
  ok(target.apply('Impact'))
  assert.equal(target.snapshot().attributes.Health!.base, 93)
  ok(target.dispose())
  code(ok(session.createSystem(['Stats'])).apply('Impact', { combat }), 'InvalidTarget')
})
test('loadout caller values, ownership, cooldown scaling and cost recheck', () => {
  const { actor, session } = setup(
    [
      effect('Cooldown', {
        durationType: 'Duration',
        duration: { kind: 'SetByCaller', tag: 'Time' },
        grantedTags: ['CD'],
      }),
      effect('Gear', {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Attack',
            operation: 'Add',
            magnitude: { kind: 'SetByCaller', tag: 'Power' },
          },
        ],
      }),
      ability('Shot', {
        cooldown: 'Cooldown',
        spendPolicy: { kind: 'ResourceSpendPolicy', id: 'pay', version: 1 },
      }),
      set('Kit', {
        abilities: [{ definition: 'Shot' }],
        effects: [{ definition: 'Gear' }],
      }),
    ],
    {},
    {
      extensions: {
        spending: {
          pay: {
            validate() {},
            plan(c) {
              return { Mana: c.setByCaller.Price! }
            },
          },
        },
      },
    },
  )
  const kit = ok(actor.applySet('Kit', { setByCaller: { Power: 4 }, cooldownScale: 0.5 }))
  const [g] = ok(actor.findAbilities({ definition: 'Shot' }))
  assert.equal(ok(actor.getSetContents(kit)).abilities[0], g)
  assert.equal(actor.snapshot().attributes.Attack!.current, 14)
  const cast = ok(actor.tryActivate(g!, undefined, { setByCaller: { Price: 7, Time: 4 } }))
  ok(actor.setBase('Mana', 3))
  assert.notEqual(actor.commit(cast, 'Fire').status, 'Succeeded')
  assert.equal(actor.snapshot().attributes.Mana!.base, 3)
  ok(actor.setBase('Mana', 10))
  ok(actor.commit(cast, 'Fire'))
  assert.equal(ok(actor.findEffects({ grantedTag: 'CD' }))[0]!.remaining, 2)
  ok(actor.removeSet(kit))
  assert.equal(actor.snapshot().attributes.Attack!.current, 10)
  ok(session.advance(2))
})

test('deferred passive observes final equipment, pool leases retire old time and inputs', () => {
  const seen: number[] = []
  const { session } = setup([ability('Passive', { triggers: [{ kind: 'OnGranted' }] })], {
    Passive: (c) => {
      seen.push(ok(c.readAttribute('Attack')).current)
    },
  })
  const actor = ok(session.createSystem(['Stats'], 0, { deferredStart: true }))
  ok(actor.grant('Passive'))
  ok(actor.setBase('Attack', 22))
  assert.deepEqual(seen, [])
  ok(actor.beginExecution())
  assert.deepEqual(seen, [22])
  let callbacks = 0
  ok(actor.scheduleTask(1, () => callbacks++))
  ok(actor.setTimeScale(0.5))
  ok(session.advance(1))
  assert.equal(actor.time, 0.5)
  ok(actor.setTimeScale(2))
  ok(session.advance(0.25))
  assert.equal(callbacks, 1)
  ok(actor.scheduleTask(1, () => callbacks++))
  ok(actor.deactivate())
  ok(session.advance(1))
  ok(actor.beginExecution())
  assert.deepEqual(seen, [22, 22])
  assert.equal(callbacks, 1)
  const next = ok(actor.resetForPool(['Stats']))
  assert.equal(session.resolveSystem(actor.id), undefined)
  assert.notEqual(next.id, actor.id)
  assert.equal(next.snapshot().attributes.Attack!.current, 10)
})
test('manual cue instances share a parent recipe and stop independently', () => {
  const { actor } = setup([])
  const history: string[] = []
  const router = ok(
    routeCues(actor, {
      'FX.Area': {
        channels: [
          (s) => {
            history.push('start' + s.cueInstanceId)
            return {
              update: (v) => history.push('update' + v.magnitude),
              stop: () => history.push('stop' + s.cueInstanceId),
            }
          },
        ],
      },
    }),
  )
  const a = ok(actor.addCue('FX.Area.Fire')),
    b = ok(actor.addCue('FX.Area.Fire'))
  ok(actor.updateCue(b, { magnitude: 2 }))
  ok(actor.removeCue(a))
  ok(actor.dispose())
  router.dispose()
  assert.deepEqual(history, ['start1', 'start2', 'update2', 'stop1', 'stop2'])
})

test('target selection previews without cost, charges once on confirm, and ignores late input', () => {
  let ctx!: AbilityContext
  const { actor, session } = setup([ability('Area', { costs: [{ attribute: 'Mana', amount: 3 }] })], {
    Area: (c) => {
      ctx = c
    },
  })
  const b = ok(session.createSystem(['Stats']))
  let sink!: Parameters<TargetSelectionHost['open']>[0],
    closes = 0
  const host: TargetSelectionHost = {
    open(s) {
      sink = s
      return () => {
        closes++
      }
    },
  }
  const g = ok(actor.grant('Area'))
  const start = () => {
    const cast = ok(actor.tryActivate(g))
    const task = new TargetSelectionTask(session, host)
    task.onTerminal((t) => {
      if (t.state === 'Completed') ok(ctx.commit('Area'))
    })
    ok(ctx.startTask(task))
    return { cast, task }
  }
  const data = {
    targets: [actor.id, b.id],
    hits: [{ targetId: b.id, point: [0, 1, 2] as const }],
  }
  const a = start()
  sink.preview(data)
  ok(actor.cancel(a.cast))
  sink.confirm(data)
  assert.equal(actor.snapshot().attributes.Mana!.base, 10)
  const second = start()
  sink.confirm(data)
  sink.confirm(data)
  assert.equal(actor.snapshot().attributes.Mana!.base, 7)
  assert.deepEqual(second.task.result?.targets, [actor.id, b.id])
  assert.equal(closes, 2)
})
test('only natural poison expiry explodes and carries its original action', () => {
  const { actor, session } = setup([
    effect('Poison', {
      durationType: 'Duration',
      duration: scalar(1),
      followUps: [{ when: 'Expired', effect: 'Burst' }],
    }),
    effect('Burst', {
      durationType: 'Instant',
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: scalar(-5) }],
    }),
  ])
  const actions: string[] = []
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed') actions.push((n.payload as { actionId: string }).actionId)
    }),
  )
  const poison = ok(actor.apply('Poison'))
  assert.ok(poison.kind === 'Added')
  ok(actor.removeEffect(poison.effectHandle))
  ok(actor.apply('Poison', { actionId: 'PoisonShot' }))
  ok(session.advance(2))
  assert.equal(actor.snapshot().attributes.Health!.base, 95)
  assert.deepEqual(actions, ['PoisonShot'])
})
test('live source capture follows an aura, rejects cycles, and detaches on source teardown', () => {
  const attr = { kind: 'Attribute', from: 'Source', attribute: 'Attack' }
  const { actor, session } = setup([
    effect('Aura', {
      durationType: 'Infinite',
      modifiers: [
        {
          attribute: 'Attack',
          operation: 'Add',
          magnitude: attr,
          capture: 'Live',
        },
      ],
    }),
  ])
  const target = ok(session.createSystem(['Stats']))
  const aura = ok(target.apply('Aura', { source: actor }))
  assert.ok(aura.kind === 'Added')
  assert.equal(target.snapshot().attributes.Attack!.current, 20)
  code(actor.apply('Aura', { source: target }), 'LiveCaptureCycle')
  ok(actor.setBase('Attack', 5))
  assert.equal(target.snapshot().attributes.Attack!.current, 15)
  ok(target.setEffectInhibited(aura.effectHandle, true))
  ok(actor.setBase('Attack', 8))
  assert.equal(target.snapshot().attributes.Attack!.current, 10)
  ok(target.setEffectInhibited(aura.effectHandle, false))
  assert.equal(target.snapshot().attributes.Attack!.current, 18)
  ok(actor.dispose())
  assert.equal(target.snapshot().attributes.Attack!.current, 10)
})

test('two equipment input slots, focus loss and host release clean up only held casts', () => {
  const { actor } = setup([
    ability('Hold', {
      triggers: [{ kind: 'WhileInputActive', tag: 'Default' }],
    }),
  ])
  const a = ok(actor.grant('Hold', 1, { inputTag: 'Primary' }))
  ok(actor.grant('Hold', 1, { inputTag: 'Secondary' }))
  let receive!: (e: HostEvent) => void,
    detached = 0
  const close = ok(
    bindHost(actor, (next) => {
      receive = next
      return () => {
        detached++
      }
    }),
  )
  receive({ kind: 'Pressed', action: 'Primary' })
  receive({ kind: 'Pressed', action: 'Secondary' })
  assert.equal(actor.snapshot().activations.length, 2)
  const primary = actor.snapshot().activations.find((c) => c.trigger?.inputTag === 'Primary')!
  let late!: (v: string) => void,
    movementStops = 0,
    animationStops = 0,
    hits = 0
  const motion = new HostActionTask<string>((notify) => {
    late = notify
    return () => {
      movementStops++
      animationStops++
    }
  })
  motion.onTerminal((t) => {
    if (t.state === 'Completed') hits++
  })
  ok(actor.startTask(primary.handle, motion))
  receive({ kind: 'Released', action: 'Primary' })
  late('Hit')
  assert.equal(hits, 0)
  assert.equal(movementStops, 1)
  assert.equal(animationStops, 1)
  assert.equal(actor.snapshot().activations.length, 1)
  receive({ kind: 'FocusLost' })
  assert.equal(actor.snapshot().activations.length, 0)
  const health: number[] = []
  const off = ok(bindAttribute(actor, 'Health', (v) => health.push(v.current)))
  ok(
    actor.events.subscribe('Collision', () => {
      ok(actor.setBase('Health', 90))
    }),
  )
  receive({ kind: 'Collision', event: { tag: 'Collision.Hit' } })
  off()
  close()
  close()
  receive({ kind: 'Pressed', action: 'Primary' })
  assert.deepEqual(health, [100, 90])
  assert.equal(detached, 1)
  assert.equal(ok(actor.findAbilities({ definition: 'Hold' }))[0], a)
})
test('per-system relationships and count/presence subscriptions', () => {
  const { session, actor } = setup([ability('Magic')])
  const restricted = ok(
    session.createSystem(['Stats'], 0, {
      tagRelationships: [
        {
          abilityQuery: { op: 'Any', tags: ['Magic'] },
          requirements: { op: 'All', tags: ['Ready'] },
        },
      ],
    }),
  )
  code(restricted.tryActivate(ok(restricted.grant('Magic'))), 'OwnerRequirements')
  ok(actor.tryActivate(ok(actor.grant('Magic'))))
  const counts: number[] = [],
    edges: number[] = []
  ok(restricted.observeTag('Ready', 'Count', (n) => counts.push(n)))
  ok(restricted.observeTag('Ready', 'Presence', (n) => edges.push(n)))
  const a = ok(restricted.addTag('Ready')),
    b = ok(restricted.addTag('Ready'))
  ok(restricted.removeTag(a))
  ok(restricted.removeTag(b))
  assert.deepEqual(counts, [1, 2, 1, 0])
  assert.deepEqual(edges, [1, 0])
})
test('content diagnostics identify the invalid extension parameter in its definition', () => {
  const rows = [
    effect('Roll', {
      durationType: 'Instant',
      executions: [
        {
          kind: 'ExecutionCalculation',
          id: 'roll',
          version: 1,
          parameters: {},
        },
      ],
    }),
  ]
  const issues = validateBundle(rows)
  assert.deepEqual(
    issues.map((i) => [i.code, i.path]),
    [['UnknownExtension', 'definitions[0].data.executions[0].id']],
  )
  assert.deepEqual(
    validateBundle(rows, {}, { extensions: { executions: { roll: { validate() {}, execute() {} } } } }),
    [],
  )
})
test('overflow clears only the capped stack and executes its follow-up once', () => {
  const { actor } = setup([
    effect('Charge', {
      durationType: 'Infinite',
      stacking: {
        grouping: 'ByTarget',
        maxStacks: 2,
        scaleModifiers: false,
        clearOnOverflow: true,
        overflowEffect: 'Burst',
      },
      modifiers: [{ attribute: 'Attack', operation: 'Add', magnitude: scalar(2) }],
    }),
    effect('Burst', {
      durationType: 'Instant',
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: scalar(-1) }],
    }),
  ])
  ok(actor.apply('Charge'))
  ok(actor.apply('Charge'))
  assert.equal(actor.snapshot().attributes.Attack!.current, 12)
  assert.equal(ok(actor.apply('Charge')).kind, 'Overflowed')
  assert.equal(actor.snapshot().attributes.Health!.current, 99)
  assert.equal(actor.snapshot().attributes.Attack!.current, 10)
})

test('a resumed period executes immediately once, then uses its new phase', () => {
  const { actor, session } = setup([
    effect('Pulse', {
      durationType: 'Infinite',
      period: scalar(1),
      resumePeriod: 'ExecuteAndRestart',
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: scalar(-2) }],
    }),
  ])
  const e = ok(actor.apply('Pulse'))
  assert.ok(e.kind === 'Added')
  ok(session.advance(0.9))
  ok(actor.setEffectInhibited(e.effectHandle, true))
  ok(session.advance(10))
  ok(actor.setEffectInhibited(e.effectHandle, false))
  assert.equal(actor.snapshot().attributes.Health!.base, 98)
  ok(session.advance(0.5))
  assert.equal(actor.snapshot().attributes.Health!.base, 98)
  ok(session.advance(0.5))
  assert.equal(actor.snapshot().attributes.Health!.base, 96)
})
test("updating and selecting a weapon's modifiers preserves handles and other contributions", () => {
  const { actor } = setup([
    effect('Haste', {
      durationType: 'Infinite',
      assetTags: ['Buff.Speed'],
      stacking: { grouping: 'BySource', maxStacks: 2 },
      modifiers: [
        {
          attribute: 'Attack',
          operation: 'Add',
          magnitude: { kind: 'SetByCaller', tag: 'Power', levelScale: [1, 2] },
        },
      ],
    }),
  ])
  const spec = { combat: { sourceObject: 'Boots' }, setByCaller: { Power: 1 } }
  const e = ok(actor.apply('Haste', spec))
  assert.ok(e.kind === 'Added')
  const other = ok(actor.apply('Haste', spec))
  assert.ok(other.kind === 'Stacked')
  ok(actor.updateEffect(e.effectHandle, { level: 2, setByCaller: { Power: 2 } }))
  assert.equal(actor.snapshot().attributes.Attack!.current, 18)
  const q = {
    sourceObject: 'Boots',
    attribute: 'Attack',
    assetTag: 'Buff',
    effectTag: 'Haste',
  }
  assert.equal(ok(actor.findEffects(q))[0]?.handle, e.effectHandle)
  assert.deepEqual(ok(actor.removeStacks(e.effectHandle, 1)), [e.contributionHandle])
  assert.equal(ok(actor.removeContribution(e.contributionHandle)).changed, false)
  assert.equal(ok(actor.removeContribution(other.contributionHandle)).changed, true)
  assert.equal(ok(actor.findEffects(q)).length, 0)
})
test('a blocked ability and a rejected effect chance leave no follow-up or random spend', () => {
  const { actor, session } = setup(
    [
      ability('Cast'),
      effect('Lock', {
        durationType: 'Infinite',
        blockAbilities: { op: 'Any', tags: ['Cast'] },
      }),
      effect('Unlucky', {
        durationType: 'Infinite',
        applicationChance: 0.2,
        grantedTags: ['Marked'],
        followUps: [{ when: 'Applied', effect: 'Lock' }],
      }),
    ],
    {},
    { random: () => 0.9 },
  )
  const grant = ok(actor.grant('Cast'))
  code(actor.apply('Unlucky'), 'ApplicationChance')
  assert.equal(session.randomCursor, 0)
  assert.equal(actor.snapshot().effects.length, 0)
  ok(actor.apply('Lock'))
  code(actor.tryActivate(grant), 'BlockedByEffect')
})

test('fractional local deadlines survive a large prior world clock and scaled overflow is atomic', () => {
  const { session } = setup([])
  // Original seconds supported 1e16. A Simulation reserves safe integer
  // microseconds plus one day for scheduled continuations.
  code(session.advance(1e16), 'TimeResolutionExceeded')
  assert.equal(session.time, 0)
  ok(session.advance(8e9))
  const a = ok(session.createSystem())
  let calls = 0
  const version = a.commitVersion
  ok(a.scheduleTask(0.1, () => calls++))
  ok(session.advance(0.05))
  assert.equal(a.time, 0.05)
  assert.equal(calls, 0)
  ok(session.advance(0.05))
  assert.equal(calls, 1)
  assert.ok(a.commitVersion > version)
  const fast = ok(session.createSystem([], 0, { timeScale: Number.MAX_VALUE }))
  const before = a.snapshot()
  code(session.advance(2), 'InvalidNumber')
  assert.deepEqual(a.snapshot(), before)
  assert.equal(fast.time, 0)
})
test('deactivation closes active visual and event subscriptions before reusing an owner', () => {
  const { actor } = setup([])
  const signals: string[] = []
  const binding = ok(actor.cues.subscribeWithSnapshot((s) => signals.push(s.kind)))
  ok(binding.resume())
  ok(actor.addCue('FX'))
  ok(actor.deactivate())
  ok(actor.beginExecution())
  ok(actor.addCue('FX'))
  assert.deepEqual(signals, ['Added', 'Removed'])
})
test('zero remaining applies the stack expiry rule; parallel casts isolate state and releases', () => {
  const contexts: AbilityContext[] = []
  const { actor } = setup(
    [
      ability('Shot', { concurrency: 'Parallel' }),
      effect('Window', {
        durationType: 'Duration',
        duration: scalar(2),
        stacking: {
          grouping: 'ByTarget',
          maxStacks: 2,
          expiration: 'RemoveOneAndRefresh',
        },
      }),
    ],
    {
      Shot: (c) => {
        contexts.push(c)
      },
    },
  )
  const g = ok(actor.grant('Shot'))
  const a = ok(actor.tryActivate(g)),
    b = ok(actor.tryActivate(g))
  ok(contexts[0]!.setState('Cast', { hit: { at: [1, 2, 3] } }))
  assert.deepEqual(ok(contexts[1]!.getState('Cast')), {})
  const first = ok(actor.apply('Window'))
  assert.ok(first.kind === 'Added')
  ok(actor.apply('Window'))
  const wait = ok(contexts[1]!.waitEffectEnd(actor, first.effectHandle))
  ok(actor.setEffectRemaining(first.effectHandle, 0))
  assert.equal(wait.state, 'Running')
  assert.equal(actor.snapshot().effects[0]!.stackCount, 1)
  ok(actor.cancel(a))
  ok(actor.setEffectRemaining(first.effectHandle, 0))
  assert.equal(wait.result, 'Expired')
  ok(actor.end(b))
})

test('notice waits complete on the selected commit and cancel when the source retires', () => {
  let ctx!: AbilityContext
  const { actor, session } = setup([ability('Watch'), ability('Pay')], {
    Watch: (c) => {
      ctx = c
    },
  })
  ok(actor.tryActivate(ok(actor.grant('Watch'))))
  const source = ok(session.createSystem(['Stats']))
  const watch = new WaitNoticeTask(
    source,
    'Committed',
    (n) => (n.payload as { key: string }).key === 'Hit',
  )
  ok(ctx.startTask(watch))
  const cast = ok(source.tryActivate(ok(source.grant('Pay'))))
  ok(source.commit(cast, 'Other'))
  assert.equal(watch.state, 'Running')
  ok(source.commit(cast, 'Hit'))
  assert.equal(watch.result?.tag, 'Committed')
  const next = new WaitNoticeTask(source, 'Activated')
  ok(ctx.startTask(next))
  ok(source.dispose())
  assert.equal(next.state, 'Cancelled')
})

test('cue removal stops a later channel after an earlier playback finishes during dispatch', () => {
  const { actor } = setup([])
  const stopped: string[] = []
  let finishFirst!: () => void
  const router = ok(
    routeCues(actor, {
      'Cue.Burst': {
        channels: [
          (_, finished) => {
            finishFirst = finished
            return { stop: () => stopped.push('first') }
          },
          () => {
            finishFirst()
            return { stop: () => stopped.push('second') }
          },
          (_, finished) => {
            finished()
            return { stop: () => stopped.push('third') }
          },
        ],
      },
    }),
  )
  const cue = ok(actor.addCue('Cue.Burst'))
  assert.equal(ok(actor.removeCue(cue)), true)
  router.dispose()
  assert.deepEqual(stopped, ['second'])
})
