import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxMesh, planeMesh, sphereMesh } from '../src/host'
import { createRaster } from '../src/features/field/raster'
import {
  bakeMaterial,
  createSurfaceState,
  displaceMaterialMesh,
  environmentMaterial,
  materialAttributeField,
  materialChannelSampler,
  materialMeshAttributes,
  materialVertexMask,
  paintMaterialMesh,
  projectMaterialChannel,
  replayMaterialEnvironment,
  restoreSurfaceState,
  snapshotSurfaceState,
  surface,
  transferSurfaceMass,
} from '../src/features/material'

test('Mesh attributes measure inward thickness and exact contact inside a large triangle', () => {
  const sphere = sphereMesh('sphere', { radius: 0.5, segments: 16 })
  const terrain = planeMesh('ground', { width: 20, depth: 20 })
  const floor = { ...terrain, positions: terrain.positions.map((v, i) => (i % 3 === 1 ? -0.5 : v)) }
  const mask = materialMeshAttributes(sphere, { contact: floor, contactRangeM: 0.01 })
  assert.ok(mask.thicknessM.every((v) => Math.abs(v - 1) < 0.001))
  assert.ok(mask.contact.some((v) => v > 0.99))
  assert.ok(mask.height.every((h, i) => h > 0.001 || mask.contact[i] > 0.95))
  const plane = materialMeshAttributes(terrain, { materialIds: [0, 1] })
  assert.equal(Math.max(...plane.thicknessM), 0)
  assert.equal(Math.max(...plane.slope), 0)
  assert.equal(Math.min(...plane.boundary), 1)
  assert.throws(() => materialMeshAttributes(terrain, { materialIds: [0] }))
  const box = materialMeshAttributes(boxMesh('box'))
  assert.ok(box.thicknessM.every((n) => n > 0))
})

test('Mesh-space strokes project through UVs into real fields and displace only reached vertices', () => {
  const mesh = planeMesh('wood', { segments: 8 })
  const strokes = [{ center: [0, 0, 0] as const, radiusM: 0.25, value: 1 }]
  const paint = paintMaterialMesh(mesh, strokes)
  assert.deepEqual(paint, paintMaterialMesh(mesh, strokes))
  const depth = displaceMaterialMesh(mesh, paint, 0.1, 0)
  assert.equal(Math.max(...depth.positions.filter((_, i) => i % 3 === 1)), Math.fround(0.1))
  assert.equal(Math.max(...mesh.positions.filter((_, i) => i % 3 === 1)), 0)
  assert.ok(depth.normals.some((n, i) => n !== mesh.normals[i]))
  const mask = materialVertexMask(mesh, paint, 9, 9)
  assert.equal(mask[40], 1)
  assert.equal(mask[0], 0)
  const texture = materialAttributeField(mesh, paint, 9)
  const tile = bakeMaterial(surface.of({ roughness: texture }), { width: 9, height: 9, extentM: [2, 1] })
  assert.equal(tile.planes[1][4 * 40], 1)
  assert.equal(tile.planes[1][0], 0)
  const sample = materialChannelSampler(9, 9, mask)
  const normal = [0, 1, 0] as const
  assert.equal(
    projectMaterialChannel(sample, [0, 0.35, 0], normal, { mapping: 'triplanar', sizeM: 1 }),
    1,
  )
  assert.equal(projectMaterialChannel(sample, [0, 0.35, 0], normal, { mapping: 'xy', sizeM: 1 }), 0)
})

