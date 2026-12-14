import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import {
  changedParts,
  compile,
  coverStride,
  fitSurveyViews,
  cameraAt,
  decodeElevation,
  geometryKeys,
  hash,
  heightSampler,
  parseWorld,
  pebbleCover,
  readElevation,
  routeSediment,
  scatter,
  serializeWorld,
  setPigment,
  substrateAt,
  surfaceAt,
  surveyCamera,
  terrainMesh,
  worldSchema,
  type ElevationGrid,
} from '../src/engine/index'
import { prepareSurvey, slopeTexture, surveyMapping } from '../src/engine/landform'
import { sceneKey, materialKey } from '../src/three/scene-key'

const world = () => parseWorld(readFileSync('worlds/09-black-mountains.json', 'utf8'))
const field = (n: number, f: (x: number, z: number) => number) =>
  Float32Array.from({ length: n * n }, (_, k) => f(k % n, Math.floor(k / n)))
const packed = (dir = '') => readFileSync('worlds/relief/' + dir + 'black.r16.gz')
const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b)
function balanced(result: ReturnType<typeof routeSediment>, pitch: number) {
  const { removed, gravel, fines, trapped, exported } = result.budget
  const sum = (v: Float32Array) => v.reduce((a, b) => a + b, 0) * pitch * pitch
  assert.ok(Object.values(result.budget).every((n) => Number.isFinite(n) && n >= 0))
  close(removed, gravel + fines + trapped + exported, 1e-9 * Math.max(1, removed))
  close(sum(result.gravel), gravel, 1e-6 * Math.max(1, gravel))
  close(sum(result.fines), fines, 1e-6 * Math.max(1, fines))
  close(sum(result.offsets) + trapped + exported, 0, 1e-6 * Math.max(1, removed))
  for (let i = 0; i < result.gravel.length; i++) {
    assert.ok(result.gravel[i] >= 0 && result.fines[i] >= 0)
    assert.ok(result.gravel[i] + result.fines[i] <= Math.min(pitch * 0.11, 4.5) + 1e-6)
  }
}

test('A salt flat has no fabricated outlet. A closed pit stores excess without a spike.', () => {
  const flat = routeSediment(
    15,
    field(15, () => -83),
    5,
    4,
    450,
  )
  assert.ok(flat.offsets.every((x) => x === 0))
  assert.equal(flat.budget.removed, 0)
  const h = field(31, (x, z) => 12 * Math.hypot(x - 15, z - 15))
  const bowl = routeSediment(31, h, 5, 3, 130)
  balanced(bowl, 5)
  assert.equal(bowl.budget.exported, 0)
  assert.ok(bowl.budget.trapped > 0)
  close(bowl.offsets[15 * 31 + 15], 0.55)
  const disabled = routeSediment(31, h, 5, 0, 130)
  assert.ok(disabled.offsets.every((x) => x === 0))
  assert.throws(() => routeSediment(31, h, 0, 1, 1))
  assert.throws(() => routeSediment(32, h, 5, 1, 1))
  assert.throws(() => routeSediment(31, h, 5, 1, 1, 1.1))
  h[6] = NaN
  assert.throws(() => routeSediment(31, h, 5, 1, 1))
})

test('A cliff feeding a sloping fan sorts two grain sizes without changing the material budget', () => {
  const n = 65,
    pitch = 10
  const h = field(n, (x, z) => Math.max(0, 8 - z) * 9 + (n - z) * 0.3 + 0.03 * Math.abs(x - n / 2))
  const result = routeSediment(n, h, pitch, 0.47, 180, 0.5)
  balanced(result, pitch)
  const mean = (a: Float32Array) =>
    a.reduce((s, v, k) => s + v * Math.floor(k / n), 0) / a.reduce((a, b) => a + b, 0)
  assert.ok(mean(result.fines) > mean(result.gravel) + 3)
  assert.ok(result.budget.exported > 0)
  assert.equal(routeSediment(n, h, pitch, 1, 120, 0).budget.gravel, 0)
  assert.equal(routeSediment(n, h, pitch, 1, 120, 1).budget.fines, 0)
  const transpose = routeSediment(
    n,
    field(n, (x, z) => h[x * n + z]),
    pitch,
    0.47,
    180,
    0.5,
  )
  for (let i = 0; i < n * n; i++)
    close(transpose.offsets[i], result.offsets[(i % n) * n + Math.floor(i / n)], 1e-5)
})

