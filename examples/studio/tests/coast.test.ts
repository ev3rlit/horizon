import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as T from 'three/webgpu'
import {
  parseWorld,
  worldSchema,
  cameraAt,
  surfaceAt,
  compile,
  geometryKeys,
} from '../../../packages/engine/src/index'
import { walkingSurface } from '../../../packages/engine/src/walking'
import { oceanSpectrum } from '../../../packages/engine/src/sea-spectrum'
import { strandLine } from '../../../packages/engine/src/coast'
import { arch, stacks } from '../../../src/three/coast/stonework'
import { breakerMap } from '../../../src/three/coast/breakers'
import { readDirectory, checkPayload } from '../../../src/three/virtual/packed'
import { indexedScan } from '../../../src/three/virtual/indexed'
import { materialKey, sceneKey } from '../../../src/three/scene-key'

const coast = parseWorld(readFileSync('examples/studio/worlds/10-brimvik.json', 'utf8'))
const assets = 'examples/studio/assets/coast/generated/'

test('The coast profile requires the sea, disallows unrelated layers and isolates the comparison switches', () => {
  const copy = structuredClone(coast)
  assert.ok(!worldSchema.safeParse({ ...coast, water: null }).success)
  assert.ok(!worldSchema.safeParse({ ...coast, terrain: { ...coast.terrain, profile: 'mesa' } }).success)
  assert.ok(
    !worldSchema.safeParse({ ...coast, terrain: { ...coast.terrain, elevation: { id: 'abc' } } })
      .success,
  )
  copy.render.coast = { surfaces: 'low', geometry: 'fixed' }
  assert.notEqual(sceneKey(coast), sceneKey(copy))
  assert.notEqual(materialKey(coast), materialKey(copy))
  assert.deepEqual(geometryKeys(coast), geometryKeys(copy))
  copy.render.coast.outcrops = false
  assert.notEqual(geometryKeys(coast).rocks, geometryKeys(copy).rocks)
  assert.equal(geometryKeys(coast).terrain, geometryKeys(copy).terrain)
  copy.render.virtualGeometry!.raster = 'hybrid'
  assert.equal(worldSchema.safeParse(copy).success, false)
})

test('The rail clears the committed land, the high water plane and the walking envelopes for 721 instants', () => {
  const { terrain, rocks, sections, plants } = compile(coast)
  const floor = (x: number, z: number) => Math.max(surfaceAt(terrain, x, z), coast.water!.level)
  const walk = walkingSurface(floor, rocks)
  assert.equal(sections.length + plants.length, 0)
  assert.deepEqual(
    new Set(rocks.map((r) => r.id)),
    new Set(['basalt', 'cinder', 'shard', 'crag', 'ledge']),
  )
  assert.ok(rocks.length > 1400)
  const row = Math.sqrt(terrain.positions.length / 3)
  for (let i = 1; i < row; i++) assert.ok(terrain.positions[3 * i] > terrain.positions[3 * i - 3])
  for (let i = 0; i <= 720; i++) {
    const {
      eye: [x, y, z],
    } = cameraAt(coast.camera, i / 24)
    assert.ok(y - walk(x, z) > 1.5, 'Blocked at frame ' + i)
  }
  for (const {
    id,
    eye: [x, y, z],
  } of coast.bookmarks!)
    assert.ok(y - walk(x, z) > 0.2, 'Buried bookmark ' + id)
  for (const x of [-14, 0, 12]) {
    assert.ok(surfaceAt(terrain, x, strandLine(x) - 6) < -0.16)
    assert.ok(surfaceAt(terrain, x, strandLine(x) + 6) > 0.44)
  }
  for (const z of [-90, -194, -310]) {
    assert.ok(floor(-234, z) > 30)
    assert.ok(floor(213, z) > 30)
    assert.ok(surfaceAt(terrain, 0, z) < -4)
  }
  assert.ok(surfaceAt(terrain, 0, -8500) < -48)
  for (const b of rocks) assert.ok(b.center.every(Number.isFinite) && b.scale.every((x) => x > 0))
})

