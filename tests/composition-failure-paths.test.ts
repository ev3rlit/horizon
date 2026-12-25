import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import {
  add,
  algebra,
  atomic,
  compileGame,
  failureReportSchema,
  component,
  derive,
  divide,
  emit,
  entity,
  err,
  event,
  fail,
  game,
  issue,
  matching,
  onError,
  parallel,
  primitive,
  recover,
  ref,
  reject,
  rule,
  seconds,
  sequence,
  set,
  system,
  wait,
  when,
  below,
  type EngineIssue,
  type Result,
} from '../packages/engine/src/composition'
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function error(result: Result<unknown>) {
  if (result.ok) assert.fail('Expected a failure')
  return result.error
}
const base = ['entities', 0, 'rules', 0, 'effects', 0]
const handler = (path: (string | number)[], index = 0) => [...path, 'handlers', index]
test('A failing delayed recovery bypasses its siblings and reaches the matching outer boundary', () => {
  const source = game(
    entity(
      'Ferry',
      rule(
        'leave',
        when(
          event('depart'),
          recover(
            recover(
              reject('dock.closed'),
              onError(
                { code: 'dock.closed', kind: 'rejection' },
                sequence(wait(seconds(1)), fail('dock.closed')),
              ),
              onError('dock.closed', emit('wrong')),
            ),
            onError({ code: 'dock.closed', kind: 'failure' }, emit('reverse')),
          ),
        ),
      ),
    ),
  )
  const plan = compileGame(source)
  const report = value(plan.failurePaths())
  const [row] = report.rules
  assert.equal(row.id, 'Ferry#leave')
  assert.deepEqual(row.unhandled, [])
  const inner = [...base, 'effects', 0]
  assert.deepEqual(
    row.handled.map((s) => [s.code, s.kind, s.handler]),
    [
      ['dock.closed', 'rejection', handler(inner)],
      ['dock.closed', 'failure', handler(base)],
    ],
  )
  const seen: EngineIssue[] = []
  const outputs: string[] = []
  const run = plan.create({ onError: (p) => seen.push(p), onEmit: (o) => outputs.push(o.name) })
  assert.deepEqual(run.send('depart'), [])
  run.advanceTo(1)
  assert.deepEqual(outputs, ['reverse'])
  assert.deepEqual(
    seen.map((p) => p.path),
    row.handled.map((s) => s.path),
  )
  assert.equal(seen[1].cause?.kind, 'rejection')
  assert.deepEqual(
    value(
      declarationReader((x) => compileGame(x))
        .yaml(stringify(source))
        .failurePaths(),
    ),
    report,
  )
  assert.ok(Object.isFrozen(row.handled[0].handler))
  assert.deepEqual(failureReportSchema.parse(JSON.parse(JSON.stringify(report))), report)
  run.dispose()
})
test('Simultaneous parallel failures yield the group kind and retain possible single-branch routes', () => {
  for (const mixed of [false, true]) {
    const kind = mixed ? 'failure' : 'rejection'
    const plan = compileGame(
      game(
        entity(
          'Lock',
          when(
            event('close'),
            recover(
              parallel(
                sequence(wait(seconds(1)), reject('north.blocked')),
                sequence(wait(seconds(1)), mixed ? fail('south.jammed') : reject('south.blocked')),
              ),
              onError({ code: 'parallel.failed', kind }, emit('alarm')),
            ),
          ),
        ),
      ),
    )
    const row = value(plan.failurePaths()).rules[0]
    assert.deepEqual(
      row.handled.map((s) => [s.code, s.kind, s.handler]),
      [['parallel.failed', kind, handler(base)]],
    )
    assert.deepEqual(
      row.unhandled.map((s) => s.code),
      ['north.blocked', mixed ? 'south.jammed' : 'south.blocked'],
    )
    const seen: EngineIssue[] = []
    const outputs: string[] = []
    const run = plan.create({ onError: (p) => seen.push(p), onEmit: (o) => outputs.push(o.name) })
    run.send('close')
    run.advanceTo(1)
    assert.deepEqual(outputs, ['alarm'])
    assert.equal(seen[0].kind, kind)
    assert.deepEqual(seen[0].path, row.handled[0].path)
    run.dispose()
  }
})
test('Unknown primitive kinds stay distinct, invariants cannot be intercepted and analysis never evaluates the implementation', () => {
  let calls = 0
  const sample = primitive({
    id: 'dock.read',
    version: 1,
    options: z.null(),
    parameters: [],
    failures: ['dock.sensor'],
    bind: () => () => {
      calls++
      return err(issue('dock.sensor', { kind: 'cancelled' }))
    },
  })
  const plan = compileGame(
    game(
      entity(
        'Harbor',
        when(
          event('read'),
          recover(
            emit('reading', sample(null)),
            onError({ code: 'dock.sensor', kind: 'rejection' }, emit('manual')),
            onError('dock.sensor', emit('again')),
            onError('operation.contract', emit('invalid')),
          ),
        ),
      ),
    ),
    { algebra: algebra(sample) },
  )
  const row = value(plan.failurePaths()).rules[0]
  assert.equal(calls, 0)
  assert.deepEqual(row.handled.find((x) => x.kind === 'rejection')?.handler, handler(base))
  assert.deepEqual(row.handled.find((x) => x.kind === 'cancelled')?.handler, handler(base, 1))
  assert.deepEqual(
    row.unhandled.map((x) => [x.code, x.kind]),
    [
      ['dock.sensor', 'invariant'],
      ['operation.contract', 'invariant'],
    ],
  )
  assert.equal(plan.create().send('read')[0].name, 'again')
  assert.equal(calls, 1)
})
test('Follow a write through a diamond and immediate edge but do not attach later independent failures to a completed action', () => {
  const plan = compileGame(
    game(
      entity(
        'Motor',
        component('speed', 5),
        derive('left', ref('speed')),
        derive('right', ref('speed')),
        derive('eta', divide(120, add(ref('left'), ref('right')))),
        when(event('brake'), recover(set('speed', 0), onError('math.divideByZero', emit('stall')))),
        when(event('slow'), recover(set('speed', 1), onError('motor.stopped', emit('hold')))),
        when(below(ref('right'), 2), reject('motor.stopped')),
        when(below(ref('speed'), 2), sequence(wait(seconds(2)), fail('motor.late'))),
      ),
    ),
  )
  const report = value(plan.failurePaths('Motor#0'))
  assert.equal(report.rules.length, 1)
  const stalled = report.rules[0].handled[0]
  assert.equal(stalled.code, 'math.divideByZero')
  assert.deepEqual(stalled.path, ['entities', 0, 'components', 3, 'value'])
  assert.deepEqual(stalled.via, { component: 'Motor.speed', path: [...base, 'effects', 0] })
  assert.ok(!report.rules[0].unhandled.some((x) => x.code === 'motor.late'))
  assert.ok(value(plan.failurePaths('Motor#1')).rules[0].handled.some((x) => x.code === 'motor.stopped'))
  const run = plan.create()
  assert.equal(run.send('brake')[0].name, 'stall')
  assert.equal(run.send('slow')[0].name, 'hold')
  assert.equal(run.read(ref('Motor', 'speed')), 5)
})
test('The same ECS rule has separate resolved targets and only a matching code and kind can trap the error', () => {
  const plan = compileGame(
    game(
      entity('A', component('air', 2)),
      entity('B', component('air', 4)),
      system(
        'Vent',
        matching('air'),
        when(
          event('open'),
          recover(fail('vent.dry'), onError({ code: 'vent.dry', kind: 'rejection' }, emit('invalid'))),
        ),
      ),
    ),
  )
  const all = value(plan.failurePaths())
  assert.deepEqual(
    all.rules.map((r) => r.id),
    ['Vent/A#0', 'Vent/B#0'],
  )
  const row = value(plan.failurePaths('Vent/B#0')).rules[0]
  assert.deepEqual(row.handled, [])
  const failure = error(plan.create().trySend('open', 1, 'B'))
  assert.deepEqual(row.unhandled[0], { code: failure.code, kind: failure.kind, path: failure.path })
  assert.equal(error(plan.failurePaths('Vent/Gone#0')).code, 'analysis.rule')
})