test('A seeded coordinate change fixes the boundary, is repeatable and has positive local area', () => {
  const original = surveyMapping(708, 0, hash)
  const maps = [0, 19, 1029, 4294967295].map((seed) => surveyMapping(seed, 1, hash))
  const repeat = surveyMapping(19, 1, hash)
  assert.notDeepEqual(maps[0](100, 100), maps[1](100, 100))
  for (let z = -16000; z <= 16000; z += 250)
    for (let x = -16000; x <= 16000; x += 250) {
      assert.deepEqual(original(x, z), [x, z])
      assert.deepEqual(repeat(x, z), maps[1](x, z))
      for (const map of maps) {
        const [u, v] = map(x, z)
        if (Math.max(Math.abs(x), Math.abs(z)) === 16000) assert.deepEqual([u, v], [x, z])
        const [a, b] = map(x + 1, z),
          [c, d] = map(x, z + 1)
        assert.ok((a - u) * (d - v) - (b - v) * (c - u) > 0.65)
        assert.ok(Math.max(Math.abs(u - x), Math.abs(v - z)) <= 444)
      }
    }
})

test('Stream-power evolution responds to seed independently of coordinate change and leaves a closed flat alone', () => {
  const w = world()
  const e = w.terrain.elevation!,
    layer = e.piedmont!
  delete layer.inset
  layer.deformation = 0
  e.incision = 35
  const n = 129
  const raw = {
    id: e.id,
    side: n,
    heights: field(n, (x, z) => (x < 40 ? -83 : (x - 40) * 12 + 20 * Math.abs(z - 55))),
  }
  const before = raw.heights.slice()
  const a = prepareSurvey(w, raw, hash).heights
  const b = prepareSurvey({ ...w, seed: w.seed + 1 }, raw, hash).heights
  assert.notDeepEqual(a, b)
  assert.deepEqual(raw.heights, before)
  assert.deepEqual(a, prepareSurvey(w, raw, hash).heights)
  for (let i = 0; i < a.length; i++) {
    if (i % n < 40 || i % n === n - 1 || i < n || i >= a.length - n) assert.equal(a[i], before[i])
    assert.ok(Math.abs(a[i] - before[i]) <= 35.001)
  }
  e.incision = 0
  assert.equal(prepareSurvey(w, raw, hash), raw)
})

test('Survey texture recovers a tilted plane with neutral curvature and no synthetic roughness', () => {
  const { texels, side } = slopeTexture(
    field(33, (x, z) => 0.5 * x - z),
    33,
    2,
  )
  assert.equal(side, 32)
  const inv = 1 / Math.hypot(0.25, 0.5, 1)
  for (let i = 0; i < texels.length; i += 4) {
    close((texels[i] - 128) / 127, -0.25 * inv, 0.004)
    close((texels[i + 1] - 128) / 127, 0.5 * inv, 0.004)
    assert.equal(texels[i + 2], 128)
    assert.equal(texels[i + 3], 0)
  }
})

test('The high-resolution inset has its own limit, datum, sampling and continuous edge transition', async () => {
  const bytes = gzipSync(Buffer.alloc(8))
  const detail = await decodeElevation(
    'black',
    bytes,
    gzipSync(Buffer.from([0, 0, 1, 0, 0, 32, 255, 255])),
  )
  assert.deepEqual([...detail.detail!.heights], [-256, -255.96875, 0, 1791.96875])
  await assert.rejects(decodeElevation('black', bytes, gzipSync(Buffer.alloc(17))), /정사각형/)
  await assert.rejects(
    decodeElevation('black', bytes, gzipSync(Buffer.alloc(2 * 2049 ** 2 + 1))),
    /2049/,
  )
  const w = world(),
    site = w.terrain.elevation!,
    layer = site.piedmont!
  site.incision = layer.deformation = 0
  site.ridgeDetail = 1
  const grid: ElevationGrid = { id: 'black', side: 5, heights: field(5, () => 15) }
  assert.throws(() => heightSampler(w, grid), /정밀 표고/)
  grid.heights.fill(15)
  const full = { ...grid, detail: { side: 65, heights: field(65, () => 20) } }
  const sample = heightSampler(w, full)
  const {
    center: [cx, cz],
    span,
    offset,
  } = layer.inset!
  close(sample(cx, cz), 20 + offset - site.datum)
  close(sample(cx + span / 2, cz), 15 - site.datum)
  close(sample(cx + span / 2 - 0.001, cz), 15 - site.datum, 1e-6)
  close(sample(cx, cz, 100), 15 - site.datum)
  site.ridgeDetail = 0
  close(heightSampler(w, full)(cx, cz), 15 - site.datum)
})

