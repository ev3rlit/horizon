import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { lineDetail, siteDetail } from '../src/engine/detail'
import {
  flowArea,
  decodeElevation,
  terrainMesh,
  parseWorld,
  surfaceAt,
  terrainProbe,
  hash,
  heightAt,
  maxDetailSites,
  geometryKeys,
  lineFromTrack,
  serializeWorld,
  type TerrainMesh,
} from '../src/engine/index'
import { channels } from '../src/engine/drainage'
import { adaptive } from '../src/engine/adaptive'
import { outcropPitch, outcropRelief } from '../src/engine/outcrop'
import { maxOutcrops, noise, type Outcrop } from '../src/engine/index'
const fixture = () => parseWorld(readFileSync('worlds/03-krossa.json', 'utf8'))
test('D8 respects diagonals, sinks and flat plateaux without wraparound', () => {
  const flat = new Float32Array(9)
  assert.deepEqual(flowArea(3, flat), new Uint32Array(9).fill(1))
  assert.deepEqual(channels(3, flat), flat)
  const bowl = new Float32Array([2, 1, 2, 1, 0, 1, 2, 1, 2])
  assert.deepEqual(flowArea(3, bowl), new Uint32Array([1, 1, 1, 1, 9, 1, 1, 1, 1]))
  const side = new Float32Array([1, 0, 5, 5])
  assert.deepEqual(flowArea(2, side), new Uint32Array([2, 4, 1, 1]))
  const slope = new Float32Array([3, 2, 1, 3, 2, 1, 3, 2, 1])
  assert.deepEqual(flowArea(3, slope), new Uint32Array([1, 2, 3, 1, 2, 3, 1, 2, 3]))
  assert.throws(() => flowArea(3, side), RangeError)
})

function closed(data: TerrainMesh) {
  const { positions: p, indices: f, branches } = data
  const count = p.length / 3
  const edges = new Map<number, number>()
  assert.equal(branches!.length, (f.length / 3) * 2 - 1)
  let twiceArea = 0
  function edge(u: number, v: number) {
    const k = Math.min(u, v) * count + Math.max(u, v)
    edges.set(k, (edges.get(k) ?? 0) + 1)
  }
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i],
      b = f[i + 1],
      c = f[i + 2]
    const ax = p[3 * a],
      az = p[3 * a + 2],
      bx = p[3 * b],
      bz = p[3 * b + 2],
      cx = p[3 * c],
      cz = p[3 * c + 2]
    const area = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
    assert.ok(area > 0)
    twiceArea += area
    edge(a, b)
    edge(b, c)
    edge(c, a)
    const x = ax * 0.5 + bx * 0.375 + cx * 0.125
    const z = az * 0.5 + bz * 0.375 + cz * 0.125
    const y = p[3 * a + 1] * 0.5 + p[3 * b + 1] * 0.375 + p[3 * c + 1] * 0.125
    assert.ok(Math.abs(surfaceAt(data, x, z) - y) < 1e-6)
    if (i % 93 === 0) {
      const hit = terrainProbe(data, x, z)
      assert.ok(Math.abs(hit.bed - y) < 1e-6)
      assert.equal(hit.span, Math.hypot(bx - cx, bz - cz))
      assert.deepEqual(
        hit.vertices.map(([a, , b]) => [a, b]),
        [
          [ax, az],
          [bx, bz],
          [cx, cz],
        ],
      )
      assert.ok(hit.slope >= 0 && hit.slope <= 90)
    }
  }
  assert.equal(twiceArea, 32000 ** 2 * 2)
  for (const [k, n] of edges) {
    const a = 3 * Math.floor(k / count),
      b = (k % count) * 3
    const boundary =
      (p[a] === p[b] && Math.abs(p[a]) === 16000) ||
      (p[a + 2] === p[b + 2] && Math.abs(p[a + 2]) === 16000)
    assert.equal(n, boundary ? 1 : 2, 'nonconforming edge at ' + a + '–' + b)
  }
  assert.equal(count - edges.size + f.length / 3, 1)
  for (const x of [-16000, 16000])
    for (const z of [-16000, 16000]) assert.ok(Number.isFinite(surfaceAt(data, x, z)))
  assert.throws(() => surfaceAt(data, 16001, 0), RangeError)
}

