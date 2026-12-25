import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  AbilityRuntime,
  Scope,
  EventSource,
  WaitEventTask,
  WaitDelayTask,
  WaitTagTask,
  WaitAttributeTask,
  WaitInputTask,
  AllTask,
  AnyTask,
  type AbilityContext,
  type AbilityImplementation,
  type AbilitySystem,
  type CalculationExtensions,
  type CueSignal,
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
  assert.equal(r.failures[0]?.code, expected, JSON.stringify(r))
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
const stats = (id: string, attributes: unknown[]) => ({
  schemaVersion: 1,
  kind: 'AttributeSet',
  id,
  data: { attributes },
})
const ability = (id: string, data: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  kind: 'Ability',
  id,
  data: {
    implementation: { kind: 'Ability', id: 'test.ability', version: 1 },
    ...data,
  },
})
const set = (id: string, data: Record<string, unknown>) => ({
  schemaVersion: 1,
  kind: 'AbilitySet',
  id,
  data,
})
const ref = (kind: 'AttributeRule' | 'ExecutionCalculation', id: string, parameters = {}) => ({
  kind,
  id,
  version: 1,
  parameters,
})
function setup(
  defs: unknown[] = [],
  options: SessionOptions = {},
  implementation: AbilityImplementation = () => {},
) {
  const registry = new DefinitionRegistry()
  for (const d of [
    stats('Stats', [
      { id: 'Health', base: 100, min: 0, max: 100 },
      { id: 'Attack', base: 10 },
      { id: 'Mana', base: 10, min: 0 },
    ]),
    ...defs,
  ])
    ok(registry.prepare(d))
  const session = ok(AbilityRuntime.create(registry, { 'test.ability': implementation }, options))
  return { session, actor: ok(session.createSystem(['Stats'])) }
}
const value = (a: AbilitySystem, id = 'Attack') => a.snapshot().attributes[id]!.current
function added(a: AbilitySystem, id: string) {
  const r = ok(a.apply(id))
  assert.equal(r.kind, 'Added')
  if (r.kind !== 'Added') throw Error()
  return r
}

