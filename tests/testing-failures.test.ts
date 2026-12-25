import assert from 'node:assert/strict'
import test from 'node:test'
import {
  atomic,
  component,
  cue,
  entity,
  equals,
  event,
  fail,
  game,
  increment,
  ref,
  reject,
  seconds,
  sequence,
  when,
  divide,
  payload,
  set,
  recover,
  onError,
  emit,
} from '../packages/engine/src/composition'
import {
  compileTestsResult,
  expectAt,
  expectRejection,
  invariant,
  runTests,
  suite,
  worldTest,
  testReportSchema,
  executeTests,
} from '../packages/engine/src/testing'

const stock = ref('Dock', 'stock')
const harbor = game(
  entity(
    'Dock',
    component('stock', 4),
    when(event('closed'), atomic(sequence(increment('stock', -1), reject('dock.closed')))),
    when(event('leak'), sequence(increment('stock', -1), reject('dock.closed'))),
    when(event('fault'), fail('dock.closed')),
    when(event('late'), recover(reject('dock.late'), onError('dock.late', emit('bell')))),
    when(event('ship'), increment('stock', 1)),
    when(event('divide'), set('stock', divide(8, payload()))),
  ),
)
const recording = (event: string) => ({ through: 1, inputs: [cue(seconds(0.5), event)] })
const guarded = (id: string, code = 'dock.closed') =>
  worldTest(id, harbor, recording(id), expectRejection(0, code, stock))
const good = worldTest('empty', harbor, { through: 1 }, invariant(equals(stock, 4)))

test('B3: expected rejections require the exact input, kind, code and protected state', () => {
  const report = runTests(
    suite(guarded('closed'), guarded('leak'), guarded('fault'), guarded('ship'), guarded('late')),
  )
  assert.deepEqual(
    report.cases.map((r) => r.status),
    ['passed', 'failed', 'failed', 'failed', 'failed'],
  )
  const [, leak, fault, ship, late] = report.cases
  assert.equal(leak.failures[0].code, 'test.changed')
  assert.equal(leak.failures[0].target, 'Dock.stock')
  assert.equal(leak.failures[0].expected, 4)
  assert.equal(leak.failures[0].actual, 3)
  assert.equal(fault.failures[0].error?.kind, 'failure')
  assert.equal(ship.failures[0].code, 'test.rejection')
  assert.equal(late.failures[0].actual, 'accepted')
  const [wrong] = runTests(suite(guarded('closed', 'dock.busy'))).cases
  assert.equal(wrong.failures[0].expected, 'dock.busy')
  assert.equal(wrong.failures[0].actual, 'dock.closed')
  const [pair] = runTests(
    suite(
      worldTest(
        'pair',
        harbor,
        {
          through: 1,
          inputs: [cue(seconds(0.5), 'ship'), cue(seconds(0.5), 'closed'), cue(seconds(0.5), 'ship')],
        },
        expectRejection(1, 'dock.closed', stock),
        expectAt(seconds(0.5), equals(stock, 6)),
      ),
    ),
  ).cases
  assert.equal(pair.status, 'passed')
  assert.deepEqual(
    pair.trace.map((f) => f.values['Dock.stock']),
    [4, 5, 5, 6, 6],
  )
})

test('B3: rejected declaration, no selection, missing observation and unhandled errors never pass', () => {
  assert.equal(compileTestsResult({ kind: 'tests', version: 1, tests: [] }).ok, false)
  assert.equal(compileTestsResult({ ...suite(good), tests: [{ ...good, checks: [] }] }).ok, false)
  const absent = executeTests(suite(good), { id: 'absent' })
  if (absent.ok) assert.fail()
  assert.equal(absent.error.code, 'test.unknown')
  const missing = worldTest('missing', harbor, { through: 1 }, expectAt(seconds(0.5), equals(stock, 4)))
  const failed = worldTest('unhandled', harbor, recording('fault'), invariant(equals(stock, 4)))
  const handled = worldTest('handled', harbor, recording('late'), invariant(equals(stock, 4)))
  const report = runTests(suite(missing, failed, handled, good))
  const [first, second, third, last] = report.cases
  assert.equal(first.failures[0].code, 'test.missing')
  assert.equal(first.failures[0].tick, 500000)
  assert.equal(second.failures[0].code, 'test.unhandled')
  assert.equal(second.failures[0].error?.code, 'dock.closed')
  assert.deepEqual(second.failures[0].path, ['tests', 1, 'recording', 'inputs', 0])
  assert.equal(third.status, 'passed')
  assert.equal(last.status, 'passed')
  assert.equal(testReportSchema.safeParse(report).success, true)
})

test('B3: an exception during observation and a cancelled run have distinct results', () => {
  const broken = worldTest(
    'broken',
    harbor,
    { through: 1 },
    invariant(equals(divide(1, ref('Dock', 'stock')), 0)),
  )
  const crash = worldTest(
    'crash',
    harbor,
    { through: 1, inputs: [cue(seconds(0.5), 'divide', 2)] },
    invariant(equals(divide(1, ref('Dock', 'stock')), 0.25)),
  )
  const emptyGame = game(entity('Dock', component('stock', 0)))
  const interrupted = runTests(suite({ ...broken, game: emptyGame }, crash))
  assert.equal(interrupted.cases[0].failures[0].code, 'test.interrupted')
  assert.equal(interrupted.cases[1].status, 'passed')
  const cancellation = runTests(suite(good), { signal: AbortSignal.abort() })
  assert.equal(cancellation.passed, false)
  assert.equal(cancellation.cases[0].status, 'cancelled')
  assert.equal(cancellation.cases[0].failures[0].code, 'test.cancelled')
  assert.equal(cancellation.cases[0].checks, 0)
})

test('B3: a partial report or exhausted observation budget cannot be a success', () => {
  const report = runTests(suite(good, { ...good, id: 'second' }))
  const shorter = structuredClone(report)
  shorter.cases.pop()
  assert.equal(testReportSchema.safeParse(shorter).success, false)
  const partial = structuredClone(report)
  partial.cases[0].trace.pop()
  assert.equal(testReportSchema.safeParse(partial).success, false)
  const limited = executeTests(suite(good), { maxReportNodes: 8 })
  if (limited.ok) assert.fail()
  assert.equal(limited.error.code, 'test.reportLimit')
})

test('B3: deleting a required observation inside an otherwise complete report is detected', () => {
  const source = worldTest('receipt', harbor, recording('ship'), expectAt(seconds(1), equals(stock, 5)))
  const report = runTests(suite(source))
  assert.equal(report.passed, true)
  assert.equal(testReportSchema.safeParse(report).success, true)
  for (const field of ['tick', 'cursor', 'before', 'values'] as const) {
    const partial = structuredClone(report)
    const applied = partial.cases[0].trace[1]
    if (field === 'values') delete applied.values['Dock.stock']
    else delete applied[field]
    assert.equal(testReportSchema.safeParse(partial).success, false, field)
  }
  const single = runTests(suite(worldTest('start', harbor, { through: 0 }, invariant(equals(stock, 4)))))
  const empty = structuredClone(single)
  empty.cases[0].trace[0].values = {}
  assert.equal(testReportSchema.safeParse(empty).success, false)
})
