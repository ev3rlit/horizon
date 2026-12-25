import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import {
  algebra,
  primitive,
  magnitude,
  interpolate,
  game,
  entity,
  component,
  derive,
  ref,
  add,
  set,
  when,
  event,
  compileGame,
  compileGameResult,
  payload,
  atomic,
  sequence,
  increment,
  err,
  issue,
  recover,
  onError,
  emit,
  type Expression,
} from '../packages/engine/src/composition'

const gain = primitive({
  id: 'speaker.gain',
  version: 2,
  parameters: ['sample'],
  options: z.strictObject({ db: z.number().min(-80).max(12) }),
  bind: ({ db }) => {
    const level = Math.pow(10, db / 20)
    return (sample) => level * sample
  },
})
const ops = algebra(gain)
const input = game(
  entity(
    'Mixer',
    component('x', 3),
    component('y', 4),
    derive('loudness', gain({ db: -20 }, magnitude(ref('x'), ref('y')))),
    when(event('slide'), set('x', interpolate(ref('x'), 0, payload()))),
  ),
)

test('A new pure operation is composable with built-ins and resolves once per call site across authoring formats', () => {
  const reader = declarationReader((doc) => compileGame(doc, { algebra: ops }))
  const p = reader.yaml(stringify(input))
  assert.deepEqual(p.ir, input)
  assert.deepEqual(reader.json(JSON.stringify(input)).graph, p.graph)
  assert.deepEqual(p.graph.nodes.find((n) => n.id === 'Mixer.loudness')?.inputs, ['Mixer.x', 'Mixer.y'])
  assert.deepEqual(p.graph.operations.map((op) => op.id).sort(), [
    'math.interpolate',
    'math.magnitude',
    'speaker.gain',
  ])
  const sim = p.create()
  assert.equal(sim.read(ref('Mixer', 'loudness')), 0.5)
  sim.send('slide', 1)
  assert.equal(sim.read(ref('Mixer', 'loudness')), 0.4)
  const manifest = ops.catalog().find((op) => op.id === 'speaker.gain')!
  assert.equal(manifest.version, 2)
  assert.deepEqual(manifest.parameters, ['sample'])
  assert.equal(manifest.pure, true)
  assert.ok(JSON.stringify(manifest).includes('minimum'))
  assert.deepEqual(algebra(algebra(gain)).catalog(), ops.catalog())
  assert.throws(() => algebra(gain, gain))
})

test('Unregistered or incompatible primitives and malformed arguments fail before gameplay with a stable code', () => {
  const parse = (expression: Expression, code: string, withOps = true) => {
    const r = compileGameResult(
      game(entity('Meter', derive('db', expression))),
      withOps ? { algebra: ops } : {},
    )
    if (r.ok) assert.fail('unexpected success')
    assert.equal(r.error.code, code)
    assert.deepEqual(r.error.path.slice(0, 5), ['entities', 0, 'components', 0, 'value'])
  }
  const op = gain({ db: 3 }, add(1, 2))
  parse(op, 'operation.missing', false)
  parse({ ...op, version: 3 }, 'operation.version')
  parse({ ...op, args: [] }, 'operation.arity')
  parse({ ...op, options: { db: 14 } }, 'operation.options')
  assert.throws(() => gain({ db: 0, bad: () => 1 } as never, 1))
})

test('Declared primitive failures are recoverable, but an invalid host implementation is an invariant violation', () => {
  const sqrt = primitive({
    id: 'math.root',
    version: 1,
    options: z.null(),
    parameters: ['x'],
    failures: ['root.negative'],
    bind: () => (x) => (x < 0 ? err(issue('root.negative')) : Math.sqrt(x)),
  })
  const bad = primitive({
    id: 'math.bad',
    version: 1,
    options: z.null(),
    parameters: [],
    bind: () => () => Infinity,
  })
  const meter = (expr: Expression, code: string) =>
    compileGame(
      game(
        entity(
          'Meter',
          component('value', 1),
          when(
            event('read'),
            recover(
              atomic(sequence(increment('value', 1), set('value', expr))),
              onError(code, emit('skip')),
            ),
          ),
        ),
      ),
      { algebra: algebra(sqrt, bad) },
    )
  const p = meter(sqrt(null, payload()), 'root.negative')
  assert.deepEqual(
    p.graph.rules[0].failures.map((item) => item.code),
    ['root.negative'],
  )
  const sim = p.create()
  assert.equal(sim.send('read', -1)[0].name, 'skip')
  assert.equal(sim.read(ref('Meter', 'value')), 1)
  sim.send('read', 9)
  assert.equal(sim.read(ref('Meter', 'value')), 3)
  const broken = meter(bad(null), 'operation.contract').create()
  const o = broken.trySend('read')
  if (o.ok) assert.fail()
  assert.equal(o.error.kind, 'invariant')
  assert.equal(o.error.code, 'operation.contract')
  assert.equal(broken.read(ref('Meter', 'value')), 1)
  assert.deepEqual(broken.tryAdvanceTo(1), o)
})

test('A registered failure kind narrows static paths and is enforced at execution, including names on Object.prototype', () => {
  const choose = primitive({
    id: 'path.trail',
    version: 1,
    parameters: ['distance'],
    options: z.null(),
    failures: [{ code: 'trail.closed', kind: 'rejection' }, 'constructor'],
    bind: () => (distance) =>
      distance > 0
        ? err(issue('trail.closed', { kind: distance === 1 ? 'rejection' : 'failure' }))
        : err(issue('constructor', { kind: 'cancelled' })),
  })
  const registry = algebra(choose)
  const spec = registry.catalog()[0]
  assert.deepEqual(spec.failures, ['trail.closed', 'constructor'])
  assert.deepEqual(spec.failureKinds, { 'trail.closed': 'rejection' })
  assert.equal(Object.isFrozen(spec.failureKinds), true)
  const p = compileGame(
    game(
      entity(
        'Gate',
        when(
          event('enter'),
          recover(
            emit('steps', choose(null, payload())),
            onError({ code: 'trail.closed', kind: 'rejection' }, emit('turn')),
            onError('constructor', emit('rest')),
          ),
        ),
      ),
    ),
    { algebra: registry },
  )
  const routes = p.failurePaths()
  if (!routes.ok) assert.fail()
  const row = routes.value.rules[0]
  assert.deepEqual(
    row.handled.filter((x) => x.code === 'trail.closed').map((x) => x.kind),
    ['rejection'],
  )
  assert.deepEqual(
    row.unhandled.map((x) => x.code),
    ['constructor', 'operation.contract'],
  )
  const run = p.create()
  assert.equal(run.send('enter', 1)[0].name, 'turn')
  assert.equal(run.send('enter', 0)[0].name, 'rest')
  const fault = run.trySend('enter', 2)
  if (fault.ok) assert.fail()
  assert.equal(fault.error.kind, 'invariant')
  assert.equal(fault.error.code, 'operation.contract')
  assert.equal(fault.error.cause?.code, 'trail.closed')
  assert.equal(fault.error.cause?.kind, 'failure')
  assert.throws(() =>
    primitive({
      id: 'bad.duplicate',
      version: 1,
      parameters: [],
      options: z.null(),
      failures: ['trail.closed', { code: 'trail.closed', kind: 'failure' }],
      bind: () => () => 1,
    }),
  )
})
