import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groups, priority } from './groups'

test('a road pass belongs to one writer but its time can overlap other writers', () => {
  const labels = [
    'geometry.draw',
    'road.hit',
    'terrain.draw',
    'temporal.prepare',
    'terrain.shadow0.draw',
    'volume.march',
  ]
  const passes = [[0, 0, 5000], [1, 3000, 6000], [2, 1000, 7000], [3, 6000, 8000], [4, 5000, 7000], [5]]
  assert.deepEqual(
    groups(labels, { gpu: 0.008, passes }).map((v) => Math.round(v * 1e6)),
    [6000, 6000, 2000, 2000, 8000, 6000, 0, 1000, 0, 1000],
  )
  assert.equal(priority('resolve.bilinear'), 3)
  assert.equal(priority('terrain.slopes5'), 2)
  assert.equal(priority('shadow.farPeaks1'), 4)
  assert.throws(() => priority('terrain.unknown'), /Unclassified/)
  assert.throws(() => groups(labels, { gpu: 0.022, passes }), /whole-frame/)
  assert.throws(() => groups(labels, { gpu: null, passes }), /Missing/)
})

test('same-domain ties count once and periods without any work stay outside the union', () => {
  const labels = ['geometry.draw', 'road.hit', 'volume.march']
  const passes = [
    [0, 2000, 3000],
    [1, 1000, 3000],
    [2, 6000, 9000],
  ]
  const results = (rows: number[][]) =>
    groups(labels, { gpu: 0.005, passes: rows }).map((v) => Math.round(v * 1e6))
  assert.deepEqual(results(passes), [2000, 0, 0, 3000, 5000, 2000, 0, 0, 3000, 0])
  assert.deepEqual(results(passes), results([...passes].reverse()))
})
