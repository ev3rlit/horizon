// Usage: node trace-room-score.mjs <one or more trace.mjs reports for the same backend>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { digest, mean, metrics, paired, read, seeds, statistics, stats } from './metrics.mjs'
import { oracle } from './trace-metrics.mjs'

const {
  mask,
  maskDigest,
  options: { width, height },
} = read('d06')
assert.equal(digest(JSON.stringify(mask)), maskDigest)
assert.equal(mask.length, 78)
const channels = [0, 1, 2]
const average = (a, k) => channels.map((c) => mean(mask.map((_, i) => a[i * 9 + k + c])))
const interval = (values) => ({ differences: values, ...paired(values) })

export function scoreRoom(rows) {
  const expected = oracle('room')
  const api = rows[0]?.api
  assert(['webgl2', 'webgpu'].includes(api))
  assert.equal(rows.length, 3 * seeds.length)
  const samples = new Map()
  const sources = new Map()
  const variants = ['red', 'white', 'closed']
  for (const r of rows) {
    assert.equal(r.api, api)
    assert(variants.includes(r.variant) && seeds.includes(r.seed))
    assert.equal(r.spp, 256)
    assert.deepEqual([r.width, r.height], [width, height])
    assert.deepEqual(r.mask, mask)
    const { region } = r
    assert(
      mask.every(
        (p) =>
          p % width >= region.x &&
          p % width < region.x + region.width &&
          Math.floor(p / width) >= region.y &&
          Math.floor(p / width) < region.y + region.height,
      ),
    )
    assert.equal(r.paths, r.spp * region.width * region.height)
    assert(r.stats.submissions > 1 && r.stats.triangles > 0)
    const key = r.variant + ':' + r.seed
    assert(!samples.has(key), 'Duplicate sample ' + key)
    assert.equal(r.raw.length, 9 * mask.length)
    assert(r.raw.every((v) => Number.isFinite(v) && v >= 0))
    assert(r.sourceKey && r.viewKey)
    if (sources.has(r.variant)) assert.equal(sources.get(r.variant), r.sourceKey)
    sources.set(r.variant, r.sourceKey)
    samples.set(key, {
      direct: average(r.raw, 3),
      indirect: average(r.raw, 6),
      ...(r.variant === 'red' && { oracle: metrics('room', r.raw, expected).mask }),
    })
  }
  const variant = (name) => seeds.map((seed) => samples.get(name + ':' + seed))
  const [red, white] = variants.map(variant)
  const direct = channels.map((c) =>
    interval(
      red.map(
        (v, i) =>
          (v.direct[c] - white[i].direct[c]) / Math.max(statistics.blackFloor, white[i].direct[c]),
      ),
    ),
  )
  const ratio = (v) => {
    assert(v.indirect[1] > 0, 'Missing indirect green')
    return v.indirect[0] / v.indirect[1]
  }
  const indirect = interval(red.map((v, i) => ratio(v) - ratio(white[i])))
  const closedMax = Math.max(...rows.filter((r) => r.variant === 'closed').flatMap((r) => r.raw))
  const reference = {
    hash: digest(expected),
    direct: average(expected, 3),
    indirect: average(expected, 6),
    nrmse: stats(red.map((r) => r.oracle.nrmse)),
    bias: mean(red.map((r) => r.oracle.bias)),
  }
  // Only the red-room baseline has a sealed independent per-pixel oracle.
  // Expose channel errors even when compensating errors cancel in total RGB.
  for (const layer of ['direct', 'indirect']) {
    reference[layer + 'RelativeError'] = channels.map((c) => {
      const expectedValue = reference[layer][c]
      const denominator = Math.max(expectedValue, statistics.blackFloor)
      return interval(red.map((v) => (v[layer][c] - expectedValue) / denominator))
    })
  }
  const checks = {
    distinctSources: new Set(sources.values()).size === 3,
    porcelain: rows.every((r) => r.wrongId === 0 && r.hit === mask.length),
    direct: direct.every(
      (c) => Math.max(Math.abs(c.lower), Math.abs(c.upper)) <= statistics.maxD06DirectDrift,
    ),
    indirect: indirect.lower > 0,
    closed: closedMax <= 1e-6,
    decomposition: rows.every((r) => r.relativeResidual <= 1e-5),
    energy:
      reference.nrmse.median <= statistics.maxNRMSE &&
      Math.abs(reference.bias) <= statistics.maxAbsRelativeBias,
  }
  return {
    api,
    seeds,
    maskDigest,
    pixels: mask.length,
    spp: 256,
    maskPaths: rows.length * 256 * mask.length,
    devicePaths: rows.reduce((n, r) => n + r.paths, 0),
    direct,
    indirect,
    closedMax,
    reference,
    channels: Object.fromEntries(samples),
    checks,
    pass: Object.values(checks).every(Boolean),
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const input = process.argv.slice(2).flatMap((path) => {
    const report = JSON.parse(readFileSync(path))
    assert(!report.failure && !report.errors.length)
    return report.results
  })
  const report = scoreRoom(input)
  console.log(JSON.stringify(report, null, 2))
  if (!report.pass) process.exitCode = 1
}
