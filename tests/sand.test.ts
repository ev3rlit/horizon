import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  bedSize,
  cameraNear,
  contactSpan,
  crestSources,
  decodeElevation,
  geometryKeys,
  heightSampler,
  parseWorld,
  plumeLimit,
  plumeStride,
  redistributeSand,
  refineWindShadow,
  scatter,
  surfaceAt,
  terrainMesh,
  terrainProbe,
  trailField,
  windFrame,
  type TerrainMesh,
  type World,
} from '../src/engine/index'
import { materialKey, sceneKey } from '../src/three/scene-key'
import { footprints, packWakes } from '../src/three/occlusion'

const read = (id: string) => parseWorld(readFileSync('worlds/' + id + '.json', 'utf8'))
const rum = () => read('07-wadi-rum')
const namib = () => read('08-namib')
const grid = (w: World) => {
  const id = w.terrain.elevation!.id
  return decodeElevation(id, readFileSync('worlds/relief/' + id + '.r16.gz'))
}
const close = (a: number, b: number, error = 1e-7) => assert.ok(Math.abs(a - b) < error, a + ' vs ' + b)

function patch(n: number, step: number, fn: (x: number, z: number) => number): TerrainMesh {
  const row = 2 * n + 1
  const positions = new Float32Array(3 * row * row),
    indices = new Uint32Array(24 * n * n)
  let k = 0
  for (let j = 0; j < row; j++)
    for (let i = 0; i < row; i++) {
      const x = (i - n) * step,
        z = (j - n) * step,
        a = j * row + i
      positions.set([x, fn(x, z), z], 3 * a)
      if (i < row - 1 && j < row - 1) {
        indices.set([a, a + row, a + 1, a + 1, a + row, a + row + 1], k)
        k += 6
      }
    }
  return { positions, indices }
}

test('Live sand settings preserve geometry, bounds and shader identity. A wind turn invalidates both.', () => {
  const w = rum(),
    d = w.terrain.elevation!.dunes!
  const original = geometryKeys(w),
    scene = sceneKey(w),
    material = materialKey(w)
  Object.assign(d.transport!, { rippleSpacing: 0.36, rippleStrength: 0.5, deposition: 0, saltation: 0 })
  w.environment.wind = -12
  assert.equal(sceneKey(w), scene)
  assert.equal(materialKey(w), material)
  assert.deepEqual(geometryKeys(w), original)
  d.bankHeight = 0
  assert.notEqual(geometryKeys(w).terrain, original.terrain)
  assert.equal(materialKey(w), material)
  d.heading -= 90
  assert.notEqual(materialKey(w), material)
  assert.ok(cameraNear(w, true) < 0.32 && cameraNear(w, false) < 0.32)
  const sea = namib()
  delete sea.terrain.elevation!.dunes!.transport
  assert.notEqual(geometryKeys(sea).terrain, geometryKeys(namib()).terrain)
  assert.notEqual(materialKey(sea), materialKey(namib()))
  assert.equal(cameraNear(sea, true), 0.8)
  for (const key of ['rippleSpacing', 'rippleStrength', 'deposition', 'saltation']) {
    const doc = namib()
    Object.assign(doc.terrain.elevation!.dunes!.transport!, { [key]: -1 })
    assert.throws(() => parseWorld(JSON.stringify(doc)), new RegExp(key))
  }
  const coast = read('04-stokksnes')
  coast.terrain.elevation!.dunes!.transport = d.transport
  assert.throws(() => parseWorld(JSON.stringify(coast)), /dunes/)
  d.bankHeight = 4.1
  assert.throws(() => parseWorld(JSON.stringify(w)), /bankHeight/)
})

test('Wind-aligned horizons reject a ramp, shelter only the downwind toe and retain the broad DEM mask', () => {
  const site = rum().terrain.elevation!
  site.focus = [0, 0]
  const ridge = patch(128, 4, (x) => Math.max(0, 5 - Math.abs(x) * 0.5))
  for (const heading of [90, -90]) {
    site.dunes!.heading = heading
    const values = new Float32Array(257 * 257)
    values[0] = 0.72
    refineWindShadow(ridge, site, values)
    const mid = 257 * 128 + 128,
      dx = Math.sign(heading) * 4
    close(values[mid + dx], 1)
    close(values[mid - dx], 0)
    close(values[0], 0.72)
  }
  const plane = patch(128, 4, (x, z) => 0.31 * x + 0.17 * z)
  const mask = new Float32Array(257 * 257)
  refineWindShadow(plane, site, mask)
  assert.equal(mask.some(Boolean), false)
})

