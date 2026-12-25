import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import {
  parseWorld,
  decodeElevation,
  terrainMesh,
  scatter,
  cameraAt,
  surveyCamera,
  surfaceAt,
  geometryKeys,
  evaluate,
  type Vec3,
} from '../../../packages/engine/src/index'
import { materialKey, sceneKey } from '../../../src/three/scene-key'
import { readCrags } from '../../../src/three/crags'
import {
  floweringRoots,
  flowerThreshold,
  grassBuffers,
  grassHabitat,
  fillGrassTile,
  grassReach,
  grassBands,
} from '../../../packages/engine/src/sward'
import {
  bedSampler,
  fillTurfTile,
  turfBuffers,
  turfGrid,
  turfIndices,
  turfCount,
} from '../../../packages/engine/src/turf'
import { bladeViews, crownField } from '../../../src/three/grass-atlas'
import { walkingSurface } from '../../../packages/engine/src/walking'
import * as T from 'three/webgpu'
import { vegetationView } from '../../../src/three/vegetation-view'
import { tileWindow } from '../../../src/three/tile-window'
import { alpineHerbs, alpineStand } from '../../../src/three/alpine-herbs'
const world = (file = '07-jungfrau') =>
  parseWorld(readFileSync('examples/studio/worlds/' + file + '.json', 'utf8'))

for (const [name, sha] of [
  ['07-jungfrau', '59a6086e19efdc770601f773ec97d15015b2104cf1b4c42ee1460bf789562271'],
  ['08-romsdalen', '1a016cc99653b831b1006066681a85606d6d9f4f4cb4f395c93e7e396fba414b'],
  ['09-matterhorn', '496e8dd4cee10f3eae73e7cca76120af32775e37ce1e61e6a1705b7dd59f683f'],
])
  test('Original survey and full 24 Hz walking rail · ' + name, async () => {
    const w = world(name),
      id = w.terrain.elevation!.id
    const raw = readFileSync('examples/studio/worlds/relief/' + id + '.r16.gz')
    assert.equal(createHash('sha256').update(gunzipSync(raw)).digest('hex'), sha)
    const grid = await decodeElevation(id, raw)
    const terrain = terrainMesh(w, w.render.terrainCells, grid),
      rocks = scatter(w, terrain)
    const report = surveyCamera(w, terrain)
    assert.equal(report.frames, 721)
    assert.equal(report.outside, null)
    assert.equal(report.submerged, null)
    assert.equal(report.noDirection, null)
    assert.ok(report.minimum!.meters >= 1.5)
    // Every point in every normalised scan lies in a unit cube. Under any
    // tilt and yaw, its largest possible radius is half the scaled diagonal.
    const bounds = rocks.map((r) => ({ c: r.center, r: 0.5 * Math.hypot(...r.scale) }))
    function check([x, y, z]: Vec3, clearance: number, point: string) {
      assert.ok(y - Math.max(w.water?.level ?? -Infinity, surfaceAt(terrain, x, z)) >= clearance, point)
      const margin = clearance >= 1.5 ? 1 : 0.75
      for (const { c, r } of bounds) {
        const dx = x - c[0],
          max = r + margin
        if (Math.abs(dx) >= max) continue
        assert.ok(
          dx * dx + (y - c[1]) ** 2 + (z - c[2]) ** 2 >= max * max,
          point + ' intersects a boulder',
        )
      }
    }
    for (let i = 0; i < report.frames; i++) check(cameraAt(w.camera, i / 24).eye, 1.5, 'frame ' + i)
    // Two hand-held close-ups inspect the cushion below walking height.
    // Test them against the same rock clearance as all other bookmarks.
    for (const mark of w.bookmarks!)
      check(mark.eye, mark.id === 'underleaf' ? 0.28 : mark.id === 'cushion' ? 0.58 : 1, mark.id)
    const field = new Float32Array(terrain.positions.length / 3).fill(0.7)
    const sample = bedSampler({
      terrain,
      potential: field,
      seed: w.seed,
      level: w.water?.level ?? -Infinity,
    })
    const [cx, , cz] = w.camera[0].eye
    for (let i = 0; i < 250; i++) {
      const x = cx + 0.053 * i,
        z = cz + Math.sin(i * 0.12)
      assert.ok(Math.abs(sample(x, z).height - surfaceAt(terrain, x, z)) < 1e-5)
    }
  })