test('Weather, GAS and spatial events replay deterministically with optical wetting, drying and deposition', () => {
  const config = { width: 9, height: 9, dt: 1 }
  const events = [
    { tick: 1, kind: 'weather', rain: 0.3, humidity: 1, temperatureC: 10 },
    { tick: 1, kind: 'impact', at: [0.5, 0.5], radius: 0.25, amount: 0.9 },
    { tick: 1, kind: 'footprint', at: [0.5, 0.5], radius: 0.25, amount: 0.7 },
    { tick: 2, kind: 'gas', attribute: 'health', value: 0.65 },
    { tick: 3, kind: 'weather', rain: 0, snow: 0.15, temperatureC: -3 },
    { tick: 4, kind: 'heat', at: [0.5, 0.5], radius: 0.25, amount: 1 },
  ] as const
  const first = replayMaterialEnvironment(config, events, 2)
  assert.equal(first.inputs['gas.health'], 0.65)
  assert.ok(first.wetness.every((v) => v > 0.5))
  assert.ok(first.cracks[40] && first.damage[40] > 0.8)
  assert.ok(first.dirt[40] < 0.7 && first.erosion[40] > 0 && first.rust[40] > first.rust[0])
  const fourth = replayMaterialEnvironment(config, events, 4)
  assert.ok(fourth.snow[40] < fourth.snow[0])
  const replay = replayMaterialEnvironment(config, JSON.parse(JSON.stringify(events)), 4)
  assert.deepEqual(fourth.wetness, replay.wetness)
  assert.deepEqual(fourth.damage, replay.damage)
  const material = environmentMaterial(surface.of({ roughness: 0.8 }), first)
  assert.ok(bakeMaterial(material, { width: 2, height: 2, extentM: [1, 1] }).planes[1][3] > 0)
  const dry = replayMaterialEnvironment(
    config,
    [...events.slice(0, 1), { tick: 2, kind: 'weather', rain: 0, temperatureC: 36, humidity: 0 }],
    10,
  )
  assert.ok(dry.water.outflowKg > 0)
  assert.ok(dry.water.massKg < dry.water.inflowKg)
})

test('Inter-object transfers respect capacity, cell metric and ledger restoration', () => {
  const grid = { columns: 2, rows: 2, origin: [0, 0] as const, spacing: 1 }
  const a = createSurfaceState(createRaster(grid, Float32Array.of(2, 0, 0, 0)))
  const b = createSurfaceState(createRaster({ ...grid, spacing: 0.5 }))
  const { from, to, movedKg } = transferSurfaceMass(a, b, { fromCell: 0, toCell: 3, kg: 2, capacity: 1 })
  assert.equal(movedKg, 0.25)
  assert.equal(a.massKg, 2)
  assert.equal(from.massKg + to.massKg, a.massKg)
  assert.equal(to.amount.data[3], 1)
  assert.equal(restoreSurfaceState(snapshotSurfaceState(from)).massKg, 1.75)
  assert.equal(restoreSurfaceState(snapshotSurfaceState(to)).massKg, 0.25)
  assert.throws(() => transferSurfaceMass(a, a, { fromCell: 0, toCell: 3, kg: 2, capacity: 1 }))
})

test('UV brush replay evaluates the interior of a coarse face even when all vertices miss', async () => {
  const { materialMeshPaintMask } = await import('../src/features/material')
  const mesh = planeMesh('sheet')
  const mark = { center: [0, 0, 0] as const, radiusM: 0.08, value: 1 }
  assert.equal(Math.max(...paintMaterialMesh(mesh, [mark])), 0)
  const mask = materialMeshPaintMask(mesh, [mark], 11, 11)
  assert.equal(mask[60], 1)
  assert.equal(mask[59], 0)
  assert.equal(materialMeshPaintMask(mesh, [mark, { ...mark, mode: 'erase' }], 11, 11)[60], 0)
})

test('Erosion and subsequent settling preserve the combined mass of both sediment phases', async () => {
  const { advanceMaterialSediment } = await import('../src/features/material')
  const grid = { columns: 3, rows: 3, origin: [0, 0] as const, spacing: 1 }
  const bed = createSurfaceState(createRaster(grid, new Float32Array(9).fill(1)))
  const none = createSurfaceState(createRaster(grid))
  const wet = createSurfaceState(createRaster(grid, Float32Array.of(0, 0, 0, 0, 1, 0, 0, 0, 0)))
  const step = { dt: 1, erosionRate: 1, depositionRate: 1, carryingRatio: 1, diffusion: 0.15 }
  const first = advanceMaterialSediment(bed, none, wet, step)
  assert.ok(first.erosion.data[4] > 0.6)
  assert.ok(first.suspended.amount.data[1] > 0.05)
  const dry = advanceMaterialSediment(first.bed, first.suspended, none, step)
  assert.ok(dry.deposition.data[4] > 0)
  assert.ok(dry.suspended.massKg < first.suspended.massKg)
  assert.ok(Math.abs(dry.suspended.massKg + dry.bed.massKg - bed.massKg) < 1e-5)
  assert.deepEqual(restoreSurfaceState(snapshotSurfaceState(dry.bed)).amount.data, dry.bed.amount.data)
  assert.throws(() => advanceMaterialSediment(bed, first.suspended, wet, step))
})
