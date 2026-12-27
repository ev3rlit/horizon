import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Timer } from '../../../../packages/rendering/src/device/webgl2/timer.ts'
import { timingBook } from './timing.ts'
import { correctTail, covered, ticket } from './timing-05.mjs'

const key = { run: 'run', session: 'session', generation: 2 }
const request = { display: 'yardDisplay', displayGeneration: 1, seq: 1 }

test('05 joins mask queries by submission instead of a contiguous frame count', () => {
  const evidence = (path) =>
    JSON.parse(
      readFileSync(new URL('../../../../docs/features/rendering/v3/' + path + '.json', import.meta.url)),
    )
  const report = evidence('measurements/webgl-query')
  const { duplicates, diagnosticTail } = correctTail(report)
  assert.deepEqual(
    duplicates,
    Array.from({ length: 15 }, (_, i) => 188 + i * 2),
  )
  assert.deepEqual(
    diagnosticTail.map((q) => q.frame),
    Array.from({ length: 31 }, (_, i) => 218 + i * 3),
  )
  const fixed = evidence('timing-05').diagnostic
  assert.deepEqual(duplicates, fixed.duplicates)
  assert.deepEqual(diagnosticTail, fixed.diagnosticTail)
  report.diagnosticTail[0].ns++
  assert.throws(() => correctTail(report), /inconsistent duplicated query/)
})

test('05 checks copied totals against the union even if the timer key and wall are plausible', () => {
  const passes = [
    { label: 'a', begin: 0, end: 4, milliseconds: 4 },
    { label: 'b', begin: 2, end: 6, milliseconds: 4 },
  ]
  assert.equal(covered(passes), 6)
  const item = { ...key, ...request, submission: 19, view: 'eye0', order: 0, gpu: 6, passes }
  const frame = {
    seq: 1,
    submissions: [19],
    individual: [item],
    submitMs: 1,
    idleMs: 10,
    missing: null,
    passes: [
      ['a', 4],
      ['b', 4],
    ],
    timed: 19,
    gpu: 6,
    lastGpu: 6,
  }
  const verify = (copy) => ticket(copy, key, 'webgpu', 1, 19)
  verify(frame)
  for (const [field, value] of Object.entries({
    seq: 0,
    order: 1,
    generation: 1,
    session: 'x',
    view: 'shared',
    submission: 18,
  })) {
    const copy = structuredClone(frame)
    copy.individual[0][field] = value
    assert.throws(() => verify(copy), new RegExp('wrong ' + field))
  }
  assert.throws(() => verify({ ...frame, timed: 18 }), /wrong timer/)
  frame.gpu = frame.lastGpu = item.gpu = 8
  assert.throws(() => verify(frame), /duration vs intervals/)
})

test('05 WebGL query observer and timing book keep replaced, duplicate and over-limit replies separate', async () => {
  const book = timingBook(key, true)
  let ns = 1000
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    createQuery: () => ({}),
    beginQuery() {},
    endQuery() {},
    deleteQuery() {},
    getParameter: () => false,
    getQueryParameter: (_, field) => (field === 1 ? true : ns),
  }
  const timer = new Timer(gl, { TIME_ELAPSED_EXT: 2, GPU_DISJOINT_EXT: 3 }, (reply) =>
    book.observe(key, reply),
  )
  for (const id of [19, 20]) {
    const frame = { ...request, seq: id - 18 }
    book.submit(frame, id, 0, () => {
      timer.begin(id)
      timer.pass('terrain', () => {})
      timer.pass('water', () => {})
      timer.end()
    })
    book.bind(frame, [id], [{ view: 'eye0', submission: id }])
    // Same submission number from the previous device must not fill the slot.
    book.observe({ ...key, generation: 1 }, { frame: id, gpu: 1, passes: [] })
    ns = id === 19 ? 1000 : 100_000_000_000
    timer.result(true)
    await Promise.resolve()
    book.observe(key, { frame: id, gpu: 1, passes: [] })
  }
  book.finish('expired')
  const first = book.frame([19], 10)
  const second = book.frame([20], 10)
  assert.equal(first.gpu, 0.001)
  assert.equal(second.gpu, null)
  assert.equal(second.missing, 'range')
  assert.equal(second.timed, null)
  assert.equal(timer.result(true)?.frame, 19)
  assert.deepEqual(book.anomalies, { orphan: 2, duplicate: 2, late: 0 })
  timer.dispose()
})
