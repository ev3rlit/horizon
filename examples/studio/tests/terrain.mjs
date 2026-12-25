// Measure the contact-height change separately from generation or draw time.
// This is a projection of rock centers, not a visibility or occlusion test.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PerspectiveCamera, Vector3 } from 'three'
import {
  parseWorld,
  terrainMesh,
  scatter,
  evaluate,
  frameTime,
  clipping,
  surveyCamera,
} from 'everlight-engine/core'

const path = 'examples/studio/worlds/00-rime.json'
const world = parseWorld(await readFile(path, 'utf8'))
const settings = [192, 384, 640]
const width = 1920,
  height = 800
const camera = new PerspectiveCamera(50, width / height, clipping.near, clipping.far)
const position = new Vector3(),
  check = new Vector3()
const surfaces = settings.map((cells) => {
  const terrain = terrainMesh(world, cells)
  const survey = surveyCamera(world, terrain)
  const stones = scatter(world, terrain)
  assert.equal(survey.outside, null)
  assert.equal(survey.submerged, null)
  assert.equal(survey.noDirection, null)
  return { cells, triangles: terrain.indices.length / 3, survey, stones }
})
function describe(samples) {
  if (!samples.length) return { n: 0 }
  samples.sort((a, b) => a - b)
  const p = (q) => Number(samples[Math.ceil(q * samples.length) - 1].toFixed(4))
  return { n: samples.length, p50: p(0.5), p95: p(0.95), max: p(1) }
}
function pixels(samples) {
  return {
    ...describe(samples),
    over1: samples.filter((x) => x > 1).length,
    over5: samples.filter((x) => x > 5).length,
  }
}
function project(center, focal) {
  position.fromArray(center).applyMatrix4(camera.matrixWorldInverse)
  const depth = -position.z
  if (depth < camera.near || depth > camera.far) return
  const u = width / 2 + (focal * position.x) / depth
  const v = height / 2 - (focal * position.y) / depth
  if (u < 0 || v < 0 || u >= width || v >= height) return
  // Cross-check pixel arithmetic against the actual Three projection.
  check.fromArray(center).project(camera)
  assert.ok(
    Math.max(Math.abs(((1 + check.x) * width) / 2 - u), Math.abs(((1 - check.y) * height) / 2 - v)) <
      1e-7,
  )
  return { u, v, meters: position.length() }
}
function compare(coarse, fine) {
  assert.equal(fine.stones.length, coarse.stones.length)
  const meters = coarse.stones.map((a, i) => {
    const b = fine.stones[i]
    const [x, , z] = a.center
    assert.deepEqual({ ...a, center: [x, b.center[1], z] }, b)
    return Math.abs(a.center[1] - b.center[1])
  })
  const both = [],
    first = [],
    byDistance = { lt50: [], lt150: [], lt500: [], gte500: [] }
  let coarseOnly = 0,
    fineOnly = 0,
    worst
  const frames = fine.survey.frames
  for (let frame = 0; frame < frames; frame++) {
    const { pose } = evaluate(world, frameTime(frame))
    camera.fov = pose.fov
    camera.position.set(...pose.eye)
    camera.lookAt(...pose.target)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    const focal = height / 2 / Math.tan((pose.fov * Math.PI) / 360)
    for (let i = 0; i < meters.length; i++) {
      const a = project(coarse.stones[i].center, focal),
        b = project(fine.stones[i].center, focal)
      if (a && b) {
        const delta = Math.hypot(a.u - b.u, a.v - b.v)
        const d = b.meters
        both.push(delta)
        if (frame === 0) first.push(delta)
        byDistance[d < 50 ? 'lt50' : d < 150 ? 'lt150' : d < 500 ? 'lt500' : 'gte500'].push(delta)
        if (!worst || delta > worst.pixels)
          worst = { id: fine.stones[i].id, frame, pixels: delta, vertical: meters[i], from: a, to: b }
      } else if (a) coarseOnly++
      else if (b) fineOnly++
    }
  }
  assert.equal(
    both.length,
    Object.values(byDistance).reduce((n, v) => n + v.length, 0),
  )
  assert.ok(first.length && both.length > first.length)
  return {
    cells: [coarse.cells, fine.cells],
    frames,
    verticalMeters: describe(meters),
    bothPx: pixels(both),
    firstPx: pixels(first),
    distancePx: Object.fromEntries(
      Object.entries(byDistance).map(([band, samples]) => [band, pixels(samples)]),
    ),
    coarseOnly,
    fineOnly,
    worst,
  }
}
const result = {
  path,
  seed: world.seed,
  width,
  height,
  clipping,
  surfaces: surfaces.map(({ cells, triangles, survey }) => ({ cells, triangles, survey })),
  comparisons: [compare(surfaces[0], surfaces[1]), compare(surfaces[1], surfaces[2])],
}
const output = process.env.OUT || 'artifacts/terrain'
await mkdir(output, { recursive: true })
await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n')
for (const row of result.comparisons)
  console.log(row.cells, row.verticalMeters, row.bothPx, row.distancePx)
