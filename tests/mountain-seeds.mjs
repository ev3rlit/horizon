// Offline stress test. Keep the authored timing and refit only the height
// of the camera. Do not use the review seeds for this independent sweep.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  fitSurveyViews,
  parseWorld,
  scatter,
  serializeWorld,
  surfaceAt,
  surveyCamera,
  terrainMesh,
} from 'astra-engine/core'
import { readSurvey } from '../examples/compile.mjs'
import { prominence } from '../scripts/relief-prominence.mjs'

const w = parseWorld(await readFile('worlds/09-black-mountains.json', 'utf8'))
const grid = await readSurvey(w.terrain.elevation)
const original = terrainMesh(w, w.render.terrainCells, grid)
const seeds = [
  0,
  0xffffffff,
  ...Array.from({ length: 22 }, (_, i) => Math.imul(i + 1, 0x9e3779b1) >>> 0),
]
const checkScans = process.argv.includes('--scans')
  ? await (await import('./scarp-clearance.mjs')).scans()
  : undefined
const names = new Set()
const rows = []
let scannedViews = 0,
  aboveCliffs = 0
if (checkScans) {
  const { checks, affected } = checkScans(w, original).audit(w)
  scannedViews += checks
  aboveCliffs += affected
}
for (const seed of seeds) {
  const next = structuredClone(w)
  next.seed = seed
  const mesh = terrainMesh(next, next.render.terrainCells, grid)
  const rocks = scatter(next, mesh)
  const obstacles = checkScans?.(next, mesh)
  const fixed = parseWorld(serializeWorld(fitSurveyViews(next, original, mesh, rocks, obstacles?.top)))
  const clearance = obstacles?.audit(fixed)
  if (clearance) {
    scannedViews += clearance.checks
    aboveCliffs += clearance.affected
  }
  const shot = surveyCamera(fixed, mesh)
  assert.ok(!shot.outside && !shot.submerged && !shot.noDirection && shot.minimum.meters > 0.299)
  const marks = Math.min(...fixed.bookmarks.map(({ eye: [x, y, z] }) => y - surfaceAt(mesh, x, z)))
  assert.ok(marks > 0.199)
  const { budget, weights } = mesh.piedmont
  const { removed, gravel, fines, trapped, exported } = budget
  assert.ok(removed > 0 && Math.abs(1 - (gravel + fines + trapped + exported) / removed) < 1e-9)
  const active = [0, 0, 0, 0]
  for (let i = 0; i < weights.length; i += 4) {
    let best = 0,
      sum = 0
    for (let j = 0; j < 4; j++) {
      const v = weights[i + j]
      assert.ok(v >= 0 && v <= 1)
      if (v > weights[i + best]) best = j
      sum += v
    }
    assert.ok(Math.abs(sum - 1) < 1e-6)
    active[best]++
  }
  assert.ok(active.every((n) => n > 0))
  const heights = Float32Array.from({ length: 257 ** 2 }, (_, i) =>
    surfaceAt(mesh, 800 + 16 * (i % 257), -3376 + 16 * Math.floor(i / 257)),
  )
  names.add(createHash('sha256').update(heights).digest('hex'))
  const peaks = prominence(257, heights)
  rows.push({
    seed,
    ...clearance,
    rocks: rocks.length,
    triangles: mesh.indices.length / 3,
    above8: peaks.filter((v) => v >= 8).length,
    above25: peaks.filter((v) => v >= 25).length,
    minPath: +shot.minimum.meters.toFixed(3),
    minMark: +marks.toFixed(3),
  })
}
console.table(rows)
assert.equal(names.size, seeds.length)
if (checkScans) {
  assert.ok(aboveCliffs > 0, '검사 대상 시드에 카메라와 겹치는 암벽이 없습니다.')
  console.log('Scanned camera views', scannedViews, 'above transformed cliffs', aboveCliffs)
}
console.log(
  names.size,
  'distinct terrains. All fitted views, vertex fractions and sediment budgets passed.',
)
