import assert from 'node:assert/strict'
import { test } from 'node:test'
import { counts, timingBook, type TimingBook } from './timing'

const source = { run: 'a', session: 'X', generation: 1 }
const request = { display: 'yard', displayGeneration: 1, seq: 0 }
const sample = (frame: number, gpu = 1) => ({ frame, gpu, passes: [] })
test('Queue origins recover overlapping submissions in arrival-independent order and reject clock changes', () => {
  function measure(offset: bigint, wall = 10) {
    const b = timingBook(source, true)
    add(b, [40, 41])
    for (const frame of [41, 40]) {
      b.observe(source, {
        frame,
        gpu: 4,
        originNs: String(18_000_000_000_000_000_000n + (frame === 40 ? 0n : offset)),
        passes: [{ label: 'draw', begin: 0, end: 4, milliseconds: 4 }],
      })
    }
    return b.frame([40, 41], wall)
  }
  assert.equal(measure(2_000_000n).gpu, 6)
  assert.equal(measure(1n).gpu, 4.000001)
  assert.equal(measure(5_000_000n).gpu, 8)
  assert.equal(measure(-1n).missing, 'multiple')
  assert.equal(measure(13_000_000n).missing, 'multiple')
  assert.equal(measure(2_000_000n, 5).gpu, null)
})
test('Each original submission uses its own wall from encoder begin to completion', () => {
  const b = timingBook(source, true)
  add(b, [1, 2])
  b.observe(source, sample(1, 8))
  b.observe(source, sample(2, 8))
  const result = b.frame([1, 2], (id) => (id === 1 ? 10 : 7))
  assert.deepEqual(
    result.individual.map((r) => r.gpu),
    [8, null],
  )
  assert.equal(result.individual[1].missing, 'range')
  assert.equal(result.missing, 'multiple')
})
function add(book: TimingBook, ids: number[], seq = 0) {
  const frame = { ...request, seq }
  ids.forEach((id, order) => book.submit(frame, id, order, () => {}))
  book.bind(
    frame,
    ids,
    ids.map((submission, i) => ({ submission, view: ids.length === 3 ? [null, 'A', 'B'][i] : 'A' })),
  )
}

test('One reply per accepted submission, including out of order and duplicate arrivals', () => {
  const book = timingBook(source, true)
  add(book, [31])
  add(book, [32], 1)
  book.observe(source, sample(32, 10.351))
  book.observe(source, sample(31, 10.35))
  book.observe(source, sample(32, 10))
  book.finish('expired')
  assert.equal(book.frame([31], 10).gpu, 10.35)
  assert.equal(book.frame([32], 10).missing, 'range')
  assert.equal(book.anomalies.duplicate, 1)
  assert.throws(
    () =>
      timingBook(source, true).submit(request, 99, 0, () => {
        throw Error('rejected')
      }),
    /rejected/,
  )
})

test('A whole WebGL interval records which wall rejected it without contributing a GPU duration', () => {
  const book = timingBook(source, true)
  for (const i of [1, 2, 3]) add(book, [i], i)
  const raw = { nanoseconds: 11_000_000, collectionMs: 12 }
  book.observe(source, { ...sample(2, 11), elapsed: raw })
  book.observe(source, {
    ...sample(1),
    gpu: null,
    missing: 'range',
    elapsed: { ...raw, collectionMs: 10 },
  })
  book.observe(source, { ...sample(3, 11), elapsed: raw })
  const rows = [book.frame([1], 15), book.frame([2], 10), book.frame([3], 11)]
  assert.deepEqual(
    rows.map((r) => r.individual[0].elapsed?.rejectedAt),
    ['query', 'completion', null],
  )
  assert.deepEqual(
    rows.map((r) => r.individual[0].elapsed?.nanoseconds),
    Array(3).fill(raw.nanoseconds),
  )
  assert.deepEqual(
    rows.map((r) => r.gpu),
    [null, null, 11],
  )
  assert.deepEqual(
    rows.map((r) => r.missing),
    ['range', 'range', null],
  )
})

test('A late result cannot cross a browser, run or device generation with reused numbers', () => {
  const old = timingBook(source, true)
  add(old, [1])
  old.finish('replaced')
  old.observe(source, sample(1))
  assert.equal(old.anomalies.late, 1)
  assert.equal(old.frame([1], 10).missing, 'replaced')
  for (const key of [
    { ...source, session: 'Y' },
    { ...source, run: 'b' },
    { ...source, generation: 2 },
  ]) {
    const fresh = timingBook(key, true)
    add(fresh, [1])
    fresh.observe(source, sample(1, 2))
    fresh.observe(key, sample(1, 3))
    assert.equal(fresh.frame([1], 10).gpu, 3)
    assert.equal(fresh.anomalies.orphan, 1)
  }
})

test('A partial multi-submit is diagnostic only and the denominator remains 120 after expiry', async () => {
  const book = timingBook(source, true)
  const unsupported = timingBook(source, false)
  add(unsupported, [1])
  add(book, [1, 2, 3])
  book.observe(source, sample(3))
  for (let i = 4; i <= 121; i++) {
    add(book, [i], i - 3)
    if (i < 118) book.observe(source, sample(i))
  }
  await book.drain(() => {}, 0)
  book.observe(source, sample(121))
  const multi = book.frame([1, 2, 3], 10)
  assert.equal(multi.lastGpu, 1)
  assert.equal(multi.gpu, null)
  assert.deepEqual(
    multi.individual.map((s) => [s.view, s.gpu]),
    [
      ['shared', null],
      ['A', null],
      ['B', 1],
    ],
  )
  const rows = [
    multi,
    unsupported.frame([1], 10),
    ...Array.from({ length: 118 }, (_, i) => book.frame([i + 4], 10)),
  ]
  assert.deepEqual(counts(rows), {
    total: 120,
    valid: 114,
    missing: { multiple: 1, unsupported: 1, expired: 4 },
  })
  assert.equal(book.anomalies.late, 1)
})

test('Only the accepted display order matches; a wrong ID or display generation is rejected', () => {
  for (const [generation, number] of [
    [1, 2],
    [2, 1],
  ]) {
    const book = timingBook(source, true)
    book.submit(request, 1, 0, () => {})
    book.bind({ ...request, displayGeneration: generation }, [1], [{ view: 'A', submission: number }])
    book.observe(source, sample(1))
    assert.equal(book.frame([1], 10).missing, 'identity')
  }
})

test('Drain polls without submitting, and seals a lost device without reassigning a late sample', async () => {
  const book = timingBook(source, true)
  add(book, [1])
  let polls = 0
  await book.drain(() => {
    polls++
    queueMicrotask(() => book.observe(source, sample(1)))
  }, performance.now() + 1000)
  assert.equal(book.frame([1], 10).gpu, 1)
  assert.equal(polls, 1)
  const lost = timingBook(source, true)
  add(lost, [1])
  lost.finish('lost')
  lost.observe(source, sample(1))
  assert.equal(lost.frame([1], 10).missing, 'lost')
})
