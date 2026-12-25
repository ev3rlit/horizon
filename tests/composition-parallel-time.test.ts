import test from 'node:test'
import assert from 'node:assert/strict'
import {
  after,
  above,
  set,
  atomic,
  compileGame,
  component,
  emit,
  entity,
  event,
  fail,
  game,
  increment,
  onError,
  parallel,
  parallelReport,
  payload,
  recover,
  ref,
  reject,
  seconds,
  sequence,
  spawn,
  wait,
  when,
  type Effect,
  type EngineIssue,
  type Output,
} from '../packages/engine/src/composition'

const scene = (action: Effect) =>
  game(
    entity(
      'Lock',
      component('pressure', 5),
      when(event('cycle'), action),
      when(event('ring'), after(seconds(1), emit('ring'))),
    ),
  )
const pressure = ref('Lock', 'pressure')
const cycle = parallel(
  after(seconds(1), reject('suit.open')),
  after(seconds(0.2), increment('pressure', -1)),
  sequence(wait(seconds(0.5)), emit('meter', payload()), wait(seconds(0.5)), fail('pump.blocked')),
  after(seconds(2), emit('light')),
)
const status = (e: EngineIssue) =>
  parallelReport(e)?.branches.map((b) => (b.status === 'failed' ? b.error.code : b.status))

test('Only siblings at the failed instant join the report. A future branch runs independently, with no successful join', () => {
  const plan = compileGame(scene(sequence(cycle, emit('never'))))
  for (const restore of [false, true]) {
    const log: Output[] = []
    const errors: EngineIssue[] = []
    const options = { onEmit: (o: Output) => log.push(o), onError: (e: EngineIssue) => errors.push(e) }
    let run = plan.create(options)
    run.send('cycle', 7)
    run.send('ring')
    run.advanceTo(0.75)
    if (restore) run = plan.restore(JSON.parse(JSON.stringify(run.snapshot())), options)
    const result = run.tryAdvanceTo(2)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'parallel.failed')
    assert.equal(result.error.context.tick, 1e6)
    assert.deepEqual(status(result.error), ['suit.open', 'completed', 'pump.blocked', 'pending'])
    assert.equal(run.time, 1)
    assert.equal(run.read(pressure), 4)
    assert.deepEqual(
      log.map((o) => [o.time, o.name, o.value]),
      [[0.5, 'meter', 7]],
    )
    assert.equal(run.inspect().waiting, 2)
    if (restore) run = plan.restore(JSON.parse(JSON.stringify(run.snapshot())), options)
    run.advanceTo(3)
    assert.deepEqual(
      log.map((o) => [o.time, o.name]),
      [
        [0.5, 'meter'],
        [1, 'ring'],
        [2, 'light'],
      ],
    )
    assert.deepEqual(errors, [result.error])
    assert.equal(run.inspect().waiting, 0)
  }
})
test('Explicit recovery supersedes remaining branch work and runs the fallback and outside continuation once', () => {
  const plan = compileGame(
    scene(
      sequence(
        recover(cycle, onError('parallel.failed', after(seconds(0.1), emit('alert', payload())))),
        emit('exit', ref('pressure')),
      ),
    ),
  )
  const log: Output[] = []
  const errors: EngineIssue[] = []
  const run = plan.create({ onEmit: (o) => log.push(o), onError: (e) => errors.push(e) })
  run.send('cycle', 8)
  run.advanceTo(0.8)
  assert.ok(run.edit(spawn(entity('Observer', component('flag', 0)))).ok)
  run.advanceTo(4)
  assert.deepEqual(
    log.map((o) => [o.time, o.name, o.value]),
    [
      [0.5, 'meter', 8],
      [1.1, 'alert', 8],
      [1.1, 'exit', 4],
    ],
  )
  assert.equal(errors.length, 1)
  assert.deepEqual(status(errors[0]), ['suit.open', 'completed', 'pump.blocked', 'pending'])
  assert.equal(run.inspect().waiting, 0)
})
test('A nested group can fail after local handlers, independently of the order in which its waits entered the heap', () => {
  const plan = compileGame(
    scene(
      parallel(
        sequence(wait(seconds(0.5)), wait(seconds(0.5)), fail('last.enqueued')),
        parallel(
          after(seconds(1), fail('motor.off')),
          recover(
            reject('key.missing'),
            onError('key.missing', after(seconds(1), fail('spare.missing'))),
          ),
        ),
        after(seconds(1), increment('pressure', 1)),
      ),
    ),
  )
  const run = plan.create()
  run.send('cycle')
  run.advanceTo(0.9)
  const resumed = plan.restore(run.snapshot())
  const r = resumed.tryAdvanceTo(1)
  assert.ok(!r.ok)
  assert.deepEqual(status(r.error), ['last.enqueued', 'parallel.failed', 'completed'])
  const child = parallelReport(r.error)!.branches[1]
  assert.ok(child.status === 'failed')
  assert.deepEqual(status(child.error), ['motor.off', 'spare.missing'])
  const spare = parallelReport(child.error)!.branches[1]
  assert.ok(spare.status === 'failed')
  assert.equal(spare.error.cause?.code, 'key.missing')
  assert.equal(resumed.read(pressure), 6)
  assert.equal(resumed.inspect().waiting, 0)
})
test('Queued sequence failures aggregate inside atomic execution and revert all earlier branch stages', () => {
  const plan = compileGame(
    scene(
      atomic(
        parallel(
          sequence(increment('pressure', 2), fail('pump.stop')),
          sequence(emit('start'), reject('door.jam')),
          sequence(increment('pressure', 1), emit('light')),
        ),
      ),
    ),
  )
  const log: Output[] = []
  const run = plan.create({ onEmit: (o) => log.push(o) })
  const result = run.trySend('cycle')
  assert.ok(!result.ok)
  assert.deepEqual(status(result.error), ['pump.stop', 'door.jam', 'completed'])
  assert.equal(run.read(pressure), 5)
  assert.deepEqual(log, [])
})