test('Crest emission follows resolved ridges, excludes clay, is seeded, and caps a broken surface', () => {
  const site = namib().terrain.elevation!
  site.focus = [0, 0]
  const d = site.dunes!
  d.heading = 90
  const ridge = patch(96, 4, (x) => 160 - 0.24 * Math.abs(x))
  const rows = crestSources(ridge, site, 7)
  assert.ok(rows.length / plumeStride > 240 && rows.length / plumeStride <= 320)
  assert.deepEqual(crestSources(ridge, site, 7), rows)
  assert.notDeepEqual(crestSources(ridge, site, 97), rows)
  for (let i = 0; i < rows.length; i += plumeStride) {
    const [x, y, z, gain, forward, back, travel, phase] = rows.subarray(i, i + plumeStride)
    close(x, 0)
    close(y, surfaceAt(ridge, x, z))
    assert.ok(gain > 0 && gain <= 1 && phase >= 0 && phase < 1)
    close(forward, back, 0.0001)
    assert.ok(travel >= 6 && travel < 13)
  }
  d.heading = 0
  assert.equal(crestSources(ridge, site, 7).length, 0)
  d.heading = 90
  d.playaLevel = 201
  assert.equal(crestSources(ridge, site, 7).length, 0)
  delete d.playaLevel
  const broken = patch(96, 4, (x) => 2 * Math.cos((x * Math.PI) / 8))
  const limited = crestSources(broken, site, 9)
  assert.equal(limited.length, plumeLimit * plumeStride)
  assert.ok(limited.every(Number.isFinite))
})

test('An isolated sand budget rotates with the wind and cannot fill a bank without a source', () => {
  const site = rum().terrain.elevation!
  delete site.trail
  site.outcrops = [{ ...site.outcrops![0], center: [0, 0], width: 14, length: 14, rise: 5 }]
  const d = site.dunes!
  for (const angle of [0, 90, 180, -90]) {
    const mesh = patch(72, 1, () => 0)
    d.heading = angle
    const { x, z } = windFrame(angle)
    const budget = redistributeSand(mesh, site)!
    close(budget.removed, budget.deposited, 1e-4)
    assert.ok(budget.removed > 20)
    assert.ok(surfaceAt(mesh, x * 11, z * 11) > 0.2)
    assert.ok(surfaceAt(mesh, -x * 11, -z * 11) < -0.05)
    assert.ok(budget.offsets.every((v) => v >= -0.481 && v <= d.bankHeight! + 0.0001))
  }
  const cliff = patch(72, 1, (x) => 2 * x)
  assert.equal(redistributeSand(cliff, site)!.deposited, 0)
  d.bankHeight = 0
  assert.equal(
    redistributeSand(
      patch(72, 1, () => 0),
      site,
    )!.removed,
    0,
  )
})

