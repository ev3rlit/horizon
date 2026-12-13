import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  groundCover,
  coverRange,
  coverStride,
  parseWorld,
  geometryKeys,
  surfaceAt,
  trailField,
  type Ground,
} from '../src/engine/index'
import { materialKey, sceneKey } from '../src/three/scene-key'
import { basaltGeometry } from '../src/three/rocks'
import { stems } from '../src/three/foliage'

function plane(grade = 0): Ground {
  const p = []
  for (const z of [-16000, 16000]) for (const x of [-16000, 16000]) p.push(x, 50 + x * grade, z)
  return { positions: Float32Array.from(p) }
}
function cleared() {
  const w = parseWorld(readFileSync('worlds/03-krossa.json', 'utf8'))
  w.terrain.elevation!.biome = 'grassland'
  w.groundCover = { height: 0.27, density: 17 }
  w.water = null
  return w
}

test('One row of a bounded ground-cover window turns over without resampling the rest', () => {
  const w = cleared()
  const f = groundCover(w, plane())!
  const fixed = f.values
  function visibleAt(x: number, z: number) {
    const lines = []
    for (let k = 0; k < f.count * coverStride; k += coverStride) {
      const row = f.values.subarray(k, k + coverStride)
      if (Math.hypot(row[0] - x, row[2] - z) < coverRange) lines.push([...row])
    }
    return lines
  }
  assert.equal(f.update(-0.001, 1.1), true)
  assert.equal(f.builds, 49)
  assert.equal(f.update(-0.2, 1.29), false)
  const stable = visibleAt(0, 1.1)
  assert.ok(stable.length > 2000)
  assert.equal(f.update(0.01, 1.1), true)
  assert.equal(f.builds, 7)
  assert.deepEqual(visibleAt(0, 1.1), stable)
  const data = f.values.slice(0, f.count * coverStride)
  f.update(4.2, -3.9)
  assert.equal(f.builds, 13)
  f.update(8165.5, 7079.1)
  f.update(8200.5, -8665.1)
  f.update(0.01, 1.1)
  assert.equal(f.values, fixed)
  assert.deepEqual(f.values.slice(0, f.count * coverStride), data)
  assert.throws(() => f.update(Infinity, 0))
  assert.throws(() => f.update(0, NaN))
  f.update(1e105, -1e105)
  assert.equal(f.count, 0)
  f.update(16001, 16001)
  assert.ok(f.count > 20)
  for (let k = 0; k < f.count * coverStride; k += coverStride)
    assert.ok(Math.max(f.values[k], f.values[k + 2]) <= 16000)
})

test('Streamed vegetation follows the committed triangles and stays clear of water, steep rock and trail', () => {
  const w = cleared(),
    mesh = plane(0.2)
  const trail = (w.terrain.elevation!.trail = {
    points: [
      [-12, -18],
      [2, 0],
      [-10, 12],
    ],
    width: 2,
    depth: 0.14,
  })
  const field = trailField(trail)
  const f = groundCover(w, mesh)!
  f.update(0, 0)
  for (let k = 0; k < f.count * coverStride; k += coverStride) {
    const x = f.values[k],
      z = f.values[k + 2]
    assert.ok(Math.abs(f.values[k + 1] - surfaceAt(mesh, x, z)) < 1e-5)
    assert.ok(f.values[k + 3] > 0)
    assert.ok(field.distance(x, z, 1.5) > 0.38 * trail.width - 1e-5)
  }
  assert.ok(f.count > 2000)
  const bare = groundCover(w, plane(1.5))!
  bare.update(0, 0)
  assert.equal(bare.count, 0)
  w.water = parseWorld(readFileSync('worlds/03-krossa.json', 'utf8')).water!
  w.water.level = 60
  const lake = groundCover(w, mesh)!
  lake.update(0, 0)
  assert.equal(lake.count, 0)
})

test('The shader only depends on presence. Cover settings are validated and do not rebuild the terrain.', () => {
  const w = cleared(),
    other = structuredClone(w)
  other.groundCover!.density = 36
  assert.equal(materialKey(other), materialKey(w))
  assert.deepEqual(geometryKeys(other), geometryKeys(w))
  assert.notEqual(sceneKey(other), sceneKey(w))
  assert.doesNotThrow(() => parseWorld(JSON.stringify(other)))
  for (const settings of [
    { height: 0, density: 15 },
    { height: 0.27, density: 37 },
    { height: 1.3, density: 0.2 },
  ]) {
    other.groundCover = settings
    assert.throws(() => parseWorld(JSON.stringify(other)))
  }
  delete other.groundCover
  assert.equal(groundCover(other, plane()), undefined)
  assert.notEqual(materialKey(w), materialKey(other))
  delete w.terrain.elevation!.biome
  assert.throws(() => parseWorld(JSON.stringify(w)))
})

test('The cheaper grass and fractured boulders retain finite normals and the advertised triangle bounds', () => {
  for (const [family, triangles] of [
    ['sedge', 54],
    ['fescue', 13],
  ] as const) {
    const g = stems(family)
    assert.equal(g.index!.count, triangles * 3)
    g.dispose()
  }
  for (const compact of [true, false])
    for (let i = 0; i < 6; i++) {
      const shape = basaltGeometry(i, compact, true)
      const counts = compact ? [20, 80, 80, 180, 180, 180] : [80, 180, 180, 500, 500, 500]
      assert.equal(shape.index!.count, 3 * counts[i])
      const normal = shape.getAttribute('normal')
      for (let k = 0; k < normal.count; k++) {
        const length = Math.hypot(normal.getX(k), normal.getY(k), normal.getZ(k))
        assert.ok(Math.abs(length - 1) < 1e-4)
      }
      shape.dispose()
    }
})