test('An unrelated selector does not cancel future siblings or falsely complete the join', () => {
  const log: string[] = []
  const run = compileGame(
    scene(sequence(recover(cycle, onError('other', emit('wrong'))), emit('never'))),
  ).create({ onEmit: (o) => log.push(o.name) })
  run.send('cycle')
  const result = run.tryAdvanceTo(1)
  assert.equal(!result.ok && result.error.code, 'parallel.failed')
  run.advanceTo(2)
  assert.deepEqual(log, ['meter', 'light'])
})

test('An independently triggered rule outlives a completed branch without reentering its recovery or continuation', () => {
  const plan = compileGame(
    game(
      entity(
        'Lift',
        component('floor', 0),
        when(
          event('go'),
          sequence(
            recover(
              parallel(after(seconds(1), set('floor', 1)), after(seconds(2), emit('door'))),
              onError('sensor.timeout', emit('wrong')),
            ),
            emit('arrived'),
          ),
        ),
        when(above(ref('floor'), 0), after(seconds(2), fail('sensor.timeout'))),
      ),
    ),
  )
  const run = plan.create()
  run.send('go')
  run.advanceTo(1.5)
  const events: string[] = []
  const branch = plan.restore(run.snapshot(), { onEmit: (o) => events.push(o.name) })
  const result = branch.tryAdvanceTo(4)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'sensor.timeout')
  assert.equal(parallelReport(result.error), undefined)
  assert.deepEqual(events, ['door', 'arrived'])
})

test('All 27 distributions of three branch failures agree with an independent two-tick model across checkpoint round trips', () => {
  for (let fixture = 0; fixture < 27; fixture++) {
    // Each digit selects success at 1, rejection at 1, or failure at 2.
    const cases = [1, 3, 9].map((divisor) => Math.floor(fixture / divisor) % 3)
    const work = cases.map((s, i) =>
      after(
        seconds(s === 2 ? 2 : 1),
        s === 0 ? emit('done' + i) : s === 1 ? reject('r' + i) : fail('f' + i),
      ),
    )
    const p = compileGame(scene(sequence(parallel(...work), emit('join'))))
    const log: string[] = []
    const onEmit = (o: Output) => log.push(o.name)
    let run = p.create({ onEmit })
    run.send('cycle')
    for (const tick of [1, 2]) {
      run = p.restore(JSON.parse(JSON.stringify(run.snapshot())), { onEmit })
      const result = run.tryAdvanceTo(tick)
      assert.equal(result.ok, !cases.includes(tick))
      if (!result.ok)
        assert.deepEqual(
          status(result.error),
          cases.map((s, i) => {
            if (!s) return 'completed'
            if (s > tick) return 'pending'
            if (s < tick) return 'previousFailure'
            return (s === 1 ? 'r' : 'f') + i
          }),
        )
    }
    assert.equal(run.inspect().waiting, 0)
    const expected = cases.flatMap((s, i) => (s === 0 ? ['done' + i] : []))
    if (!fixture) expected.push('join')
    assert.deepEqual(log, expected)
  }
})