test('World edits distinguish uniform updates, moving gravel and regenerating catchments', () => {
  const w = world(),
    layer = w.terrain.elevation!.piedmont!
  const keys = geometryKeys(w),
    scene = sceneKey(w),
    material = materialKey(w)
  setPigment(w, 'earth', '#776655')
  layer.contrast = 0.13
  layer.cracks = 0.25
  layer.varnish = 0.19
  assert.deepEqual(geometryKeys(w), keys)
  assert.equal(sceneKey(w), scene)
  layer.pebbles = 6
  assert.deepEqual(geometryKeys(w), keys)
  assert.notEqual(sceneKey(w), scene)
  assert.equal(materialKey(w), material)
  for (const key of ['deformation', 'gravelShare', 'erosion', 'runout', 'basinLevel'] as const) {
    const before = geometryKeys(w)
    layer[key] += 0.01
    const changed = changedParts(geometryKeys(w), before)
    assert.ok(changed.rocks && changed.terrain)
    assert.equal(materialKey(w), material)
  }
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
  layer.inset!.center[0] = 14500
  assert.ok(!worldSchema.safeParse(w).success)
  layer.inset!.center[0] = 2096
  w.terrain.elevation!.biome = 'sandstone'
  assert.ok(!worldSchema.safeParse(w).success)
  w.terrain.elevation!.biome = 'piedmont'
  delete w.terrain.elevation!.dunes!.transport
  assert.ok(!worldSchema.safeParse(w).success)
})

test('The Black Mountains deliver the pinned survey, stable rock fields and normalized substrates on actual triangles', async (t) => {
  const w = world(),
    e = w.terrain.elevation!
  const files = [packed(), packed('surround/'), packed('detail/')]
  assert.deepEqual(
    files.map((b) => createHash('sha256').update(gunzipSync(b)).digest('hex')),
    [
      'f0fd0e76314e86651513582b973b91b911fd5529a0e2650f133d72fdcf697f14',
      'd23809e012ef66a5ae6abcb66c921feb9c19f7502738deaa95ba75a82d8aa4b4',
      '452c5bb68cbd0770f33c426447f07a114758c6538978d9cfe73fd2f334419616',
    ],
  )
  const grid = await decodeElevation(e.id, files[0], files[2])
  const wide = await decodeElevation(e.id + '-surround', files[1])
  assert.deepEqual([grid.side, wide.side, grid.detail!.side], [1025, 641, 2049])
  const datum = readElevation(grid.detail!, 0, 0)
  const { terrain: mesh, rocks } = compile(w, w.render.terrainCells, grid, wide)
  assert.ok(mesh.surround && mesh.branches)
  assert.ok(mesh.indices.length / 3 <= 2 * 1.05 * w.render.terrainCells ** 2)
  assert.ok(mesh.positions.every(Number.isFinite))
  close(readElevation(grid.detail!, 0, 0), datum)
  assert.equal(mesh.reliefDetail!.texels.length, 2048 ** 2 * 4)
  assert.equal(mesh.reliefDetail!.uv.length, (mesh.positions.length / 3) * 2)
  assert.ok(mesh.reliefDetail!.uv.every(Number.isFinite))
  assert.ok(mesh.piedmont)
  const { weights, offsets, budget } = mesh.piedmont
  assert.equal(offsets.length, mesh.positions.length / 3)
  assert.equal(weights.length, offsets.length * 4)
  assert.ok(weights.every((v) => v >= 0 && v <= 1))
  assert.ok(offsets.some((x) => x < -0.3) && offsets.some((x) => x > 0.3))
  assert.ok(budget.gravel > 0 && budget.fines > 0 && budget.exported > 0 && budget.trapped > 0)
  close((budget.gravel + budget.fines + budget.trapped + budget.exported) / budget.removed, 1, 1e-9)
  const masks = new Set<number>()
  for (let z = -3460; z < 3460; z += 105)
    for (let x = -1100; x <= 5200; x += 96) {
      const { rock, gravel, sand, earth, offset } = substrateAt(mesh, x, z)!
      const v = [rock, gravel, sand, earth]
      assert.ok(v.every((x) => x >= -1e-6 && x <= 1.000001))
      close(rock + gravel + sand + earth, 1)
      assert.ok(Number.isFinite(offset))
      masks.add(v.indexOf(Math.max(...v)))
    }
  assert.equal(masks.size, 4)
  assert.throws(() => substrateAt(mesh, Infinity, 0))
  assert.throws(() => substrateAt(mesh, 0, 16001))
  assert.equal(substrateAt({ positions: mesh.positions }, 0, 0), undefined)
  assert.ok(rocks.length > 400 && rocks.length < w.rocks!.reduce((s, v) => s + v.count, 0))
  assert.deepEqual(scatter(w, mesh), rocks)
  for (const {
    center: [x, y, z],
    scale,
    support,
  } of rocks) {
    const depth = surfaceAt(mesh, x, z) - y
    assert.ok(depth > 0 && depth < scale[1] * 0.37)
    assert.ok(support && support[1] > 0.74)
    close(Math.hypot(...support), 1)
  }
  await t.test('Camera and field positions stay above the bed', () => {
    const path = surveyCamera(w, mesh)
    assert.ok(path.minimum && path.minimum.meters > 3, JSON.stringify(path.minimum))
    assert.equal(path.outside, null)
    assert.equal(path.submerged, null)
    assert.equal(path.noDirection, null)
    const marks = w.bookmarks!
    for (const {
      id,
      eye: [x, y, z],
    } of marks)
      assert.ok(y - surfaceAt(mesh, x, z) > 0.15, id)
  })
  await t.test(
    'A gravel density edit preserves the positions, sizes and orientation of retained clasts',
    () => {
      const { focus: [x, z] = [0, 0] } = e
      const dense = pebbleCover(w, mesh, true)!
      const rows = () => {
        const rows = new Map<string, Float32Array>()
        for (let i = 0; i < dense.count; i++) {
          const data = dense.values.slice(i * coverStride, (i + 1) * coverStride)
          const [u, y, v, width, sx, sz, yaw, aspect] = data
          close(surfaceAt(mesh, u, v), y, 0.0001)
          assert.ok(width >= 0.0269 && width <= 0.165 && sx * sx + sz * sz <= 0.490001)
          assert.ok(yaw >= 0 && yaw <= 2 * Math.PI && aspect >= 0 && aspect <= 1)
          rows.set(u + ',' + v, data)
        }
        return rows
      }
      assert.ok(dense.update(x, z))
      assert.ok(dense.count > 350)
      const initial = rows()
      assert.equal(dense.count, initial.size)
      assert.equal(dense.update(x, z), false)
      dense.update(x + 4, z)
      assert.equal(dense.builds, 7)
      let survivors = 0
      for (const [key, value] of rows())
        if (initial.has(key)) {
          assert.deepEqual(value, initial.get(key))
          survivors++
        }
      assert.ok(survivors > initial.size * 0.65)
      dense.update(260, 1820)
      dense.update(x, z)
      assert.deepEqual(rows(), initial)
      const edit = structuredClone(w)
      edit.terrain.elevation!.piedmont!.pebbles = 5
      const sparse = pebbleCover(edit, mesh)!
      sparse.update(x, z)
      assert.ok(sparse.count > 0 && sparse.count < dense.count)
      for (let i = 0; i < sparse.count; i++) {
        const data = sparse.values.slice(i * coverStride, (i + 1) * coverStride)
        assert.deepEqual(data, initial.get(data[0] + ',' + data[2]))
      }
      edit.terrain.elevation!.piedmont!.pebbles = 0
      assert.equal(pebbleCover(edit, mesh), undefined)
      dense.update(-20000, 30000)
      assert.equal(dense.count, 0)
      assert.throws(() => dense.update(0, NaN))
    },
  )
  await t.test('Removing the detail binding also works with only a regional source', () => {
    const simple = structuredClone(w)
    const e = simple.terrain.elevation!
    delete e.piedmont!.inset
    e.incision = 0
    e.piedmont!.deformation = 0
    e.piedmont!.erosion = 0
    const patch = terrainMesh(simple, 65, { id: e.id, side: 65, heights: field(65, () => 10) })
    assert.equal(patch.reliefDetail, undefined)
    assert.ok(patch.piedmont?.offsets.every((x) => x === 0))
    assert.ok(patch.positions.every(Number.isFinite))
  })
})

