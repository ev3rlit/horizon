import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import {
  parseWorld,
  terrainMesh,
  hash,
  heightAt,
  surfaceAt,
  decodeElevation,
  surveyCamera,
} from 'everlight-engine/core'
import os from 'node:os'
const worlds =
  process.argv.length > 2
    ? process.argv.slice(2)
    : [
        'examples/studio/worlds/03-krossa.json',
        'examples/studio/worlds/04-stokksnes.json',
        'examples/studio/worlds/05-landmannalaugar.json',
      ]
const out = process.env.OUT ?? 'artifacts/sampling'
await mkdir(out, { recursive: true })
const results = []
const samples = 16384
const radius = [
  [0, 40],
  [40, 300],
  [300, 1400],
  [1400, 4800],
  [4800, 8500],
  [8500, 14500],
]
function stats(error) {
  if (!error.length) return null
  error.sort((a, b) => a - b)
  return {
    n: error.length,
    p50: error[Math.ceil(error.length * 0.5) - 1],
    p95: error[Math.ceil(error.length * 0.95) - 1],
    rms: Math.sqrt(error.reduce((a, x) => a + x * x, 0) / error.length),
  }
}
for (const file of worlds) {
  const world = parseWorld(await readFile(file, 'utf8'))
  const { id, focus: [cx, cz] = [0, 0] } = world.terrain.elevation
  const grid = await decodeElevation(
    id,
    await readFile('examples/studio/worlds/relief/' + id + '.r16.gz'),
  )
  // Uniform by area in each annulus. No extrapolation outside the relief.
  const locations = radius.map(([a, b]) =>
    Array.from({ length: samples }, (_, i) => {
      const phase = hash(i, a, 14) * 2 * Math.PI
      const distance = Math.sqrt(a ** 2 + hash(i, a, 37) * (b ** 2 - a ** 2))
      const x = cx + distance * Math.cos(phase),
        z = cz + distance * Math.sin(phase)
      if (Math.max(Math.abs(x), Math.abs(z)) > 16000) return
      const y = heightAt(world, x, z, 0.125, grid)
      return { x, z, y }
    }).filter(Boolean),
  )
  const cells = world.render.terrainCells
  for (const sampling of ['grid', 'adaptive']) {
    world.terrain.elevation.sampling = sampling
    const start = performance.now()
    const mesh = terrainMesh(world, cells, grid)
    const buildMs = performance.now() - start
    const report = {
      id,
      sampling,
      cells,
      triangles: mesh.indices.length / 3,
      vertices: mesh.positions.length / 3,
      bytes:
        mesh.positions.byteLength +
        mesh.indices.byteLength +
        (mesh.branches?.byteLength ?? 0) +
        (mesh.shelter?.byteLength ?? 0),
      buildMs,
      survey: surveyCamera(world, mesh),
      heights: [],
    }
    assert.ok(report.triangles <= 2 * cells ** 2 * 1.05)
    for (const [k, points] of locations.entries()) {
      const error = [],
        mountain = [],
        land = []
      for (const { x, y, z } of points) {
        const residual = Math.abs(y - surfaceAt(mesh, x, z))
        assert.ok(Number.isFinite(residual))
        error.push(residual)
        if (y > 100) mountain.push(residual)
        if (y > (world.water?.level ?? -Infinity)) land.push(residual)
      }
      report.heights.push({
        distance: radius[k],
        error: stats(error),
        mountain: stats(mountain),
        land: stats(land),
      })
    }
    results.push(report)
    console.log(id, sampling, report.triangles, Math.round(report.buildMs), 'ms', report.survey.minimum)
    console.table(
      report.heights.map(({ distance, error, mountain, land }) => ({
        range: distance.join('–'),
        total: +error.rms.toFixed(3),
        dry: +land.rms.toFixed(3),
        mountain: mountain?.rms.toFixed(3),
        p95: mountain?.p95.toFixed(2),
      })),
    )
  }
}
const report = {
  cpu: os.cpus()[0].model,
  os: os.type() + ' ' + os.release(),
  node: process.version,
  samples,
  spacing: 0.125,
  results,
}
await writeFile(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
