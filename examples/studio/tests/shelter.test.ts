import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import {
  decodeElevation,
  evaluate,
  geometryKeys,
  parseWorld,
  scatter,
  terrainMesh,
  surveyCamera,
  surfaceAt,
} from '../../../packages/engine/src/index'
import { shelterGrid, vertexShelter } from '../../../packages/engine/src/shelter'
import { materialKey, sceneKey } from '../../../src/three/scene-key'

const fixture = () => parseWorld(readFileSync('examples/studio/worlds/05-landmannalaugar.json', 'utf8'))

test('Shelter vanishes for a plane and changes sign between a basin and a peak', () => {
  const side = 33
  const grid = {
    id: 'plane',
    side,
    heights: Float32Array.from(
      { length: side ** 2 },
      (_, i) => 7 * (i % side) - 5 * Math.floor(i / side) + 123,
    ),
  }
  assert.ok(shelterGrid(grid).every((v) => v === 0))
  const center = 16 * side + 16
  grid.heights[center] -= 100
  const basin = shelterGrid(grid)
  assert.ok(basin[center] > 0 && basin[center] <= 1 && basin[center - 1] < 0)
  const points = vertexShelter(grid, new Float32Array([0, 0, 0, 16000, 1000, 16000, -500, 32, 0]))
  assert.equal(points[0], basin[center])
  assert.equal(points[1], 0)
  assert.ok(Math.abs(points[2] - (basin[center] + basin[center - 1]) / 2) < 1e-6)
  grid.heights[center] += 200
  assert.equal(shelterGrid(grid)[center], -basin[center])
})

test('Azimuth, dip, band spacing, strength, drift and snowline are live uniforms', () => {
  const w = fixture(),
    next = structuredClone(w)
  next.terrain.snowLine += 130
  next.terrain.snowDrift = 0.335
  Object.assign(next.terrain.strata!, { dip: -13, heading: 78, period: 37, strength: 0.24 })
  const frame = evaluate(next, 13)
  assert.deepEqual(frame.strata, next.terrain.strata)
  assert.equal(frame.snowDrift, 0.335)
  assert.equal(frame.snowLine, next.terrain.snowLine)
  assert.deepEqual(geometryKeys(next), geometryKeys(w))
  assert.equal(sceneKey(next), sceneKey(w))
  assert.equal(materialKey(next), materialKey(w))
  next.terrain.strata!.oxide = '#0c243e'
  assert.equal(evaluate(next, 13).pigments.oxide, '#0c243e')
  assert.equal(sceneKey(next), sceneKey(w))
  assert.equal(materialKey(next), materialKey(w))
  delete next.terrain.strata
  assert.notEqual(sceneKey(next), sceneKey(w))
  assert.notEqual(materialKey(next), materialKey(w))
  assert.deepEqual(geometryKeys(next), geometryKeys(w))
  delete next.terrain.snowDrift
  assert.notEqual(geometryKeys(next).terrain, geometryKeys(w).terrain)
  for (const [key, value] of [
    ['dip', 89.99],
    ['period', 0],
    ['strength', 1.1],
    ['oxide', 'invalid'],
  ]) {
    const d = structuredClone(w)
    Object.assign(d.terrain.strata!, { [key]: value })
    assert.throws(() => parseWorld(JSON.stringify(d)), /strata/)
  }
})

test('Four highland tiles form a finite, bounded surface along the entire authored route', async () => {
  const w = fixture()
  const packed = readFileSync('examples/studio/worlds/relief/landmannalaugar.r16.gz')
  assert.equal(
    createHash('sha256').update(gunzipSync(packed)).digest('hex'),
    '5ed1dad7da3bdadc94b15fd63cd7bf35728b813b4527b3d5225779ca7a42e64e',
  )
  const grid = await decodeElevation('landmannalaugar', packed)
  assert.equal(grid.side, 1025)
  assert.ok(grid.heights.every((h) => h >= 424 && h <= 1272))
  const mesh = terrainMesh(w, w.render.terrainCells, grid)
  assert.equal(mesh.shelter!.length, mesh.positions.length / 3)
  assert.ok(mesh.shelter!.every((x) => x >= -1 && x <= 1))
  assert.ok(mesh.shelter!.some((x) => x > 0.5) && mesh.shelter!.some((x) => x < -0.5))
  const report = surveyCamera(w, mesh)
  assert.equal(report.outside, null)
  assert.equal(report.submerged, null)
  assert.ok(report.minimum!.meters > 3)
  const stones = scatter(w, mesh)
  for (let frame = 0; frame < report.frames; frame++) {
    const [x, y, z] = evaluate(w, frame / 24).pose.eye
    for (const {
      center: [a, b, c],
      scale,
    } of stones) {
      // The six fractured unit shapes fit a 0.8 m radius, yaw and tilt
      // preserve length, and max(scale) bounds anisotropic scaling.
      const bound = 0.8 * Math.max(...scale) + 2
      if ((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2 < bound ** 2)
        assert.fail('boulder clearance at ' + frame)
    }
  }
  const refs = new Set(
    JSON.parse(readFileSync('docs/references/terrain.json', 'utf8')).photos.map(
      (v: { serial: string }) => v.serial,
    ),
  )
  for (const { eye, reference } of w.bookmarks ?? []) {
    assert.ok(eye[1] > surfaceAt(mesh, eye[0], eye[2]))
    assert.ok(refs.has(reference))
  }
})
