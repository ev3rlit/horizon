import test from 'node:test'
import assert from 'node:assert/strict'
import { bvh } from '../packages/reference/src/bvh'
import { empty, walkway } from '../packages/reference/src/fixtures'
import { bruteForce, offset } from '../packages/reference/src/intersect'
import { at, unit, type Ray } from '../packages/reference/src/math'
import { sampleKey, uniform } from '../packages/reference/src/sampler'
import { defineScene } from '../packages/reference/src/scene'

const square = defineScene({
  ...empty().data,
  materials: [[1, 1, 1]],
  vertices: [
    [-1, 0, -1],
    [-1, 0, 1],
    [1, 0, 1],
    [1, 0, -1],
  ],
  triangles: [
    { indices: [0, 1, 2], material: 0 },
    { indices: [0, 3, 2], material: 0 },
  ],
})

test('Shared diagonal hits, opposite windings and open shadow interval', () => {
  for (const build of [bvh, bruteForce]) {
    const index = build(square.faces.slice().reverse())
    for (const x of [-1, -0.01, 0, 0.33, 1]) {
      const ray: Ray = { origin: [x, 1, x], direction: [0, -1, 0] }
      const hit = index.closest(ray)!
      assert.equal(hit.t, 1)
      assert.equal(hit.face.id, 0)
      assert.equal(index.occluded(ray, 1), false)
      assert.equal(index.occluded(ray, 1.001), true)
      assert.equal(index.occluded(ray, 1.1, 1), false)
      assert.equal(index.closest(ray, 1), null)
      const origin = offset(at(ray, hit.t), hit.face.normal)
      assert.equal(index.closest({ origin, direction: [0, 1, 0] }), null)
    }
    assert.equal(index.closest({ origin: [0, 0, 0], direction: [1, 0, 0] }), null)
    assert.equal(index.closest({ origin: [1, 0.000000001, 0], direction: [0, -1, 0] })!.face.id, 1)
    assert.equal(index.closest({ origin: [0.5, -1, 0], direction: [0, 1, 0] })!.face.normal[1], -1)
    assert.equal(index.occluded({ origin: [0, 3, 0], direction: [0, -1, 0] }, 2), false)
  }
})

test('BVH and exhaustive search agree for 100,000 reproducible rays and shadow intervals', () => {
  const { faces } = walkway()
  const simple = bruteForce(faces),
    fast = bvh(faces)
  let hits = 0,
    blocked = 0
  for (let i = 0; i < 100_000; i++) {
    const key = sampleKey(97, i, 0)
    const u = (dimension: number) => uniform(key, dimension)
    const ray: Ray = {
      origin: [u(0) * 6 - 3, u(1) * 5 - 0.5, u(2) * 13 - 7],
      direction: unit([i % 7 ? u(3) - 0.5 : 0, i % 11 ? u(4) - 0.5 : 0, u(5) - 0.5]),
    }
    const a = simple.closest(ray),
      b = fast.closest(ray)
    assert.equal(b?.face.id, a?.face.id, 'face at ray ' + i)
    if (a && b) {
      hits++
      assert.ok(Math.abs(a.t - b.t) <= 1e-8 * Math.max(1, Math.abs(a.t)), 'distance at ray ' + i)
    }
    const max = u(6) * 10,
      min = u(7) * 0.2
    const expected = simple.occluded(ray, max, min)
    if (expected) blocked++
    assert.equal(fast.occluded(ray, max, min), expected, 'shadow at ray ' + i)
  }
  assert.ok(hits > 20000 && hits < 90000 && blocked > 10000 && blocked < hits)
})
