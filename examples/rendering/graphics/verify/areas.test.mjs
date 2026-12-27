import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partition } from './areas.mjs'

test('busy windows can overlap, but a completion interval counts just once and ties stay separate', () => {
  const labels = ['geometry.draw', 'terrain.draw', 'temporal.accumulate', 'terrain.shadow0.draw']
  const passes = [[3, 20, 40], [0, 0, 10], [1, 3, 9], [2, 32, 40], [3, 22, 35], [0]]
  assert.deepEqual(
    partition(labels, { gpu: 30e-6, passes }),
    [10, 6, 8, 20, 30, 1, 9, 0, 15, 5].map((ns) => ns / 1e6),
  )
  assert.throws(() => partition(labels, { gpu: 31e-6, passes }))
  assert.throws(() => partition(['unknown'], { gpu: 1e-6, passes: [[0, 0, 1]] }), /Unexpected/)
})