test('Turf edits update live uniforms. Layer changes rebuild only the material graph', () => {
  const w = world(),
    copy = structuredClone(w)
  const a = copy.terrain.elevation!.alpine!
  a.grassHeight = 0.13
  a.turfDepth = 0.22
  copy.terrain.cover = 0
  assert.deepEqual(geometryKeys(copy), geometryKeys(w))
  assert.equal(sceneKey(copy), sceneKey(w))
  assert.equal(materialKey(copy), materialKey(w))
  assert.equal(evaluate(copy, 0).turfDepth, 0.22)
  for (const k of [
    'turfRelief',
    'turfFibres',
    'turfTrace',
    'turfShoots',
    'grassCanopy',
    'grassSubstrate',
    'grassBlades',
    'grassClumps',
    'grassStands',
    'grassColonies',
    'grassFolds',
    'grassTransmission',
    'grassDry',
    'grassLitter',
    'grassCurves',
    'grassFringe',
    'turfCompute',
    'turfTiling',
    'turfShadows',
    'grassCache',
    'grassCulling',
    'grassReflection',
    'mirrorSkyFit',
  ] as const) {
    copy.render.passes = { ...w.render.passes, [k]: false }
    assert.deepEqual(geometryKeys(copy), geometryKeys(w))
    assert.notEqual(materialKey(copy), materialKey(w))
    assert.notEqual(sceneKey(copy), sceneKey(w))
  }
  copy.render.passes = w.render.passes
  for (const bad of [-0.001, 0.281]) {
    a.turfDepth = bad
    assert.throws(() => parseWorld(JSON.stringify(copy)))
  }
  delete a.turfDepth
  assert.notEqual(materialKey(copy), materialKey(w))
  assert.deepEqual(geometryKeys(copy), geometryKeys(w))
})
const fixture = {
  terrain: {
    positions: new Float32Array([-512, 0, -512, 512, 16, -512, -512, 55, 512, 512, -99, 512]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  },
  potential: new Float32Array([0.2, 0.7, 0.88, 0.4]),
  seed: 415,
  level: -1000,
}
test('Adjacent raised tiles share border, height and suitability including the diagonal', () => {
  const a = turfBuffers(),
    b = turfBuffers(),
    n = turfGrid.steps
  const index = turfIndices()
  assert.equal(index.length, 6 * n * n)
  assert.ok(index.every((i) => i < turfCount))
  const sampler = bedSampler(fixture)
  for (const i of [-2, -1, 0, 1]) {
    fillTurfTile(fixture, i, 0, a)
    fillTurfTile(fixture, i + 1, 0, b)
    for (let z = 0; z <= n; z++) {
      const k = z * (n + 1)
      assert.equal(a.habitat[k + n], b.habitat[k])
      assert.deepEqual(
        a.positions.slice(3 * (k + n), 3 * (k + n + 1)),
        b.positions.slice(3 * k, 3 * k + 3),
      )
      for (let x = 0; x <= n; x++) {
        const v = (k + x) * 3,
          u = a.positions[v],
          t = a.positions[v + 2]
        const y = surfaceAt(fixture.terrain, u, t)
        assert.ok(Math.abs(sampler(u, t).height - y) < 1e-8)
        assert.equal(a.positions[v + 1], Math.fround(y))
      }
    }
  }
  assert.ok(!fillTurfTile({ ...fixture, level: 9000 }, 0, 0, a).populated)
  assert.ok(!fillTurfTile({ ...fixture, potential: new Float32Array(4) }, 0, 0, a).populated)
})
test('Barren cliffs, camera-stable roots, finite ranges and deterministic tile eviction', () => {
  const n = Float32Array.from(fixture.terrain.positions, (_, i) => (i % 3 === 1 ? 0.1 : 0))
  assert.deepEqual(grassHabitat(fixture.terrain, n, 1), new Float32Array(4))
  for (const zoom of [10, 44, 110])
    for (const h of [0.06, 0.19, 0.52])
      for (const r of [288, 1080, 4096]) {
        const spans = grassReach(zoom, r, h)
        assert.ok(
          spans[0] < spans[1] && spans[1] < spans[2] && spans.every((s, i) => s <= grassBands[i].radius),
        )
      }
  grassBands.forEach(({ columns }, i) => {
    const a = grassBuffers(i),
      b = grassBuffers(i)
    const { count } = fillGrassTile(fixture, i, -2, 1, a)
    assert.equal(count, columns ** 2)
    fillGrassTile(fixture, i, 2, -1, b)
    fillGrassTile(fixture, i, -2, 1, b)
    assert.deepEqual(a, b)
    const sample = bedSampler(fixture)
    for (let j = 0; j < count * 4; j += 4) {
      const x = a.roots[j],
        z = a.roots[j + 2]
      const value = sample(x, z)
      assert.equal(a.roots[j + 1], Math.fround(value.height))
      assert.equal(a.roots[j + 3], Math.fround(value.habitat))
    }
    assert.equal(fillGrassTile({ ...fixture, level: 1000 }, i, 0, 0, b).count, 0)
  })
})
test('Filtered geometry retains coverage and the scanned crag archive uses valid indexed tiers', () => {
  const { top, cluster } = bladeViews(128)
  for (const a of [top, cluster]) {
    let occupied = 0
    for (let k = 0; k < a.length; k += 4) {
      if (a[k + 3]) occupied++
      else assert.equal(a[k] + a[k + 1] + a[k + 2], 0)
    }
    assert.ok(occupied > 128 ** 2 * 0.1 && occupied < 128 ** 2 * 0.95)
  }
  assert.ok(crownField(64).some((x) => x > 0))
  const bytes = readFileSync('examples/studio/assets/alpine/crags.bin')
  const { shapes } = readCrags(Uint8Array.from(bytes).buffer)
  assert.equal(shapes.length, 60)
  for (const shape of [
    ...shapes,
    alpineHerbs(),
    alpineHerbs(true),
    alpineStand(false),
    alpineStand(true),
  ]) {
    assert.ok(shape.index!.count % 3 === 0)
    assert.ok(shape.getAttribute('position').array.every(Number.isFinite))
    assert.ok(shape.index!.array.every((i) => i < shape.getAttribute('position').count))
    shape.dispose()
  }
})

test('Scanned crags retain distinct atlas UVs but share unit normals across seams', () => {
  const bytes = readFileSync('examples/studio/assets/alpine/crags.bin')
  const { shapes } = readCrags(Uint8Array.from(bytes).buffer)
  for (const g of shapes) {
    const positions = g.getAttribute('position')
    const uv = g.getAttribute('uv')
    const normals = g.getAttribute('normal')
    const first = new Map<string, number>()
    let seams = 0
    for (let i = 0; i < positions.count; i++) {
      const n = new T.Vector3().fromBufferAttribute(normals, i)
      assert.ok(Math.abs(n.length() - 1) < 1e-5)
      const key = new T.Vector3().fromBufferAttribute(positions, i).toArray().join(',')
      const j = first.get(key)
      if (j === undefined) first.set(key, i)
      else if (uv.getX(i) !== uv.getX(j) || uv.getY(i) !== uv.getY(j)) {
        assert.ok(n.equals(new T.Vector3().fromBufferAttribute(normals, j)))
        seams++
      }
    }
    assert.ok(seams > 0)
    g.dispose()
  }
})

test('Bloom partition preserves each anchor, slope and trait and skips dormant flowers', () => {
  const data = grassBuffers(0)
  const { count } = fillGrassTile(fixture, 0, -2, 4, data)
  const plants = () => {
    const rows = []
    for (let i = 0; i < count; i++)
      rows.push([
        ...data.roots.slice(4 * i, 4 * i + 4),
        ...data.traits.slice(4 * i, 4 * i + 4),
        ...data.slopes.slice(2 * i, 2 * i + 2),
      ])
    return rows.sort((a, b) => a[0] - b[0])
  }
  const saved = plants()
  const picked = floweringRoots(data, count)
  assert.ok(picked > 0 && picked < count)
  for (let i = 0; i < count; i++) assert.equal(data.traits[i * 4 + 3] > flowerThreshold, i < picked)
  assert.deepEqual(plants(), saved)
  assert.equal(floweringRoots(data, count), picked)
  assert.equal(floweringRoots(data, 0), 0)
})
test('Walking view clears all tilted crag corners, ignores pebbles and keeps survey floor immutable', () => {
  const floor = () => 4
  for (const tilt of [-0.405, 0, 0.405])
    for (const yaw of [0, 0.24, 1.5, 4, 6.28]) {
      const center: Vec3 = [7.98, 4, -8.12],
        scale: Vec3 = [8, 4, 3]
      const top = walkingSurface(floor, [{ id: 'outcrop', center, scale, yaw, tilt }])
      const rz = tilt * 0.47
      for (const a of [-1, 1])
        for (const b of [-1, 1])
          for (const c of [-1, 1]) {
            const x = a * 4 * Math.cos(rz) - b * 2 * Math.sin(rz)
            const y = a * 4 * Math.sin(rz) + b * 2 * Math.cos(rz)
            const z = y * Math.sin(tilt) + c * 1.5 * Math.cos(tilt)
            const Y = y * Math.cos(tilt) - c * 1.5 * Math.sin(tilt)
            const W = x * Math.cos(yaw) + z * Math.sin(yaw),
              N = -x * Math.sin(yaw) + z * Math.cos(yaw)
            assert.ok(top(center[0] + W, center[2] + N) + 1 > center[1] + Y + 0.64)
          }
      for (let x = -3; x <= 20; x += 0.03)
        assert.ok(Math.abs(top(x, center[2]) - top(x + 0.03, center[2])) < 0.07)
      assert.equal(top(100, 0), 4)
    }
  assert.equal(walkingSurface(floor, []), floor)
  const beach = walkingSurface(floor, [
    { id: 'stone', center: [1, 4, 0], scale: [0.25, 0.13, 0.21], yaw: 0.4, tilt: 0.2 },
  ])
  assert.equal(beach(1, 0), 4)
})

test('The tile pool handles negative coordinates, height cuts, revisits and world boundaries', () => {
  let created = 0,
    bound = 0
  const cache = tileWindow(
    4,
    27,
    () => ({ id: created++, x: 0, z: 0 }),
    (tile, x, z) => {
      tile.x = x
      tile.z = z
      bound++
    },
  )
  const sample = (x: number, z: number, r = 27) =>
    [...cache.gather(x, z, r)].map((t) => t.x + ',' + t.z).sort()
  const exact = () => cache.gather(-0.001, -0.001).map((t) => [t.x, t.z])
  const first = exact()
  const scene = sample(-0.001, -0.001)
  assert.equal(new Set(scene).size, scene.length)
  assert.ok(scene.includes('-8,-1'))
  assert.ok(!scene.includes('7,0'))
  assert.deepEqual(scene, sample(-3.99, -3.99))
  assert.equal(bound, scene.length)
  sample(6, 9)
  assert.deepEqual(exact(), first)
  sample(-7, -9)
  assert.deepEqual(exact(), first)
  assert.ok(sample(-2, -2, 9).length < scene.length)
  assert.deepEqual(sample(40000, -40000), [])
  for (const pair of [
    [15999, 16000],
    [-15999, -16000],
    [4096, -8192],
    [-9000, 20],
  ]) {
    const keys = sample(pair[0], pair[1])
    assert.ok(keys.length > 0 && keys.every((k) => k.split(',').every((v) => +v >= -4000 && +v < 4000)))
    assert.ok(created <= cache.capacity)
  }
  assert.deepEqual(sample(-0.001, -0.001), scene)
  assert.throws(() => sample(0, 0, 29), /타일/)
  cache.clear()
  assert.deepEqual(sample(-0.001, -0.001), scene)
})
test('Reflected vegetation remains in view across rebases and off-screen casters stay in the local shadow', () => {
  for (const origin of [new T.Vector3(), new T.Vector3(8192, 0, -4096)]) {
    const camera = new T.PerspectiveCamera(27, 1, 0.1, 100)
    camera.position.set(0, 1, 0).sub(origin)
    camera.lookAt(new T.Vector3(0, -5, -10).sub(origin))
    const direct = vegetationView(undefined),
      both = vegetationView(0)
    direct.align(camera, origin)
    both.align(camera, origin)
    const eye: Vec3 = [0, 1, 0]
    assert.equal(direct.visible(eye, -0.5, -10, 1, 4.5, 5.5, 0, 27, 0.05), false)
    assert.ok(both.visible(eye, -0.5, -10, 1, 4.5, 5.5, 0, 27, 0.05))
    assert.ok(!both.visible(eye, -0.5, 4, 1, 0.5, 1, 0, 27, 0.1))
    assert.ok(both.visible(eye, -0.5, 4, 1, 0.5, 1, 0, 27, 0.1, 9))
    assert.ok(!both.visible(eye, -0.5, -10, 1, 4.5, 5.5, 0, 4, 0.05))
    assert.ok(!both.visible(eye, -0.5, -10, 1, 4.5, 5.5, 13, 27, 0.05))
  }
})

test('Revisits reuse only samples from the same address, with no stale GPU slot or unbounded allocation', () => {
  let created = 0,
    filled = 0
  const cache = tileWindow(
    4,
    8,
    () => ({ key: '', slot: -1, id: created++ }),
    (t, x, z) => {
      t.key = x + '|' + z
      filled++
    },
    (t) => {
      t.slot = -1
    },
  )
  const initial = cache.gather(0, 0).map((t, k) => {
    t.slot = k
    return t.key
  })
  cache.gather(140, 140)
  cache.gather(300, 300)
  const before = filled
  assert.deepEqual(
    cache.gather(0, 0).map((t) => {
      assert.equal(t.slot, -1)
      return t.key
    }),
    initial,
  )
  assert.equal(filled, before)
  for (let i = 1; i <= 200; i++) {
    const current = cache.gather(i * 41, -i * 41)
    assert.equal(new Set(current.map((t) => t.id)).size, current.length)
    assert.ok(created <= 3 * cache.capacity)
  }
  const cold = filled
  assert.deepEqual(
    cache.gather(0, 0).map((t) => t.key),
    initial,
  )
  assert.equal(filled - cold, initial.length)
  cache.clear()
})

test('At the detail boundary every curved triangle returns to the same wind-bent leaf', () => {
  const parent = alpineHerbs()
  const split = alpineHerbs(false, true)
  const curve = split.getAttribute('leafCurve') as T.InterleavedBufferAttribute
  assert.equal(curve.data, (split.getAttribute('uv') as T.InterleavedBufferAttribute).data)
  assert.equal(split.index!.count, 4 * parent.index!.count)
  const get = (index: number) => {
    const q = new T.Vector3().fromBufferAttribute(split.getAttribute('position'), index)
    const wind = curve.getW(index) * 0.34
    return q.add(new T.Vector3(wind, 0.27 * q.z - 0.22 * q.x, wind * 0.36))
  }
  const indices = split.index!.array,
    original = parent.index!.array
  let peak = 0
  for (let i = 0; i < original.length; i += 3) {
    const [a, b, c] = original.slice(i, i + 3)
    const [ab, bc, ca] = indices.slice(4 * i + 9, 4 * i + 12)
    for (const [l, r, m] of [
      [a, b, ab],
      [b, c, bc],
      [c, a, ca],
    ]) {
      assert.ok(get(l).lerp(get(r), 0.5).distanceTo(get(m)) < 1e-6)
      peak = Math.max(peak, new T.Vector3().fromBufferAttribute(curve, m).length())
    }
  }
  assert.ok(peak > 0.02)
  for (const t of [0, 0.5, 1]) {
    const p = (i: number) =>
      new T.Vector3()
        .fromBufferAttribute(split.getAttribute('position'), i)
        .addScaledVector(new T.Vector3().fromBufferAttribute(curve, i), t)
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.slice(i, i + 3)
      assert.ok(new T.Triangle(p(a), p(b), p(c)).getArea() > 1e-8)
    }
  }
  split.dispose()
  parent.dispose()
})