test('Wadi Rum balances signed volume on the actual non-uniform mesh, protects the trail and seats boulders', async () => {
  const w = rum(),
    site = w.terrain.elevation!,
    g = await grid(w)
  const mesh = terrainMesh(w, w.render.terrainCells, g)
  const { positions: p, indices: faces, sandBudget: budget, sandBed: bed } = mesh
  assert.ok(budget && bed)
  const before = structuredClone(w)
  delete before.terrain.elevation!.dunes!.bankHeight
  const original = terrainMesh(before, before.render.terrainCells, g)
  assert.deepEqual(faces, original.indices)
  // Independent integration over faces. The stored totals are accumulated per vertex.
  let net = 0,
    areaCount = 0
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i],
      b = faces[i + 1],
      c = faces[i + 2]
    const area =
      Math.abs(
        (p[3 * a] - p[3 * c]) * (p[3 * b + 2] - p[3 * c + 2]) -
          (p[3 * b] - p[3 * c]) * (p[3 * a + 2] - p[3 * c + 2]),
      ) / 2
    net += (area * (budget.offsets[a] + budget.offsets[b] + budget.offsets[c])) / 3
    areaCount += area
  }
  close(areaCount, 32000 ** 2, 0.001)
  close(net, budget.deposited - budget.removed, 0.000001)
  assert.ok(budget.deposited > 500 && Math.abs(net) / budget.deposited < 0.00005)
  const path = trailField(site.trail!)
  for (let i = 0; i < budget.offsets.length; i++) {
    const change: number = budget.offsets[i]
    assert.equal(change, p[i * 3 + 1] - original.positions[i * 3 + 1])
    if (change === 0) continue
    assert.ok(path.distance(p[i * 3], p[i * 3 + 2], path.width * 2) >= 1.76 * path.width)
  }
  const stones = scatter(w, mesh)
  let seated = 0
  for (const stone of stones) {
    if (!stone.support) continue
    seated++
    close(Math.hypot(...stone.support), 1)
    const [x, y, z] = stone.center
    assert.ok(stone.support[1] > 0.75 && y < surfaceAt(mesh, x, z))
  }
  assert.ok(seated > 50)
  assert.equal(bed.samples.length, 2 * bedSize ** 2)
  const focus = site.focus!
  for (let i = 0; i < bedSize ** 2; i += 379) {
    const x = focus[0] + (((i % bedSize) + 0.5) / bedSize - 0.5) * contactSpan
    const z = focus[1] + ((Math.floor(i / bedSize) + 0.5) / bedSize - 0.5) * contactSpan
    const y = bed.base + ((bed.samples[2 * i] * 256 + bed.samples[2 * i + 1]) / 65535) * bed.scale
    close(y, surfaceAt(mesh, x, z), bed.scale / 65535 + 0.0001)
  }
})

test('Namib keeps sub-centimetre crest reconstruction at a fixed triangle budget and clears a low lens', async () => {
  const w = namib(),
    g = await grid(w)
  const mesh = terrainMesh(w, w.render.terrainCells, g)
  assert.ok(mesh.indices.length / 3 <= 2 * 1.05 * w.render.terrainCells ** 2)
  assert.ok(mesh.crests && mesh.crests.length > 0 && !mesh.sandBed)
  const sample = heightSampler(w, g)
  let worst = 0,
    span = 0
  for (let i = -20; i <= 20; i++)
    for (let j = -20; j <= 20; j++) {
      const x = -1101 + 0.5 * i,
        z = -322 + 0.5 * j
      const p = terrainProbe(mesh, x, z)
      worst = Math.max(worst, Math.abs(p.bed - sample(x, z, 0.05)))
      span = Math.max(span, p.span)
    }
  assert.ok(worst < 0.01 && span < 0.6)
  const [x, y, z] = w.bookmarks!.find((b) => b.id === 'grains')!.eye
  assert.ok(y - surfaceAt(mesh, x, z) > cameraNear(w, false))
})

test('Projected boulder wakes keep AO, reverse with the wind and encode a signed slope', () => {
  const stones = [
    {
      id: 'a',
      center: [0, 0, 0] as [number, number, number],
      scale: [2, 1, 2] as [number, number, number],
      yaw: 0,
      tilt: 0,
    },
    {
      id: 'b',
      center: [15, 0, 17] as [number, number, number],
      scale: [5, 2, 6] as [number, number, number],
      yaw: 1,
      tilt: 0,
    },
  ]
  const data = { rocks: stones, plants: [] }
  const east = packWakes(data, [0, 0], 128, 90)
  const west = packWakes(data, [0, 0], 128, -90)
  assert.deepEqual(east, packWakes({ ...data, rocks: stones.toReversed() }, [0, 0], 128, 90))
  const ao = footprints(data, [0, 0])
  for (let k = 0; k < ao.length; k++) assert.equal(east[k * 4], ao[k])
  const channel = (img: Uint8Array, x: number, z: number, c: number) =>
    img[4 * ((512 + 8 * z) * 1024 + 512 + 8 * x) + c]
  assert.ok(channel(east, 3, 0, 1) > 175 && channel(east, -3, 0, 1) === 0)
  assert.ok(channel(west, -3, 0, 1) > 175 && channel(west, 3, 0, 1) === 0)
  assert.ok(channel(east, 2, 0, 2) < 128 && channel(east, 5, 0, 2) > 128)
  assert.ok(channel(east, 3, -0.5, 3) < 128 && channel(east, 3, 0.5, 3) > 128)
  assert.deepEqual([...east.slice(0, 4)], [0, 0, 128, 128])
})
