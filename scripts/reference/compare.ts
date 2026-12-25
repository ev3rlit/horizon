// Validate stored artifacts, not a second in-memory render. This can run without Blender.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodePfm, encodePfm, preview, type Image } from '../../packages/reference/src/film'
import { walkway } from '../../packages/reference/src/fixtures'
import { readCycles } from './exr'
import { averageImage, comparePatch, integrateFloor, mean, region, rmse } from './metrics'
import { levels, regions, seeds, size, validation } from './protocol'
import { type RenderRecord, sha256, sourceHash } from './record'
import { viewer } from './viewer'

function verified(path: string, expected: string) {
  const bytes = readFileSync(path)
  assert.equal(sha256(bytes), expected, 'Digest mismatch: ' + path)
  return bytes
}
function save(name: string, image: Image) {
  writeFileSync(join(validation, name + '.pfm'), encodePfm(image))
  writeFileSync(join(validation, name + '.png'), preview(image))
}
const cycleDir = join(validation, 'cycles')
const cycles = JSON.parse(readFileSync(join(cycleDir, 'cycles.json'), 'utf8')) as {
  settings: Record<string, number | string | boolean>
  source: string
  runs: { seed: number; file: string; sha256: string }[]
}
assert.equal(cycles.source, sha256(readFileSync('scripts/reference/cycles.py')), 'Stale Cycles script')
assert.equal(cycles.runs.length, 8)
assert.equal(new Set(cycles.runs.map((r) => r.seed)).size, 8)
assert.equal(cycles.settings.samples, 1024)
assert.equal(cycles.settings.pixel_filter_type, 'BOX')
assert.equal(cycles.settings.use_denoising, false)
assert.equal(cycles.settings.use_adaptive_sampling, false)
assert.equal(cycles.settings.sample_clamp_direct, 0)
assert.equal(cycles.settings.sample_clamp_indirect, 0)
const references = cycles.runs.map(({ file, seed, sha256: hash }) => {
  assert.equal(file, 'walkway-' + seed + '.exr')
  const image = readCycles(verified(join(cycleDir, file), hash))
  const lamp = 3 * (30 * size.width + 90)
  assert.ok(Math.abs(image.rgb[lamp] - 14) < 0.001, 'Unexpected lamp radiance or row convention')
  assert.equal(image.rgb[3 * (size.width - 1)], 0, 'Unexpected environment emission')
  return image
})
const target = averageImage(references)
const source = sourceHash()
const sceneHash = sha256(JSON.stringify(walkway().data))
const runs = seeds.map((seed) => {
  const dir = join(validation, 'everlight', String(seed))
  const stats = JSON.parse(readFileSync(join(dir, 'stats.json'), 'utf8')) as RenderRecord
  assert.equal(stats.seed, seed)
  assert.equal(stats.sceneHash, sceneHash)
  assert.equal(stats.code.source, source, 'Stale reference implementation')
  assert.equal(stats.mode, 'path')
  assert.equal(stats.spp, 1024)
  assert.equal(stats.rays.camera, size.width * size.height * stats.spp)
  assert.equal(stats.nonFinite, 0)
  assert.ok(stats.maxPassError < 1e-10)
  function load(name: string) {
    const file = name + '.pfm'
    const image = decodePfm(verified(join(dir, file), stats.files[file]))
    assert.equal(image.width, size.width)
    assert.equal(image.height, size.height)
    return image
  }
  const total = load('radiance'),
    direct = load('direct'),
    indirect = load('indirect'),
    emission = load('emission')
  let maxStoredPassError = 0
  for (let i = 0; i < total.rgb.length; i++) {
    const sum = direct.rgb[i] + indirect.rgb[i] + emission.rgb[i]
    maxStoredPassError = Math.max(maxStoredPassError, Math.abs(total.rgb[i] - sum))
  }
  // The four PFM passes have been individually rounded to float32.
  assert.ok(maxStoredPassError < 2e-6)
  const errors = levels.map((spp) => rmse(spp === stats.spp ? total : load('spp-' + spp), target))
  const { code, cpu, node, renderMs, peakRssKiB, rays, nonFinite, maxPassError } = stats
  return {
    total,
    direct,
    indirect,
    emission,
    errors,
    info: {
      seed,
      code,
      cpu,
      node,
      renderMs,
      peakRssKiB,
      rays,
      nonFinite,
      maxPassError,
      maxStoredPassError,
      sha256: stats.files['radiance.pfm'],
    },
  }
})
const image = averageImage(runs.map((run) => run.total))
const direct = averageImage(runs.map((run) => run.direct))
const emission = averageImage(runs.map((run) => run.emission))
const indirect = averageImage(runs.map((run) => run.indirect))
const convergence = levels.map((spp, i) => {
  const values = runs.map((run) => run.errors[i])
  return { spp, rmse: values, mean: mean(values) }
})
const ratio = convergence[2].mean / convergence[0].mean
const patches = Object.entries(regions).map(([name, rect]) => ({
  name,
  rect,
  ...comparePatch(
    runs.map((r) => region(r.total, rect).mean),
    references.map((r) => region(r, rect).mean),
  ),
}))
const coarse = integrateFloor(32),
  expected = integrateFloor(64)
const measured = region(direct, regions.floor).mean
const relativeError = Math.abs(measured / expected - 1)
const shadowMax = Math.max(...runs.map((r) => region(r.direct, regions.indirect).max))
const quadrature = {
  coarse,
  expected,
  measured,
  relativeError,
  shadowMax,
  pass: Math.abs(coarse / expected - 1) < 0.0001 && relativeError <= 0.01 && shadowMax <= 1e-7,
}
const pass = patches.every((p) => p.pass) && ratio <= 0.5 && quadrature.pass
const report = {
  pass,
  sceneHash,
  size,
  quadrature,
  convergence,
  ratio,
  patches,
  meanImageRmse: rmse(image, target),
  cycles,
  everlight: runs.map((run) => run.info),
}
save('cycles-mean', target)
save('path', image)
const directView = { ...size, rgb: direct.rgb.map((v, i) => v + emission.rgb[i]) }
save('direct', directView)
save('indirect', indirect)
save('absolute-difference-x16', {
  ...size,
  rgb: image.rgb.map((v, i) => 16 * Math.abs(v - target.rgb[i])),
})
writeFileSync(join(validation, 'report.json'), JSON.stringify(report, null, 2) + '\n')
writeFileSync(
  join(validation, 'index.html'),
  viewer(report, { direct: directView, indirect, path: image, cycles: target }),
)
console.table(convergence.map(({ spp, mean }) => ({ spp, mean })))
console.table(
  patches.map(({ name, everlight: a, cycles: b, relativeError, pass }) => ({
    name,
    everlight: a.mean,
    cycles: b.mean,
    relativeError,
    everlightCI: a.relativeHalf95,
    cyclesCI: b.relativeHalf95,
    pass,
  })),
)
console.log({ ratio, quadrature, pass })
assert.ok(pass, 'Reference criteria not met. Inspect ' + join(validation, 'report.json'))