test('EFFECT-02 first snapshot, contribution ownership and once-per-instance tags', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      stacking: { grouping: 'ByTarget', maxStacks: 3 },
      grantedTags: ['Buff.Active'],
      modifiers: [
        {
          attribute: 'Attack',
          operation: 'Multiply',
          magnitude: { kind: 'SetByCaller', tag: 'Data.Scale' },
        },
      ],
    }),
  ])
  const one = ok(actor.apply('Buff', { setByCaller: { 'Data.Scale': 1.5 } })),
    two = ok(actor.apply('Buff', { setByCaller: { 'Data.Scale': 9 } }))
  assert.equal(value(actor), 22.5)
  assert.equal(actor.snapshot().tags.Buff, 1)
  if (one.kind !== 'Added' || two.kind !== 'Stacked') throw Error()
  ok(actor.removeContribution(one.contributionHandle))
  assert.equal(value(actor), 15)
  assert.equal(ok(actor.removeContribution(one.contributionHandle)).changed, false)
  ok(actor.removeContribution(two.contributionHandle))
  assert.equal(value(actor), 10)
})
test('EFFECT-02 BySource isolation and overflow refresh never reexecutes or grants tokens', () => {
  const { actor, session } = setup([
    effect('Buff', {
      durationType: 'Duration',
      duration: scalar(1),
      period: scalar(0.5),
      executeOnApplication: true,
      stacking: { grouping: 'BySource', maxStacks: 1, overflow: 'Refresh' },
      modifiers: [mod('Health', -1)],
    }),
  ])
  const source = ok(session.createSystem(['Stats']))
  ok(actor.apply('Buff', { source }))
  ok(session.advance(0.25))
  assert.equal(ok(actor.apply('Buff', { source })).kind, 'Refreshed')
  assert.equal(value(actor, 'Health'), 99)
  ok(actor.apply('Buff'))
  assert.equal(actor.snapshot().effects.length, 2)
})
test('EFFECT-02 RemoveOneAndRefresh keeps period phase through the final boundary', () => {
  const { actor, session } = setup([
    effect('Burn', {
      durationType: 'Duration',
      duration: scalar(1),
      period: scalar(0.5),
      stacking: {
        grouping: 'ByTarget',
        maxStacks: 2,
        expiration: 'RemoveOneAndRefresh',
      },
      modifiers: [mod('Health', -1)],
    }),
  ])
  added(actor, 'Burn')
  ok(actor.apply('Burn'))
  ok(session.advance(2))
  assert.equal(value(actor, 'Health'), 94)
  assert.equal(actor.snapshot().effects.length, 0)
})
test('EFFECT-02 repeated expiration preflight is atomic', () => {
  const { actor, session } = setup(
    [
      effect('Buff', {
        durationType: 'Duration',
        duration: scalar(1),
        stacking: { grouping: 'ByTarget', expiration: 'RefreshDuration' },
      }),
    ],
    { maxTimedTransitionsPerAdvance: 3 },
  )
  added(actor, 'Buff')
  ok(session.advance(3))
  assert.equal(actor.snapshot().effects[0]!.remaining, 1)
  const before = actor.snapshot()
  code(session.advance(4), 'TimeBudgetExceeded')
  assert.deepEqual(actor.snapshot(), before)
})
test('TIME-01 reapplication during callback defers remaining old timeline', () => {
  const { actor, session } = setup([
    effect('Burn', {
      durationType: 'Duration',
      duration: scalar(2),
      period: scalar(0.5),
      stacking: {
        grouping: 'ByTarget',
        maxStacks: 1,
        overflow: 'Refresh',
        periodReset: 'OnApplication',
      },
      modifiers: [mod('Health', -1)],
    }),
  ])
  let once = true
  ok(
    actor.observe((n) => {
      if (n.tag === 'Executed' && once) {
        once = false
        ok(actor.apply('Burn'))
      }
    }),
  )
  added(actor, 'Burn')
  ok(session.advance(2))
  assert.equal(value(actor, 'Health'), 99)
  assert.equal(actor.snapshot().effects[0]!.remaining, 2)
  ok(session.advance(0.5))
  assert.equal(value(actor, 'Health'), 98)
})
test('EFFECT-03 suppressed tags and modifiers resume without replaying missed periods', () => {
  const { actor, session } = setup([
    effect('Power', {
      durationType: 'Infinite',
      ongoing: { op: 'All', tags: ['Ready'] },
      grantedTags: ['Power.On'],
      modifiers: [mod('Attack', 5)],
    }),
    effect('Burn', {
      durationType: 'Infinite',
      period: scalar(1),
      ongoing: { op: 'All', tags: ['Ready'] },
      modifiers: [mod('Health', -1)],
    }),
  ])
  const ready = ok(actor.addTag('Ready'))
  added(actor, 'Power')
  added(actor, 'Burn')
  assert.equal(value(actor), 15)
  ok(actor.removeTag(ready))
  assert.equal(value(actor), 10)
  assert.equal(actor.snapshot().tags.Power, undefined)
  ok(session.advance(20000))
  assert.equal(value(actor, 'Health'), 100)
  ok(actor.addTag('Ready'))
  ok(session.advance(1))
  assert.equal(value(actor, 'Health'), 99)
})
test('STATE-01 tag/inhibition cycle rolls back all state', () => {
  const { actor } = setup([
    effect('Cycle', {
      durationType: 'Infinite',
      grantedTags: ['Self'],
      ongoing: { op: 'None', tags: ['Self'] },
      modifiers: [mod('Attack', 5)],
    }),
  ])
  const before = actor.snapshot()
  code(actor.apply('Cycle'), 'SettleCycle')
  assert.deepEqual(actor.snapshot(), before)
})
test('ATTR-02 thresholds settle with inhibition', () => {
  const { session } = setup([
    stats('Low', [
      {
        id: 'Hp',
        base: 100,
        min: 0,
        max: 100,
        thresholds: [
          {
            tag: 'Low',
            comparison: 'AtOrBelow',
            value: 0.3,
            mode: 'RatioOfMaximum',
          },
        ],
      },
    ]),
    effect('Marker', {
      durationType: 'Infinite',
      ongoing: { op: 'All', tags: ['Low'] },
      grantedTags: ['Danger'],
    }),
  ])
  const a = ok(session.createSystem(['Low']))
  added(a, 'Marker')
  ok(a.setBase('Hp', 30))
  assert.equal(a.snapshot().tags.Danger, 1)
  ok(a.setBase('Hp', 31))
  assert.equal(a.snapshot().tags.Danger, undefined)
})
test('EFFECT-03 immunity and dispel obey atomic application', () => {
  const { actor } = setup([
    effect('Immune', {
      durationType: 'Infinite',
      assetTags: ['Magic'],
      immunity: { op: 'Any', tags: ['Magic'] },
    }),
    effect('Bad', {
      durationType: 'Infinite',
      removeEffectsQuery: { op: 'Any', tags: ['Magic'] },
      modifiers: [mod('Attack', 0, 'DivideAdditive')],
    }),
    effect('Dispel', {
      durationType: 'Instant',
      removeEffectsQuery: { op: 'Any', tags: ['Magic'] },
    }),
  ])
  added(actor, 'Immune')
  code(actor.apply('Immune'), 'Immune')
  const before = actor.snapshot()
  code(actor.apply('Bad'), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.apply('Dispel'))
  assert.equal(actor.snapshot().effects.length, 0)
})
test('EXEC-01 Meta is ephemeral; stacked execution calls calculation once and queues events after commit', () => {
  let calls = 0
  const extensions: CalculationExtensions = {
    executions: {
      damage: {
        validate: () => {},
        execute: (c, o) => {
          calls++
          o.modify('Damage', 3 * c.stackCount)
          o.resultTag('Result.Hit')
        },
      },
    },
    rules: {
      health: {
        validate: () => {},
        execute: (c, o) => {
          o.modifyBase('Health', -(c.meta.Damage ?? 0))
          o.setMeta('Damage', 0)
          o.queueEvent('Damage.Done')
        },
      },
    },
  }
  const { session } = setup(
    [
      stats('Meta', [{ id: 'Damage', kind: 'Meta', rules: [ref('AttributeRule', 'health')] }]),
      effect('Damage', {
        durationType: 'Duration',
        duration: scalar(1),
        period: scalar(1),
        stacking: { grouping: 'ByTarget', maxStacks: 2 },
        executions: [ref('ExecutionCalculation', 'damage')],
      }),
    ],
    { extensions },
  )
  const a = ok(session.createSystem(['Stats', 'Meta']))
  let events = 0
  ok(a.events.subscribe('Damage.Done', () => events++))
  added(a, 'Damage')
  ok(a.apply('Damage'))
  ok(session.advance(1))
  assert.equal(calls, 1)
  assert.equal(value(a, 'Health'), 94)
  assert.equal(a.snapshot().attributes.Damage, undefined)
  assert.equal(events, 1)
})
test('EXEC-01 rejected execution preserves attributes and consumes its periodic slot only', () => {
  const extensions: CalculationExtensions = {
    executions: {
      reject: {
        validate: () => {},
        execute: (_c, o) => {
          o.modify('Health', -10)
          o.reject('NoDamage')
        },
      },
    },
  }
  const { actor, session } = setup(
    [
      effect('Hit', {
        durationType: 'Instant',
        executions: [ref('ExecutionCalculation', 'reject')],
      }),
      effect('Burn', {
        durationType: 'Duration',
        duration: scalar(2),
        period: scalar(1),
        executions: [ref('ExecutionCalculation', 'reject')],
      }),
    ],
    { extensions },
  )
  const before = actor.snapshot()
  code(actor.apply('Hit'), 'NoDamage')
  assert.deepEqual(actor.snapshot(), before)
  let count = 0
  ok(
    actor.observe((n) => {
      if (n.tag === 'ExecutionRejected') count++
    }),
  )
  added(actor, 'Burn')
  ok(session.advance(2))
  assert.equal(count, 2)
  assert.equal(value(actor, 'Health'), 100)
})
test('EXEC-01 ignored mutation attempt is a calculation error', () => {
  let a!: AbilitySystem
  const extensions: CalculationExtensions = {
    executions: {
      bad: {
        validate: () => {},
        execute: () => {
          a.setBase('Health', 0)
        },
      },
    },
  }
  const { actor } = setup(
    [
      effect('Bad', {
        durationType: 'Instant',
        executions: [ref('ExecutionCalculation', 'bad')],
      }),
    ],
    { extensions },
  )
  a = actor
  const before = a.snapshot()
  code(a.apply('Bad'), 'MutationDuringCalculation')
  assert.deepEqual(a.snapshot(), before)
})
test('ATTR-02 invalid Meta persistence is rejected', () => {
  const { session } = setup([
    stats('Meta', [{ id: 'Damage', kind: 'Meta' }]),
    effect('Bad', { durationType: 'Infinite', modifiers: [mod('Damage', 1)] }),
  ])
  code(ok(session.createSystem(['Stats', 'Meta'])).apply('Bad'), 'InvalidMetaModifier')
  const r = new DefinitionRegistry()
  code(r.prepare(stats('Bad', [{ id: 'Damage', kind: 'Meta', base: 0 }])), 'InvalidMetaField')
})
test('SET-01 failed set leaves no attributes, tags, abilities or scopes', () => {
  const { actor } = setup([
    stats('Extra', [{ id: 'Extra', base: 5 }]),
    ability('Skill'),
    effect('Bad', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 0, 'DivideAdditive')],
    }),
    set('BadSet', {
      attributes: ['Extra'],
      tags: ['Owned'],
      abilities: [{ definition: 'Skill' }],
      effects: [{ definition: 'Bad' }],
    }),
  ])
  const before = actor.snapshot()
  code(actor.applySet('BadSet'), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
})
test('SET-01 shared stacks retain unrelated contributions and Instant results', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      stacking: { grouping: 'ByTarget', maxStacks: 5 },
      modifiers: [mod('Attack', 5)],
    }),
    effect('Hit', { durationType: 'Instant', modifiers: [mod('Health', -10)] }),
    set('Kit', {
      tags: ['Kit'],
      effects: [{ definition: 'Buff' }, { definition: 'Hit' }],
    }),
  ])
  const one = ok(actor.applySet('Kit')),
    two = ok(actor.applySet('Kit'))
  assert.equal(value(actor), 20)
  assert.equal(value(actor, 'Health'), 80)
  ok(actor.removeSet(one))
  assert.equal(value(actor), 15)
  assert.equal(actor.snapshot().tags.Kit, 1)
  ok(actor.removeSet(two))
  assert.equal(value(actor), 10)
  assert.equal(value(actor, 'Health'), 80)
  assert.equal(ok(actor.removeSet(two)).changed, false)
})
test('SET-01 pending execution leases its attributes until it ends', () => {
  let c!: AbilityContext
  const { actor } = setup(
    [
      stats('Extra', [{ id: 'Resource', base: 5, min: 0 }]),
      ability('Skill', { costs: [{ attribute: 'Resource', amount: 1 }] }),
      set('Kit', {
        attributes: ['Extra'],
        abilities: [{ definition: 'Skill', removal: 'RemoveOnEnd' }],
      }),
    ],
    {},
    (context) => {
      c = context
    },
  )
  const kit = ok(actor.applySet('Kit'))
  ok(actor.tryActivate(actor.snapshot().abilities[0]!.handle))
  assert.equal(ok(actor.removeSet(kit)).phase, 'Pending')
  assert.equal(value(actor, 'Resource'), 5)
  ok(c.commit('Use', ['Cost']))
  ok(c.end())
  assert.equal(actor.snapshot().attributes.Resource, undefined)
  assert.equal(actor.snapshot().sets.length, 0)
})
test('EFFECT-03 pending granted ability is reused on uninhibition', () => {
  const { actor } = setup([
    ability('Skill'),
    effect('Aura', {
      durationType: 'Infinite',
      ongoing: { op: 'All', tags: ['Ready'] },
      grantedAbilities: [{ definition: 'Skill', removal: 'RemoveOnEnd' }],
    }),
  ])
  const ready = ok(actor.addTag('Ready')),
    aura = added(actor, 'Aura'),
    grant = actor.snapshot().abilities[0]!.handle,
    execution = ok(actor.tryActivate(grant))
  ok(actor.removeTag(ready))
  assert.equal(actor.snapshot().abilities[0]!.pendingRemoval, true)
  ok(actor.addTag('Ready'))
  assert.equal(actor.snapshot().abilities.length, 1)
  assert.equal(actor.snapshot().abilities[0]!.handle, grant)
  ok(actor.removeEffect(aura.effectHandle))
  ok(actor.end(execution))
  assert.equal(actor.snapshot().abilities.length, 0)
})
test('CUE-01 late snapshot buffers events and uninhibition creates a new cue identity', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      cue: 'Cue.Buff',
      ongoing: { op: 'All', tags: ['Ready'] },
    }),
  ])
  const ready = ok(actor.addTag('Ready'))
  const buff = added(actor, 'Buff'),
    signals: CueSignal[] = []
  const connection = ok(actor.cues.subscribeWithSnapshot((s) => signals.push(s)))
  assert.equal(connection.snapshot[0]!.kind, 'WhileActive')
  const old = connection.snapshot[0]!.cueInstanceId
  ok(actor.removeTag(ready))
  assert.equal(signals.length, 0)
  connection.resume()
  assert.deepEqual(
    signals.map((s) => s.kind),
    ['Removed'],
  )
  ok(actor.addTag('Ready'))
  assert.notEqual(signals.at(-1)!.cueInstanceId, old)
  ok(actor.removeEffect(buff.effectHandle))
  assert.equal(signals.at(-1)!.kind, 'Removed')
  connection.unsubscribe()
})
test('CUE-01 Instant is not replayed and disposal removes all active cues', () => {
  const { actor } = setup([
    effect('Hit', { durationType: 'Instant', cue: 'Cue.Hit' }),
    effect('Buff', { durationType: 'Infinite', cue: 'Cue.Buff' }),
  ])
  ok(actor.apply('Hit'))
  const signals: CueSignal[] = []
  const connection = ok(actor.cues.subscribeWithSnapshot((s) => signals.push(s)))
  assert.equal(connection.snapshot.length, 0)
  connection.resume()
  added(actor, 'Buff')
  ok(actor.dispose())
  assert.deepEqual(
    signals.map((s) => s.kind),
    ['Added', 'Removed'],
  )
  assert.equal(signals.at(-1)!.reason, 'OwnerDisposed')
})
test('LIFE-02 Delay uses local paused time and new timers wait until next advance', () => {
  const { actor, session } = setup(),
    scope = new Scope(),
    delay = new WaitDelayTask(actor, 1)
  ok(delay.start(scope))
  ok(actor.setPaused(true))
  ok(session.advance(2))
  assert.equal(delay.state, 'Running')
  ok(actor.setPaused(false))
  ok(session.advance(1))
  assert.equal(delay.state, 'Completed')
  assert.equal(scope.size, 0)
  let child: WaitDelayTask | undefined
  const first = new WaitDelayTask(actor, 1)
  first.onTerminal(() => {
    child = new WaitDelayTask(actor, 0.5)
    ok(child.start(scope))
  })
  ok(first.start(scope))
  ok(session.advance(2))
  assert.equal(child!.state, 'Running')
  ok(session.advance(0.5))
  assert.equal(child!.state, 'Completed')
})
test('LIFE-02 conditions check current state and cancel when the source is disposed', () => {
  const { actor } = setup(),
    scope = new Scope(),
    hp = new WaitAttributeTask(actor, 'Health', 'AtOrBelow', 50),
    ready = new WaitTagTask(actor, 'Ready')
  ok(hp.start(scope))
  ok(ready.start(scope))
  ok(actor.setBase('Health', 50))
  assert.equal(hp.state, 'Completed')
  ok(actor.addTag('Ready'))
  assert.equal(ready.state, 'Completed')
  const instant = new WaitTagTask(actor, 'Ready')
  ok(instant.start(scope))
  assert.equal(instant.state, 'Completed')
  const pending = new WaitTagTask(actor, 'Never')
  ok(pending.start(scope))
  ok(actor.dispose())
  assert.equal(pending.state, 'Cancelled')
  assert.equal(scope.size, 0)
})
test('LIFE-02 input waits require a new transition and cancelInput resets held state', () => {
  const { actor } = setup(),
    scope = new Scope()
  ok(actor.pressInput('Fire'))
  const started = new WaitInputTask(actor.inputs, 'Fire', 'Started')
  ok(started.start(scope))
  ok(actor.pressInput('Fire'))
  assert.equal(started.state, 'Running')
  ok(actor.cancelInput('Fire'))
  ok(actor.pressInput('Fire'))
  assert.equal(started.state, 'Completed')
  const release = new WaitInputTask(actor.inputs, 'Fire', 'Released')
  ok(release.start(scope))
  ok(actor.releaseInput('Fire'))
  assert.equal(release.state, 'Completed')
})
test('LIFE-02 All/Any synchronous children, empty groups and ownership transfer', () => {
  const { actor } = setup(),
    scope = new Scope(),
    zero = new WaitDelayTask(actor, 0),
    never = new WaitDelayTask(actor, 10),
    any = new AnyTask([zero, never])
  ok(any.start(scope))
  assert.equal(any.state, 'Completed')
  assert.equal(never.state, 'Cancelled')
  assert.equal(scope.size, 0)
  const all = new AllTask([])
  ok(all.start(scope))
  assert.equal(all.state, 'Completed')
  code(new AnyTask([]).start(scope), 'EmptyAnyTask')
  const source = new EventSource<{ tag: string }>(),
    task = new WaitEventTask(source, 'Hit')
  ok(task.start(scope))
  const next = new Scope()
  ok(task.transferTo(next))
  scope.close()
  assert.equal(task.state, 'Running')
  next.close()
  assert.equal(task.state, 'Cancelled')
  assert.equal(source.subscriptionCount, 0)
})
test('LIFE-02 ending an activation cancels every task and scheduled timer', () => {
  let c!: AbilityContext
  const { actor, session } = setup([ability('Skill')], {}, (context) => {
    c = context
  })
  ok(actor.tryActivate(ok(actor.grant('Skill'))))
  const delay = ok(c.waitDelay(1)),
    tag = ok(c.waitTag('Never')),
    input = ok(c.waitInput('Fire', 'Started'))
  ok(c.end())
  assert.deepEqual([delay.state, tag.state, input.state], ['Cancelled', 'Cancelled', 'Cancelled'])
  ok(session.advance(2))
  assert.equal(actor.inputs.subscriptionCount, 0)
})
test('CUE-01 disposal while initial snapshot is paused preserves its buffered removal', () => {
  const { actor } = setup([effect('Buff', { durationType: 'Infinite', cue: 'Cue.Buff' })])
  added(actor, 'Buff')
  const signals: CueSignal[] = []
  const connection = ok(actor.cues.subscribeWithSnapshot((s) => signals.push(s)))
  ok(actor.dispose())
  connection.resume()
  assert.deepEqual(
    signals.map((s) => s.kind),
    ['Removed'],
  )
  code(
    actor.cues.subscribeWithSnapshot(() => {}),
    'SourceDisposed',
  )
})
test('LIFE-02 single event delivers Received before terminal observers', () => {
  const source = new EventSource<{ tag: string }>(),
    scope = new Scope(),
    order: string[] = []
  const task = new WaitEventTask(source, 'Hit', () => order.push('Received'))
  task.onTerminal(() => order.push('Completed'))
  ok(task.start(scope))
  ok(source.publish({ tag: 'Hit' }))
  assert.deepEqual(order, ['Received', 'Completed'])
  assert.equal(scope.size, 0)
})
test('SET-01 unrelated abilities with removed resource report MissingAttribute instead of throwing', () => {
  const { actor } = setup([
    stats('Extra', [{ id: 'Resource', base: 5 }]),
    ability('Skill', { costs: [{ attribute: 'Resource', amount: 1 }] }),
    set('Kit', { attributes: ['Extra'] }),
  ])
  const kit = ok(actor.applySet('Kit')),
    grant = ok(actor.grant('Skill'))
  ok(actor.removeSet(kit))
  const check = ok(actor.canActivate(grant))
  assert.equal(check.allowed, false)
  assert.equal(check.failures[0]!.code, 'MissingAttribute')
})
test('EFFECT-03 canApply requirements include immunity', () => {
  const { actor } = setup([
    effect('Immune', {
      durationType: 'Infinite',
      immunity: { op: 'Any', tags: ['Magic'] },
    }),
    effect('Magic', { durationType: 'Instant' }),
  ])
  added(actor, 'Immune')
  assert.equal(ok(actor.canApply('Magic')).allowed, false)
})
test('SET-01 allocator keeps effect grants and subsequent set effects independently addressable', () => {
  const { actor } = setup([
    ability('Skill'),
    effect('Aura', {
      durationType: 'Infinite',
      grantedAbilities: [{ definition: 'Skill' }],
    }),
    effect('Buff', { durationType: 'Infinite', modifiers: [mod('Attack', 1)] }),
    set('Kit', { effects: [{ definition: 'Aura' }, { definition: 'Buff' }] }),
  ])
  const kit = ok(actor.applySet('Kit'))
  const snap = actor.snapshot()
  const ids = [
    ...snap.effects.flatMap((e) => [e.handle.id, ...e.contributions.map((t) => t.id)]),
    ...snap.abilities.map((a) => a.handle.id),
    kit.id,
  ]
  assert.equal(new Set(ids).size, ids.length)
  ok(actor.tryActivate(snap.abilities[0]!.handle))
  ok(actor.removeSet(kit))
  assert.equal(actor.snapshot().abilities.length, 0)
  assert.equal(actor.snapshot().effects.length, 0)
})
test('SET-01 full-stack Refresh grants no ownership of pre-existing stack', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      stacking: { grouping: 'ByTarget', overflow: 'Refresh' },
      modifiers: [mod('Attack', 5)],
    }),
    set('Kit', { effects: [{ definition: 'Buff' }] }),
  ])
  const original = added(actor, 'Buff'),
    kit = ok(actor.applySet('Kit'))
  ok(actor.removeSet(kit))
  assert.equal(value(actor), 15)
  ok(actor.removeContribution(original.contributionHandle))
  assert.equal(value(actor), 10)
})
test('SET-01 removed attributes make persistent modifiers dormant, reattachment recalculates', () => {
  const { actor } = setup([
    stats('Extra', [{ id: 'Resource', base: 5 }]),
    effect('Buff', {
      durationType: 'Infinite',
      modifiers: [mod('Resource', 3)],
    }),
    set('Kit', { attributes: ['Extra'] }),
  ])
  const kit = ok(actor.applySet('Kit'))
  added(actor, 'Buff')
  assert.equal(value(actor, 'Resource'), 8)
  ok(actor.removeSet(kit))
  assert.equal(actor.snapshot().attributes.Resource, undefined)
  ok(actor.applySet('Kit'))
  assert.equal(value(actor, 'Resource'), 8)
})
test('ATTR-02 registered dependency order overrides numeric order and failure rolls back', () => {
  const trace: string[] = []
  const extensions: CalculationExtensions = {
    rules: {
      first: {
        order: 99,
        validate: () => {},
        execute: (c, o) => {
          trace.push('first')
          o.setMeta('Damage', (c.meta.Damage ?? 0) * 2)
        },
      },
      second: {
        order: 0,
        after: ['first'],
        validate: () => {},
        execute: (c, o) => {
          trace.push('second')
          o.modifyBase('Health', -(c.meta.Damage ?? 0))
        },
      },
    },
  }
  const { session } = setup(
    [
      stats('Meta', [
        {
          id: 'Damage',
          kind: 'Meta',
          rules: [ref('AttributeRule', 'second'), ref('AttributeRule', 'first')],
        },
      ]),
      effect('Hit', { durationType: 'Instant', modifiers: [mod('Damage', 3)] }),
    ],
    { extensions },
  )
  const a = ok(session.createSystem(['Stats', 'Meta']))
  ok(a.apply('Hit'))
  assert.deepEqual(trace, ['first', 'second'])
  assert.equal(value(a, 'Health'), 94)
})
test('LIFE-02 failed child fails an All group and cancels siblings', () => {
  const { actor } = setup(),
    scope = new Scope(),
    invalid = new WaitAttributeTask(actor, 'Missing', 'AtOrAbove', 0),
    sibling = new WaitDelayTask(actor, 5),
    all = new AllTask([invalid, sibling])
  ok(all.start(scope))
  assert.equal(all.state, 'Failed')
  assert.equal(sibling.state, 'Cancelled')
  assert.equal(scope.size, 0)
})
test('EXEC-01 random cursor and cached samples roll back with a rejected or invalid execution', () => {
  let reads = 0,
    deny = true
  const extensions: CalculationExtensions = {
    executions: {
      roll: {
        validate: () => {},
        execute: (c, o) => {
          o.modify('Health', -c.random() * 10)
          if (deny) o.reject('Denied')
        },
      },
    },
  }
  const { actor, session } = setup(
    [
      effect('Roll', {
        durationType: 'Instant',
        executions: [ref('ExecutionCalculation', 'roll')],
      }),
    ],
    {
      extensions,
      random: () => {
        reads++
        return 0.5
      },
    },
  )
  code(actor.apply('Roll'), 'Denied')
  assert.equal(session.randomCursor, 0)
  assert.equal(reads, 1)
  deny = false
  ok(actor.apply('Roll'))
  assert.equal(value(actor, 'Health'), 95)
  assert.equal(session.randomCursor, 1)
  assert.equal(reads, 1)
})
test('MAG-02 custom execution source dependencies support early capture after source disposal', () => {
  const extensions: CalculationExtensions = {
    executions: {
      hit: {
        sourceAttributes: ['Attack'],
        validate: () => {},
        execute: (c, o) => o.modify('Health', -c.source!.Attack!.current),
      },
    },
  }
  const { actor, session } = setup(
    [
      effect('Hit', {
        durationType: 'Instant',
        executions: [ref('ExecutionCalculation', 'hit')],
      }),
    ],
    { extensions },
  )
  const source = ok(session.createSystem(['Stats'])),
    capture = ok(source.captureSource('Hit'))
  ok(source.setBase('Attack', 99))
  ok(source.dispose())
  ok(actor.apply('Hit', { sourceCapture: capture }))
  assert.equal(value(actor, 'Health'), 90)
})
test('CUE-01 suppression and dispel carry distinct termination reasons', () => {
  const { actor } = setup([
    effect('Buff', {
      durationType: 'Infinite',
      cue: 'Cue.Buff',
      ongoing: { op: 'All', tags: ['Ready'] },
      assetTags: ['Magic'],
    }),
    effect('Dispel', {
      durationType: 'Instant',
      removeEffectsQuery: { op: 'Any', tags: ['Magic'] },
    }),
  ])
  const ready = ok(actor.addTag('Ready')),
    signals: CueSignal[] = []
  const c = ok(actor.cues.subscribeWithSnapshot((s) => signals.push(s)))
  ok(c.resume())
  added(actor, 'Buff')
  ok(actor.removeTag(ready))
  assert.equal(signals.at(-1)!.reason, 'Inhibited')
  ok(actor.addTag('Ready'))
  ok(actor.apply('Dispel'))
  assert.equal(signals.at(-1)!.reason, 'Dispelled')
})
test('LIFE-02 clock disposal cancels externally owned delay tasks', () => {
  const { actor } = setup(),
    scope = new Scope(),
    task = new WaitDelayTask(actor, 1)
  ok(task.start(scope))
  ok(actor.dispose())
  assert.equal(task.state, 'Cancelled')
  assert.equal(scope.size, 0)
})
test('SET-01 invalid removal preserves every owned component', () => {
  const { actor } = setup([
    effect('Two', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 2, 'DivideAdditive')],
    }),
    effect('Zero', {
      durationType: 'Infinite',
      modifiers: [mod('Attack', 0, 'DivideAdditive')],
    }),
    set('Kit', { tags: ['Owned'], effects: [{ definition: 'Two' }] }),
  ])
  const kit = ok(actor.applySet('Kit'))
  added(actor, 'Zero')
  const before = actor.snapshot()
  code(actor.removeSet(kit), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
})
test('SET-01 external maximum dependency prevents attribute removal', () => {
  const { actor } = setup([
    stats('Maximum', [{ id: 'Max', base: 100 }]),
    stats('Resource', [{ id: 'Resource', base: 10, maximumAttribute: 'Max' }]),
    set('A', { attributes: ['Maximum'] }),
    set('B', { attributes: ['Resource'] }),
  ])
  const a = ok(actor.applySet('A')),
    b = ok(actor.applySet('B'))
  const before = actor.snapshot()
  code(actor.removeSet(a), 'AttributeSetInUse')
  assert.deepEqual(actor.snapshot(), before)
  ok(actor.removeSet(b))
  ok(actor.removeSet(a))
})
test('EFFECT-03 CancelImmediately removes effect-owned running abilities and tasks', () => {
  let context!: AbilityContext
  const { actor } = setup(
    [
      ability('Skill'),
      effect('Aura', {
        durationType: 'Infinite',
        ongoing: { op: 'All', tags: ['Ready'] },
        grantedAbilities: [{ definition: 'Skill' }],
      }),
    ],
    {},
    (c) => {
      context = c
    },
  )
  const ready = ok(actor.addTag('Ready'))
  added(actor, 'Aura')
  ok(actor.tryActivate(actor.snapshot().abilities[0]!.handle))
  const task = ok(context.waitDelay(10))
  ok(actor.removeTag(ready))
  assert.equal(task.state, 'Cancelled')
  assert.equal(actor.snapshot().abilities.length, 0)
  assert.equal(actor.snapshot().activations.length, 0)
})
test('STATE-01 failed AbilitySet rolls back RNG along with prior Instant execution', () => {
  let samples = 0
  const extensions: CalculationExtensions = {
    executions: {
      roll: {
        validate: () => {},
        execute: (c, o) => o.modify('Health', -c.random()),
      },
    },
  }
  const { actor, session } = setup(
    [
      effect('Roll', {
        durationType: 'Instant',
        executions: [ref('ExecutionCalculation', 'roll')],
      }),
      effect('Bad', {
        durationType: 'Infinite',
        modifiers: [mod('Attack', 0, 'DivideAdditive')],
      }),
      set('Kit', { effects: [{ definition: 'Roll' }, { definition: 'Bad' }] }),
    ],
    {
      extensions,
      random: () => {
        samples++
        return 0.5
      },
    },
  )
  const before = actor.snapshot()
  code(actor.applySet('Kit'), 'InvalidDivisor')
  assert.deepEqual(actor.snapshot(), before)
  assert.equal(session.randomCursor, 0)
  ok(actor.apply('Roll'))
  assert.equal(samples, 1)
  assert.equal(session.randomCursor, 1)
})
test('TIME-01 due task budget rejection preserves time and task ownership', () => {
  const { actor, session } = setup([], { maxTimedTransitionsPerAdvance: 2 }),
    scope = new Scope()
  const tasks = [1, 2, 3].map(() => new WaitDelayTask(actor, 1))
  tasks.forEach((t) => ok(t.start(scope)))
  code(session.advance(1), 'TimeBudgetExceeded')
  assert.equal(actor.time, 0)
  assert.ok(tasks.every((t) => t.state === 'Running'))
  assert.equal(scope.size, 3)
  scope.close()
})

