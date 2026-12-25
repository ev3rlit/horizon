import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  add,
  algebra,
  atomic,
  chance,
  compileGame,
  component,
  derive,
  emit,
  entity,
  event,
  game,
  increment,
  multiply,
  onError,
  P,
  parallel,
  planExplanationSchema,
  primitive,
  recover,
  ref,
  reject,
  rule,
  seconds,
  sequence,
  set,
  wait,
  when,
  type Result,
  type PlanExplanation,
} from '../packages/engine/src/composition'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const source = game(
  entity(
    'Oven',
    component('power', 0),
    derive('heat', multiply(ref('power'), add(1, 2))),
    rule(
      'start',
      when(
        event('on'),
        sequence(
          atomic(increment('power', 1), emit('spark')),
          parallel(wait(seconds(1)), chance(P(0.5), emit('glow'))),
          recover(reject('power.low'), onError('power.low', emit('warning'))),
        ),
      ),
    ),
    rule('stop', when(event('off'), set('power', 0))),
    rule('read', when(event('read'), emit('value', ref('heat')))),
  ),
)
test('Each explanation uses the same plan IDs and positions, and distinguishes potential conflicts from actual dispatch', () => {
  const plan = compileGame(source)
  const summary = read(plan.explain())
  assert.deepEqual(planExplanationSchema.parse(JSON.parse(JSON.stringify(summary))), summary)
  assert.ok(Object.isFrozen(summary.units[0].instructions))
  assert.equal(summary.units[0].determinism, 'seeded')
  const first = summary.units[0]
  assert.equal(first.id, 'Oven#start')
  assert.deepEqual(first.path, ['entities', 0, 'rules', 0])
  assert.deepEqual(
    first.instructions?.map((op) => op.boundary),
    [
      'sequence',
      'atomic',
      'candidate',
      'publish',
      'join',
      'suspend',
      'evaluate',
      'publish',
      'recover',
      'evaluate',
      'publish',
    ],
  )
  assert.deepEqual(first.emits, ['spark', 'glow', 'warning'])
  assert.equal(first.handlers?.[0].code, 'power.low')
  assert.equal(
    first.failures?.some((row) => row.code === 'power.low'),
    true,
  )
  const power = summary.resources?.find((row) => row.id === 'Oven.power')
  assert.deepEqual(power?.writers.examples, ['Oven#start', 'Oven#stop'])
  assert.deepEqual(power?.readers.examples, ['Oven#start', 'Oven.heat'])
  assert.deepEqual(power?.conflicts, ['write-write', 'read-write'])
  const heat = summary.units.find((row) => row.id === 'Oven.heat')!
  assert.equal(heat.slot, 1)
  assert.equal(heat.kind, 'derive')
  assert.deepEqual(heat.reads, ['Oven.power'])
  assert.ok(summary.optimizations?.some((o) => o.status === 'applied' && o.name === 'constant-folding'))
  assert.ok(
    summary.optimizations?.some(
      (o) => o.status === 'deferred' && o.reason === 'ordered-simulation-commits',
    ),
  )
  for (const topic of ['plan', 'dependencies', 'effects', 'optimization'] as const) {
    const report: PlanExplanation = read(plan.explain({ topic, unit: first.id }))
    assert.equal(report.units.length, 1)
    assert.equal(report.units[0].id, first.id)
    assert.deepEqual(report.units[0].path, first.path)
    assert.deepEqual(report.units[0].reads, first.reads)
    assert.deepEqual(report.units[0].writes, first.writes)
  }
  assert.equal(plan.explain({ unit: 'bad' }).ok, false)
  assert.equal(plan.explain({ unit: first.id, offset: 2 }).ok, false)
  assert.equal(plan.explain({ limit: 201 }).ok, false)
  assert.deepEqual(read(plan.explain({ limit: 3, offset: 3 })).units, summary.units.slice(3))
})

test('An unknown host contract is never run by explain or treated as empty, even through a derived column', () => {
  let calls = 0
  const sensor = primitive({
    id: 'lab.sample',
    version: 1,
    parameters: ['pressure'],
    options: z.null(),
    bind: () => (input) => {
      calls++
      return input
    },
  })
  const plan = compileGame(
    game(
      entity(
        'Pump',
        component('value', 1),
        derive('scaled', sensor(null, ref('value'))),
        when(event('read'), emit('value', ref('scaled'))),
      ),
    ),
    { algebra: algebra(sensor) },
  )
  const report = read(plan.explain())
  assert.equal(calls, 0)
  assert.deepEqual(report.summary.hostOperations, ['lab.sample'])
  assert.equal(report.units[0].unknownAccess, true)
  assert.equal(report.units[0].determinism, 'host-dependent')
  assert.ok(report.optimizations?.some((o) => o.reason === 'unknown-host-access'))
  assert.equal(plan.create().read(ref('Pump', 'scaled')), 1)
  assert.equal(calls, 1)
})