test('An enclosing atomic transaction owns queued synchronous steps from a triggered rule', () => {
  const plan = compileGame(
    game(
      entity(
        'Tower',
        component('pressure', 2),
        when(
          event('close'),
          recover(atomic(set('pressure', 0)), onError('valve.stuck', emit('release'))),
        ),
        when(below(ref('pressure'), 1), sequence(emit('open'), fail('valve.stuck'))),
      ),
    ),
  )
  const seen: EngineIssue[] = []
  const run = plan.create({ onError: (problem) => seen.push(problem) })
  assert.deepEqual(
    run.send('close').map((o) => o.name),
    ['release'],
  )
  assert.equal(run.read(ref('Tower', 'pressure')), 2)
  assert.equal(seen[0].code, 'valve.stuck')
  const row = value(plan.failurePaths('Tower#0')).rules[0]
  const trapped = row.handled.find((x) => x.code === 'valve.stuck')
  assert.deepEqual(trapped?.path, seen[0].path)
  assert.deepEqual(trapped?.handler, handler(base))
  run.dispose()
})
test('A direct trigger fault has its own location and can also be trapped at the write causing the transition', () => {
  const plan = compileGame(
    game(
      entity(
        'Wheel',
        component('angle', 3),
        when(event('stop'), recover(set('angle', 0), onError('math.divideByZero', emit('revert')))),
        when(below(divide(1, ref('angle')), 0), emit('back')),
      ),
    ),
  )
  const report = value(plan.failurePaths())
  const run = plan.create()
  assert.deepEqual(
    run.send('stop').map((o) => o.name),
    ['revert'],
  )
  const triggered = report.rules[1].unhandled.find((x) => x.code === 'math.divideByZero')
  assert.deepEqual(triggered?.path, ['entities', 0, 'rules', 1, 'trigger', 'left'])
  assert.deepEqual(report.rules[0].handled[0].path, triggered?.path)
  assert.equal(run.read(ref('Wheel', 'angle')), 3)
  run.dispose()
})