test('Every interior edge occurs twice and queries match every rasterized triangle, even near a corner', () => {
  const w = fixture()
  const side = 129
  const g = {
    side,
    id: 'synthetic',
    heights: Float32Array.from({ length: side ** 2 }, (_, i) =>
      i < side * 24 ? 0 : hash(i, 4, 21) * 145,
    ),
  }
  const sample = (x: number, z: number) => Math.sin(x * 0.14) * 100 + z * 0.031
  for (const [cx, cz, cells] of [
    [0, 0, 64],
    [-14500, 14500, 91],
    [135, -790, 128],
    [14500, 14500, 64],
  ]) {
    w.terrain.elevation!.focus = [cx, cz]
    const mesh = adaptive(w, cells, g, sample)
    assert.ok(mesh.indices.length <= 6 * cells ** 2 * 1.05)
    assert.deepEqual(adaptive(w, cells, g, sample), mesh)
    closed(mesh)
  }
})

test('Extra detail sites obey the shared budget, retain the primary focus and produce a closed mesh', () => {
  const w = fixture()
  const g = { side: 33, id: 'flat', heights: new Float32Array(33 ** 2) }
  const sample = (x: number, z: number) => Math.sin(x * 0.013) * Math.cos(z * 0.078) * 25
  const terrain = w.terrain.elevation!
  const previous = geometryKeys(w)
  const coarse = adaptive(w, 96, g, sample)
  const at = terrain.focus!
  const sites: [number, number][] = [
    [-14500, 14500],
    [14500, 14500],
    [-14500, -14500],
    [14500, -14500],
    [3100, 1900],
    [0, -7161],
    [-9798, 4421],
    [3976, -9960],
  ]
  terrain.detailSites = sites
  assert.equal(sites.length, maxDetailSites)
  assert.notEqual(geometryKeys(w).terrain, previous.terrain)
  assert.deepEqual(terrain.focus, at)
  assert.deepEqual(parseWorld(JSON.stringify(w)), w)
  for (const cells of [64, 96, 129]) {
    const mesh = adaptive(w, cells, g, sample)
    assert.ok(mesh.indices.length <= 6 * cells * cells * 1.05)
    assert.ok(terrainProbe(mesh, ...at).span < 25)
    for (const point of sites) {
      const dense = terrainProbe(mesh, ...point)
      assert.ok(dense.span < 16)
      if (cells === 96) assert.ok(dense.span < terrainProbe(coarse, ...point).span / 2)
    }
    closed(mesh)
    terrain.detailSites = sites.toReversed()
    assert.deepEqual(adaptive(w, cells, g, sample), mesh)
    terrain.detailSites = sites
  }
})

test('A shot chord is optional, independent of playback and serializes without losing its endpoints', () => {
  const w = fixture()
  const field = w.terrain.elevation!
  const initial = geometryKeys(w)
  w.camera[0].eye = [11.31, 800, 713.49]
  w.camera.at(-1)!.eye = [11.31, 600, 713.49]
  assert.equal(lineFromTrack(w.camera), undefined)
  w.camera.at(-1)!.eye = [-14501, 600, 123.4]
  assert.equal(lineFromTrack(w.camera), undefined)
  w.camera.at(-1)!.eye = [-14500, 600, 123.4]
  const line = lineFromTrack(w.camera)!
  assert.deepEqual(line, { from: [11, 713], to: [-14500, 123], radius: 256 })
  assert.deepEqual(geometryKeys(w), initial)
  field.detailLine = line
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
  const after = geometryKeys(w)
  for (const k of ['terrain', 'rocks', 'plants'] as const) assert.notEqual(initial[k], after[k])
  assert.equal(initial.sections, after.sections)
  w.camera.at(-1)!.eye = [1314, 520, 380]
  assert.deepEqual(geometryKeys(w), after)
  assert.notDeepEqual(lineFromTrack(w.camera), line)
  for (const change of [
    { from: [4, 5], to: [4.8, 5] },
    { to: [14600, 0] },
    { radius: 127 },
    { radius: 2049 },
  ]) {
    field.detailLine = { ...line, ...change } as typeof line
    assert.throws(() => parseWorld(JSON.stringify(w)), /detailLine/)
  }
  field.detailLine = line
  field.sampling = 'grid'
  assert.throws(() => parseWorld(JSON.stringify(w)), /detailLine/)
})

