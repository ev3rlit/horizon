import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  after,
  at,
  attach,
  compileGame,
  compileGameResult,
  component,
  cue,
  detach,
  duration,
  dynamic,
  emit,
  entity,
  equals,
  event,
  every,
  frequency,
  game,
  guard,
  increment,
  matching,
  microseconds,
  ref,
  reject,
  restoreGame,
  restoreGameResult,
  rule,
  seconds,
  sequence,
  system,
  when,
  type Result,
} from '../packages/engine/src/composition'

function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function error(input: Result<unknown>, code: string) {
  if (input.ok) assert.fail('expected ' + code)
  assert.equal(input.error.code, code, JSON.stringify(input.error))
  return input.error
}
const count = ref('Clock', 'count')
const beat = (n: number, span = seconds(1)) =>
  game(
    entity(
      'Clock',
      component('count', 0),
      rule('beat', when(frequency(n, span), increment('count', 1), emit('beat'))),
    ),
  )
const atIndex = (i: number, n: number, micros: number) =>
  Number((BigInt(i) * BigInt(micros) * 2n + BigInt(n)) / (2n * BigInt(n)))

test('A frequency uses absolute beat positions. Legacy every retains its fixed microsecond interval', () => {
  const old = compileGame(
    game(entity('Clock', component('count', 0), when(every(seconds(1 / 60)), increment('count', 1)))),
  ).create()
  old.advanceTo(1)
  assert.equal(old.read(count), 59)
  for (const [n, window] of [
    [24, 1],
    [60, 1],
    [120, 1],
    [144, 1],
    [240, 1],
    [60000, 1001],
    [8, 0.010004],
  ]) {
    const plan = compileGame(beat(n, seconds(window)))
    let hits = 0
    const run = plan.create({
      onEmit: ({ time }) => {
        const expected = atIndex(++hits, n, Math.round(window * 1e6))
        assert.equal(Math.round(time * 1e6), expected)
      },
    })
    const loops = n === 60000 ? 1 : 5
    for (let i = 1; i <= loops; i++) {
      run.advanceTo(window * i)
      assert.equal(run.read(count), n * i)
      const saved = run.snapshot()
      assert.equal(saved.timers[0].due, atIndex(n * i + 1, n, Math.round(window * 1e6)))
    }
    assert.equal(hits, n * loops)
    run.dispose()
  }
})

