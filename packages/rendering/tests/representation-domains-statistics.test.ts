import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as statistics from '../src/representation/statistics'

const survey = { basis: 'plot', direction: [0, -1, 0] as const, measure: 'projected', band: '8m' }
function measure(id: string, weight: number, coverage: number, slope = 0) {
  return statistics.estimate({ ...survey, id }, [
    { weight, coverage, slope: [slope, 0], color: [0.1, 0.2, 0.3] },
  ])
}

test('R6 weighted projected area, empty support, slope covariance and linear colour survive a page round trip', () => {
  const west = measure('west', 1, 1)
  const east = measure('east', 3, 0)
  const crop = statistics.combine('crop', [west, east])
  assert.equal(statistics.read(crop).coverage, 0.25)
  assert.deepEqual(statistics.read(crop).color, [0.1, 0.2, 0.3])
  assert.equal(statistics.read(east).coverage, 0)
  assert.equal(statistics.read(east).color, null)
  assert.equal(statistics.read(measure('none', 0, 1)).coverage, null)
  const slopes = statistics.combine('full', [west, measure('east', 3, 1, 2)])
  const bytes = statistics.encode(slopes)
  const decoded = statistics.decode(bytes)
  assert.deepEqual(decoded, slopes)
  assert.deepEqual(statistics.read(decoded).slope?.mean, [1.5, 0])
  assert.deepEqual(statistics.read(decoded).slope?.covariance, [0.75, 0, 0])
  assert.ok(statistics.filter(decoded, 0.4).alphaX > statistics.filter(decoded, 0.4).alphaY)
  assert.deepEqual(
    statistics.encode(statistics.combine('full', [measure('east', 3, 1, 2), west])),
    bytes,
  )
  bytes[20] ^= 1
  assert.throws(() => statistics.decode(bytes))
})

test('R6 reject partial channels, incompatible observations and duplicate parts recursively', () => {
  const west = measure('west', 1, 1)
  const bare = statistics.estimate({ ...survey, id: 'bare' }, [{ weight: 1, coverage: 1 }])
  const crop = statistics.combine('crop', [west, bare])
  assert.deepEqual(statistics.read(crop), { mass: 2, covered: 2, coverage: 1, color: null, slope: null })
  assert.throws(() => statistics.filter(crop, 0.5))
  assert.throws(() => statistics.combine('duplicate', [crop, west]))
  assert.throws(() => statistics.read(crop, { ...survey, direction: [1, 0, 0] }))
  assert.throws(() => statistics.combine('mixed', [west, { ...bare, measure: 'area' }]))
  assert.throws(() => statistics.combine('mixed', [west, { ...bare, band: '4m' }]))
  assert.throws(() => statistics.estimate({ ...survey, id: 'road' }, [{ weight: -1, coverage: 0 }]))
})

test('R6 regenerate only edited leaf and ancestors; keep previous tree intact', () => {
  const tree = statistics.tree(
    ['w', 'e', 's', 'n'].map((id) => measure(id, 1, 1)),
    [
      { id: 'a', children: ['w', 'e'] },
      { id: 'b', children: ['s', 'n'] },
      { id: 'all', children: ['a', 'b'] },
    ],
  )
  const next = statistics.update(tree, [measure('w', 1, 0)])
  assert.deepEqual(next.rebuilt, ['w', 'a', 'all'])
  assert.equal(next.tiles.get('b'), tree.tiles.get('b'))
  assert.equal(statistics.read(next.tiles.get('all')!).coverage, 0.75)
  assert.equal(statistics.read(tree.tiles.get('all')!).coverage, 1)
  assert.throws(() => statistics.update(tree, [measure('b', 1, 0)]))
  assert.throws(() => statistics.tree([], [{ id: 'loop', children: ['loop'] }]))
})

test('R6, R10 common rays distinguish overlap, ordered optical intervals preserve front light', () => {
  const rays = { rays: 'bundle0', count: 4, mask: 3 }
  assert.equal(statistics.joint([rays, rays]).transmission, 0.5)
  assert.equal(statistics.joint([rays, { ...rays, mask: 12 }]).transmission, 0)
  assert.throws(() => statistics.joint([rays, { ...rays, rays: 'bundle1' }]))
  const front = { id: 'smoke', light: 1, transmission: 0.5 },
    back = { id: 'haze', light: 4, transmission: 0.25 }
  assert.deepEqual(statistics.over([front, back]), { light: 3, transmission: 0.125 })
  assert.deepEqual(statistics.over([back, front]), { light: 4.25, transmission: 0.125 })
  assert.throws(() => statistics.over([back, front, back]))
})