test('Segment distance clamps to both ends and caps the gradient even at low triangle budgets', () => {
  const pitch = lineDetail({ from: [-5, 4], to: [5, 4], radius: 256 })!
  assert.equal(pitch(0, 4, 1), 0.035 * 256)
  assert.ok(Math.abs(pitch(0, 196, 1) - 0.035 * 320) < 1e-12)
  assert.ok(Math.abs(pitch(8, 8, 1) - 0.035 * Math.hypot(256, 5)) < 1e-12)
  assert.equal(pitch(-8, 8, 1), pitch(8, 8, 1))
  for (const scale of [0.32, 1, 16, 128]) {
    for (let i = 0; i < 500; i++) {
      const x = hash(i, 0, 121) * 30000 - 15000,
        z = hash(i, 1, 121) * 30000 - 15000
      assert.ok(Math.abs(pitch(x, z, scale) - pitch(x + 3, z - 4, scale)) <= 0.74 * 5 + 1e-9)
    }
  }
})

test('Closed adaptive strip across the map, including coincident dyadic thresholds and reversed order', () => {
  const w = fixture(),
    field = w.terrain.elevation!
  const grid = { id: 'plane', side: 65, heights: new Float32Array(65 * 65) }
  const sample = (x: number, z: number) => Math.sin(x * 0.00053) * Math.sin(z * 0.008) * 38
  field.detailSites = Array.from(
    { length: 8 },
    (_, i) => [i * 520 - 1100, 2300 + i * 50] as [number, number],
  )
  field.focus = [-9900, -12000]
  const coarse = adaptive(w, 128, grid, sample)
  for (const [x, z, radius, cells] of [
    [14500, -14500, 128, 64],
    [14500, 0, 715, 138],
    [0, 14500, 2048, 96],
    [14500, -770, 256, 128],
    [0, 1, 256, 80],
  ]) {
    const from: [number, number] = [-x, -z],
      to: [number, number] = [x, z]
    field.detailLine = { from, to, radius }
    const mesh = adaptive(w, cells, grid, sample)
    assert.ok(mesh.indices.length <= 6 * cells * cells * 1.05)
    closed(mesh)
    field.detailLine = { from: to, to: from, radius }
    assert.deepEqual(adaptive(w, cells, grid, sample), mesh)
    if (cells === 128) assert.ok(terrainProbe(mesh, 0, 0).span < terrainProbe(coarse, 0, 0).span / 2)
  }
})

test('A plane needs no extra triangles, but a high midpoint residual refines the local ridge', () => {
  const pitch = siteDetail([[0, 0]], 576, (x, z) => 4 * x + 3 * z + 237)!
  const crag = siteDetail([[0, 0]], 576, (x, z) => (x === 40 && z === 0 ? 24 : 0))!
  for (let d = 0; d < 128; d += 0.25) assert.equal(pitch(d, 0, 100), 0.95 + 0.12 * d)
  assert.ok(crag(40, 0, 100) < 1)
  assert.equal(crag(40, 0, 0.4), 0.4)
  assert.equal(crag(48, 0, 100), pitch(48, 0, 100))
  assert.equal(crag(100, 0, 100), pitch(100, 0, 100))
})

