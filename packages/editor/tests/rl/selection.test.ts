import test from 'node:test'
import assert from 'node:assert/strict'
import { ordered, resolveSelection, rewardSeries } from '../../src/rl/workspace/selection'
import type { TimelineRow } from '../../src/rl/client'

function transition(
  key: string,
  slot: string,
  decision: number,
  generation = 1,
  sessionRef = 's',
  episode = 1,
  reward = 1,
): TimelineRow {
  return {
    key,
    slot,
    decision,
    generation,
    sessionRef,
    episode,
    request: decision,
    line: 1,
    startByte: 0,
    endByte: 1,
    event: { seed: 71, point: { reward } },
  }
}
const rows = ordered([
  transition('B2', 'B', 2),
  transition('B1', 'B', 1),
  transition('A1', 'A', 1),
  transition('A2', 'A', 2),
  transition('tail', 'A', 0, 5),
])
test('P1-C · a tool following slot A moves across generations but not into a second session', () => {
  assert.deepEqual(
    rows.map((r) => r.key),
    ['A1', 'B1', 'A2', 'B2'],
  )
  const next = [...rows, transition('A3', 'A', 1, 2), transition('other', 'A', 1, 2, 'another')]
  assert.equal(resolveSelection(next, 'A1', true)?.key, 'A3')
  assert.equal(resolveSelection(next, 'B1', true)?.key, 'B2')
  assert.equal(resolveSelection(next, 'A1', false)?.key, 'A1')
  assert.equal(resolveSelection([next.at(-1)!], 'A1', true), undefined)
  assert.equal(resolveSelection([next.at(-1)!], 'A1', false), undefined)
})
test('P1-C · browsing does not jump on incoming data; following selects the latest in that slot', () => {
  assert.equal(resolveSelection(rows, undefined, false)?.key, 'A1')
  assert.equal(resolveSelection(rows, undefined, true)?.key, 'A2')
  assert.equal(resolveSelection(rows, 'B1', false)?.key, 'B1')
  assert.equal(resolveSelection([], undefined, true), undefined)
})
test('cumulative reward has one common scale and a separate line for each session, slot, generation and episode', () => {
  const { series, extent } = rewardSeries([
    ...rows,
    transition('A3', 'A', 1, 2, 's', 1, -4),
    transition('A4', 'A', 2, 2, 's', 1, 2),
    transition('A5', 'A', 1, 2, 's', 2, 3),
    transition('other', 'A', 1, 2, 't', 2, -1),
  ])
  assert.deepEqual(
    series.map((group) => group.sum),
    [2, 2, -2, 3, -1],
  )
  assert.deepEqual(
    series[2].points.map((p) => p.total),
    [-4, -2],
  )
  assert.equal(extent, 4)
})