test('TIME-01 simultaneous periods preserve owner, effect, final tick, Cue and timer order', () => {
  const pulse = (id: string) =>
    effect(id, {
      durationType: 'Duration',
      duration: scalar(1),
      period: scalar(0.5),
      grantedTags: [`Active.${id}`],
      cue: `Cue.${id}`,
      modifiers: [mod('Health', -1)],
    })
  const { session, actor } = setup([pulse('A'), pulse('B')])
  const early = ok(session.createSystem(['Stats'], -1))
  const peer = ok(session.createSystem(['Stats']))
  const trace: string[] = []
  for (const [name, owner] of [
    ['first', actor],
    ['early', early],
    ['peer', peer],
  ] as const) {
    const handles = new Map([
      ['B', added(owner, 'B').effectHandle],
      ['A', added(owner, 'A').effectHandle],
    ])
    const cues = ok(owner.cues.subscribeWithSnapshot((s) => trace.push(`${name}:${s.cueTag}:${s.kind}`)))
    ok(cues.resume())
    ok(
      owner.observe((n) => {
        if (n.tag === 'Executed') {
          const p = n.payload as {
            definition: string
            sequence: number
            scheduledAt: number
            observedAt: number
          }
          trace.push(`${name}:${p.definition}:${p.sequence}:${p.scheduledAt}:${p.observedAt}`)
          assert.equal(ok(owner.hasTag(`Active.${p.definition}`)), true)
        } else if (n.tag === 'EffectRemoved') {
          const p = n.payload as { effectHandle: unknown; reason: string }
          const id = [...handles].find(([, handle]) => handle === p.effectHandle)![0]
          trace.push(`${name}:${id}:${p.reason}`)
        }
      }),
    )
    ok(owner.scheduleTask(1, () => trace.push(`${name}:timer`)))
  }
  const result = session.advance(1)
  ok(result)
  assert.deepEqual(result.notificationErrors, [])
  const expected = ['early', 'first', 'peer'].flatMap((name) => [
    ...['B', 'A'].flatMap((id) => [
      `${name}:${id}:1:0.5:1`,
      `${name}:Cue.${id}:Executed`,
      `${name}:${id}:2:1:1`,
      `${name}:Cue.${id}:Executed`,
      `${name}:${id}:Expired`,
      `${name}:Cue.${id}:Removed`,
    ]),
    `${name}:timer`,
  ])
  assert.deepEqual(trace, expected)
  for (const owner of [actor, early, peer]) {
    assert.equal(value(owner, 'Health'), 96)
    assert.equal(ok(owner.hasTag('Active')), false)
    assert.equal(owner.snapshot().effects.length, 0)
  }
})