test('Tile keys round-trip at the survey corners, including half-metre tiles', () => {
  for (const span of [0.5, 4, ...grassBands.map((b) => b.size)]) {
    const tiles = tileWindow(
      span,
      span * 2,
      () => ({ i: 0, j: 0 }),
      (tile, i, j) => {
        tile.i = i
        tile.j = j
      },
      () => {},
    )
    for (const z of [-15999.99, -5310, 5310, 15999.99])
      for (const x of [-15999.99, -1550, 1550, 15999.99]) {
        const here = tiles.gather(x, z)
        assert.ok(here.some(({ i, j }) => i === Math.floor(x / span) && j === Math.floor(z / span)))
        assert.equal(new Set(here.map(({ i, j }) => i + ',' + j)).size, here.length)
        for (const { i, j } of here) {
          assert.ok(Math.abs(i - Math.floor(x / span)) <= 2 && Math.abs(j - Math.floor(z / span)) <= 2)
          assert.ok(
            i * span < 16000 && (i + 1) * span > -16000 && j * span < 16000 && (j + 1) * span > -16000,
          )
        }
      }
    tiles.clear()
  }
})

test('Fescue families cross tile edges, retain their grade and thicken patches at fixed seed', () => {
  const { size } = grassBands[0]
  const site = { ...fixture, seed: 6284 }
  const sample = bedSampler(site)
  const families = new Map<number, Set<string>>()
  function survey(colonies: boolean) {
    const data = grassBuffers(0, colonies)
    const seen = new Set<string>()
    let clustered = 0
    for (let i = -5; i < 5; i++)
      for (let j = -5; j < 5; j++) {
        const { count } = fillGrassTile(site, 0, i, j, data)
        assert.ok(count * 4 <= data.roots.length)
        const { roots, slopes, gradeSize } = data
        const records = new Map<string, number[]>()
        for (let k = 0; k < count; k++) {
          const x = roots[4 * k],
            z = roots[4 * k + 2]
          assert.equal(Math.floor(x / size), i)
          assert.equal(Math.floor(z / size), j)
          const key = x + ',' + z
          assert.ok(!seen.has(key))
          seen.add(key)
          const s = sample(x, z)
          assert.equal(roots[4 * k + 1], Math.fround(s.height))
          assert.equal(roots[4 * k + 3], Math.fround(s.habitat))
          const g = k * gradeSize
          assert.equal(slopes[g], Math.fround(s.dx))
          assert.equal(slopes[g + 1], Math.fround(s.dz))
          records.set(key, Array.from(slopes.subarray(g, g + gradeSize)))
          if (colonies) {
            const tint = slopes[g + 3]
            if (!families.has(tint)) families.set(tint, new Set())
            families.get(tint)!.add(i + ',' + j)
          }
          // Count two neighbours within 13 cm, conservatively ignoring
          // other tiles in both layouts.
          let near = 0
          for (let l = 0; l < count; l++) {
            if (l !== k && (x - roots[l * 4]) ** 2 + (z - roots[l * 4 + 2]) ** 2 < 0.13 ** 2) near++
            if (near === 2) {
              clustered++
              break
            }
          }
        }
        floweringRoots(data, count)
        for (let k = 0; k < count; k++) {
          const key = roots[4 * k] + ',' + roots[4 * k + 2]
          assert.deepEqual(
            Array.from(slopes.subarray(k * gradeSize, (k + 1) * gradeSize)),
            records.get(key),
          )
        }
      }
    return { count: seen.size, fraction: clustered / seen.size }
  }
  const even = survey(false),
    familiesOn = survey(true)
  assert.ok(familiesOn.count > even.count * 1.2)
  assert.ok(familiesOn.fraction > even.fraction * 3)
  assert.ok(Array.from(families.values()).some((tiles) => tiles.size > 1))
  const a = grassBuffers(0, true),
    b = grassBuffers(0, true)
  const { count } = fillGrassTile(site, 0, -1, 1, a)
  fillGrassTile(site, 0, 2, -2, b)
  assert.equal(fillGrassTile(site, 0, -1, 1, b).count, count)
  for (const attr of ['roots', 'traits', 'slopes'] as const)
    assert.deepEqual(a[attr].slice(0, 4 * count), b[attr].slice(0, 4 * count))
  assert.equal(fillGrassTile({ ...site, level: 1000 }, 0, 0, 0, b).count, 0)
  assert.equal(fillGrassTile({ ...site, potential: new Float32Array(4) }, 0, 0, 0, b).count, 0)
  for (const band of [1, 2]) assert.deepEqual(grassBuffers(band, true), grassBuffers(band))
})

test('Extra basal leaves close below the surface at the curve transition', () => {
  const full = alpineHerbs(false, false, true)
  const near = alpineHerbs(false, true, true)
  const base = near.getAttribute('position')
  const delta = near.getAttribute('leafCurve')
  const indices = near.index!.array
  const start = full.index!.count * 4
  assert.ok(indices.length > start)
  for (let k = start; k < indices.length; k += 3) {
    const triangle = new T.Triangle()
    for (const [offset, point] of [triangle.a, triangle.b, triangle.c].entries()) {
      const index = indices[k + offset]
      point.fromBufferAttribute(base, index)
      assert.deepEqual(point.toArray(), [0, Math.fround(-0.12), 0])
      assert.equal(delta.getW(index), 0)
      point.add(new T.Vector3().fromBufferAttribute(delta, index))
    }
    assert.ok(triangle.getArea() > 1e-8)
  }
  full.dispose()
  near.dispose()
})
