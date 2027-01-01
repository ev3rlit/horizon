// Independent of engine modules and clocks. Recompute the nearest-rank results from archived samples.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { isC, extraInputs, verifyFixtures } from './protocol.mjs'

const folder = 'docs/features/virtualized-field/'
const read = (p) => JSON.parse(readFileSync(folder + p, 'utf8'))
const data = read('acceptance.cases.json')
const original = read('replay-03-final.json')
const { profile, scale } = data
const MiB = 2 ** 20
const budgets = {
  cpu: 16.67,
  worker: 16.67,
  transport: 8,
  webgpu: 16.67,
  webgl2: 33.34,
  particles: 16.67,
}
const primary = ['cpu', 'worker', 'transport']
const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p * values.length) / 100) - 1]
function range(a) {
  return { min: Math.min(...a), median: rank(a, 50), max: Math.max(...a), runs: a }
}
function samples(a, n) {
  assert.ok(a.length === n && a.every((v) => Number.isFinite(v) && v >= 0))
  return { p95: rank(a, 95), p99: rank(a, 99), max: Math.max(...a), min: Math.min(...a) }
}

export function decide(key, baseline, candidate) {
  const limit = budgets[key],
    b = baseline.p95.median,
    c = candidate.p95.median
  const missed = b > limit && primary.includes(key)
  const wins = candidate.p95.runs.filter((v) => v < b).length
  const p95Limit = missed ? Math.max(limit, b * 0.8) : Math.min(limit, b * 1.05)
  const p99Limit = baseline.p99.median * 1.05
  const p95OK = c <= p95Limit && (!missed || wins >= 4)
  const p99OK = candidate.p99.median <= p99Limit
  return {
    limit,
    missed,
    wins,
    p95Limit,
    p99Limit,
    p95OK,
    p99OK,
    p95Reduction: 1 - c / b,
    p99Change: candidate.p99.median / baseline.p99.median - 1,
    gapMs: Math.max(0, c - limit),
    pass: p95OK && p99OK,
  }
}