test('Same-tick rank, delayed work and replay input keep their existing order at the exact boundary', () => {
  const ir = game(
    entity(
      'Drum',
      when(frequency(3), emit('first')),
      when(at(seconds(1)), emit('once')),
      when(frequency(60), emit('second')),
      when(at(seconds(0)), after(duration('1s'), emit('waited'))),
      when(event('tap'), emit('input')),
    ),
  )
  for (const doc of [
    ir,
    JSON.parse(JSON.stringify(ir)),
    parse(stringify(ir, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileGame(doc)
    const inputs = [cue(seconds(1), 'tap')]
    const replay = value(plan.replay({ through: 1, inputs }))
    const frames = [...replay]
    const last = frames.at(-1)!
    assert.equal(last.tick, 1000000)
    assert.deepEqual(
      last.outputs.map((x) => x.name),
      ['first', 'once', 'second', 'waited', 'input'],
    )
    assert.equal(frames.flatMap((x) => x.outputs).length, 66)
    const times: number[] = []
    const run = plan.create({ inputs, onEmit: (o) => times.push(o.time) })
    run.advanceTo(0.999999)
    assert.equal(times.length, 61)
    run.advanceTo(1)
    assert.deepEqual(times.slice(-5), [1, 1, 1, 1, 1])
  }
})

test('A phase follows the activation of a matching ECS row across edits, rollback, snapshots and a fresh attachment', () => {
  const source = game(
    entity('East', component('count', 0), component('ready', 1)),
    entity('West', component('count', 0)),
    dynamic(system('Run', matching('ready', 'count'), when(frequency(60), increment('count', 1)))),
  )
  const run = compileGame(source).create()
  run.advanceTo(0.031123)
  value(run.edit(attach('West', component('ready', 1))))
  run.advanceTo(0.3)
  value(run.edit(attach('East', component('other', 7))))
  const saved = run.snapshot()
  assert.deepEqual(
    saved.timers.map((t) => [t.rule, t.origin]),
    [
      ['Run/East#0', 0],
      ['Run/West#0', 31123],
    ],
  )
  const restored = restoreGame(JSON.parse(JSON.stringify(saved)))
  for (const branch of [run, restored]) {
    branch.advanceTo(1.031122)
    assert.equal(branch.read(ref('West', 'count')), 59)
    branch.advanceTo(1.031123)
    assert.equal(branch.read(ref('West', 'count')), 60)
    assert.equal(branch.read(ref('East', 'count')), 61)
    value(branch.edit(detach('West', 'ready')))
    branch.advanceTo(1.2)
    value(branch.edit(attach('West', component('ready', 1))))
    branch.advanceTo(1.216666)
    assert.equal(branch.read(ref('West', 'count')), 60)
    branch.advanceTo(1.216667)
    assert.equal(branch.read(ref('West', 'count')), 61)
  }
  assert.deepEqual(run.snapshot(), restored.snapshot())
  value(run.rollback(saved))
  run.advanceTo(1.031123)
  assert.equal(run.read(ref('West', 'count')), 60)
})

test('A failing frequency consumes one beat. Other work at that tick remains reachable after restoring', () => {
  const source = game(
    entity(
      'Clock',
      component('count', 0),
      when(
        frequency(3),
        sequence(increment('count', 1), guard(equals(ref('count'), 2), reject('beat.rest'))),
      ),
      when(frequency(6), emit('metronome')),
    ),
  )
  const run = compileGame(source).create()
  const issue = error(run.tryAdvanceTo(1), 'beat.rest')
  assert.equal(issue.context.consumed, true)
  assert.equal(issue.context.committed, true)
  assert.equal(run.time, 0.666667)
  const saved = run.snapshot()
  assert.deepEqual(
    saved.timers.map((t) => t.due),
    [1000000, 666667],
  )
  const emitted: number[] = []
  const branch = restoreGame(saved, { onEmit: (o) => emitted.push(o.time) })
  branch.advanceTo(1)
  run.advanceTo(1)
  assert.deepEqual(emitted, [0.666667, 0.833333, 1])
  assert.equal(branch.read(count), 3)
  assert.deepEqual(branch.snapshot(), run.snapshot())
})

test('Reject illegal rates and impossible timer phases before dispatching callbacks', () => {
  for (const [n, period, code, key] of [
    [1001, 1, 'schedule.frequency', 'count'],
    [2, 0.0020004, 'schedule.window', 'window'],
  ] as const) {
    const fault = error(compileGameResult(beat(n, seconds(period))), code)
    assert.deepEqual(fault.path, ['entities', 0, 'rules', 0, 'trigger', key])
    const empty = game(
      dynamic(system('Empty', matching('later'), when(frequency(n, seconds(period)), emit('late')))),
    )
    assert.deepEqual(error(compileGameResult(empty), code).path, [
      'systems',
      0,
      'rules',
      0,
      'trigger',
      key,
    ])
  }
  for (const n of [0, -1, 0.5, Infinity, NaN]) {
    const source = beat(1)
    source.entities[0].rules[0].trigger = frequency(n)
    const rejected = compileGameResult(source)
    assert.ok(!rejected.ok)
    assert.equal(rejected.error.phase, 'validation')
    assert.deepEqual(rejected.error.path, ['entities', 0, 'rules', 0, 'trigger', 'count'])
    assert.equal(rejected.error.code, Number.isFinite(n) ? 'schema.invalid' : 'declaration.value')
  }
  const sim = compileGame(beat(60)).create()
  sim.advanceTo(0.051)
  const saved = sim.snapshot()
  for (const bad of [
    { due: 66666 },
    { due: 83333 },
    { origin: 1 },
    { origin: 70000 },
    { origin: undefined },
  ]) {
    const changed = JSON.parse(JSON.stringify({ ...saved, timers: [{ ...saved.timers[0], ...bad }] }))
    const fault = error(restoreGameResult(changed), 'snapshot.invalid')
    assert.equal(fault.path[0], 'timers')
    error(sim.rollback(changed), 'snapshot.invalid')
    assert.deepEqual(sim.snapshot(), saved)
  }
})

test('Preflight counts exactly the beats that are due, including 100,000 but never mutating on the next one', () => {
  const plan = compileGame(
    game(entity('Clock', component('count', 0), when(frequency(3), increment('count', 1)))),
  )
  const run = plan.create()
  const first = atIndex(100000, 3, 1000000) / 1e6
  const over = atIndex(100001, 3, 1000000) / 1e6
  const original = run.snapshot()
  error(plan.replay({ through: over }), 'schedule.limit')
  const issue = error(run.tryAdvanceTo(over), 'schedule.limit')
  assert.equal(issue.context.committed, false)
  assert.deepEqual(run.snapshot(), original)
  assert.ok(plan.replay({ through: first }).ok)
  run.advanceTo(first)
  assert.equal(run.read(count), 100000)
  run.advanceTo(over)
  assert.equal(run.read(count), 100001)
  const copy = restoreGame(run.snapshot())
  copy.advanceTo(over + 1)
  assert.equal(copy.read(count), 100004)
})

test('Irregular seeks at each side of the boundary equal a single advance and independent integer arithmetic', () => {
  let state = 8571
  const roll = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0)
  for (let sample = 0; sample < 80; sample++) {
    const n = 1 + (roll() % 127),
      span = n * 1000 + (roll() % 2000000)
    const plan = compileGame(beat(n, microseconds(span)))
    const run = plan.create()
    const expected = 1 + (roll() % 300)
    for (let i = 1; i <= expected; i++) {
      const at = atIndex(i, n, span)
      run.advanceTo((at - 1) / 1e6)
      assert.equal(run.read(count), i - 1)
      run.advanceTo(at / 1e6)
      assert.equal(run.read(count), i)
    }
    const one = plan.create()
    one.advanceTo(run.time)
    assert.deepEqual(run.snapshot(), one.snapshot())
  }
})

test('Very long clocks recover the fraction even when count times elapsed is too large for a safe integer', () => {
  const n = 74882097,
    micros = 86400000000
  const plan = compileGame(beat(n, seconds(86400)))
  const index = 932808331119
  const now = atIndex(index, n, micros)
  const data = structuredClone(plan.create().snapshot())
  data.tick = now
  data.timers[0].due = atIndex(index + 1, n, micros)
  data.base[0] = index
  assert.ok(!Number.isSafeInteger(now * n))
  assert.ok(!Number.isSafeInteger(index * (micros % n)))
  const times: number[] = []
  const run = restoreGame(data, { onEmit: (o) => times.push(Math.round(o.time * 1e6)) })
  run.advanceTo(atIndex(index + 129, n, micros) / 1e6)
  assert.deepEqual(
    times,
    Array.from({ length: 129 }, (_, j) => atIndex(index + 1 + j, n, micros)),
  )
  assert.equal(run.read(count), index + 129)
  assert.equal(run.snapshot().timers[0].due, atIndex(index + 130, n, micros))
  const damaged = structuredClone(data)
  damaged.timers[0].due++
  error(restoreGameResult(damaged), 'snapshot.invalid')
})
