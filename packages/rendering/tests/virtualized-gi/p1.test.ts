import { mergeDemand } from '../../src/lighting/receiver-read'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankReceivers, type Claim } from '../../src/lighting/receivers-rank'

const votes = (
  key: string,
  order: number,
  first: number,
  count: number,
  cost = 1,
  view = 'left',
): Claim[] =>
  Array.from({ length: count }, (_, i) => ({ key, order, share: first + i, area: 1, cost, view }))
const ledger = [
  ...votes('A', 0, 0, 60),
  ...votes('B', 1, 0, 60),
  ...Array.from({ length: 14 }, (_, i) =>
    votes('F' + String(i).padStart(2, '0'), i + 2, 90 + i, 1),
  ).flat(),
  ...votes('C', 16, 60, 30),
]
test('P1: compare a frozen full inventory before truncating to 16 addresses', () => {
  assert.equal(rankReceivers(ledger, 'ordered').area, 74)
  assert.equal(rankReceivers(ledger, 'sum').area, 103)
  const chosen = rankReceivers(ledger, 'uncovered')
  assert.equal(chosen.area, 104)
  assert.deepEqual(chosen.picked.slice(0, 2), ['A', 'C'])
  assert.equal(chosen.picked.length, 16)
  assert.deepEqual(rankReceivers([...ledger].reverse(), 'uncovered'), chosen)
  assert.deepEqual(rankReceivers([...ledger, ...ledger], 'uncovered'), chosen)
})
test('P1: one physical job for two eyes, residual GPU cost and completed shares', () => {
  const both = rankReceivers([...ledger, ...votes('C', 16, 60, 30, 1, 'right')], 'uncovered')
  assert.equal(both.area, 134)
  assert.equal(both.picked.filter((x) => x === 'C').length, 1)
  assert.equal(rankReceivers([...ledger, ...votes('slow', 99, 200, 61, 10)], 'uncovered').picked[0], 'A')
  assert.deepEqual(rankReceivers(ledger, 'uncovered', 2, ['B']).picked, ['B', 'C'])
  for (const n of [0, -1, Infinity, NaN])
    assert.throws(() => rankReceivers(votes('bad', 0, 0, 1, n), 'uncovered'), /unpriced/)
  assert.throws(
    () => rankReceivers([...ledger, ...votes('A', 0, 61, 1, 2)], 'uncovered'),
    /inconsistent/,
  )
})
test('P1: parent and child claim the same fractional area just once', () => {
  const corner = (key: string, share: number, area: number): Claim => ({
    key,
    share,
    area,
    cost: 1,
    order: 0,
  })
  const rows = [
    corner('child', 5, 0.8),
    corner('parent', 5, 0.8),
    corner('parent', 6, 0.2),
    corner('second', 7, 0.3),
  ]
  assert.deepEqual(rankReceivers(rows, 'uncovered', 2), { picked: ['parent', 'second'], area: 1.3 })
})
test('P1: late geometric rejection gives the same ranking as an exhaustive oracle', () => {
  const rows = Array.from({ length: 64 }, (_, i) =>
    votes('cell' + i, i, (i * 7) % 170, 1 + ((i * 11) % 29), 1 + ((i * 3) % 4)),
  ).flat()
  const proved = (key: string, share: string) => (Number(key.slice(4)) + Number(share)) % 3 === 0
  const accepted = rows.filter((x) => proved(x.key, String(x.share)))
  for (const priority of ['ordered', 'sum', 'uncovered'] as const) {
    assert.deepEqual(rankReceivers(rows, priority, 16, [], proved), rankReceivers(accepted, priority))
  }
})

test('P1 a later batch can replace a full stationary inventory without evicting an unfinished job', () => {
  const old = Array.from({ length: 16 }, (_, i) => ({ key: String(i) }))
  const retain = old.map((c) => c.key)
  const next = [{ key: '15' }, { key: 'new' }, { key: 'second' }]
  const merged = mergeDemand(old, next, retain, ['15'], 16)
  assert.equal(merged.length, 16)
  assert.equal(merged[0].key, '15')
  assert.equal(merged[15].key, 'new')
  assert.deepEqual(mergeDemand(old, [], retain, [], 16), old)
  assert.deepEqual(mergeDemand(old, next, [], ['15'], 16), next)
})
