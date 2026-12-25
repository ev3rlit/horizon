import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify, parse } from 'yaml'
import {
  gameTime,
  gameTick,
  spawn,
  microseconds,
  game,
  compileGame,
  compileGameResult,
  entity,
  component,
  derive,
  when,
  event,
  set,
  emit,
  above,
  add,
  multiply,
  rule,
  ref,
  payload,
  cue,
  seconds,
  restoreGame,
  frequency,
  wait,
  sequence,
  type Output,
  type Result,
} from '../packages/engine/src/composition'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const clock = gameTime()
const stamp = ref('Pad', 'landedAt')
const ready = ref('Pad', 'contact')
const age = ref('Pad', 'age')
const definition = game(
  entity(
    'Pad',
    component('contact', 0),
    component('landedAt', 0),
    derive('age', add(clock, multiply(-1, stamp))),
    rule('record', when(above(ready, 0), set(stamp, clock), emit('land', clock))),
    when(event('touch'), set(ready, payload())),
    when(event('cue'), sequence(emit('before', clock), wait(seconds(0.125)), emit('after', clock))),
  ),
)
test('Simulation seconds can be recorded at a discrete edge, advanced irregularly and restored, without sampling host time', () => {
  const inputs = [
    cue(seconds(0.234567), 'touch'),
    cue(seconds(0.25), 'cue'),
    cue(seconds(0.4), 'touch', 0),
    cue(seconds(0.75), 'touch'),
  ]
  const expected = [
    [0.234567, 'land'],
    [0.25, 'before'],
    [0.375, 'after'],
    [0.75, 'land'],
  ]
  for (const doc of [definition, JSON.parse(JSON.stringify(definition)), parse(stringify(definition))]) {
    const plan = compileGame(doc)
    const capture = plan.graph.rules[0]
    assert.deepEqual(capture.watches, ['Pad.contact'])
    assert.deepEqual(capture.reads, ['$time', 'Pad.contact'])
    assert.deepEqual(plan.graph.nodes.find((n) => n.id === 'Pad.age')?.inputs, ['$time', 'Pad.landedAt'])
    const log: Output[] = []
    const run = plan.create({ inputs, onEmit: (o) => log.push(o) })
    run.advanceTo(0.25)
    assert.equal(run.read(stamp), 0.234567)
    assert.equal(run.read(age), 0.25 - 0.234567)
    const tail: Output[] = []
    const copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())), { onEmit: (o) => tail.push(o) })
    for (const t of [0.26, 0.3749999, 0.4, 0.5, 0.750001, 1]) run.advanceTo(t)
    copy.advanceTo(1)
    assert.deepEqual(
      log.map((o) => [o.time, o.name]),
      expected,
    )
    assert.deepEqual(
      log.map((o) => o.value),
      expected.map(([time]) => time),
    )
    assert.deepEqual(log.slice(2), tail)
    assert.equal(run.read(age), 0.25)
    assert.deepEqual(run.snapshot(), copy.snapshot())
    run.dispose()
    copy.dispose()
  }
})
test('Formula evaluation reads only an explicit simulation clock. Clock values follow scheduler rounding', () => {
  const obs = value(compileGame(definition).formula('Pad', clock))
  assert.deepEqual(obs.reads, ['$time'])
  const port = { read: (): number => assert.fail('no component read') }
  const invalid = obs.evaluate(port)
  if (invalid.ok) assert.fail()
  assert.equal(invalid.error.code, 'observation.clock')
  for (const at of [0, 0.0000005, 1 / 60, 86400]) {
    assert.equal(value(obs.evaluate(port, at)), Math.round(at * 1e6) / 1e6)
  }
  const log: Output[] = []
  const run = compileGame(game(entity('Pulse', when(frequency(60), emit('tick', clock))))).create({
    onEmit: (o) => log.push(o),
  })
  run.advanceTo(1)
  assert.equal(log.length, 60)
  log.forEach((o, i) => assert.equal(o.value, Math.round(((i + 1) * 1e6) / 60) / 1e6))
  run.dispose()
})
test('Absolute or derived clock thresholds must declare a discrete sample trigger', () => {
  for (const trigger of [above(clock, 1), above(age, 1), above(gameTick(), 1)]) {
    const doc = structuredClone(definition)
    doc.entities[0].rules.push(when(trigger, emit('bad')))
    const result = compileGameResult(doc)
    if (result.ok) assert.fail()
    assert.equal(result.error.code, 'composition.invalid')
    assert.deepEqual(result.error.path, ['entities', 0, 'rules', 3])
  }
})

const horizon = Number.MAX_SAFE_INTEGER - 86400e6
test('A restored simulation can remain at its own absolute time and change structure even when seconds lose the final microsecond', () => {
  const seed = compileGame(game(entity('Lens', component('y', 0)))).create()
  const saved = seed.snapshot()
  seed.dispose()
  for (const tick of [horizon - 1000, horizon - 8, horizon - 2, horizon]) {
    const run = restoreGame({ ...saved, tick })
    value(run.tryAdvanceTo(run.time))
    assert.equal(run.snapshot().tick, tick)
    value(run.edit(spawn(entity('Beacon', component('x', 1)))))
    assert.equal(run.snapshot().tick, tick)
    run.dispose()
  }
})