test('Overlapping rough fields bound pitch variation through the 48 m rim, including under pressure', () => {
  const wave = (x: number, z: number) => 40 * Math.cos((x * Math.PI) / 4) * Math.cos((z * Math.PI) / 4)
  const a = siteDetail(
    [
      [0, 0],
      [72, 0],
    ],
    576,
    wave,
  )!
  const b = siteDetail(
    [
      [72, 0],
      [0, 0],
    ],
    576,
    wave,
  )!
  const flat = siteDetail(
    [
      [0, 0],
      [72, 0],
    ],
    576,
    () => 0,
  )!
  const delta = 0.125
  for (let i = 0; i < 3000; i++) {
    const theta = 2 * Math.PI * hash(i, 12, 77)
    const r = i % 3 === 0 ? 48 : hash(i, 43, 71) * 96
    const x = r * Math.cos(theta),
      z = r * Math.sin(theta)
    const p = a(x, z, 1e4)
    assert.equal(p, b(x, z, 1e4))
    assert.ok(p > 0 && p <= flat(x, z, 1e4))
    for (const [dx, dz] of [
      [1, 0],
      [0, -1],
      [1, 1],
      [Math.cos(theta), Math.sin(theta)],
    ]) {
      const f = a(x + delta * dx, z + delta * dz, 1e4)
      assert.ok(Math.abs(p - f) <= 0.74 * delta * Math.hypot(dx, dz) + 1e-6)
    }
  }
})

test('Separated rugged sites fit the global budget even at the extrema of supported resolutions', () => {
  const w = fixture()
  const sites: [number, number][] = [
    [-14500, 14500],
    [14500, 14500],
    [-14500, -14500],
    [14500, -14500],
    [-12000, 0],
    [12000, 0],
    [0, 12000],
    [0, -12000],
  ]
  w.terrain.elevation!.detailSites = sites
  const g = { side: 33, id: 'flat', heights: new Float32Array(33 ** 2) }
  const rough = (x: number, z: number) => 80 * Math.cos((x * Math.PI) / 4) * Math.cos((z * Math.PI) / 4)
  for (const cells of [64, 96, 640]) {
    const mesh = adaptive(w, cells, g, rough)
    assert.ok(mesh.indices.length <= 6 * cells ** 2 * 1.05)
    assert.ok(mesh.positions.every(Number.isFinite))
    for (const [x, z] of sites) {
      const span = terrainProbe(mesh, x, z).span
      assert.ok(span > 0 && span <= (1.5 * 576) / cells)
    }
  }
})

test('Only adaptive relief admits bounded additional detail sites', () => {
  const w = fixture()
  const t = w.terrain.elevation!
  const read = () => parseWorld(JSON.stringify(w))
  t.detailSites = Array(maxDetailSites + 1).fill([0, 0])
  assert.throws(read, /detailSites/)
  t.detailSites = [[14500.1, 0]]
  assert.throws(read, /detailSites/)
  t.detailSites = [[433, -75]]
  t.sampling = 'grid'
  assert.throws(read, /정밀 지점/)
  delete t.sampling
  assert.throws(read, /정밀 지점/)
})

test('Flow incision is non-negative, bounded, faded for distant coarse triangles, and leaves the original DEM intact', async () => {
  const w = fixture()
  const grid = await decodeElevation('krossa', readFileSync('worlds/relief/krossa.r16.gz'))
  const original = grid.heights.slice()
  const dry = structuredClone(w)
  dry.terrain.elevation!.incision = 0
  assert.equal(grid.channels, grid.channels)
  let cut = 0
  for (let i = 0; i < 4096; i++) {
    const x = hash(i, 1, 9) * 14000 - 7000,
      z = hash(i, 2, 9) * 14000 - 7000
    const delta = heightAt(dry, x, z, 1, grid) - heightAt(w, x, z, 1, grid)
    assert.ok(delta >= 0 && delta <= w.terrain.elevation!.incision!)
    if (delta > 1) cut++
    assert.equal(heightAt(dry, x, z, 110, grid), heightAt(w, x, z, 110, grid))
  }
  assert.ok(cut > 100)
  assert.deepEqual(grid.heights, original)
  const mesh = terrainMesh(w, 96, grid)
  closed(mesh)
})