test('TIME-01 a tick callback changes tag-qualified persistent and periodic modifiers before the next tick', () => {
  const ready = { op: 'All', tags: ['Ready'] }
  const { session, actor } = setup([
    effect('Power', {
      durationType: 'Infinite',
      modifiers: [{ ...mod('Attack', 5), target: ready }],
    }),
    effect('Pulse', {
      durationType: 'Duration',
      duration: scalar(3),
      period: scalar(1),
      modifiers: [{ ...mod('Health', -1), target: ready }],
    }),
  ])
  added(actor, 'Power')
  const token = ok(actor.addTag('Ready'))
  added(actor, 'Pulse')
  const samples: number[][] = []
  ok(
    actor.observe((n) => {
      if (n.tag !== 'Executed') return
      samples.push([value(actor, 'Health'), value(actor, 'Attack')])
      if (samples.length === 1) ok(actor.removeTag(token))
      if (samples.length === 2) ok(actor.addTag('Ready'))
    }),
  )
  const result = session.advance(3)
  ok(result)
  assert.deepEqual(result.notificationErrors, [])
  assert.deepEqual(samples, [
    [99, 15],
    [99, 10],
    [98, 15],
  ])
})

test('TIME-01 a periodic threshold inhibits later catch-up ticks and defers expiry to the next advance', () => {
  const { session } = setup([
    stats('Battery', [
      {
        id: 'Energy',
        base: 2,
        thresholds: [{ tag: 'Low', comparison: 'AtOrBelow', value: 1 }],
      },
    ]),
    effect('Drain', {
      durationType: 'Duration',
      duration: scalar(1),
      period: scalar(0.25),
      modifiers: [mod('Energy', -1)],
      ongoing: { op: 'None', tags: ['Low'] },
      grantedTags: ['Draining'],
    }),
    effect('Warn', {
      durationType: 'Infinite',
      ongoing: { op: 'All', tags: ['Low'] },
      grantedTags: ['Warning'],
    }),
  ])
  const owner = ok(session.createSystem(['Battery']))
  added(owner, 'Warn')
  added(owner, 'Drain')
  const trace: string[] = []
  ok(
    owner.observe((n) => {
      if (n.tag === 'Executed' || n.tag === 'EffectRemoved') trace.push(n.tag)
    }),
  )
  // Inhibition revises the effect during the first tick of this catch-up.
  ok(session.advance(1))
  assert.deepEqual(trace, ['Executed'])
  assert.equal(value(owner, 'Energy'), 1)
  assert.equal(ok(owner.hasTag('Warning')), true)
  assert.equal(ok(owner.hasTag('Draining')), false)
  ok(session.advance(0.01))
  assert.deepEqual(trace, ['Executed', 'EffectRemoved'])
  assert.equal(owner.snapshot().effects.length, 1)
})