test('An exact tick survives the last microsecond of a continuation, graph reads, edits, checkpoints and rollback at the far end of the scheduler', () => {
  const source = game(
    entity(
      'Trip',
      derive('elapsed', gameTick()),
      component('stamp', 0),
      when(
        event('record'),
        sequence(
          set('stamp', gameTick()),
          wait(microseconds(1001)),
          emit('difference', add(gameTick(), multiply(-1, ref('stamp')))),
        ),
      ),
    ),
  )
  for (const raw of [source, JSON.parse(JSON.stringify(source)), parse(stringify(source))]) {
    const plan = compileGame(raw)
    const exact = value(plan.formula('Trip', gameTick()))
    const secondsRead = value(plan.formula('Trip', gameTime()))
    assert.deepEqual(exact.reads, ['$time'])
    assert.deepEqual(plan.graph.nodes.find((n) => n.id === 'Trip.elapsed')?.inputs, ['$time'])
    const values: number[] = []
    const observers = { onEmit: (o: Output) => values.push(o.value) }
    const run = plan.create(observers)
    run.advanceToTick(horizon - 1002)
    run.send('record')
    run.advanceToTick(horizon - 2)
    const save = JSON.parse(JSON.stringify(run.snapshot()))
    const copy = restoreGame(save, observers)
    for (const branch of [run, copy]) {
      assert.equal(branch.tick, horizon - 2)
      assert.equal(branch.nextTick, horizon - 1)
      assert.equal(value(exact.evaluate(branch)), horizon - 2)
      assert.equal(value(secondsRead.evaluate(branch)), (horizon - 2) / 1e6)
      assert.equal(branch.time, (horizon - 1) / 1e6)
      assert.equal(branch.read(ref('Trip', 'elapsed')), horizon - 2)
      value(branch.edit(spawn(entity('Other', derive('origin', gameTick())))))
      assert.equal(branch.tick, horizon - 2)
      assert.equal(value(branch.tryAdvanceToTick(horizon - 1)), horizon - 1)
      assert.equal(branch.read(ref('Other', 'origin')), horizon - 1)
      assert.equal(branch.read(ref('Trip', 'elapsed')), horizon - 1)
      branch.advanceToTick(horizon)
    }
    assert.deepEqual(values, [1001, 1001])
    assert.deepEqual(run.snapshot(), copy.snapshot())
    const previous = plan.restore(save)
    previous.advanceToTick(horizon)
    value(previous.rollback(save))
    assert.equal(previous.tick, horizon - 2)
    assert.equal(previous.nextTick, horizon - 1)
    previous.dispose()
    copy.dispose()
    run.dispose()
  }
})
test('A tick is a nonnegative safe integer and the invalid clock policy is shared with formula evaluation', () => {
  const plan = compileGame(game(entity('Actor', derive('position', gameTick()))))
  const run = plan.create()
  const formula = value(plan.formula('Actor', gameTick()))
  const port = { read: (): number => assert.fail('unexpected component') }
  assert.equal(value(formula.evaluate({ ...port, time: 1.25 })), 1250000)
  assert.equal(value(formula.evaluate({ ...port, tick: 14 }, 1 / 60)), 16667)
  assert.equal(value(formula.evaluate({ ...port, tick: horizon - 2 })), horizon - 2)
  for (const tick of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const failure = formula.evaluate({ ...port, tick })
    if (failure.ok) assert.fail()
    assert.equal(failure.error.code, 'observation.clock')
  }
  run.advanceToTick(2)
  const checkpoint = run.snapshot()
  for (const tick of [-1, 1, NaN, Infinity, 2.5, horizon + 1, Number.MAX_SAFE_INTEGER + 1]) {
    const failure = run.tryAdvanceToTick(tick)
    if (failure.ok) assert.fail()
    assert.equal(failure.error.code, 'runtime.time')
    assert.equal(failure.error.context.committed, false)
    assert.deepEqual(failure, JSON.parse(JSON.stringify(failure)))
    assert.deepEqual(run.snapshot(), checkpoint)
  }
  run.dispose()
})

test('A calculation observes one instant across repeated tick and second reads and rejects non-numeric host clocks', () => {
  const plan = compileGame(definition)
  const same = value(plan.formula('Pad', add(gameTime(), multiply(-0.000001, gameTick()))))
  let reads = 0
  const port = {
    read: (): number => assert.fail('unused'),
    get time(): number {
      return ++reads
    },
  }
  assert.equal(value(same.evaluate(port)), 0)
  assert.equal(reads, 1)
  const exact = value(plan.formula('Pad', gameTick()))
  for (const time of ['1', true, {}, NaN, Infinity, -0.0000001]) {
    const bad = exact.evaluate({ read: () => 0, time: time as number })
    if (bad.ok) assert.fail('invalid host time ' + String(time))
    assert.equal(bad.error.code, 'observation.clock')
  }
})
test('Every adjacent tick at the clock ceiling is distinguishable, including absolute seconds round trips', () => {
  const plan = compileGame(game(entity('Station', derive('tick', gameTick()))))
  const run = plan.create()
  const tick = ref('Station', 'tick')
  for (let i = 4095; i >= 0; i--) {
    const expected = horizon - i
    run.advanceToTick(expected)
    run.advanceTo(run.time)
    assert.equal(run.tick, expected)
    assert.equal(run.read(tick), expected)
  }
  run.dispose()
})