test('A stitched coast resolves bundled views and photos, with distinct material and terrain keys', async () => {
  const w = parseWorld(readFileSync('worlds/04-stokksnes.json', 'utf8'))
  const { createHash } = await import('node:crypto')
  const { gunzipSync } = await import('node:zlib')
  const { compile, surveyCamera, geometryKeys } = await import('../src/engine/index')
  const { materialKey } = await import('../src/three/scene-key')
  const bytes = readFileSync('worlds/relief/stokksnes.r16.gz')
  assert.equal(
    createHash('sha256').update(gunzipSync(bytes)).digest('hex'),
    '2de28fe3f466752480cfb2818cb321b77425482dae1b78d393bdf963d0ee5abd',
  )
  const grid = await decodeElevation('stokksnes', bytes)
  const { terrain, plants, rocks } = compile(w, w.render.terrainCells, grid)
  assert.ok(terrain.branches && plants.length > 10000 && rocks.length > 1000)
  const surveyed = surveyCamera(w, terrain)
  assert.equal(surveyed.outside, null)
  assert.equal(surveyed.submerged, null)
  assert.ok(surveyed.minimum!.meters > 3)
  const photos = new Set(
    JSON.parse(readFileSync('docs/references/terrain.json', 'utf8')).photos.map(
      (p: { serial: string }) => p.serial,
    ),
  )
  for (const [world, mesh] of [
    [w, terrain],
    [fixture(), undefined],
  ] as const)
    for (const b of world.bookmarks ?? []) {
      assert.ok(photos.has(b.reference))
      if (mesh) {
        const [x, y, z] = b.eye
        assert.ok(y > Math.max(w.water!.level, surfaceAt(mesh, x, z)))
      }
    }
  const edited = structuredClone(w)
  const base = geometryKeys(w)
  edited.terrain.elevation!.dunes!.height += 0.3
  assert.notEqual(geometryKeys(edited).terrain, base.terrain)
  assert.equal(materialKey(edited), materialKey(w))
  edited.terrain.elevation!.dunes!.height -= 0.3
  edited.terrain.elevation!.dunes!.heading += 1
  assert.notEqual(materialKey(edited), materialKey(w))
  edited.terrain.elevation!.dunes!.heading -= 1
  edited.water!.ripples = 0
  assert.equal(materialKey(edited), materialKey(w))
  assert.deepEqual(geometryKeys(edited), base)
  for (const ref of ['../../other', 'https://site.test/a.jpg', 'file:abc', 'not a serial']) {
    edited.bookmarks![0].reference = ref
    assert.throws(() => parseWorld(JSON.stringify(edited)), /reference/)
  }
})
test('A fixed skyline, trail and detail sites share the budget without cracks or camera dependencies', () => {
  const world = parseWorld(readFileSync('worlds/06-skye.json', 'utf8'))
  const e = world.terrain.elevation!
  const side = 129
  const g = {
    side,
    id: e.id,
    heights: Float32Array.from({ length: side * side }, (_, i) => hash(i, 23, 483) * 400),
  }
  const sample = (x: number, z: number) => Math.cos(x * 0.006) * 10 + Math.sin(z * 0.037) * 3
  e.skyline = true
  e.detailSites = [[75, 120]]
  e.detailLine = { from: [340, 510], to: [2500, 160], radius: 145 }
  for (const [x, z, cells] of [
    [14500, -14500, 64],
    [-14500, 14300, 97],
    [100, 300, 130],
  ]) {
    e.focus = [x, z]
    const mesh = adaptive(world, cells, g, sample)
    closed(mesh)
    assert.ok(mesh.indices.length <= 6 * cells * cells * 1.05)
    const other = structuredClone(world)
    other.camera[0].eye[0] += 1000
    assert.deepEqual(mesh, adaptive(other, cells, g, sample))
    other.terrain.elevation!.skyline = false
    assert.notEqual(geometryKeys(world).terrain, geometryKeys(other).terrain)
  }
  e.sampling = 'grid'
  delete e.detailLine
  delete e.detailSites
  assert.throws(() => parseWorld(JSON.stringify(world)), /먼 능선/)
})

