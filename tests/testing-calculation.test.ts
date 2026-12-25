import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  add,
  algebra,
  between,
  compose,
  equals,
  maximum,
  multiply,
  primitive,
  ref,
} from '../packages/engine/src/composition'
import {
  calculationTest,
  compileTests,
  expect,
  expectStage,
  runTests,
  stage,
  suite,
  testReportSchema,
} from '../packages/engine/src/testing'

const damage = stage('damage', maximum(0, add(ref('attack'), multiply(-1, ref('defense')))))
const rows = [
  { id: 'hit', inputs: { attack: 100, defense: 30, expected: 70 } },
  { id: 'blocked', inputs: { attack: 50, defense: 50, expected: 0 } },
  { id: 'over', inputs: { attack: 10, defense: 50, expected: 0 } },
]
const table = (data = rows) =>
  calculationTest('attacks', data, [damage], expect(equals(ref('damage'), ref('expected'))))

test('A1: pure table keeps executing after a wrong middle row', () => {
  const original = suite(table())
  const wrong = structuredClone(rows)
  wrong[1].inputs.expected = 1
  const report = runTests(suite(table(wrong)))
  assert.equal(report.passed, false)
  assert.deepEqual(
    report.cases.map((row) => [row.rowId, row.status]),
    [
      ['hit', 'passed'],
      ['blocked', 'failed'],
      ['over', 'passed'],
    ],
  )
  assert.deepEqual(
    report.cases.map((row) => row.trace[0].values.damage),
    [70, 0, 0],
  )
  assert.equal(report.cases[1].failures[0].actual, 0)
  assert.equal(report.cases[1].failures[0].expected, 1)
  assert.deepEqual(report.cases[1].failures[0].path, ['tests', 0, 'checks', 0])
  assert.equal(runTests(original).passed, true)
  assert.deepEqual(testReportSchema.parse(report), report)
})

test('A2: a named intermediate contract identifies the first mismatch without repeating operations', () => {
  let evaluations = 0
  const resistance = primitive({
    id: 'combat.resistance',
    version: 1,
    parameters: ['hit'],
    options: z.number(),
    bind: (fraction) => (hit) => {
      evaluations++
      return hit * (1 - fraction)
    },
  })
  const pipeline = [
    stage('base', ref('attack')),
    stage('critical', multiply(ref('base'), 2)),
    stage('resist', resistance(0.2, ref('critical'))),
    stage('clamp', maximum(0, ref('resist'))),
  ]
  const contract = expectStage('resist', equals(ref('resist'), 150))
  const result = expect(equals(ref('clamp'), 150))
  const row = { id: 'critical', inputs: { attack: 100 } }
  const tests = suite(
    calculationTest('all', [row], pipeline, result, contract),
    calculationTest('end', [row], pipeline, result),
  )
  const plan = compileTests(tests, { algebra: algebra(resistance) })
  assert.equal(evaluations, 0)
  const [all, end] = plan.run().cases
  assert.equal(evaluations, 2)
  assert.deepEqual(
    all.trace.map((step) => step.values[step.stage!]),
    [100, 200, 160, 160],
  )
  assert.equal(all.failures[0].stage, 'resist')
  assert.deepEqual(all.failures[0].stagePath, ['tests', 0, 'stages', 2])
  assert.deepEqual(all.failures[0].path, ['tests', 0, 'checks', 1])
  assert.equal(all.failures[0].expected, 150)
  assert.equal(all.failures[0].actual, 160)
  assert.equal(all.failures.length, 2)
  assert.deepEqual(end.trace, all.trace)
  assert.equal(end.failures.length, 1)
  assert.equal(end.failures[0].target, 'clamp')
  assert.equal(end.failures[0].stage, undefined)
})

test('A3: shared checks and derived inputs leave original declarations reusable across domains', () => {
  const limits = compose(expect(between(ref('remaining'), 0, 100)))
  const subtract = stage('remaining', add(ref('initial'), multiply(-1, ref('cost'))))
  const health = calculationTest(
    'health',
    [{ id: 'hit', inputs: { initial: 100, cost: 30 } }],
    [subtract],
    limits,
    expect(equals(ref('remaining'), 70)),
  )
  const base = suite(health)
  const before = runTests(base)
  const warehouse = calculationTest(
    'stock',
    [{ id: 'ship', inputs: { initial: 4, cost: 5 } }],
    health.stages,
    limits,
    expect(equals(ref('remaining'), -1)),
  )
  const derived = suite(base, warehouse)
  assert.deepEqual(
    runTests(derived).cases.map((r) => r.status),
    ['passed', 'failed'],
  )
  assert.equal(runTests(derived, 'stock').cases[0].failures.length, 1)
  assert.deepEqual(runTests(base), before)
  assert.equal(Object.isFrozen(health.rows[0].inputs), true)
})

test('A1: V8 observes no simulation or rendering calls while evaluating a table', async () => {
  const { Session } = await import('node:inspector/promises')
  const { compileGame, game } = await import('../packages/engine/src/composition')
  const session = new Session()
  session.connect()
  try {
    await session.post('Profiler.enable')
    await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
    const sample = async () =>
      (await session.post('Profiler.takePreciseCoverage')).result
        .filter((script) => script.functions.some((fn) => fn.ranges[0].count > 0))
        .map((script) => script.url)
    assert.equal(runTests(suite(table())).passed, true)
    const executed = await sample()
    assert.ok(executed.some((url) => url.includes('/testing/calculation.')))
    assert.deepEqual(
      executed.filter((url) => /\/composition\/simulation\.|\/src\/three\//.test(url)),
      [],
    )
    // A positive control ensures that the measurement detects a real game run.
    compileGame(game()).create().dispose()
    assert.ok((await sample()).some((url) => url.includes('/composition/simulation.')))
  } finally {
    session.disconnect()
  }
})

test('A1: a pre-cancelled table still identifies every selected row', () => {
  const report = runTests(suite(table()), { signal: AbortSignal.abort() })
  assert.deepEqual(
    report.cases.map((row) => [row.rowId, row.status, row.checks]),
    [
      ['hit', 'cancelled', 0],
      ['blocked', 'cancelled', 0],
      ['over', 'cancelled', 0],
    ],
  )
})

test('A1: a saved calculation cannot lose a row name or stage result', () => {
  const report = runTests(suite(table()))
  const anonymous = structuredClone(report)
  delete anonymous.cases[0].rowId
  assert.equal(testReportSchema.safeParse(anonymous).success, false)
  const empty = structuredClone(report)
  empty.cases[0].trace[0].values = {}
  assert.equal(testReportSchema.safeParse(empty).success, false)
})