export function summarize(evidence, baseline) {
  const { runs, series } = evidence
  assert.equal(runs.length, 5)
  const reference = baseline.runs[0]
  verifyFixtures(series, baseline.fixtures, evidence.fixtures)
  assert.equal(evidence.base, baseline.base)
  const expectedInputs = { ...baseline.inputs }
  if (isC(series)) {
    for (const path of Object.keys(evidence.fixtures)) {
      if (Object.hasOwn(expectedInputs, path)) expectedInputs[path] = evidence.fixtures[path]
    }
    for (const path of extraInputs) {
      assert.equal(evidence.changes[path][0], null, path)
      assert.match(evidence.changes[path][1], /^[a-f0-9]{64}$/)
      expectedInputs[path] = null
    }
  }
  for (const [p, [before, after]] of Object.entries(evidence.changes)) {
    if (Object.hasOwn(expectedInputs, p)) {
      assert.equal(expectedInputs[p], before, p)
      expectedInputs[p] = after
    }
  }
  assert.deepEqual(evidence.inputs, expectedInputs)
  assert.equal(
    evidence.cases,
    createHash('sha256')
      .update(readFileSync(folder + 'acceptance.cases.json'))
      .digest('hex'),
  )
  const issues = []
  const identicalPng = []
  const maxima = {}
  const observe = (key, value, limit = Infinity) => {
    assert.ok(Number.isFinite(value) && value >= 0, key)
    maxima[key] = Math.max(maxima[key] ?? 0, value)
    if (value > limit) issues.push({ key, value, limit, run: current })
  }
  let current
  for (const [i, r] of runs.entries()) {
    current = i + 1
    assert.equal(r.run, current)
    assert.equal(r.series, series)
    assert.ok(r.passed >= (isC(series) ? 66 : 48))
    assert.equal(Object.keys(r.images).length, 108)
    identicalPng.push(
      Object.entries(reference.images).filter(([key, digest]) => r.images[key] === digest).length,
    )
    assert.deepEqual(r.machine, reference.machine)
    assert.deepEqual(r.profile, reference.profile)
    for (const [k, v] of Object.entries(profile)) if (k !== 'runs') assert.deepEqual(r.profile[k], v)
    assert.equal(r.profile.transportHz, 20)
    assert.equal(r.profile.distribution, 1e9)
    assert.equal(r.profile.points, 10000)
    assert.equal(r.machine.cpu, 'Apple M1 Max')
    assert.equal(r.machine.arch, 'arm64')
    assert.equal(r.machine.node, 'v22.16.0')
    assert.match(r.machine.power, /AC Power/)
    assert.match(r.machine.webgpu, /apple/i)
    assert.match(r.machine.webgl2, /Apple M1 Max/i)
    assert.deepEqual(
      r.raw.cpu.filter((_, i) => i % 3 === 2),
      r.raw.transport,
    )
    for (const path of ['cpu', 'worker']) {
      const a = r.cpu[path],
        worker = path === 'worker'
      assert.equal(a.workers, worker ? 2 : 0)
      assert.equal(a.workerCalls, worker ? 400 : 0)
      assert.equal(a.transferCount, worker ? 200 : 0)
      if (worker) {
        assert.equal(a.pool.used, 2)
        assert.equal(a.pool.pending, 0)
        assert.ok(a.transferBytes >= 32768 * 8 * 2)
        assert.deepEqual(
          a.peak.lanes.map((l) => l.calls),
          [240, 240],
        )
      }
      for (const key of ['stateSha256', 'displaySha256']) assert.equal(a[key], original.cpu[key])
      assert.equal(a.invalidUnit, 'field.unit')
      assert.equal(a.reentryMs, r.raw[path][300])
      assert.deepEqual([a.editMs.coefficient, a.editMs.rejected], [r.raw[path][449], r.raw[path][450]])
      assert.equal(a.peak.bytes, a.peak.heapBytes + a.peak.externalBytes + a.peak.transit)
      assert.ok(a.peak.heapBytes > 0 && a.peak.externalBytes > 0)
      observe(path + 'Bytes', a.peak.bytes, profile.peakMiB[path] * MiB)
      observe(path + 'RssBytes', a.peakRss)
      observe(path + 'TransferBytes', a.transferBytes, worker ? 4 * MiB : 0)
      observe(path + 'ReentryFrames', a.reentryFrames, 3)
      observe(path + 'ReentryMs', a.reentryMs)
      observe(path + 'EditMs', a.editMs.coefficient)
      observe(path + 'RejectMs', a.editMs.rejected)
      observe(path + 'ResidualKg', a.maxResidualKg, 1e-9)
      observe(path + 'ImageError', a.maxImageError, 1e-6)
    }
    assert.deepEqual(r.cold.amountsG, data.sand.statesG[2])
    assert.equal(r.cold.pages, 64)
    assert.equal(r.cold.digest, original.cold.digest)
    observe('coldMs', r.cold.elapsedMs, 500)
    observe('launchThroughExitMs', r.cold.launchThroughExitMs)
    observe('saveMs', r.cold.saveMs)
    assert.equal(r.offline.runs.length, 2)
    assert.equal(r.offline.cuts.length, 6)
    observe('offlineBytes', r.offline.bytes, 512 * MiB)
    observe('offlineRssBytes', r.offline.processPeakRssBytes)
    for (const [j, image] of r.offline.runs.entries()) {
      assert.equal(image.asymmetry, Boolean(j))
      assert.deepEqual([image.width, image.height], profile.viewport)
      assert.deepEqual(
        image.styles.map((s) => s.curve),
        ['linear', 'agx'],
      )
      observe('offlineMs', image.elapsedMs, 30000)
      for (const error of [image.error, image.transmission]) {
        observe('offlineMax', error.maximum, 0.005)
        observe('offlineMean', error.mean, 0.001)
      }
    }
    for (const api of ['webgpu', 'webgl2']) {
      const v = r.devices[api],
        q = v.quality,
        step = api === 'webgpu' ? 1 : 2
      assert.equal(v.ticks, 600 * step)
      assert.equal(v.setupMs.length, step + 1)
      assert.equal(v.readbacks, 0)
      assert.equal(v.reentry.length, step)
      assert.equal(v.editMs.length, 2 * step)
      assert.equal(v.timings.length, 2)
      assert.deepEqual(v.source, reference.devices[api].source)
      assert.deepEqual(v.uploadSeries, reference.devices[api].uploadSeries)
      assert.equal(v.uploadSeries.length, 600)
      assert.equal(v.maxHostUploadBytes, Math.max(...v.uploadSeries))
      assert.equal(v.bytes, Math.max(v.hostPeak, v.cdp) + v.peakResourceBytes + v.maxHostUploadBytes)
      assert.ok(v.cdp > 0 && v.hostPeak > 0 && v.peakResourceBytes > 0)
      observe(api + 'Bytes', v.bytes, profile.peakMiB[api] * MiB)
      observe(api + 'DeviceBytes', v.peakResourceBytes)
      observe(api + 'TransferBytes', v.maxHostUploadBytes, 4 * step * MiB)
      for (const reentry of v.reentry) {
        observe(api + 'ReentryMs', reentry.elapsedMs)
        observe(api + 'ReentryFrames', reentry.frames, 3)
        assert.equal(reentry.tick, 300 + step)
      }
      observe(api + 'EditMs', Math.max(...v.editMs.filter((_, i) => i % 2 === 0)))
      observe(api + 'RejectMs', Math.max(...v.editMs.filter((_, i) => i % 2 !== 0)))
      observe(api + 'OpenMs', v.timings[0].openMs)
      observe(api + 'ReopenMs', v.timings[1].openMs)
      observe(api + 'ResumeMs', v.timings[1].firstSubmissionMs)
      assert.deepEqual([q.cases, q.restoredPairs, q.refusals], [8, 20, 4])
      assert.deepEqual(q.shadowEdges, [
        [400, 720],
        [480, 800],
      ])
      assert.deepEqual(q.ownerPixels, reference.devices[api].quality.ownerPixels)
      for (const key of ['transmission', 'direct']) {
        observe(api + key + 'Max', q[key].maximum, 0.005)
        observe(api + key + 'Mean', q[key].worstMean, 0.001)
      }
      observe(api + 'Residual', q.residual, 0.005)
      observe(api + 'Temporal', q.maxTemporal, 0.005)
      observe(api + 'Png', q.pngMax, 0.005 + 0.5 / 255)
    }
    assert.deepEqual(
      r.scale.map((s) => s.logicalCount),
      scale.population,
    )
    for (const [i, p] of r.scale.entries()) {
      assert.equal(p.perPoint, scale.expectedWeight[i])
      assert.equal(p.n, p.logicalCount)
      if (i < 2) {
        assert.equal(p.allocatedBytes, scale.expectedSingleBytes[i] * 2)
        assert.equal(p.updatedPerTick, p.n)
        assert.equal(p.sha256, original.scale[i].sha256)
        assert.equal(p.steps, i ? 1 : 600)
        assert.equal(p.warmup, i ? 0 : 120)
        observe(i ? 'millionBytes' : 'particlesBytes', p.allocatedBytes, 128 * MiB)
      } else {
        assert.equal(p.code, 'field.capacity')
        assert.equal(p.allocatedBytes, 0)
      }
    }
  }
  const metrics = {}
  for (const [path, budget] of Object.entries(budgets)) {
    const series = runs.map((r) => r.raw[path])
    const rows = series.map((raw) => samples(raw, path === 'transport' ? 200 : 600))
    metrics[path] = {
      budget,
      p95: range(rows.map((s) => s.p95)),
      p99: range(rows.map((s) => s.p99)),
      min: Math.min(...rows.map((s) => s.min)),
      max: Math.max(...rows.map((s) => s.max)),
      over: series.map((values) => values.filter((n) => n > budget).length),
    }
  }
  const stages = {}
  for (const path of ['cpu', 'worker']) {
    const sizes = {
      transport: 200,
      pages: 200,
      edit: 200,
      unpack: 201,
      observation: 201,
      bind: 201,
      points: 600,
      firstImage: 201,
      reuseImage: 399,
      ...(path === 'worker' ? { submit: 200, delivery: 200, verifyAndMerge: 200 } : {}),
    }
    stages[path] = Object.fromEntries(
      Object.entries(sizes).map(([k, n]) => {
        const rows = runs.map((r) => samples(r.cpu[path].stages[k], n))
        return [
          k,
          {
            p95: rank(
              rows.map((s) => s.p95),
              50,
            ),
            p99: rank(
              rows.map((s) => s.p99),
              50,
            ),
            max: Math.max(...rows.map((s) => s.max)),
          },
        ]
      }),
    )
  }
  return { series, metrics, stages, maxima, issues, identicalPng }
}