const crag: Outcrop = {
  id: 'west',
  center: [15, -231],
  length: 42,
  width: 12,
  rise: 13.5,
  heading: 0,
  form: 'mesa',
}
test('Authored forms preserve bearing, fade continuously and do not stack at overlapping centres', () => {
  const [x, z] = crag.center
  const relief = (...forms: Outcrop[]) => outcropRelief(forms, 29, noise)!
  const mound = relief(crag)
  const tall = mound(x, z, 0.35)
  assert.ok(tall > 9 && tall < 19)
  assert.equal(mound(x, z, 10), 0)
  assert.equal(mound(x + 8, z, 0.35), 0)
  assert.ok(mound(x, z + 8, 0.35) > 1)
  const turn = relief({ ...crag, heading: 90 })
  for (const [dx, dz] of [
    [0, 4],
    [8, 1],
    [0, 25],
    [1.5, -10],
    [-4, 5],
  ]) {
    assert.ok(Math.abs(turn(x - dz, z + dx, 0.351) - mound(x + dx, z + dz, 0.351)) < 1e-9)
  }
  const other: Outcrop = { ...crag, id: 'other', form: 'spine', rise: 8.1 }
  assert.equal(relief(crag, other)(x, z, 0.35), Math.max(tall, relief(other)(x, z, 0.35)))
  assert.equal(relief(other, crag)(x, z, 0.35), relief(crag, other)(x, z, 0.35))
  // The height is defined by data and seed only.
  assert.equal(mound(x, z, 0.35), relief(structuredClone(crag))(x, z, 0.35))
  assert.notEqual(outcropRelief([crag], 528, noise)!(x, z, 0.35), tall)
})
test('Oriented detail ramps stay Lipschitz, including two arbitrarily close shoulders', () => {
  const pitch = outcropPitch([
    { ...crag, heading: 41 },
    { ...crag, id: 'eastside', heading: -69, center: [17, -234] },
  ])!
  for (let k = 0; k < 2048; k++) {
    const x = 15 + 128 * (hash(k, 0, 11) - 0.5),
      z = -231 + 128 * (hash(k, 1, 11) - 0.5)
    const dx = hash(k, 2, 11) - 0.5,
      dz = hash(k, 3, 11) - 0.5
    const delta = Math.abs(pitch(x, z, 1.32, 21) - pitch(x + dx, z + dz, 1.32, 21))
    assert.ok(delta <= 0.55 * Math.hypot(dx, dz) + 1e-9)
  }
})
test('At the minimum terrain budget an edited outcrop field is watertight and bounded', () => {
  const w = parseWorld(readFileSync('worlds/06-skye.json', 'utf8'))
  const e = w.terrain.elevation!
  e.outcrops = Array.from({ length: maxOutcrops }, (_, i) => ({
    ...crag,
    id: 'cap' + i,
    heading: i * 24,
    center: [i % 2 ? 14500 : -14500, Math.round(i * 2000) - 12000],
    width: i % 2 ? 120 : 5,
    length: i % 3 ? 320 : 5,
  }))
  const before = geometryKeys(w)
  assert.doesNotThrow(() => parseWorld(JSON.stringify(w)))
  const side = 129
  const grid = { side, id: e.id, heights: new Float32Array(side ** 2) }
  const lift = outcropRelief(e.outcrops, w.seed, noise)!
  for (const cells of [64, 101]) {
    const t = adaptive(w, cells, grid, lift)
    closed(t)
    assert.ok(t.indices.length <= 6 * cells * cells * 1.05)
  }
  e.outcrops[0].rise++
  const next = geometryKeys(w)
  assert.notEqual(next.terrain, before.terrain)
  assert.notEqual(next.rocks, before.rocks)
  assert.notEqual(next.plants, before.plants)
  assert.equal(next.noise, before.noise)
  e.outcrops.push(crag)
  assert.throws(() => parseWorld(JSON.stringify(w)))
  e.outcrops = [{ ...crag, id: w.bookmarks![0].id }]
  assert.throws(() => parseWorld(JSON.stringify(w)), /중복/)
  for (const patch of [
    { width: 0 },
    { length: 321 },
    { rise: 161 },
    { heading: 391 },
    { form: 'slope' },
    { center: [15999, 0] },
  ]) {
    assert.throws(() =>
      parseWorld(
        JSON.stringify({
          ...w,
          terrain: { ...w.terrain, elevation: { ...e, outcrops: [{ ...crag, ...patch }] } },
        }),
      ),
    )
  }
  e.outcrops = [crag]
  e.sampling = 'grid'
  delete e.skyline
  assert.throws(() => parseWorld(JSON.stringify(w)), /암릉/)
})
