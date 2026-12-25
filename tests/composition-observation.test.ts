import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  compileGame,
  game,
  component,
  entity,
  derive,
  relation,
  ref,
  related,
  add,
  divide,
  above,
  below,
  and,
  or,
  when,
  event,
  increment,
  seconds,
  sine,
  algebra,
  primitive,
  payload,
  connect,
  disconnect,
  err,
  issue,
  type Result,
} from '../packages/engine/src/composition'
function unwrap<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const distance = primitive({
  id: 'sensor.distance',
  version: 2,
  options: z.null(),
  parameters: ['x', 'y'],
  failures: ['sensor.offline'],
  bind: () => (x, y) => (x < 0 ? err(issue('sensor.offline')) : Math.hypot(x, y)),
})
const measure = distance(null, ref('x'), related('beacon', 'y'))
const plan = compileGame(
  game(
    entity(
      'Drone',
      component('x', 3),
      relation('beacon', 'Tower'),
      derive('distance', measure),
      when(event('move'), increment('x', payload())),
    ),
    entity('Tower', component('y', 4)),
    entity('Other', component('y', 12)),
  ),
  { algebra: algebra(distance) },
)
test('Read-only formulas reuse derived arithmetic, relationship binding and registered primitive metadata across runs', () => {
  const expr = JSON.parse(JSON.stringify(measure))
  const range = unwrap(plan.formula('Drone', expr))
  expr.args.length = 0
  assert.ok(Object.isFrozen(range.ir))
  assert.deepEqual(range.reads, ['Drone.x', 'Tower.y'])
  assert.deepEqual(
    range.operations.map((o) => [o.id, o.version]),
    [['sensor.distance', 2]],
  )
  assert.deepEqual(
    range.failures.map((f) => f.code),
    ['sensor.offline'],
  )
  const condition = unwrap(plan.predicate('Drone', and(above(measure, 4), below(ref('x'), 4))))
  const a = plan.create(),
    b = plan.create()
  const before = a.snapshot()
  assert.equal(unwrap(condition.evaluate(a)), true)
  assert.equal(unwrap(range.evaluate(a)), a.read(ref('Drone', 'distance')))
  assert.deepEqual(a.snapshot(), before)
  b.send('move', 2)
  assert.equal(unwrap(condition.evaluate(b)), false)
  assert.equal(unwrap(range.evaluate(b)), b.read(ref('Drone', 'distance')))
  assert.equal(unwrap(range.evaluate(a)), 5)
  const host = range.evaluate({ read: () => -1 })
  assert.equal(!host.ok && host.error.code, 'sensor.offline')
})

test('Predicates short-circuit and temporal observations use simulation time without advancing a second clock', () => {
  const run = plan.create()
  const fallback = unwrap(plan.predicate('Drone', or(above(ref('x'), 0), above(divide(1, ref('x')), 0))))
  assert.equal(unwrap(fallback.evaluate(run)), true)
  run.send('move', -3)
  const broken = fallback.evaluate(run)
  assert.ok(!broken.ok)
  assert.equal(broken.error.code, 'math.divideByZero')
  assert.deepEqual(broken.error.path, ['conditions', 1, 'left'])
  const phase = unwrap(plan.formula('Drone', add(ref('x'), sine(seconds(4)))))
  assert.deepEqual(phase.reads, ['Drone.x', '$time'])
  run.advanceTo(1)
  assert.equal(unwrap(phase.evaluate(run)), 1)
  const port = { read: () => 0 }
  const missing = phase.evaluate(port)
  assert.equal(!missing.ok && missing.error.code, 'observation.clock')
  assert.equal(unwrap(phase.evaluate(port, 3)), -1)
  assert.equal(run.time, 1)
})

test('An unresolved reference is rejected at the expression path. Observations cannot consume payloads or stale relations', () => {
  const invalid = plan.predicate('Drone', above(add(1, ref('health')), 0))
  assert.ok(!invalid.ok)
  assert.deepEqual(invalid.error.path, ['left', 'right'])
  assert.equal(invalid.error.code, 'observation.reference')
  assert.equal(plan.formula('Drone', payload()).ok, false)
  assert.equal(plan.formula('Missing', 2).ok, false)
  const range = unwrap(plan.formula('Drone', measure))
  const run = plan.create()
  assert.ok(run.edit(disconnect('Drone', 'beacon'), connect('Drone', relation('beacon', 'Other'))).ok)
  assert.equal(run.read(ref('Drone', 'distance')), Math.hypot(3, 12))
  const stale = range.evaluate(run)
  assert.equal(!stale.ok && stale.error.code, 'observation.stale')
  const refreshed = compileGame(run.ir, { algebra: algebra(distance) })
  assert.equal(unwrap(unwrap(refreshed.formula('Drone', measure)).evaluate(run)), Math.hypot(3, 12))
})
