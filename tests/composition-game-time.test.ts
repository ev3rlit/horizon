import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify, parse } from 'yaml'
import {
  gameTime,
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
} from '../src/engine/composition'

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
  for (const trigger of [above(clock, 1), above(age, 1)]) {
    const doc = structuredClone(definition)
    doc.entities[0].rules.push(when(trigger, emit('bad')))
    const result = compileGameResult(doc)
    if (result.ok) assert.fail()
    assert.equal(result.error.code, 'composition.invalid')
    assert.deepEqual(result.error.path, ['entities', 0, 'rules', 3])
  }
})
