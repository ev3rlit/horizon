import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { depths, select, trace } from './masks'
import { modes, route } from './route'
import { distances } from './read'

test('rays and contact planes use forward distance with top-left screen origin', () => {
  const dy = Math.tan(route.fov / 2) * 2
  assert.equal(trace(0.5, 0.9, 0)!.id, 'bed')
  assert.ok(Math.abs(trace(0.5, 0.9, 0)!.distance - route.eye / (0.4 * dy)) < 1e-10)
  const u = 0.5 + 0.68 / (4.6 * dy * (16 / 9))
  assert.equal(trace(u, 0.62, 0)!.id, 'post0')
  assert.equal(trace(0.5, 0.58, 0)!.id, 'sphere0')
  assert.equal(trace(0.5, 0.25, 0), null)
})

test('every revealed pixel was occluded and remains visible for three frames', () => {
  const masks = select(180)
  assert.equal(masks.length, 240)
  const triples = masks.flatMap((m) =>
    m.reveals.filter((r) => r[2] === 0).map(([i, id]) => [m.seq, i, id] as const),
  )
  assert.ok(triples.length > 2500)
  for (const [seq, i, id] of triples) {
    assert.ok(seq >= 120 && seq <= 239 && id !== 'bed')
    for (let age = 1; age <= 2; age++)
      assert.ok(
        masks[seq + age - route.warm].reveals.some((r) => r[0] === i && r[1] === id && r[2] === age),
      )
  }
  assert.ok(masks[0].still.length > 100 && masks[179].still.length === 0)
  assert.deepEqual(masks[0].still, masks[59].still)
  assert.deepEqual(masks[180].still, masks[239].still)
  for (const mode of modes) {
    const points = depths(180, mode, 60)
    assert.ok(points.some((p) => p[1] === 'raised'))
    const layers = points.map((p) => p[2])
    const values = { layers, edges: [], reveals: [], still: [] }
    assert.ok(distances(values, points).maxContact < 1e-9)
    layers[points.findIndex((p) => p[1] === 'raised')] = 0
    const wrong = distances(values, points)
    assert.equal(wrong.mismatches, 1)
    assert.ok(wrong.maxContact > 0.001)
    layers.pop()
    assert.throws(() => distances(values, points), /mask mismatch/)
  }
})
