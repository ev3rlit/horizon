import assert from 'node:assert/strict'
import test from 'node:test'
import { fleetData, fleetSummary } from './support/operation-benchmark.js'

test('the benchmark separates a representative fleet from the historical low-bit sample', () => {
  const current = fleetSummary(fleetData(20_000, 73))
  const legacy = fleetSummary(fleetData(20_000, 73, true))
  const sparse = fleetSummary(fleetData(20_000, 73), 90)
  assert.deepEqual([sparse.groups.length, sparse.passed, sparse.rejected], [16, 1735, 18265])
  assert.deepEqual(
    [current.lanes, current.groups.length, current.passed, current.rejected],
    [16, 16, 19813, 187],
  )
  assert.deepEqual(
    [legacy.lanes, legacy.groups.length, legacy.passed, legacy.rejected],
    [8, 8, 20000, 0],
  )
})

test('the reference counts input lanes independently of the surviving groups', () => {
  assert.deepEqual(fleetSummary(fleetData(0, 73)), { lanes: 0, passed: 0, rejected: 0, groups: [] })
  assert.deepEqual(
    fleetSummary([
      { id: 1, lane: 3, hp: 0 },
      { id: 2, lane: 2, hp: 5 },
      { id: 3, lane: 1, hp: 7 },
      { id: 4, lane: 2, hp: 9 },
    ]),
    {
      lanes: 3,
      passed: 3,
      rejected: 1,
      groups: [
        { lane: 2, ships: 2, hp: 14 },
        { lane: 1, ships: 1, hp: 7 },
      ],
    },
  )
})
