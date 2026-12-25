// Compare modes at times and pixel centres not used to choose them.
// Reverse the sampling mesh to check whether the original visibility
// mask alone explains the result. Positions and lens are always identical.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  heightAt,
  hash,
  maxDetailSites,
  parseWorld,
  serializeWorld,
  surfaceAt,
  terrainMesh,
} from 'everlight-engine/core'
import { fit, safePath, highland, evaluateFit, samples } from '../scripts/fit/sites.mjs'
import { crossSection } from '../scripts/sections/terrain.mjs'
import { sha } from '../scripts/sequence/store.mjs'
const file = process.argv[2] ?? 'docs/references/worlds/crossing.json'
const target = process.argv[3] ?? 'docs/references/worlds/crossing-detail.json'
const out = process.env.OUT ?? 'artifacts/crossing'
const text = await readFile(file, 'utf8')
const { output, report } = await fit(text, { compareShift: true, line: true })
assert.equal(output, await readFile(target, 'utf8'))
const world = parseWorld(text)
const refined = parseWorld(output)
const grid = await highland(world)
const duration = world.camera.at(-1).at
const build = (doc) => terrainMesh(doc, doc.render.terrainCells, grid)
const variants = report.plans.map(({ label, focus, detailSites, detailLine, triangles }) => {
  const doc = structuredClone(world)
  const field = doc.terrain.elevation
  if (focus) field.focus = focus
  field.detailSites = detailSites
  if (detailLine) field.detailLine = detailLine
  assert.ok((detailSites?.length ?? 0) <= maxDetailSites)
  const serialized = serializeWorld(doc)
  const ground = build(parseWorld(serialized))
  assert.equal(ground.indices.length / 3, triangles)
  assert.ok(triangles <= report.requested * 1.05)
  if (label === report.chosen) {
    assert.deepEqual(parseWorld(serialized), refined)
    assert.equal(safePath(doc, ground).valid, true)
  }
  return { label, ground }
})
const base = variants[0].ground
const best = variants.find((t) => t.label === report.chosen).ground
const columns = 96,
  rows = 40,
  offset = 0.25,
  poses = 60
report.validation = { columns, rows, poses, offset, passes: [] }
for (const [support, ground] of [
  ['original', base],
  ['selected', best],
]) {
  const times = Array.from({ length: poses }, (_, i) => (duration * (i + offset)) / poses)
  const points = samples(world, grid, ground, times, columns, rows)
  const observed = variants.map(({ label, ground }) => ({
    label,
    ...evaluateFit(points, ground, duration),
  }))
  assert.equal(observed.length, 8)
  assert.ok(points.length > 10000)
  report.validation.passes.push({ support, kept: points.length, observed })
  console.table(observed.map((o) => ({ support, method: o.label, ...o.all })))
  const before = observed[0].all,
    after = observed.find((o) => o.label === report.chosen).all
  assert.ok(after.mean < before.mean && after.p95 < before.p95, 'retained samples did not improve')
  const pointPlan = observed.find((o) => o.label === 'anchored')
  const selected = observed.find((o) => o.label === report.chosen)
  assert.ok(after.p95 < pointPlan.all.p95)
  for (const [i, band] of selected.bySixth.entries())
    assert.ok(band.p95 < observed[0].bySixth[i].p95, 'worse than original at band ' + i)
}
// The old close-up around the original river bank is outside this shot.
// Quantify what it loses when the main focus moves toward the mountains.
const [x, z] = world.terrain.elevation.focus
const n = 16384,
  radius = 40
const centre = variants.map(({ label, ground }) => {
  let sum = 0,
    dry = 0
  for (let i = 0; i < n; i++) {
    const d = radius * Math.sqrt(hash(i, 0, 912)),
      a = hash(i, 0, 117) * 2 * Math.PI
    const u = x + d * Math.sin(a),
      v = z + d * Math.cos(a)
    const h = heightAt(world, u, v, report.spacing, grid)
    if (h < world.water.level) continue
    sum += (surfaceAt(ground, u, v) - h) ** 2
    dry++
  }
  assert.ok(dry > 0)
  return { label, dry, rms: Math.sqrt(sum / dry) }
})
report.offRoute = { x, z, n, radius, centre }
console.table(centre)
const selected = centre.find((p) => p.label === report.chosen)
assert.ok(selected.rms < 0.05, 'old foreground lost detail')
assert.equal(report.plans.find((p) => p.label === 'shifted').eligible, false)
const sight = (ground) => {
  const section = crossSection(world.camera[0], ground, world.water.level)
  const ranges = section.sight.map((p) => p?.[0] ?? -Infinity)
  const i = ranges.indexOf(Math.max(...ranges))
  return { row: i, point: section.sight[i], at195: section.sight[195] }
}
report.projected = { original: sight(base), selected: sight(best) }
assert.deepEqual(report.projected.original.point, [21123.36962, 1193.08507])
console.log('Visible central row', report.projected)
const sample = await readFile('examples/studio/worlds/00-rime.json', 'utf8')
await assert.rejects(fit(sample), /적응형/)
const roundTrip = structuredClone(world)
roundTrip.camera.at(-1).eye = roundTrip.camera[0].eye
await assert.rejects(fit(serializeWorld(roundTrip), { line: true }), /시작과 끝/)
const invalid = structuredClone(refined)
invalid.bookmarks[0].eye[1] = -5000
const check = safePath(invalid, best)
assert.equal(check.valid, false)
assert.ok(check.issues.includes(invalid.bookmarks[0].id))
assert.equal(sha(output), report.result)
await mkdir(out, { recursive: true })
await writeFile(join(out, 'fit.json'), JSON.stringify(report, null, 2) + '\n')
console.log('OK', report.source, report.result)
