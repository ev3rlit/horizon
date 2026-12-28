import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boxMesh } from '../src/scene/meshes'
import type { Vec3 } from '../src/scene/types'
import {
  bakeBrick,
  bakeTile,
  jointCoverage,
  tileCache,
  intersectBrick,
  intersectTile,
  directionTiles,
  octree,
  tileBasis,
  encodeTile,
  decodeTile,
  encodeBrick,
  decodeBrick,
  splatDisc,
  integrateGaussians,
  projectPoints,
} from '../src/far/space'
import { add, scaleVector, dot } from '../src/scene/math'

test('T2 overlapping layers share exactly the same samples', () => {
  for (let a = 0; a < 16; a++)
    for (let b = 0; b < 16; b++) {
      const result = jointCoverage([a, b], 4)
      assert.equal(result.transmission, [1, 2, 4, 8].filter((i) => !(a & i) && !(b & i)).length / 4)
      assert.equal(result.occluder, (a | b) === 15)
      assert.equal(result.first[0] & result.first[1], 0)
    }
  assert.equal(jointCoverage([12, 12], 4).transmission, 0.5)
  assert.equal(jointCoverage([12, 3], 4).transmission, 0)
  assert.equal(jointCoverage([0xffffffff], 32).through, 0)
})
test('T2 sparse Morton traversal matches the octree over occupied and empty rays including camera inside', () => {
  for (const side of [8, 16] as const) {
    const original = bakeBrick(boxMesh('shale', [1, 2, 1]), side)
    const data = encodeBrick(original),
      b = decodeBrick('shale', data)
    assert.equal(b.mask.byteLength, side ** 3 / 8)
    const tree = octree(b)
    assert.ok(tree.mask.length < side ** 3)
    for (let i = -10; i <= 10; i++)
      for (let j = -10; j <= 10; j++) {
        const ray = { origin: [i * 0.083, j * 0.111, 2] as const, direction: [0, 0, -1] as const }
        const hit = intersectBrick(b, ray)
        assert.equal(hit?.distance, tree.intersect(ray)?.distance)
        assert.equal(
          hit?.distance,
          Math.abs(i * 0.083) <= 0.5 && Math.abs(j * 0.111) <= 1 ? 1.5 : undefined,
        )
      }
    assert.equal(intersectBrick(b, { origin: [0, 0, 0], direction: [1, 0, 0] })?.distance, 0.5)
    assert.equal(
      intersectBrick(b, { origin: [0, 0, 2], direction: [0, 0, -1] }, -Infinity, () => false),
      null,
    )
    assert.throws(() => decodeBrick('shale', data.slice(0, -4)))
    data[data.length - 1] ^= 1
    assert.throws(() => decodeBrick('shale', data))
  }
})
test('T3 seams and poles select a normalized set of nearby views', () => {
  const dirs: Vec3[] = [
    [0, 0, -1],
    [0, 1, 0],
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
    [1e-7, -1e-7, -1],
  ]
  for (const d of dirs) {
    const choices = directionTiles(d)
    assert.ok(Math.abs(choices.reduce((s, c) => s + c.weight, 0) - 1) < 1e-10)
    for (const c of choices) assert.ok(dot(tileBasis(c.tile).toward, d) > 0)
  }
})
test('T3 signed tile depth is ordered by true intersection and survives paging, independent of time of day', () => {
  for (const mesh of [boxMesh('oak'), boxMesh('cliff', [1, 2, 1])]) {
    const brick = bakeBrick(mesh)
    const cache = tileCache()
    const tile = cache.get(brick, 0, 'bark', 1, 27, 32, 2)
    assert.equal(tile, cache.get(brick, 0, 'bark', 1, 27, 32, 2))
    assert.notEqual(tile, cache.get(brick, 0, 'bark', 2, 27, 32, 2))
    const data = encodeTile(tile)
    const baked = decodeTile(data)
    assert.deepEqual(baked.depth, tile.depth)
    data[data.length - 1] ^= 4
    assert.throws(() => decodeTile(data))
    const offset = tile.radius / 32
    const origin = add(
      add(add(tile.center, scaleVector(tile.toward, 2 * tile.radius)), scaleVector(tile.right, offset)),
      scaleVector(tile.up, offset),
    )
    const ray = { origin, direction: scaleVector(tile.toward, -1) }
    const actual = intersectBrick(brick, ray)!
    const front = intersectTile(baked, ray)!
    const rear = intersectTile(baked, ray, (index) => index >= 32 * 32)!
    assert.ok(Math.abs(actual.distance - front.distance) < 1e-5)
    assert.ok(front.distance < rear.distance)
    assert.equal(rear.layer, 1)
    const one = bakeTile(brick, 27, 32, 1)
    assert.equal(
      intersectTile(one, ray, (index) => index >= 32 * 32),
      null,
    )
  }
})
test('comparison footprints retain open sky and reject backfaces', () => {
  const ray = { origin: [0, 0, 1] as const, direction: [0, 0, -1] as const }
  assert.equal(splatDisc(ray, [0, 0, 0], [0, 0, -1], [1, 0, 0], [1, 2]), null)
  assert.equal(splatDisc(ray, [0, 0, 0], [0, 0, 1], [1, 0, 0], [1, 2])?.projectedArea, Math.PI * 2)
  assert.equal(
    projectPoints([{ id: 'a', center: [0, 0, 0], radius: 1 }], {
      camera: { position: ray.origin, rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
      size: [1920, 1080],
    })[0].px,
    960,
  )
  const a = {
    mean: [0, 0] as const,
    covariance: [1, 0, 1] as const,
    depth: 2,
    opacity: 0.5,
    color: [0, 0, 1] as const,
  }
  assert.deepEqual(integrateGaussians(0, 0, [a, { ...a, depth: 1, color: [1, 0, 0] }]), {
    rgb: [0.5, 0, 0.25],
    transmission: 0.25,
  })
  assert.equal(integrateGaussians(100, 100, [a]).transmission, 1)
})
