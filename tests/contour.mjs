// Measure the far contour in degrees, independently of the camera gate.
// The reference is a denser evaluation of this model, not field truth.
// Run after build:core. No network, browser, display or Three.js required.
import {
  parseWorld,
  terrainMesh,
  heightSampler,
  decodeElevation,
  terrainProbe,
  surfaceAt,
  trailGuide,
} from 'astra-engine/core'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const out = process.env.OUT || 'artifacts/contour'
const specification = {
  rays: 1536,
  start: 2200,
  stride: 12,
  distant: 3800,
  referenceSpacing: 4.5,
  eye: 1.8,
}
const { rays, start, stride, distant, referenceSpacing, eye } = specification
const azimuths = Array.from({ length: rays }, (_, i) => [
  Math.sin((i * 2 * Math.PI) / rays),
  -Math.cos((i * 2 * Math.PI) / rays),
])
const round = (n) => +n.toFixed(5)
function summary(a) {
  assert.ok(a.length && a.every(Number.isFinite))
  a.sort((a, b) => a - b)
  const pct = (p) => round(a[Math.ceil(p * a.length) - 1])
  return {
    count: a.length,
    mean: round(a.reduce((a, b) => a + b, 0) / a.length),
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    max: pct(1),
  }
}
function trace(x, z, get) {
  const base = get(x, z) + eye
  const edge = (origin, direction) =>
    Math.abs(direction) < 1e-12 ? Infinity : (Math.sign(direction) * 16000 - origin) / direction
  const samples = []
  for (const [dx, dz] of azimuths) {
    const end = Math.min(edge(x, dx), edge(z, dz))
    let top = -Infinity,
      where = 0
    for (let d = start; d < end; d += stride) {
      const slope = (get(x + d * dx, z + d * dz) - base) / d
      if (slope > top) {
        top = slope
        where = d
      }
    }
    assert.ok(where)
    samples.push({ elevation: (Math.atan(top) * 180) / Math.PI, where })
  }
  return samples
}
const report = { specification, units: 'm, degrees, rise/run', scenes: [] }
for (const key of ['06-skye', '07-wadi-rum']) {
  const file = await readFile('worlds/' + key + '.json', 'utf8')
  const w = parseWorld(file),
    e = w.terrain.elevation
  const guide = trailGuide(e.trail),
    cells = w.render.terrainCells
  const grid = await decodeElevation(e.id, await readFile('worlds/relief/' + e.id + '.r16.gz'))
  const sample = heightSampler(w, grid),
    exact = (x, z) => sample(x, z, referenceSpacing)
  const [x, , z] = w.camera[0].eye
  const origins = [[x, z], guide.point(19), guide.point(guide.length * 0.52)]
  const reference = origins.map((p) => trace(...p, exact))
  const scene = {
    key,
    sha256: createHash('sha256').update(file).digest('hex'),
    cells,
    origins,
    length: round(guide.length),
    cases: [],
  }
  for (const skyline of [false, true]) {
    const copy = structuredClone(w)
    copy.terrain.elevation.skyline = skyline
    const t = terrainMesh(copy, cells, grid)
    const bed = (x, z) => surfaceAt(t, x, z)
    const profiles = origins.map((origin, idx) => {
      const scan = trace(...origin, bed)
      const ref = reference[idx]
      const differences = scan.map((p, i) => Math.abs(p.elevation - ref[i].elevation))
      const far = differences.filter((_, i) => ref[i].where > distant)
      return { all: summary(differences), far: far.length ? summary(far) : null }
    })
    const station = (d) => bed(...guide.point(d))
    const pitch = [],
      grade = [],
      height = []
    for (let i = 0; i <= guide.length; i++) {
      const pt = guide.point(i)
      pitch.push(terrainProbe(t, ...pt).span)
      grade.push(Math.abs(station(i + 1.25) - station(i - 1.25)) / 2.5)
      height.push(Math.abs(station(i) - sample(...pt, 0.5)))
    }
    // Also check the price paid away from the ridge and footpath.
    const nearby = []
    for (let i = 0; i < rays; i += 6) {
      const [dx, dz] = azimuths[i]
      for (const d of [7, 15, 45, 100, 200, 465, 960, 1365]) {
        const u = x + dx * d,
          v = z + dz * d
        nearby.push(Math.abs(sample(u, v, Math.max(0.4, d * 0.0022)) - bed(u, v)))
      }
    }
    const triangles = t.indices.length / 3
    assert.ok(triangles <= 2 * cells * cells * 1.05)
    scene.cases.push({
      skyline,
      triangles,
      profiles,
      nearby: summary(nearby),
      path: { pitch: summary(pitch), grade: summary(grade), height: summary(height) },
    })
    console.log(
      key,
      skyline,
      triangles,
      'p95°',
      profiles.map((p) => p.all.p95),
      'near p95 m',
      summary(nearby).p95,
    )
  }
  const [before, after] = scene.cases
  assert.ok(after.profiles[0].all.p95 < before.profiles[0].all.p95)
  assert.ok(after.path.pitch.p95 <= before.path.pitch.p95)
  report.scenes.push(scene)
}
await mkdir(out, { recursive: true })
await writeFile(out + '/contour.json', JSON.stringify(report, null, 2) + '\n')