test('period expiration updates tag-qualified persistent modifiers after a duration refresh', () => {
  const { actor, session } = setup([
    effect('Mark', {
      durationType: 'Duration',
      duration: scalar(0.2),
      period: scalar(0.1),
      grantedTags: ['Vulnerable.Fire'],
      modifiers: [mod('Health', -1)],
    }),
    effect('Exposure', {
      durationType: 'Infinite',
      modifiers: [{ ...mod('Attack', 4), target: { op: 'Any', tags: ['Vulnerable'] } }],
    }),
  ])
  added(actor, 'Exposure')
  const mark = added(actor, 'Mark').effectHandle
  ok(session.advance(0.1))
  assert.equal(value(actor), 14)
  ok(actor.setEffectRemaining(mark, 0.2))
  ok(session.advance(0.1))
  assert.equal(value(actor), 14)
  ok(session.advance(0.1))
  assert.equal(value(actor), 10)
  assert.equal(value(actor, 'Health'), 97)
  assert.equal(actor.snapshot().tags.Vulnerable, undefined)
})

test('settle limits count an attribute-only pass and preserve rollback during cascades', () => {
  const { actor } = setup([], { settleLimit: 1 })
  code(actor.setBase('Attack', 11), 'SettleCycle')
  assert.equal(value(actor), 10)
  for (const limit of [2, 4]) {
    const { session } = setup(
      [
        stats('Stamina', [
          {
            id: 'Energy',
            base: 5,
            thresholds: [{ tag: 'Empty', comparison: 'AtOrBelow', value: 1 }],
          },
        ]),
        effect('Sprint', {
          durationType: 'Infinite',
          ongoing: { op: 'None', tags: ['Empty'] },
          grantedTags: ['Sprinting'],
        }),
      ],
      { settleLimit: limit },
    )
    const runner = ok(session.createSystem(['Stamina']))
    added(runner, 'Sprint')
    const r = runner.setBase('Energy', 1)
    if (limit === 2) {
      code(r, 'SettleCycle')
      assert.equal(value(runner, 'Energy'), 5)
      assert.equal(runner.snapshot().tags.Sprinting, 1)
    } else {
      ok(r)
      assert.equal(value(runner, 'Energy'), 1)
      assert.equal(runner.snapshot().tags.Sprinting, undefined)
    }
  }
})

