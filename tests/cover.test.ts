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
import * as T from 'three/webgpu'
import { grassWindow } from '../src/three/cover'
import { sward } from '../src/three/sward'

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
  for (const arid of [true, false]) {
    const g = sward(arid)
    assert.equal(g.index!.count, (arid ? 59 : 30) * 3)
    for (const key of ['position', 'uv', 'normal'])
      assert.ok(g.getAttribute(key).array.every(Number.isFinite))
    const pos = g.getAttribute('position'),
      uv = g.getAttribute('uv')
    for (let i = 0; i < pos.count; i++) if (uv.getY(i) === 0) assert.ok(pos.getY(i) < 0)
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

test('Root culling retains grazing blades and their wind margin after a turn, seek or rebase', () => {
  const w = cleared(),
    bed = plane(),
    all = groundCover(w, bed)!
  const material = new T.MeshBasicMaterial()
  const live = grassWindow(w, bed, material)
  const camera = new T.PerspectiveCamera(41, 2.4, 0.8, 60000)
  const geom = live.mesh.geometry
  const positions = geom.getAttribute('position')
  const roots = geom.getAttribute('plantRoot') as T.InterleavedBufferAttribute
  const select = (x: number, z: number, heading: number, base: number, pitch = 0) => {
    const origin = new T.Vector3(base, 0, 0)
    camera.position.set(x - base, 51.65, z)
    camera.lookAt(x - base + Math.sin(heading), 51.65 + pitch, z + Math.cos(heading))
    live.update(camera, origin)
    const version = roots.data.version
    live.update(camera, origin)
    assert.equal(roots.data.version, version)
    all.update(x, z)
    const visible = new Set<string>()
    for (let i = 0; i < geom.instanceCount; i++) visible.add(roots.getX(i) + '/' + roots.getZ(i))
    assert.equal(visible.size, geom.instanceCount)
    camera.updateMatrixWorld()
    const vec = new T.Vector3()
    for (let k = 0; k < all.count * coverStride; k += coverStride) {
      const a = all.values,
        u = a[k],
        y = a[k + 1],
        v = a[k + 2]
      if (Math.hypot(u - x, v - z, y - 51.65) > coverRange || visible.has(u + '/' + v)) continue
      for (let i = 0; i < positions.count; i += 2) {
        const dx = positions.getX(i),
          dy = positions.getY(i),
          dz = positions.getZ(i)
        const sway = (i % 3 === 0 ? -1 : 1) * a[k + 3] * 0.72
        vec
          .set(
            u - base + dx * a[k + 4] - dz * a[k + 5] + sway,
            y + dy * a[k + 3],
            v + dz * a[k + 4] + dx * a[k + 5] + sway * 0.36,
          )
          .project(camera)
        if (Math.abs(vec.x) <= 1 && Math.abs(vec.y) <= 1 && Math.abs(vec.z) <= 1)
          assert.fail('dropped a visible blade')
      }
    }
    return visible
  }
  const original = select(4096.1, -2, 0, 0)
  assert.ok(original.size > 100 && original.size < all.count * 0.28)
  assert.deepEqual(select(4096.1, -2, 0, 8192), original)
  assert.notDeepEqual(select(4096.1, -2, Math.PI, 8192), original)
  assert.equal(select(-7, 4, 0, 0, 7).size, 0)
  assert.equal(live.mesh.visible, false)
  assert.deepEqual(select(4096.1, -2, 0, 0), original)
  live.dispose()
  material.dispose()
})

test('A mirrored stage keeps roots seen by the reflected eye even from high above', () => {
  const w = cleared()
  w.water = parseWorld(readFileSync('worlds/03-krossa.json', 'utf8')).water!
  w.water.level = 20
  w.render.passes = { reflections: true }
  const material = new T.MeshBasicMaterial(),
    live = grassWindow(w, plane(), material)
  const camera = new T.PerspectiveCamera(21, 2.4, 0.8, 60000)
  camera.position.set(0, 80, 0)
  const origin = new T.Vector3()
  live.update(camera, origin)
  const rows = live.mesh.geometry.instanceCount
  assert.ok(rows > 3000)
  camera.rotation.y = Math.PI
  live.update(camera, origin)
  assert.equal(live.mesh.geometry.instanceCount, rows)
  live.dispose()
  material.dispose()
})

test('A predicted diagonal prepares the next row, column and corner without touching the live field', () => {
  const world = cleared()
  const flat = plane(0.12)
  const warm = groundCover(world, flat, true)!
  const plain = groundCover(world, flat)!
  const equal = (x: number, z: number) => {
    const before = warm.staged
    const move = warm.update(x, z)
    assert.equal(move, plain.update(x, z))
    assert.ok(warm.staged - before <= 1)
    assert.equal(warm.count, plain.count)
    assert.ok(
      Buffer.from(warm.values.buffer, 0, warm.count * coverStride * 4).equals(
        Buffer.from(plain.values.buffer, 0, plain.count * coverStride * 4),
      ),
    )
  }
  equal(-1.9, 2.1)
  for (let i = 1; i <= 18; i++) equal(-1.9 + 0.1 * i, 2.1 + 0.1 * i)
  assert.equal(warm.staged, 15)
  assert.equal(warm.hits, 0)
  equal(0.01, 4.01)
  assert.equal(warm.builds, 0)
  assert.equal(warm.hits, 13)
  assert.equal(plain.builds, 13)
  assert.equal(warm.stagingBytes, 17 * 17 * coverStride * 4 * 15)
  for (let i = 0; i < 40; i++) equal(0.01, 4.01)
  assert.equal(warm.staged, 15)
  // Abort a predicted eastward crossing, recross a boundary, teleport,
  // move outside the survey and return. No prediction may alter output.
  for (let i = 0; i < 39; i++) equal((i <= 19 ? i : 38 - i) * 0.187, 4.1 + i * 0.011)
  for (const [x, z] of [
    [-0.01, 3.97],
    [4.1, 4.2],
    [3.4, 0.1],
    [15999.8, 15999.9],
    [16007, -16010],
    [4.01, 4.02],
    [0, 0],
    [4, 4],
  ])
    equal(x, z)
  const sparse = groundCover({ ...world, groundCover: { density: 0.125, height: 0.27 } }, flat, true)!
  assert.equal(sparse.stagingBytes, 0)
  for (let i = 0; i < 100; i++) sparse.update(i * 0.1, 0.1)
  assert.equal(sparse.staged, 0)
})
