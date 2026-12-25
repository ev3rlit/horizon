import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DefinitionRegistry,
  AbilityRuntime,
  Scope,
  CompletionQueue,
  type AbilitySystem,
  type CalculationExtensions,
  type Result,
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
const effect = (id: string, data: Record<string, unknown>) => ({
  schemaVersion: 1,
  kind: 'Effect',
  id,
  data,
})
const custom = (id: string, parameters = {}) => ({
  kind: 'Custom',
  extension: { kind: 'MagnitudeCalculation', id, version: 1, parameters },
})
function setup(defs: unknown[] = [], extensions: CalculationExtensions = {}) {
  const registry = new DefinitionRegistry()
  ok(
    registry.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: {
        attributes: [
          { id: 'Health', base: 100, min: 0 },
          { id: 'Attack', base: 10 },
        ],
      },
    }),
  )
  for (const d of defs) ok(registry.prepare(d))
  const session = ok(AbilityRuntime.create(registry, {}, { extensions }))
  return { session, actor: ok(session.createSystem(['Stats'])) }
}

test('TAG-01 TagStack is exact-key, bounded and independent from owned tag counts', () => {
  const { actor } = setup()
  ok(actor.addTagStack('Ammo.Fire', 3))
  assert.equal(ok(actor.getTagStack('Ammo')), 0)
  assert.equal(actor.snapshot().tags.Ammo, undefined)
  ok(actor.addTag('Ammo.Fire'))
  ok(actor.removeTagStack('Ammo.Fire', 2))
  assert.equal(ok(actor.getTagStack('Ammo.Fire')), 1)
  assert.equal(actor.snapshot().tags.Ammo, 1)
  const before = actor.snapshot()
  code(actor.removeTagStack('Ammo.Fire', 2), 'InvalidInteger')
  code(actor.setTagStack('Ammo.Fire', Number.MAX_SAFE_INTEGER + 1), 'InvalidInteger')
  assert.deepEqual(actor.snapshot(), before)
  const version = actor.commitVersion
  ok(actor.setTagStack('Ammo.Fire', 1))
  assert.equal(actor.commitVersion, version)
})
test('MAG-01 custom magnitude applies level scale/clamp/multiplier in the specified order', () => {
  const { actor } = setup(
    [
      effect('Buff', {
        durationType: 'Infinite',
        modifiers: [
          {
            attribute: 'Attack',
            operation: 'Add',
            magnitude: {
              ...custom('value'),
              levelScale: [1, 3],
              minimum: 0,
              maximum: 10,
            },
          },
        ],
      }),
    ],
    {
      magnitudes: {
        value: {
          validate: () => {},
          calculate: (c) => c.attributes.Attack!.current / 2,
        },
      },
    },
  )
  ok(actor.apply('Buff', { level: 2, multiplier: 2 }))
  assert.equal(actor.snapshot().attributes.Attack!.current, 30)
})
test('MAG-02 custom early captures retain declared attributes, tags and TagStacks', () => {
  const { actor, session } = setup(
    [
      effect('Hit', {
        durationType: 'Instant',
        modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: custom('hit') }],
      }),
    ],
    {
      magnitudes: {
        hit: {
          sourceAttributes: ['Attack'],
          sourceTags: ['Ready'],
          sourceStacks: ['Ammo'],
          validate: () => {},
          calculate: (c) =>
            -(c.source!.Attack!.current + (c.sourceTags.Ready ?? 0) + (c.sourceStacks.Ammo ?? 0)),
        },
      },
    },
  )
  const source = ok(session.createSystem(['Stats']))
  ok(source.addTag('Ready'))
  ok(source.setTagStack('Ammo', 2))
  const capture = ok(source.captureSource('Hit'))
  ok(source.setBase('Attack', 99))
  ok(source.dispose())
  ok(actor.apply('Hit', { sourceCapture: capture }))
  assert.equal(actor.snapshot().attributes.Health!.current, 87)
})
test('MAG-01 custom duration is resolved once and obeys periodic expiry', () => {
  const { actor, session } = setup(
    [
      effect('Clock', {
        durationType: 'Duration',
        duration: custom('duration'),
        grantedTags: ['Clock'],
      }),
    ],
    {
      magnitudes: {
        duration: { validate: () => {}, calculate: (c) => c.stacks.Time ?? 1 },
      },
    },
  )
  ok(actor.setTagStack('Time', 2))
  ok(actor.apply('Clock'))
  ok(actor.setTagStack('Time', 100))
  ok(session.advance(2))
  assert.equal(actor.snapshot().effects.length, 0)
})
test('EXT-01 invalid custom results and ignored mutations leave state unchanged', () => {
  let owner!: AbilitySystem
  const { actor } = setup(
    [
      effect('Bad', {
        durationType: 'Instant',
        modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: custom('bad') }],
      }),
      effect('Mutation', {
        durationType: 'Instant',
        modifiers: [
          {
            attribute: 'Health',
            operation: 'Add',
            magnitude: custom('mutation'),
          },
        ],
      }),
    ],
    {
      magnitudes: {
        bad: { validate: () => {}, calculate: () => Infinity },
        mutation: {
          validate: () => {},
          calculate: () => {
            owner.addTag('Bad')
            return 0
          },
        },
      },
    },
  )
  owner = actor
  const before = actor.snapshot()
  code(actor.apply('Bad'), 'InvalidNumber')
  code(actor.apply('Mutation'), 'MutationDuringCalculation')
  assert.deepEqual(actor.snapshot(), before)
})
test('EFFECT-02 custom stack key partitions a definition but cannot merge different definitions', () => {
  const stack = {
    grouping: 'ByTarget',
    maxStacks: 2,
    key: { kind: 'StackKey', id: 'key', version: 1 },
  }
  const { actor } = setup(
    [
      effect('A', { durationType: 'Infinite', stacking: stack }),
      effect('B', { durationType: 'Infinite', stacking: stack }),
    ],
    {
      stackKeys: {
        key: {
          validate: () => {},
          calculate: (c) => String(c.setByCaller.Group ?? 0),
        },
      },
    },
  )
  ok(actor.apply('A', { setByCaller: { Group: 1 } }))
  assert.equal(ok(actor.apply('A', { setByCaller: { Group: 1 } })).kind, 'Stacked')
  assert.equal(ok(actor.canApply('A', { setByCaller: { Group: 1 } })).allowed, false)
  ok(actor.apply('A', { setByCaller: { Group: 2 } }))
  ok(actor.apply('B', { setByCaller: { Group: 1 } }))
  assert.equal(actor.snapshot().effects.length, 3)
})
test('LIFE-01 scope tree movement prevents cycles and preserves cleanup ownership', () => {
  const first = new Scope(),
    second = new Scope(),
    child = ok(first.createChild()),
    grandchild = ok(child.createChild())
  let cleanup = 0
  ok(grandchild.own(() => cleanup++))
  code(first.transferTo(grandchild), 'ScopeCycle')
  ok(child.transferTo(second))
  first.close()
  assert.equal(cleanup, 0)
  second.close()
  assert.equal(cleanup, 1)
  assert.equal(child.closed, true)
  assert.equal(grandchild.closed, true)
})
test('LIFE-01 child cleanup failures do not prevent siblings from closing', () => {
  const root = new Scope(),
    a = ok(root.createChild()),
    b = ok(root.createChild())
  let closed = 0
  ok(
    a.own(() => {
      throw Error('a')
    }),
  )
  ok(b.own(() => closed++))
  assert.equal(root.close().length, 1)
  assert.equal(closed, 1)
  assert.equal(root.size, 0)
})
test('LIFE-02 completion ingress is FIFO, copied, deduplicated and explicitly drained', () => {
  const { session } = setup(),
    scope = new Scope(),
    trace: number[] = [],
    value = { n: 1 }
  ok(session.completions.enqueue('one', scope, value, (v) => trace.push(v.n)))
  value.n = 99
  assert.equal(
    ok(session.completions.enqueue('one', scope, { n: 2 }, (v) => trace.push(v.n))).accepted,
    false,
  )
  ok(session.completions.enqueue('two', scope, { n: 2 }, (v) => trace.push(v.n)))
  ok(session.advance(1))
  assert.deepEqual(trace, [])
  ok(session.completions.drain())
  assert.deepEqual(trace, [1, 2])
  assert.equal(scope.size, 0)
})
test('LIFE-02 closing owners or queue drops completions without leaking resources', () => {
  const queue = new CompletionQueue(),
    a = new Scope(),
    b = new Scope()
  let calls = 0
  ok(queue.enqueue('a', a, 1, () => calls++))
  ok(queue.enqueue('b', b, 2, () => calls++))
  a.close()
  assert.equal(queue.pendingCount, 1)
  ok(queue.close())
  ok(queue.drain())
  assert.equal(calls, 0)
  assert.equal(b.size, 0)
  assert.equal(queue.pendingCount, 0)
})
test('LIFE-02 completion callbacks queued during drain wait for the next explicit drain', () => {
  const queue = new CompletionQueue(),
    scope = new Scope(),
    trace: number[] = []
  ok(
    queue.enqueue('one', scope, 1, (n) => {
      trace.push(n)
      code(queue.drain(), 'ReentrantDrain')
      ok(queue.enqueue('two', scope, 2, (n) => trace.push(n)))
    }),
  )
  ok(queue.drain())
  assert.deepEqual(trace, [1])
  ok(queue.drain())
  assert.deepEqual(trace, [1, 2])
})
test('MAG-02 AtExecution source reads follow current values and reject disposed sources without consuming outputs', () => {
  const { actor, session } = setup(
    [
      effect('Dot', {
        durationType: 'Duration',
        duration: { kind: 'Scalar', value: 3 },
        period: { kind: 'Scalar', value: 1 },
        executions: [{ kind: 'ExecutionCalculation', id: 'live', version: 1 }],
      }),
    ],
    {
      executions: {
        live: {
          readSource: 'AtExecution',
          validate: () => {},
          execute: (c, o) => o.modify('Health', -c.source!.Attack!.current),
        },
      },
    },
  )
  const source = ok(session.createSystem(['Stats']))
  ok(actor.apply('Dot', { source }))
  ok(session.advance(1))
  assert.equal(actor.snapshot().attributes.Health!.current, 90)
  ok(source.setBase('Attack', 20))
  ok(session.advance(1))
  assert.equal(actor.snapshot().attributes.Health!.current, 70)
  ok(source.dispose())
  let rejected = 0
  ok(
    actor.observe((n) => {
      if (n.tag === 'ExecutionRejected') rejected++
    }),
  )
  ok(session.advance(1))
  assert.equal(actor.snapshot().attributes.Health!.current, 70)
  assert.equal(rejected, 1)
})

test('owner random streams replay rejected drafts and isolate other sources', () => {
  const rolls: number[] = []
  let refuse = true
  const { actor, session } = setup(
    [
      effect('Roll', {
        durationType: 'Instant',
        executions: [{ kind: 'ExecutionCalculation', id: 'roll', version: 1 }],
      }),
    ],
    {
      executions: {
        roll: {
          validate() {},
          execute(ctx, out) {
            rolls.push(ctx.random())
            if (refuse) out.reject('Retry')
          },
        },
      },
    },
  )
  let x = 0,
    y = 0
  const a = ok(session.createSystem([], 0, { random: () => ++x / 10 }))
  const b = ok(session.createSystem([], 0, { random: () => ++y / 4 }))
  code(actor.apply('Roll', { source: a }), 'Retry')
  refuse = false
  ok(actor.apply('Roll', { source: b }))
  ok(actor.apply('Roll', { source: a }))
  ok(actor.apply('Roll', { source: a }))
  assert.deepEqual(rolls, [0.1, 0.25, 0.1, 0.2])
  assert.equal(a.randomCursor, 2)
  assert.equal(b.randomCursor, 1)
})
