import test from 'node:test'
import assert from 'node:assert/strict'
import { retrieve } from './rank.mjs'
import { compare, summarizeNegative } from './negative.mjs'
test('a correct first opponent can still lose against another reference in the same family', () => {
  const rgb = [0, 0, 0]
  const refs = new Map([
    ['actual', [...rgb, 0.4]],
    ['first', [...rgb, 0.94]],
  ])
  const observed = [...rgb, 0.46]
  assert.equal(retrieve('actual', observed, refs).status, 'own')
  refs.set('other', [...rgb, 0.45])
  const result = retrieve('actual', observed, refs)
  assert.deepEqual(
    [result.status, result.closer, result.closest, result.margin],
    ['other', 1, 'other', -0.05],
  )
  assert.equal(retrieve('actual', undefined, refs).status, 'missing')
  assert.throws(() => retrieve('other', [0, 0, 0.5, NaN], refs))
  assert.throws(() => retrieve('unknown', observed, refs))
})
test('a singleton needs an external reference and a gap inside rounding uncertainty stays ambiguous', () => {
  const refs = new Map([['a', [0.1, 0.2, 0.3, 0.4]]])
  const sample = [0.1, 0.2, 0.3, 0.4]
  assert.equal(retrieve('a', sample, refs).status, 'external')
  refs.set('c', [0.1, 0.2, 0.3, 0.400001])
  refs.set('b', [0.1, 0.2, 0.3, 0.400001])
  const { closest, status, tied } = retrieve('a', sample, refs)
  assert.deepEqual([closest, status, tied], ['b', 'ambiguous', 2])
})
function pair() {
  const grade = { status: 'pass', emss: 92, sphere: 92, scores: Array(7).fill(92), reasons: [] }
  const left = {
    id: 'tile',
    family: 'F02',
    raw: 'source',
    primary: { result: 'inside', max: 0.7 },
    measurement: grade,
  }
  const right = {
    id: 'tile',
    key: 'decl',
    base: 'source',
    removed: 'motif.grain@2',
    raw: 'a'.repeat(64),
    ports: { profile: 1 },
    changes: Array(4).fill({ unequal: 5, mean: 0.1, max: 0.2 }),
    primary: { result: 'outside', max: 2 },
    measurement: {
      ...grade,
      emss: 85,
      status: 'fail',
      scores: Array(7).fill(85),
      reasons: ['emss.below90'],
    },
  }
  return [left, right]
}
test('the motif control retains adverse effects, uncertainty, and losses of a previously passing feature', () => {
  const [a, b] = pair()
  const missing = {
    ...b,
    primary: { result: 'incomplete' },
    measurement: {
      emss: null,
      sphere: null,
      scores: Array(7).fill(null),
      status: 'incomplete',
      reasons: ['height.missing'],
    },
  }
  const rows = [
    compare(a, b, 'decl'),
    compare({ ...a, measurement: b.measurement }, { ...b, measurement: a.measurement }, 'decl'),
    compare(a, missing, 'decl'),
  ]
  const summary = summarizeNegative(rows)
  assert.deepEqual([summary.n, summary.contribution.n, summary.aids, summary.hurts], [3, 2, 1, 1])
  assert.deepEqual([summary.passesOnlyWithLayout, summary.passesOnlyWithoutLayout], [1, 1])
  assert.deepEqual([summary.primaryLost, summary.primaryInconclusive], [2, 1])
  assert.equal(rows[2].contribution, null)
  assert.equal(rows[0].signal, 1.3)
})
test('a stale, untouched or invalid counterfactual cannot establish a successful control', () => {
  const [a, b] = pair()
  for (const change of [
    { base: 'unrelated' },
    { key: 'other' },
    { removed: 'motif.' },
    { ports: {} },
    { changes: [] },
    { changes: Array(4).fill({ unequal: 0, mean: 0, max: 0.1 }) },
    { measurement: { ...b.measurement, status: 'pass', reasons: [] } },
    { measurement: { ...b.measurement, scores: Array(7).fill(null) } },
    { measurement: { ...b.measurement, emss: NaN } },
  ])
    assert.throws(() => compare(a, { ...b, ...change }, 'decl'))
})