export function compare(base, current) {
  const checks = Object.fromEntries(
    Object.keys(budgets).map((k) => [k, decide(k, base.metrics[k], current.metrics[k])]),
  )
  const absolute = Object.values(current.metrics).every((m) => m.p95.median <= m.budget)
  const timing = current.series === 'base' ? absolute : Object.values(checks).every((c) => c.pass)
  return { checks, absolute, pass: timing && !current.issues.length && !base.issues.length }
}
export function compareC(base, c1, current) {
  const initial = compare(base, current)
  const checks = Object.fromEntries(
    Object.keys(budgets).map((k) => {
      const before = c1.metrics[k],
        after = current.metrics[k]
      const limit = k === 'transport' ? 8 : Math.min(budgets[k], before.p95.median * 1.05)
      const tail = before.p99.median * 1.05
      const wins = after.p95.runs.filter((v) => v < before.p95.median).length
      return [
        k,
        {
          limit,
          tail,
          wins,
          p95: after.p95.median,
          p99: after.p99.median,
          pass:
            after.p95.median <= limit && after.p99.median <= tail && (k !== 'transport' || wins >= 4),
        },
      ]
    }),
  )
  const pass =
    initial.pass && initial.absolute && !c1.issues.length && Object.values(checks).every((c) => c.pass)
  return { ...initial, versusC1: checks, pass }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const baseline = read('evidence/04/base.json')
  const base = summarize(baseline, baseline)
  const series = process.argv[2] ?? 'base'
  assert.match(series, /^(base|c[123])$/)
  const current = series === 'base' ? base : summarize(read('evidence/04/' + series + '.json'), baseline)
  const result = isC(series)
    ? compareC(base, summarize(read('evidence/04/c1.json'), baseline), current)
    : compare(base, current)
  console.log(JSON.stringify({ ...current, ...result }, null, 2))
}