test('A fitted survey lifts the whole shot over a new intervening ridge and clears blocks in saved views', () => {
  const w = world()
  const pose = (x: number) => ({
    eye: [x, 2, 0] as [number, number, number],
    target: [x + 10, 1, -5] as [number, number, number],
    fov: 41,
  })
  w.camera = [
    { at: 0, ...pose(-10) },
    { at: 2, ...pose(10) },
  ]
  w.bookmarks = [{ id: 'watch', label: '지상 관찰', frame: 2, ...pose(0) }]
  const before = structuredClone(w)
  const ground = (f: (x: number) => number) => ({
    positions: Float32Array.from([-10, 0, 10].flatMap((z) => [-10, 0, 10].flatMap((x) => [x, f(x), z]))),
  })
  const flat = ground(() => 0),
    newBed = ground((x) => (x === 0 ? 32 : 4))
  const out = fitSurveyViews(w, flat, newBed, [
    { center: [0, 32, 0], scale: [6, 3, 4], yaw: 0, tilt: 0, id: 'rock' },
  ])
  assert.deepEqual(w, before)
  assert.ok(surveyCamera(w, newBed).submerged)
  assert.equal(surveyCamera(out, newBed).submerged, null)
  assert.ok(out.bookmarks![0].eye[1] > 37)
  assert.ok(cameraAt(out.camera, 1).eye[1] > 37)
  for (const [i, key] of out.camera.entries()) {
    const k = w.camera[i]
    assert.equal(k.at, key.at)
    assert.equal(k.fov, key.fov)
    for (let j = 0; j < 3; j++) close(key.eye[j] - key.target[j], k.eye[j] - k.target[j])
  }
  assert.deepEqual(out, parseWorld(serializeWorld(out)))
})
