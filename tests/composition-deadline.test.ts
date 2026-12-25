import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { lastSimulationTick } from '../packages/engine/src/chrono/ticks'
import {
  add,
  after,
  at,
  atomic,
  attach,
  boost,
  compileGame,
  compileGameResult,
  component,
  cue,
  deadline,
  derive,
  detach,
  dynamic,
  emit,
  entity,
  event,
  frequency,
  game,
  gameTick,
  increment,
  matching,
  onError,
  payload,
  recover,
  ref,
  reject,
  related,
  relation,
  restoreGame,
  restoreGameResult,
  rule,
  seconds,
  sequence,
  set,
  system,
  when,
  type Result,
} from '../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function error(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const alarm = deadline(ref('due'))
const change = when(event('move'), set('due', payload()))
const fired = when(alarm, emit('ring', gameTick()))

test('An absolute deadline reads a local, foreign or related column and fires once in declaration order', () => {
  const ir = game(
    entity(
      'Bell',
      component('due', 1000000),
      change,
      when(frequency(1), emit('beat')),
      fired,
      when(at(seconds(1)), emit('once')),
      when(at(seconds(0)), after(seconds(1), emit('waited'))),
      when(event('tap'), emit('input')),
    ),
    entity(
      'Hall',
      relation('bell', 'Bell'),
      when(deadline(related('bell', 'due')), emit('near')),
      when(deadline(ref('Bell', 'due')), emit('far')),
    ),
  )
  for (const doc of [
    JSON.parse(JSON.stringify(ir)),
    parse(stringify(ir, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileGame(doc)
    assert.deepEqual(
      plan.graph.rules
        .filter((r) => r.trigger.kind === 'deadline')
        .map((r) => r.reads.includes('Bell.due')),
      [true, true, true],
    )
    const trace = [...value(plan.replay({ inputs: [cue(seconds(1), 'tap')], through: 2 }))].flatMap(
      (f) => f.outputs,
    )
    assert.deepEqual(
      trace.map((o) => o.name),
      ['beat', 'ring', 'once', 'near', 'far', 'waited', 'input', 'beat'],
    )
    assert.equal(trace[1].value, 1000000)
  }
})

test('Rearm moves both ways. Zero, past and current values disarm without firing on an input or snapshot', () => {
  const outputs: number[] = []
  const run = compileGame(game(entity('Bell', component('due', 0), change, fired))).create({
    onEmit: (o) => outputs.push(o.value),
  })
  for (const next of [4, 13, 3, 10]) run.send('move', next)
  run.advanceToTick(9)
  assert.deepEqual(outputs, [])
  for (const next of [0, 2, 9]) {
    run.send('move', 11)
    run.send('move', next)
    assert.deepEqual(run.snapshot().timers, [])
  }
  run.send('move', 10)
  run.advanceToTick(10)
  run.send('move', 10)
  assert.deepEqual(run.snapshot().timers, [])
  run.advanceToTick(11)
  run.advanceToTick(lastSimulationTick - 2)
  run.send('move', lastSimulationTick - 1)
  run.advanceToTick(lastSimulationTick - 1)
  run.send('move', lastSimulationTick)
  run.advanceToTick(lastSimulationTick)
  assert.deepEqual(outputs, [10, lastSimulationTick - 1, lastSimulationTick])
})

test('A self-arming rule uses integer microseconds and cancels remaining siblings when their input changes', () => {
  const hits: number[] = []
  const run = compileGame(
    game(
      entity(
        'Bell',
        component('due', 1),
        when(alarm, emit('now', gameTick()), set('due', add(gameTick(), 7))),
        fired,
      ),
    ),
  ).create({ onEmit: (o) => hits.push(o.value) })
  run.advanceToTick(7000)
  assert.deepEqual(
    hits,
    Array.from({ length: 1000 }, (_, i) => i * 7 + 1),
  )
  assert.deepEqual(
    run.snapshot().timers.map((t) => t.due),
    [7001, 7001],
  )
})

test('A consumed rejection preserves the remaining due siblings in a checkpoint and after a failed edit', () => {
  const plan = compileGame(
    game(
      entity(
        'Bell',
        component('due', 1),
        when(alarm, reject('bell.busy')),
        fired,
        when(at(seconds(0.000001)), emit('tail')),
      ),
    ),
  )
  const run = plan.create()
  const failure = error(run.tryAdvanceToTick(2), 'bell.busy')
  assert.equal(failure.context.consumed, true)
  assert.equal(failure.context.committed, false)
  const checkpoint = run.snapshot()
  assert.equal(checkpoint.tick, 1)
  assert.deepEqual(
    checkpoint.timers.map((t) => t.due),
    [1, 1],
  )
  assert.equal(run.edit(detach('Bell', 'due')).ok, false)
  assert.deepEqual(run.snapshot(), checkpoint)
  const log: string[] = []
  const restored = restoreGame(JSON.parse(JSON.stringify(checkpoint)), {
    onEmit: (o) => log.push(o.name),
  })
  restored.advanceToTick(2)
  assert.deepEqual(log, ['ring', 'tail'])
  assert.deepEqual(restored.snapshot().timers, [])
  value(restored.rollback(checkpoint))
  restored.advanceToTick(1)
  assert.deepEqual(log, ['ring', 'tail', 'ring', 'tail'])
})

test('A rollback cannot arm work from an invalid, missing or stale deadline', () => {
  const plan = compileGame(
    game(entity('Bell', component('n', 8), derive('due', add(ref('n'), 1)), fired)),
  )
  const run = plan.create()
  run.advanceToTick(3)
  const checkpoint = run.snapshot()
  const timer = checkpoint.timers[0]
  for (const timers of [
    [],
    [{ ...timer, due: 8 }],
    [{ ...timer, due: 10 }],
    [{ ...timer, origin: 0 }],
    [timer, timer],
  ]) {
    const broken = { ...checkpoint, timers }
    error(restoreGameResult(broken), 'snapshot.invalid')
    error(run.rollback(broken), 'snapshot.invalid')
    assert.deepEqual(run.snapshot(), checkpoint)
  }
  run.advanceToTick(10)
  const saved = run.snapshot()
  error(plan.tryRestore({ ...saved, timers: [{ ...timer, due: 10 }] }), 'snapshot.invalid')
})

test('An invalid derived deadline rejects the wave and is recoverable at its caller with an inspectable route', () => {
  const plan = compileGame(
    game(
      entity(
        'Bell',
        component('n', 5),
        derive('due', add(ref('n'), 1)),
        fired,
        rule(
          'set',
          when(event('move'), recover(set('n', payload()), onError('schedule.deadline', emit('bad')))),
        ),
        when(event('raw'), set('n', payload())),
      ),
    ),
  )
  const run = plan.create()
  const path = ['entities', 0, 'rules', 0, 'trigger', 'tick']
  const saved = run.snapshot()
  for (const input of [-2, 0.25, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(
      run.send('move', input).map((o) => o.name),
      ['bad'],
    )
    const fault = error(run.trySend('raw', input), 'schedule.deadline')
    assert.deepEqual(fault.path, path)
    assert.equal(fault.kind, 'rejection')
    assert.equal(fault.context.committed, false)
    assert.deepEqual(run.snapshot(), saved)
  }
  const route = value(plan.failurePaths('Bell#set')).rules[0].handled.find(
    (x) => x.code === 'schedule.deadline',
  )!
  assert.deepEqual(route.path, path)
  assert.equal(route.via?.component, 'Bell.n')
  assert.equal(route.kind, 'rejection')
})

test('Failures during a stage or atomic group leave previous alarms alone. An earlier committed stage does rearm', () => {
  const plan = compileGame(
    game(
      entity(
        'Bell',
        component('due', 10),
        fired,
        when(event('undo'), atomic(sequence(set('due', 20), reject('x.failed')))),
        when(event('keep'), sequence(set('due', 20), reject('x.failed'))),
        when(event('bad'), set('due', -1)),
      ),
    ),
  )
  const log: number[] = []
  const run = plan.create({ onEmit: (o) => log.push(o.value) })
  const saved = run.snapshot()
  for (const [name, code] of [
    ['undo', 'x.failed'],
    ['bad', 'schedule.deadline'],
  ]) {
    assert.equal(error(run.trySend(name), code).context.committed, false)
    assert.deepEqual(run.snapshot(), saved)
  }
  assert.equal(error(run.trySend('keep'), 'x.failed').context.committed, true)
  run.advanceToTick(20)
  assert.deepEqual(log, [20])
})

test('Continuous dependencies cannot schedule alarms. A held value updates its deadline at expiry', () => {
  for (const part of [
    derive('source', gameTick()),
    [component('source', 5), when(event('pulse'), boost('source', 1, seconds(1), 'pulse'))] as const,
  ]) {
    const result = compileGameResult(
      game(
        entity(
          'Bell',
          ...(Array.isArray(part) ? part : [part]),
          derive('due', add(ref('source'), 1)),
          fired,
        ),
      ),
    )
    const problem = error(result, 'schedule.continuous')
    assert.deepEqual(problem.path.slice(-2), ['trigger', 'tick'])
  }
  const log: number[] = []
  const run = compileGame(
    game(
      entity(
        'Bell',
        component('due', 3000),
        fired,
        when(at(seconds(0)), boost('due', 2000, seconds(0.001))),
      ),
    ),
  ).create({ onEmit: (o) => log.push(o.value) })
  assert.equal(run.snapshot().timers[0].due, 5000)
  run.advanceToTick(5000)
  assert.deepEqual(log, [3000])
  error(
    compileGame(game(entity('Bell', component('due', -0.5), fired))).tryPrepare(),
    'schedule.deadline',
  )
})

test('Dynamic matching starts from absolute column values, preserves retained deadlines and drops detached rows', () => {
  const run = compileGame(
    game(
      entity('A', component('due', 6), component('count', 0)),
      entity('B', component('count', 0)),
      dynamic(system('Wake', matching('count', 'due'), when(alarm, increment('count', 1)))),
    ),
  ).create()
  run.advanceToTick(2)
  value(run.edit(attach('B', component('due', 5))))
  const saved = run.snapshot()
  assert.deepEqual(
    saved.timers.map((t) => t.due),
    [6, 5],
  )
  value(run.edit(detach('A', 'due')))
  run.advanceToTick(6)
  assert.equal(run.read(ref('B', 'count')), 1)
  assert.equal(run.read(ref('A', 'count')), 0)
  value(run.edit(attach('A', component('due', 6))))
  assert.deepEqual(run.snapshot().timers, [])
  error(run.rollback(saved), 'snapshot.plan')
  const original = restoreGame(saved)
  original.advanceToTick(6)
  assert.deepEqual([original.read(ref('A', 'count')), original.read(ref('B', 'count'))], [1, 1])
})

test('A dynamic timer budget leaves the first unconsumed wake-up available for a later advance', () => {
  const run = compileGame(
    game(
      entity(
        'Bell',
        component('due', 1),
        component('count', 0),
        when(alarm, increment('count', 1), increment('due', 1)),
      ),
    ),
  ).create()
  const issue = error(run.tryAdvanceToTick(100002), 'schedule.limit')
  assert.equal(issue.context.committed, true)
  assert.equal(issue.context.consumed, false)
  assert.equal(run.read(ref('Bell', 'count')), 100000)
  const saved = run.snapshot()
  assert.equal(saved.timers[0].due, 100001)
  const next = restoreGame(saved)
  next.advanceToTick(100002)
  assert.equal(next.read(ref('Bell', 'count')), 100002)
})

test('Replacements and ties across 97 ECS rows agree with an independent sorted list over 4096 edits', () => {
  let seed = 873572
  const random = (max: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % max
  const bells = Array.from({ length: 97 }, (_, i) => 'Bell' + i)
  const plan = compileGame(
    game(
      bells.map((id) => entity(id, component('due', 0))),
      system('Alarms', matching('due'), change, fired, when(alarm, emit('echo', gameTick()))),
    ),
  )
  const actual: string[] = []
  const expected: string[] = []
  const options = {
    onEmit: (o: { name: string; entity: string; value: number }) =>
      actual.push([o.entity, o.name, o.value].join('/')),
  }
  let run = plan.create(options)
  const timers = bells.map(() => 0)
  let now = 0
  for (let i = 0; i < 4096; i++) {
    const slot = random(bells.length)
    const due = random(5) ? now + random(42) : 0
    run.send('move', due, bells[slot])
    timers[slot] = due
    const active = timers
      .map((tick, index) => ({ tick, index }))
      .filter((t) => t.tick > now)
      .sort((a, b) => a.tick - b.tick || a.index - b.index)
    assert.equal(run.nextTick, active[0]?.tick ?? null)
    if (i % 113 === 0) {
      const saved = run.snapshot()
      assert.equal(saved.timers.length, 2 * active.length)
      run.dispose()
      run = plan.restore(JSON.parse(JSON.stringify(saved)), options)
    }
    const end = now + random(4)
    for (const { tick, index } of active) {
      if (tick > end) break
      for (const name of ['ring', 'echo']) expected.push([bells[index], name, tick].join('/'))
    }
    run.advanceToTick(end)
    now = end
    assert.equal(actual.length, expected.length)
  }
  assert.deepEqual(actual, expected)
  assert.ok(actual.length > 2000)
  run.dispose()
})

test('Rolling back a same-tick move keeps the original sibling due, including after local recovery', () => {
  const run = compileGame(
    game(
      entity(
        'Bell',
        component('due', 1),
        when(
          alarm,
          recover(
            atomic(sequence(set('due', 3), reject('bell.denied'))),
            onError('bell.denied', emit('ignored')),
          ),
        ),
        when(alarm, increment('count', 1)),
        component('count', 0),
      ),
    ),
  ).create()
  run.advanceToTick(4)
  assert.equal(run.read(ref('Bell', 'count')), 1)
  assert.deepEqual(run.snapshot().timers, [])
})

test('A moving deadline scheduled by a continuation survives deleting waits and a checkpoint round trip', () => {
  const log: number[] = []
  const plan = compileGame(
    game(
      entity(
        'Bell',
        component('due', 8000),
        fired,
        when(at(seconds(0)), after(seconds(0.003), set('due', 5500))),
        when(at(seconds(0.002)), set('due', 9000)),
        when(at(seconds(0.004)), set('due', 6000)),
        when(at(seconds(0.005)), set('due', 7000)),
      ),
    ),
  )
  const run = plan.create()
  run.advanceToTick(3000)
  assert.equal(run.nextTick, 4000)
  const copy = plan.restore(run.snapshot(), { onEmit: (o) => log.push(o.value) })
  copy.advanceToTick(9000)
  assert.deepEqual(log, [7000])
})

test('A mixed heap preflights every fixed occurrence even below alarms and resumptions', () => {
  const run = compileGame(
    game(
      entity(
        'Bell',
        component('due', 1),
        fired,
        when(at(seconds(0)), after(seconds(0.001), emit('waited'))),
        when(frequency(400), emit('pulse')),
        when(frequency(300), emit('more')),
        when(frequency(300), emit('more')),
        when(at(seconds(100)), emit('final')),
      ),
    ),
  ).create()
  const before = run.snapshot()
  const issue = error(run.tryAdvanceTo(100), 'schedule.limit')
  assert.equal(issue.context.committed, false)
  assert.equal(issue.context.consumed, false)
  assert.deepEqual(run.snapshot(), before)
})

test('The timer queue exposes detached next occurrences in execution order without consuming them or serializing waits', () => {
  const plan = compileGame(
    game(
      entity(
        'Bell',
        component('due', 1000000),
        rule('z', fired),
        rule('beat', when(frequency(1), emit('second'))),
        rule('a', when(at(seconds(1)), emit('last'))),
        rule('sleep', when(at(seconds(0)), after(seconds(0.5), emit('waited')))),
        change,
      ),
    ),
  )
  const run = plan.create()
  const before = run.snapshot()
  const entries = value(run.timerQueue())
  assert.deepEqual(entries, [
    { rule: 'Bell#z', due: 1000000 },
    { rule: 'Bell#beat', due: 1000000, origin: 0 },
    { rule: 'Bell#a', due: 1000000 },
  ])
  assert.ok(Object.isFrozen(entries) && entries.every(Object.isFrozen))
  assert.deepEqual(run.snapshot(), before)
  run.send('move', 0)
  run.advanceTo(1)
  assert.deepEqual(value(run.timerQueue()), [{ rule: 'Bell#beat', due: 2000000, origin: 0 }])
  assert.equal(entries.length, 3)
  run.dispose()
  error(run.timerQueue(), 'runtime.disposed')
})