test('An inner write recovery does not catch another rule’s queued steps even within a transaction', () => {
  const plan = compileGame(
    game(
      entity(
        'Tower',
        component('pressure', 2),
        when(
          event('close'),
          recover(
            atomic(recover(set('pressure', 0), onError('valve.stuck', emit('tooEarly')))),
            onError('valve.stuck', emit('release')),
          ),
        ),
        when(below(ref('pressure'), 1), sequence(emit('open'), fail('valve.stuck'))),
      ),
    ),
  )
  const run = plan.create()
  assert.deepEqual(
    run.send('close').map((o) => o.name),
    ['release'],
  )
  const row = value(plan.failurePaths('Tower#0')).rules[0]
  assert.deepEqual(
    row.handled.map((s) => s.handler),
    [handler(base)],
  )
  assert.equal(run.read(ref('Tower', 'pressure')), 2)
  run.dispose()
})

test('Fan-out is bounded and the same plan can still answer one ECS row without mutating live state', () => {
  const cabinet = entity('Valve', component('air', 2))
  const meters = Array.from({ length: 500 }, (_, i) =>
    entity('Meter' + i, derive('ratio', divide(1, ref('Valve', 'air')))),
  )
  const levers = Array.from({ length: 200 }, (_, i) => entity('Lever' + i, component('input', 0)))
  const plan = compileGame(
    game(
      cabinet,
      meters,
      levers,
      system('Close', matching('input'), when(event('close'), set(ref('Valve', 'air'), 0))),
    ),
  )
  const run = plan.create()
  const before = run.snapshot()
  const problem = error(plan.failurePaths())
  assert.equal(problem.code, 'analysis.limit')
  const result = value(plan.failurePaths('Close/Lever57#0'))
  assert.equal(result.rules.length, 1)
  assert.equal(result.rules[0].unhandled.filter((s) => s.code === 'math.divideByZero').length, 500)
  assert.deepEqual(run.snapshot(), before)
  assert.equal(error(run.trySend('close', 1, 'Lever57')).code, 'math.divideByZero')
  assert.equal(run.read(ref('Valve', 'air')), 2)
  run.dispose()
})
