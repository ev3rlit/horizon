import assert from 'node:assert/strict'
import test from 'node:test'
import { compare } from './audit-v2.mjs'

const sample = (p50 = 100, p95 = 200) => ({ n: 160, p50, p95, p99: 300 })
const paired = () => Array.from({ length: 8 }, () => ({ A: sample(), B: sample(95, 220) }))

test('Execution median is paired per process, not a ratio of pooled samples', () => {
  const pairs = paired()
  pairs[0] = { A: sample(10), B: sample(20) }
  pairs[1] = { A: sample(10), B: sample(8) }
  for (let i = 2; i < 5; i++) pairs[i] = { A: sample(20), B: sample(19) }
  const { gain, wins, primary, slow, losses } = compare(pairs)
  assert.deepEqual(
    { gain, wins, primary, slow, losses },
    {
      gain: 5,
      wins: 7,
      primary: true,
      slow: [],
      losses: [1],
    },
  )
  pairs[1].B = sample(10)
  assert.equal(compare(pairs).primary, false)
})

test('Tail regression above 10% can occur only once, including on guard paths', () => {
  const pairs = paired()
  pairs[2].B = sample(95, 221)
  assert.equal(compare(pairs).primary, true)
  pairs[5].B = sample(95, 221)
  const { primary, guard, slow } = compare(pairs)
  assert.deepEqual({ primary, guard, slow }, { primary: false, guard: false, slow: [3, 6] })
  assert.throws(() => compare(pairs.slice(1)))
})

test('Median of the middle two gains accepts exactly 5% regression on a guard', () => {
  const pairs = paired()
  for (const [i, pair] of pairs.entries()) pair.B = sample(i < 4 ? 103 : 107)
  assert.equal(compare(pairs).guard, true)
  pairs[0].B = sample(104)
  assert.equal(compare(pairs).guard, false)
})