test('shared live edges survive failed cycles and detach after their last effect', () => {
  const { actor: a, session } = setup([
    effect('Aura', {
      durationType: 'Infinite',
      modifiers: [
        {
          attribute: 'Attack',
          operation: 'Add',
          capture: 'Live',
          magnitude: { kind: 'Attribute', from: 'Source', attribute: 'Attack' },
        },
      ],
    }),
  ])
  const b = ok(session.createSystem(['Stats'])),
    c = ok(session.createSystem(['Stats']))
  const attach = (to: AbilitySystem, source: AbilitySystem) => {
    const r = ok(to.apply('Aura', { source }))
    assert.equal(r.kind, 'Added')
    return r.effectHandle
  }
  const first = attach(b, a),
    second = attach(b, a)
  attach(c, b)
  code(a.apply('Aura', { source: c }), 'LiveCaptureCycle')
  ok(a.setBase('Attack', 12))
  assert.equal(value(c), 44)
  ok(b.removeEffect(first))
  code(a.apply('Aura', { source: c }), 'LiveCaptureCycle')
  ok(b.removeEffect(second))
  attach(a, c)
  ok(b.setBase('Attack', 5))
  assert.equal(value(c), 15)
  assert.equal(value(a), 27)
})

test('a maximum attribute participates in live capture cycles across owners', () => {
  const live = (id: string, attribute: string, from: string) =>
    effect(id, {
      durationType: 'Infinite',
      modifiers: [
        {
          attribute,
          operation: 'Add',
          capture: 'Live',
          magnitude: { kind: 'Attribute', from: 'Source', attribute: from },
        },
      ],
    })
  const { session, actor } = setup([
    stats('Bounded', [
      { id: 'Cap', base: 20 },
      { id: 'Energy', base: 15, maximumAttribute: 'Cap' },
    ]),
    live('Regen', 'Attack', 'Energy'),
    live('Expand', 'Cap', 'Attack'),
  ])
  const battery = ok(session.createSystem(['Bounded']))
  const regen = ok(actor.apply('Regen', { source: battery }))
  assert.equal(regen.kind, 'Added')
  code(battery.apply('Expand', { source: actor }), 'LiveCaptureCycle')
  ok(battery.setBase('Cap', 5))
  assert.equal(value(actor), 15)
  ok(actor.removeEffect(regen.effectHandle))
  ok(battery.apply('Expand', { source: actor }))
  assert.equal(value(battery, 'Cap'), 15)
})

