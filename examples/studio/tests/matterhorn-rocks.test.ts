import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import {
  cameraAt,
  decodeElevation,
  parseWorld,
  surfaceAt,
  terrainMesh,
} from '../../../packages/engine/src/index'
import { belowTerrain } from '../../../packages/engine/src/adaptive'
import { matterhornPass, matterhornScans, rockViews } from '../host/matterhorn-rocks'
import { indexedScan } from '../../../src/three/virtual/indexed'
import { checkPayload, clusterBounds, readDirectory } from '../../../src/three/virtual/packed'
import { burialTest, proxyGeometry, scanTransform } from '../../../src/three/virtual/scan-shape'
import { sceneKey } from '../../../src/three/scene-key'
import { PageSlots } from '../../../src/three/virtual/slots'
import { PackedStream } from '../../../src/three/virtual/stream'
import { absent } from '../../../src/three/virtual/packed'

const source = readFileSync('examples/studio/worlds/09-matterhorn.json', 'utf8')
const world = parseWorld(matterhornPass(source))

test('Tight scan slots survive repeated eviction, relocation and changing demand without corrupting bytes', async () => {
  const bin = readFileSync('examples/studio/assets/virtual/coast_land_rocks_02.avg')
  const layout = readDirectory(bin)
  const budget = 89
  const slots = new PageSlots(layout, budget)
  const heap = new Uint32Array(slots.words)
  const stream = new PackedStream(
    layout,
    async (o, n) => bin.subarray(o, o + n),
    budget,
    4,
    (at, data) => heap.set(data, at),
    () => {},
    { slots, move: (from, to, count) => heap.copyWithin(to, from, from + count) },
  )
  await stream.ready
  assert.ok(heap.length < (budget + layout.roots.length) * layout.slotWords)
  const rootSlots = layout.roots.map((i) => stream.addresses[i])
  const blocked = layout.pages.findIndex((_, i) => layout.parents[i].length > 0)
  stream.exclude([blocked])
  let state = 6284
  for (let frame = 0; frame < 25; frame++) {
    const demand = new Uint32Array(layout.pages.length)
    for (let i = 0; i < 120; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      demand[state % demand.length] = i + 1
    }
    demand[blocked] = 10000
    stream.request(demand)
    await stream.idle()
    assert.equal(stream.stats.failed, 0)
    assert.equal(stream.stats.resident, budget)
    assert.equal(stream.addresses[blocked], absent)
    assert.deepEqual(
      layout.roots.map((i) => stream.addresses[i]),
      rootSlots,
    )
    for (const [id, at] of stream.addresses.entries())
      if (at !== absent) {
        const p = layout.pages[id]
        assert.ok(at + p.size / 4 <= heap.length)
        const packed = Buffer.from(heap.buffer, at * 4, p.size)
        assert.ok(packed.equals(bin.subarray(p.offset, p.offset + p.size)))
      }
  }
  assert.ok(stream.stats.evictions > 0)
  assert.ok(stream.stats.moves > 0)
  stream.dispose()
})

test('The pass comparisons fix the terrain, vegetation, sun and camera and leave the lake walk alone', () => {
  const original = parseWorld(source)
  assert.equal(original.render.virtualGeometry, undefined)
  const presets = ['full', 'indexed', 'virtual'] as const
  const keys = new Set<string>()
  for (const mode of presets) {
    const w = parseWorld(matterhornPass(source, mode))
    keys.add(sceneKey(w))
    assert.deepEqual(w.camera, world.camera)
    assert.deepEqual(w.bookmarks, world.bookmarks)
    assert.deepEqual(w.environment, original.environment)
    assert.deepEqual(w.terrain, original.terrain)
    assert.deepEqual(w.meadows, original.meadows)
    assert.deepEqual(w.render.passes, original.render.passes)
    const settings = w.render.virtualGeometry!.scans!
    assert.equal(settings.indexed, mode === 'indexed')
    assert.equal(settings.culling, mode === 'virtual')
    assert.equal(settings.pixelError, mode === 'virtual' ? 0.6 : 0)
    assert.equal(settings.fallbackLevel, 14)
  }
  assert.equal(keys.size, presets.length)
  const w = JSON.parse(matterhornPass(source))
  w.render.virtualGeometry.scans.pixelError = -0.1
  assert.throws(() => parseWorld(JSON.stringify(w)))
})