test('The passage is open through its volume and actual water intersections seed the coastal breaker map', () => {
  const slab = arch(coast.seed),
    scans = stacks(coast.seed)
  const mat = new T.MeshBasicMaterial({ side: T.DoubleSide })
  const wall = new T.Mesh(slab, mat)
  const hits = (x: number, y: number) =>
    new T.Raycaster(new T.Vector3(x, y, 0), new T.Vector3(0, 0, -1)).intersectObject(wall).length
  assert.equal(hits(-65, 9), 0)
  assert.ok(hits(-65, 40) >= 2)
  assert.ok(hits(-42, 6) >= 2)
  const map = breakerMap(coast.water!.level)
  map.include(slab)
  const n = map.count
  assert.ok(n > 150)
  for (const geo of scans) map.include(geo)
  map.bake()
  assert.ok(map.count > n + 750)
  assert.ok(slab.attributes.position.array.every(Number.isFinite))
  const dry = breakerMap(-500)
  dry.include(slab)
  assert.equal(dry.count, 0)
  for (const g of [slab, ...scans]) g.dispose()
  map.dispose()
  dry.dispose()
  mat.dispose()
})

test('Wave spectra conserve a bounded slope distribution and rewind exactly', () => {
  assert.throws(() => oceanSpectrum(1, 0, 1, 1))
  assert.throws(() => oceanSpectrum(1, 8, 3, 0.12, 17))
  for (const n of [64, 128]) {
    const tile = oceanSpectrum(coast.seed, 35, 3.1, 0.14, n)
    const a = tile.evaluate(8.27).slice()
    const b = tile.evaluate(8.32).slice()
    assert.notDeepEqual(a, b)
    let variance = 0,
      mean = 0,
      clipped = 0
    for (let i = 0; i < a.length; i += 4) {
      variance += ((a[i] - 128) ** 2 + (a[i + 1] - 128) ** 2) * (0.66 / 127) ** 2
      mean += a[i + 2] - 128
      clipped += Number(a[i + 2] === 0 || a[i + 2] === 255)
    }
    assert.ok(Math.abs(Math.sqrt(variance / (n * n)) - 0.14) < 0.018)
    assert.ok(Math.abs(mean / (n * n)) < 0.3)
    assert.ok(clipped / (n * n) < 0.007)
    assert.deepEqual(tile.evaluate(8.27), a)
    assert.deepEqual(oceanSpectrum(coast.seed, 35, 3.1, 0.14, n).evaluate(8.27), a)
  }
})

test(
  'All imported Megascans keep indexed leaf counts, pinned roots and valid page checksums',
  { skip: !existsSync(assets + 'catalog.json') && 'Local Megascans sources are optional on CI' },
  async () => {
    const manifest = JSON.parse(readFileSync(assets + 'catalog.json', 'utf8'))
    assert.equal(Object.keys(manifest).length, 8)
    const ids = Object.keys(manifest).filter((id) => manifest[id].pages)
    assert.equal(ids.length, 5)
    for (const name of ids) {
      const data = readFileSync(assets + name + '.avg'),
        layout = readDirectory(data)
      assert.equal(createHash('sha256').update(data).digest('hex'), manifest[name].hash)
      assert.equal(layout.roots.length, 1)
      for (const page of layout.pages)
        checkPayload(page, data.subarray(page.offset, page.offset + page.size))
      const cut = (rank?: number) =>
        indexedScan(layout, async (o, n) => data.subarray(o, o + n), new AbortController().signal, rank)
      const root = await cut(0),
        leaf = await cut()
      assert.ok(root.geometry.index!.count < leaf.geometry.index!.count)
      assert.equal(leaf.geometry.index!.count, manifest[name].triangles * 3)
      root.geometry.dispose()
      leaf.geometry.dispose()
    }
  },
)