test('catch-up preserves cue snapshots and cursor order across observer edits', () => {
  const pulse = (id: string) =>
    effect(id, {
      durationType: 'Duration',
      duration: scalar(0.4),
      period: scalar(0.1),
      modifiers: [mod('Health', -1)],
      cue: 'Cue.' + id,
    })
  const { actor, session } = setup([pulse('First'), pulse('Second')])
  added(actor, 'First')
  const second = added(actor, 'Second')
  const trace: CueSignal[] = []
  const sub = ok(actor.cues.subscribeWithSnapshot((s) => trace.push(s)))
  ok(sub.resume())
  const sequences: number[] = []
  const observations: string[][] = []
  ok(
    actor.observe((notice) => {
      if (notice.tag !== 'Executed') return
      const { sequence } = notice.payload as { sequence: number }
      sequences.push(sequence)
      const view = ok(actor.cues.subscribeWithSnapshot(() => {}))
      observations.push(view.snapshot.map((s) => s.cueTag))
      view.unsubscribe()
      if (sequence === 1) ok(actor.addTag('Observed'))
      if (sequence === 2) ok(actor.removeEffect(second.effectHandle))
    }),
  )
  for (let i = 0; i < 2; i++) {
    const tick = session.advance(0.2)
    ok(tick)
    assert.deepEqual(tick.notificationErrors, [])
  }
  assert.deepEqual(sequences, [1, 2, 3, 4])
  assert.deepEqual(observations, [
    ['Cue.First', 'Cue.Second'],
    ['Cue.First', 'Cue.Second'],
    ['Cue.First'],
    ['Cue.First'],
  ])
  assert.deepEqual(
    trace.map((s) => [s.cueTag, s.kind]),
    [
      ['Cue.First', 'Executed'],
      ['Cue.First', 'Executed'],
      ['Cue.Second', 'Removed'],
      ['Cue.First', 'Executed'],
      ['Cue.First', 'Executed'],
      ['Cue.First', 'Removed'],
    ],
  )
  assert.deepEqual(
    trace.map((s) => s.cursor),
    [3, 4, 5, 6, 7, 8],
  )
  assert.equal(trace[2]!.remaining, 0.2)
  assert.equal(trace.at(-1)!.remaining, 0)
  assert.equal(trace.at(-1)!.reason, 'Expired')
  assert.equal(value(actor, 'Health'), 96)
})