test('Both compact scan sets have the expected texel count and quantized surface channels', () => {
  for (const id of ['coastal_cliff_04', 'coast_land_rocks_02']) {
    const file = (suffix: string) =>
      readFileSync('examples/studio/assets/virtual/multiscale/' + id + '-' + suffix)
    const base = file('base.png')
    assert.equal(base.readUInt32BE(16), 512)
    assert.equal(base.readUInt32BE(20), 512)
    const detail = gunzipSync(file('detail.r8.bin'))
    const surface = gunzipSync(file('surface.rgba.bin'))
    assert.equal(detail.length, 2048 ** 2)
    assert.equal(surface.length, 1024 ** 2 * 4)
    assert.ok(detail.some((v) => v < 120) && detail.some((v) => v > 136))
    assert.ok(surface.every((v, i) => v === 255 || v % (i % 4 < 2 ? 4 : 8) === 0))
  }
})

test('Multiscale material selection isolates the scene cache without changing the geometry or route', () => {
  for (const mode of ['virtual', 'indexed', 'full'] as const) {
    const base = parseWorld(matterhornPass(source, mode))
    const test = parseWorld(matterhornPass(source, mode, false, true))
    assert.notEqual(sceneKey(base), sceneKey(test))
    const scans = test.render.virtualGeometry!.scans!
    assert.equal(scans.multiscale, true)
    delete scans.multiscale
    assert.deepEqual(test, base)
  }
})

test('A fixed WebGL cut reads one intermediate span per scan and retains the upper lip', async () => {
  const dem = await decodeElevation(
    'matterhorn',
    readFileSync('examples/studio/worlds/relief/matterhorn.r16.gz'),
  )
  const land = terrainMesh(world, world.render.terrainCells, dem)
  const eye = new T.Vector3(...rockViews[0].eye)
  const ray = new T.Raycaster(eye, new T.Vector3(...rockViews[0].target).sub(eye).normalize())
  const placements = matterhornScans()
  let faces = 0,
    total = 0,
    nearest = Infinity
  for (const name of ['coast_land_rocks_02', 'coastal_cliff_04'] as const) {
    const bytes = readFileSync('examples/studio/assets/virtual/' + name + '.avg')
    const layout = readDirectory(bytes)
    let reads = 0
    const { geometry } = await indexedScan(
      layout,
      async (start, n) => {
        reads++
        total += n
        return bytes.subarray(start, start + n)
      },
      new AbortController().signal,
      placements.fallbackLevel,
    )
    assert.equal(reads, 1)
    faces += geometry.index!.count / 3
    const count = geometry.getAttribute('position').count
    for (const index of geometry.index!.array) if (index >= count) assert.fail('Invalid WebGL vertex')
    const roots = layout.roots.map((i) => {
      const p = layout.pages[i]
      return checkPayload(p, bytes.subarray(p.offset, p.offset + p.size))
    })
    const proxy = proxyGeometry(layout, roots)
    const { matrix } = scanTransform(layout, placements[name]!, land, proxy)
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ side: T.DoubleSide }))
    mesh.matrixWorld.copy(matrix)
    const hit = ray.intersectObject(mesh)[0]
    if (hit) nearest = Math.min(nearest, hit.distance)
    mesh.material.dispose()
    proxy.dispose()
    geometry.dispose()
  }
  assert.ok(Math.abs(nearest - 0.3) < 0.002, 'Fixed surface at ' + nearest + 'm')
  assert.equal(faces, 452656)
  assert.ok(total < 7 * 1024 * 1024)
})

test('A burial proof covers a finite sphere, both sides of a crease and the survey edge', () => {
  const ground = {
    positions: new Float32Array([
      -16000, 0, -16000, -16000, 0, 16000, 16000, 0, -16000, 16000, -32000, 16000,
    ]),
    indices: new Uint32Array([0, 1, 2, 3, 2, 1]),
    branches: new Int32Array([2, ~0, ~3]),
  }
  assert.equal(belowTerrain(ground, -3, -1.1, -3, 1), true)
  assert.equal(belowTerrain(ground, -3, -1, -3, 1), false)
  assert.equal(belowTerrain(ground, 0, -1.1, 0, 1), false)
  assert.equal(belowTerrain(ground, 0, -1.74, 0, 1), true)
  assert.equal(belowTerrain(ground, 10, -21.5, 10, 1), false)
  assert.equal(belowTerrain(ground, 10, -21.8, 10, 1), true)
  assert.equal(belowTerrain(ground, -15999.1, -100, 0, 1), false)
  assert.equal(belowTerrain({ positions: ground.positions }, 0, -100, 0, 1), false)
})

