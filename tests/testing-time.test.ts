import assert from 'node:assert/strict'
import test from 'node:test'
import {
  at,
  boost,
  component,
  emit,
  entity,
  equals,
  frequency,
  game,
  increment,
  ref,
  seconds,
  when,
} from '../packages/engine/src/composition'
import {
  executeTests,
  expectAt,
  expectCount,
  runTests,
  suite,
  testReportSchema,
  worldTest,
} from '../packages/engine/src/testing'

const attack = ref('Knight', 'attack')
const buff = game(
  entity('Knight', component('attack', 100), when(at(seconds(0)), boost('attack', 50, seconds(10)))),
)
const expires = { kind: 'effect', change: 'expire', target: attack } as const
const buffTest = (count: number) =>
  worldTest(
    'buff',
    buff,
    { through: 11, samples: [9] },
    expectAt(seconds(0), equals(attack, 150)),
    expectAt(seconds(9), equals(attack, 150)),
    expectAt(seconds(10), equals(attack, 100)),
    expectAt(seconds(11), equals(attack, 100)),
    expectCount(expires, count),
  )

test('C2: virtual time applies a buff at zero and expires it exactly once at ten seconds', () => {
  const bad = runTests(suite(buffTest(2))).cases[0]
  assert.equal(bad.status, 'failed')
  assert.deepEqual(bad.failures[0].path, ['tests', 0, 'checks', 4])
  assert.deepEqual([bad.failures[0].expected, bad.failures[0].actual], [2, 1])
  assert.deepEqual(bad.failures[0].event, expires)
  const report = runTests(suite(buffTest(1)))
  assert.equal(report.passed, true)
  const [row] = report.cases
  assert.deepEqual(
    row.trace.map((f) => [f.tick, f.values['Knight.attack']]),
    [
      [0, 150],
      [9000000, 150],
      [10000000, 100],
      [11000000, 100],
    ],
  )
  assert.deepEqual(
    row.events.map((e) => e.kind === 'effect' && [e.effect.kind, e.effect.time, e.frame]),
    [
      ['apply', 0, 0],
      ['expire', 10, 2],
    ],
  )
  assert.equal(testReportSchema.safeParse(report).success, true)
  const partial = structuredClone(report)
  partial.cases[0].events.pop()
  assert.equal(testReportSchema.safeParse(partial).success, false)
})

test('C2: a sparse sample grid does not skip fixed ticks and a dense grid creates no extra work', () => {
  const stock = ref('Farm', 'stock')
  const field = game(
    entity('Farm', component('stock', 0), when(frequency(4), increment('stock', 3), emit('harvest'))),
  )
  const harvest = (step: number) =>
    worldTest(
      'harvest',
      field,
      { through: 1, step },
      expectCount({ kind: 'output', name: 'harvest' }, 4),
      expectAt(seconds(0.25), equals(stock, 3)),
      expectAt(seconds(0.5), equals(stock, 6)),
      expectAt(seconds(0.75), equals(stock, 9)),
      expectAt(seconds(1), equals(stock, 12)),
    )
  const sparse = runTests(suite(harvest(1))).cases[0]
  const dense = runTests(suite(harvest(0.125))).cases[0]
  for (const row of [sparse, dense]) {
    assert.equal(row.status, 'passed')
    assert.deepEqual(
      row.events.map((e) => e.kind === 'output' && e.output.time),
      [0.25, 0.5, 0.75, 1],
    )
    assert.deepEqual(
      row.events.map((e) => row.trace[e.frame].values['Farm.stock']),
      [3, 6, 9, 12],
    )
  }
  assert.deepEqual([sparse.frames, dense.frames], [5, 9])
  const limited = executeTests(suite(harvest(1)), { maxReportNodes: 21 })
  if (limited.ok) assert.fail()
  assert.equal(limited.error.code, 'test.reportLimit')
})
