// Measure the actual triangles, independent of rendering, against the
// 4 m inset. The data is an input, so this is a preservation test, not a
// claim of predictive accuracy on undocumented mountains.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import {
  parseWorld,
  readElevation,
  surfaceAt,
  terrainMesh,
  surveyCamera,
  substrateAt,
  flowArea,
  scatter,
  fitSurveyViews,
  serializeWorld,
} from 'astra-engine/core'
import { plate } from './mountain-review/plate.mjs'
import { prominence } from './relief-prominence.mjs'
import { readSurvey } from '../examples/compile.mjs'

const file = 'worlds/09-black-mountains.json'
const raw = await readFile(file, 'utf8')
const document = parseWorld(raw)
const target = process.env.OUT ?? 'artifacts/mountain-study'
await mkdir(target, { recursive: true })
const source = document.terrain.elevation
const base = await readSurvey(source)
const {
  center: [cx, cz],
  span,
  offset,
} = source.piedmont.inset
const f = 32000 / span
const pitch = span / (base.detail.side - 1)
const scale = document.terrain.relief / 1600
const digest = (b) => createHash('sha256').update(b).digest('hex')
const reference = (x, z) =>
  (readElevation(base.detail, (x - cx) * f, (z - cz) * f) +
    offset -
    source.datum -
    (x * source.grade[0] + z * source.grade[1]) * 0.001) *
  scale
const r = (n) => Math.round(n * 1000) / 1000
const quantile = (a, p) => r(a[Math.floor((a.length - 1) * p)])
const error = (a, b) => {
  const abs = a.map((v, i) => Math.abs(v - b[i])).sort((a, b) => a - b)
  return { mean: r(abs.reduce((u, v) => u + v, 0) / abs.length), p95: quantile(abs, 0.95) }
}
const points = [
  [-900, -2496],
  [1120, -2496],
  [3056, -2496],
  [-900, -3200],
  [1120, -3200],
  [3056, -3200],
]
// Each footprint is 512 m across. Sample one extra ring for slope.
function patch(height, ox, oz) {
  const n = 128,
    side = n + 2
  const values = Float32Array.from({ length: side * side }, (_, k) =>
    height(ox + pitch * ((k % side) - 65), oz + pitch * (Math.floor(k / side) - 65)),
  )
  const slopes = [],
    heights = []
  let peak = 0
  for (let j = 1; j <= n; j++)
    for (let i = j * side + 1; i <= j * side + n; i++) {
      heights.push(values[i])
      const dx = values[i + 1] - values[i - 1],
        dz = values[i + side] - values[i - side]
      slopes.push((Math.atan(Math.hypot(dx, dz) / (2 * pitch)) * 180) / Math.PI)
      if (
        values[i] > values[i - 1] &&
        values[i] > values[i + 1] &&
        values[i] > values[i - side] &&
        values[i] > values[i + side]
      )
        peak++
    }
  slopes.sort((a, b) => a - b)
  return {
    heights,
    stats: {
      x: ox,
      z: oz,
      slope50: quantile(slopes, 0.5),
      slope90: quantile(slopes, 0.9),
      relief: r(Math.max(...heights) - Math.min(...heights)),
      fourNeighbourPeaks: peak,
    },
  }
}