test('The moving camera stays clear and the five distances hit the same finest rock surface', async () => {
  const dem = await decodeElevation(
    'matterhorn',
    readFileSync('examples/studio/worlds/relief/matterhorn.r16.gz'),
  )
  const land = terrainMesh(world, world.render.terrainCells, dem)
  for (let frame = 0; frame <= 720; frame++) {
    const [x, y, z] = cameraAt(world.camera, frame / 24).eye
    assert.ok(y > surfaceAt(land, x, z) + 0.1, 'Camera enters the trail at ' + frame)
  }
  const eye = new T.Vector3(...rockViews[4].eye)
  const target = new T.Vector3(...rockViews[4].target)
  const ray = new T.Raycaster(eye, target.clone().sub(eye).normalize())
  const distances = [0.3, 2, 10, 50, 200]
  const placements = matterhornScans()
  let nearest = Infinity,
    faces = 0,
    buried = 0
  for (const name of ['coast_land_rocks_02', 'coastal_cliff_04'] as const) {
    const bytes = readFileSync('examples/studio/assets/virtual/' + name + '.avg')
    const layout = readDirectory(bytes)
    const payload = (i: number) => {
      const page = layout.pages[i]
      return checkPayload(page, bytes.subarray(page.offset, page.offset + page.size))
    }
    const proxy = proxyGeometry(layout, layout.roots.map(payload))
    const { matrix } = scanTransform(layout, placements[name]!, land, proxy)
    const hidden = burialTest(matrix, land)
    buried += layout.pages.filter((p, i) => layout.parents[i].length && hidden(...p.sphere)).length
    const { geometry } = await indexedScan(
      layout,
      async (start, n) => bytes.subarray(start, start + n),
      new AbortController().signal,
    )
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ side: T.DoubleSide }))
    mesh.matrixWorld.copy(matrix)
    faces += geometry.index!.count / 3
    const hit = ray.intersectObject(mesh)[0]
    if (hit) nearest = Math.min(nearest, hit.distance)
    proxy.dispose()
    mesh.material.dispose()
    geometry.dispose()
  }
  assert.equal(faces, 2829072)
  assert.ok(buried > 0)
  const point = ray.ray.at(nearest, new T.Vector3())
  assert.ok(point.distanceTo(target) < 0.001, 'Actual surface ' + point.toArray() + ' at ' + nearest)
  for (const [i, distance] of distances.entries()) {
    const view = rockViews[i]
    assert.ok(new T.Vector3(...view.target).distanceTo(target) < 1e-6)
    assert.ok(Math.abs(new T.Vector3(...view.eye).distanceTo(point) - distance) < 0.001)
  }
})

test('Per-cluster bounds contain the exact packed vertices including the last page', () => {
  for (const name of ['coast_land_rocks_02', 'coastal_cliff_04']) {
    const bytes = readFileSync('examples/studio/assets/virtual/' + name + '.avg')
    const { pages } = readDirectory(bytes)
    const bounds = new Float32Array(pages.reduce((n, p) => n + p.children.length, 0) * 4)
    for (const p of pages) {
      const data = checkPayload(p, bytes.subarray(p.offset, p.offset + p.size))
      clusterBounds(p, data, bounds)
      for (let k = 0; k < p.children.length; k++) {
        const b = (p.start + k) * 4,
          count = data[k + 1] & 255
        for (let j = 0; j < count; j++) {
          const tri = data[(data[k + 1] >>> 8) + j]
          for (const i of [tri & 1023, (tri >>> 10) & 1023, tri >>> 20]) {
            const a = data[0] + i * 4
            const x = (data[a] & 65535) / 65535 - 0.5 - bounds[b]
            const y = (data[a] >>> 16) / 65535 - 0.5 - bounds[b + 1]
            const z = data[a + 1] / 65535 - 0.5 - bounds[b + 2]
            if (x * x + y * y + z * z > (bounds[b + 3] + 1e-6) ** 2)
              assert.fail('Corner outside cluster sphere')
          }
        }
      }
    }
  }
})