// Compare an angular ridgeline, not image pixels. Same rays, eye in
// absolute world metres and common clipping boundary in all cases.
const observers = [
  { eye: [570, 118, -2160], from: 67, to: 126 },
  { eye: [1040, 186, 430], from: 16, to: 105 },
]
const rays = 361
function skyline(height, { eye: [x, y, z], from, to }) {
  return Array.from({ length: rays }, (_, i) => {
    const a = ((from + ((to - from) * i) / (rays - 1)) * Math.PI) / 180
    const dx = Math.sin(a),
      dz = -Math.cos(a)
    let top = -Infinity
    for (let d = 32; d <= 6000; d += pitch) {
      const u = x + d * dx,
        v = z + d * dz
      if (Math.max(Math.abs(u - cx), Math.abs(v - cz)) >= span * 0.5 - 480) break
      top = Math.max(top, (height(u, v) - y) / d)
    }
    return (Math.atan(top) * 180) / Math.PI
  })
}
function divides({ heights }) {
  const peaks = prominence(257, heights)
  const groups = [8, 25, 60].map((threshold) => peaks.filter((x) => x >= threshold).length)
  return { above8m: groups[0], above25m: groups[1], above60m: groups[2], top5: peaks.slice(0, 5).map(r) }
}
function drainage(height) {
  const side = 257
  const heights = Float32Array.from({ length: side * side }, (_, k) =>
    height(800 + 16 * (k % side), -3376 + 16 * Math.floor(k / side)),
  )
  const area = flowArea(side, heights)
  const highFlow = area.map((n) => (n >= 64 ? 1 : 0))
  return { heights, highFlow }
}
// Six additional transect windows. Read separately from the 1 m source.
// The renderer never sees this CSV. This tests sampling and compression,
// not generalization to a different acquisition or a new mountain range.
const checks = await readFile('docs/references/black-check.csv', 'utf8')
const validation = Array.from({ length: 6 }, () => [])
for (const line of checks.trim().split(/\r?\n/).slice(1)) {
  const [window, x, z, h] = line.split(',').map(Number)
  assert.ok(Math.abs(x % 2) === 1 && Math.abs(z % 2) === 1 && Number.isFinite(h))
  validation[window - 1].push([
    x,
    z,
    (h + offset - source.datum - (x * source.grade[0] + z * source.grade[1]) * 0.001) * scale,
  ])
}
assert.ok(validation.every((points) => points.length === 256))
function checkHeight(height) {
  return validation.map((points) =>
    error(
      points.map(([x, z]) => height(x, z)),
      points.map(([, , h]) => h),
    ),
  )
}
const ref = points.map((p) => patch(reference, ...p))
const sky = observers.map((o) => skyline(reference, o))
const network = drainage(reference)
const results = []
const figures = {}
await mkdir(target + '/plates', { recursive: true })
async function figuresAt(name, height, highFlow) {
  const fields = plate(height, highFlow)
  for (const [key, data] of Object.entries(fields)) {
    const id = name + '-' + key + '.png'
    figures[id] = digest(data)
    await writeFile(target + '/plates/' + id, data)
  }
}
await figuresAt('input', reference, network.highFlow)
const baseCase = () => {
  const w = structuredClone(document),
    e = w.terrain.elevation
  e.incision = e.piedmont.deformation = e.piedmont.erosion = e.dunes.height = 0
  return w
}
const cases = [
  [
    'regional',
    (w) => {
      w.terrain.elevation.ridgeDetail = 0
    },
  ],
  [
    'sandstone',
    (w) => {
      const e = w.terrain.elevation
      delete e.piedmont
      e.biome = 'sandstone'
      e.ridgeDetail = 0.64
      e.incision = 16
      e.jointing = 0.95
    },
  ],
  ['survey', () => {}],
  [
    'sediment',
    (w) => {
      w.terrain.elevation.piedmont.erosion = source.piedmont.erosion
    },
  ],
  [
    'incision',
    (w) => {
      w.terrain.elevation.incision = source.incision
    },
  ],
  ...[0, 1, 2].map((n) => [
    'variant' + n,
    (w) => {
      Object.assign(w, structuredClone(document))
      w.seed += n
    },
  ]),
]
const baseline = terrainMesh(document, document.render.terrainCells, base)
await mkdir(target + '/worlds', { recursive: true })
for (const [name, setup] of cases) {
  const w = baseCase()
  setup(w)
  const world = parseWorld(JSON.stringify(w))
  const mesh = name === 'variant0' ? baseline : terrainMesh(world, world.render.terrainCells, base)
  // Align the copy offered for inspection. All scientific comparisons
  // below keep their *original*, fixed observers and footprints.
  const shot = name === 'variant0' ? world : fitSurveyViews(world, baseline, mesh, scatter(world, mesh))
  const output = serializeWorld(shot)
  await writeFile(target + '/worlds/' + name + '.json', output)
  const fitted = surveyCamera(parseWorld(output), mesh)
  assert.ok(fitted.minimum?.meters > 0 && !fitted.outside && !fitted.submerged && !fitted.noDirection)
  const bookmarkClearance = Math.min(
    ...shot.bookmarks.map(({ eye: [x, y, z] }) => y - surfaceAt(mesh, x, z)),
  )
  assert.ok(bookmarkClearance > 0.15)
  const height = (x, z) => surfaceAt(mesh, x, z)
  const samples = points.map((p) => patch(height, ...p))
  const patches = samples.map((p, i) => ({
    ...p.stats,
    heightMAE: error(p.heights, ref[i].heights).mean,
  }))
  const skylineDegrees = observers.map((o, i) => error(skyline(height, o), sky[i]))
  const { heights, highFlow } = drainage(height)
  await figuresAt(name, height, highFlow)
  let intersection = 0,
    union = 0
  for (let i = 0; i < highFlow.length; i++) {
    intersection += highFlow[i] & network.highFlow[i]
    union += highFlow[i] | network.highFlow[i]
  }
  const masks = [0, 0, 0, 0]
  let maxWeightError = 0
  if (mesh.piedmont)
    for (let z = -3520; z < 3520; z += 32)
      for (let x = -1440; x < 5600; x += 32) {
        const { rock, gravel, sand, earth } = substrateAt(mesh, x, z)
        const v = [rock, gravel, sand, earth]
        maxWeightError = Math.max(maxWeightError, Math.abs(1 - rock - gravel - sand - earth))
        masks[v.indexOf(Math.max(...v))]++
      }
  const { budget } = mesh.piedmont ?? {}
  const residual = budget?.removed
    ? Math.abs(1 - (budget.gravel + budget.fines + budget.trapped + budget.exported) / budget.removed)
    : 0
  const row = {
    name,
    seed: w.seed,
    triangles: mesh.indices.length / 3,
    patches,
    skylineDegrees,
    check1m: checkHeight(height),
    highFlowCells: highFlow.reduce((a, b) => a + b, 0),
    divides: divides({ heights }),
    d8Overlap: r(intersection / union),
    elevationHash: digest(heights),
    masks,
    maxWeightError,
    budget,
    residual,
    rawPath: surveyCamera(world, mesh),
    fittedPath: fitted,
    minimumBookmark: r(bookmarkClearance),
    worldSha256: digest(output),
  }
  assert.ok(row.triangles <= w.render.terrainCells ** 2 * 2 * 1.05)
  assert.ok(row.maxWeightError < 1e-6 && row.residual < 1e-9)
  results.push(row)
  console.log(
    name,
    'MAE (m)',
    patches.map((p) => p.heightMAE).join(' '),
    'sky p95 (deg)',
    skylineDegrees.map((s) => s.p95).join(' '),
    'D8 IoU',
    row.d8Overlap,
    'peaks ≥ 8/25/60m',
    row.divides.above8m,
    row.divides.above25m,
    row.divides.above60m,
    'masks',
    masks.join('/'),
  )
}
const variants = results.filter((r) => r.name.startsWith('variant'))
assert.equal(new Set(variants.map((v) => v.elevationHash)).size, variants.length)
assert.ok(variants.every((v) => v.masks.every((n) => n > 0)))
const survey = results.find((v) => v.name === 'survey')
const regional = results.find((v) => v.name === 'regional')
for (const i of [2, 5]) assert.ok(survey.patches[i].heightMAE < regional.patches[i].heightMAE)
assert.ok(survey.d8Overlap > regional.d8Overlap)
assert.ok(survey.check1m.every((p, i) => p.mean < regional.check1m[i].mean))
assert.ok(survey.divides.above25m === divides(network).above25m)
const report = {
  file,
  figures,
  checkSha256: digest(checks),
  inset1mError: checkHeight(reference),
  network: {
    x: 800,
    z: -3376,
    side: 257,
    step: 16,
    areaCells: 64,
    highFlowCells: network.highFlow.reduce((a, b) => a + b, 0),
    divides: divides(network),
  },
  documentSha256: digest(raw),
  pitch,
  observers,
  rays,
  reference: ref.map((p) => p.stats),
  results,
}
await writeFile(target + '/measurements.json', JSON.stringify(report, null, 2) + '\n')
