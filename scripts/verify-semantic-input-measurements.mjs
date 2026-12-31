// Reconcile the archived 04 dataset without importing the benchmark, its summaries' writers,
// or engine code. Run from the repository root with optional raw directory and evidence JSON.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const [
  dir = 'artifacts/semantic-input/04-20261231-1652',
  evidence = 'docs/measurements/semantic-input/04-20261231.json',
] = process.argv.slice(2)
const raw = (path) => JSON.parse(readFileSync(join(dir, path + '.json'), 'utf8'))
const published = JSON.parse(readFileSync(evidence, 'utf8'))
const hash = (data) => createHash('sha256').update(data).digest('hex')
const five = [1, 2, 3, 4, 5]
const counts = {
  measuredRuns: 0,
  crossedRuns: 0,
  workerJobs: 0,
  rejectedChangeWorkerJobs: 0,
  launches: 0,
  reuses: 0,
}
const sorted = (numbers) => numbers.toSorted((a, b) => a - b)
const middle = (values) => sorted(values)[2]
const sum = (values) => values.reduce((a, b) => a + b, 0)
function distribution(values) {
  assert.equal(values.length, 5)
  assert.ok(values.every(Number.isFinite))
  const ordered = sorted(values)
  const median = ordered[2]
  return {
    min: ordered[0],
    median,
    max: ordered[4],
    mad: middle(ordered.map((x) => Math.abs(x - median))),
  }
}
function percentiles(observed, samples, prefix) {
  assert.ok(samples.length && samples.every((x) => Number.isFinite(x) && x >= 0), prefix)
  const ordered = sorted(samples)
  for (const p of [50, 95, 99]) {
    const rank = Math.floor((samples.length * p - 1) / 100)
    observed[prefix + 'P' + p] = ordered[rank]
  }
}

// Fixed experiment, including the read/unrelated alternation and the scope multiplier.
const fixture = raw('baseline/fixture')
assert.equal(hash(JSON.stringify(fixture)), published.fixtureDigest)
assert.equal(fixture.seed, 17)
assert.equal(fixture.samples.length, 10000)
assert.deepEqual(fixture.segments, published.segments)
assert.deepEqual(
  [published.seed, published.count, published.repeats, published.warmups],
  [17, 10000, 5, 1],
)
assert.deepEqual(
  fixture.segments.map((s) => s.mode),
  ['press', 'axis', 'chord', 'query', 'edit'],
)
for (const [i, segment] of fixture.segments.entries()) {
  assert.deepEqual([segment.start, segment.end, segment.count], [i * 2000, (i + 1) * 2000, 2000])
}
const groups = Map.groupBy(fixture.samples, (x) => x.atUs)
const peak = Math.max(...Array.from(groups.values(), (samples) => samples.length))
assert.deepEqual([groups.size, peak], [9000, 2])
const commits = Object.keys(fixture.controls)
  .filter((i) => fixture.controls[i].commit)
  .map(Number)
const edits = Object.keys(fixture.controls)
  .filter((i) => +i && fixture.controls[i].mode)
  .map(Number)
assert.deepEqual([commits.length, edits.length], [501, 13])
const reference = {}
function liveMetrics(r, config) {
  const { worlds: n, active, inactive, full, record } = config
  const diff = (key) => sum(r.metrics.map((m, i) => m[key] - (r.opened[i][key] ?? 0)))
  assert.equal(r.metrics.length, n)
  assert.equal(r.outcomes.length, n)
  assert.equal(r.cuts.length, groups.size * n)
  // Press, continuous axis, chord, alternating occupancy, edit segments respectively.
  assert.equal(r.latency.length, (1000 + 1 + 500 + 500 + 1000) * n)
  assert.equal(diff('input.actions.triggered'), r.latency.length)
  assert.equal(diff('input.latency.samples'), r.latency.length)
  assert.equal(diff('input.events.dropped'), 0)
  const expected = fixture.samples.length * n
  for (const key of ['received', 'processed', 'buffered'])
    assert.equal(diff('input.events.' + key), expected)
  assert.equal(diff('input.mapping.evaluations'), groups.size * n * active)
  for (const [entries, positions] of [
    [r.edits, edits],
    [r.commits, commits],
  ]) {
    assert.equal(entries.length, positions.length * n)
    for (const [i, entry] of entries.entries()) {
      assert.equal(entry.world, i % n)
      assert.equal(entry.from, positions[Math.floor(i / n)])
    }
  }
  assert.deepEqual(
    r.rebuilds.map((e) => e.from),
    edits,
  )
  const unrelated = r.commits.filter((e) => fixture.controls[e.from].commit.Other)
  assert.equal(unrelated.length, 250 * n)
  const sources = inactive ? 2 : 1
  for (const e of r.commits) {
    const changed = fixture.controls[e.from].commit.Other ? 0 : 1
    assert.equal(e.queries, full ? sources : changed)
    assert.equal(e.conditions, full ? inactive + 1 : changed)
  }
  const conditions = sum(r.commits.map((e) => e.conditions)) + r.edits.length * (inactive + 1)
  assert.equal(diff('input.context.invalidations'), conditions)
  const queryReads = sum(r.commits.map((e) => e.queries)) + r.edits.length * sources
  assert.equal(diff('input.context.query.reads'), queryReads)
  const total = (list) => sum(list.map((item) => item.ms))
  const stats = {
    accepted: expected,
    processed: expected,
    delivered: expected,
    loss: 0,
    lossRate: 0,
    peak,
    missed: 0,
    mappings: diff('input.mapping.evaluations'),
    mappingMs: diff('input.mapping.duration'),
    conditions,
    queryReads,
    queryMs: diff('input.context.query.duration'),
    commits: r.commits.length,
    commitMs: total(r.commits),
    edits: r.edits.length,
    editMs: total(r.edits),
    rebuildMs: total(r.rebuilds),
    unrelatedReads: sum(unrelated.map((e) => e.queries)),
    unrelatedConditions: sum(unrelated.map((e) => e.conditions)),
  }
  percentiles(stats, r.latency, 'sourceToActionMs')
  assert.deepEqual(
    r.replay.map((x) => x.kind),
    record ? ['raw', 'semantic'] : [],
  )
  for (const replay of r.replay) {
    assert.equal(replay.logicalUs, 10000000)
    stats[replay.kind + 'ReplayMs'] = replay.ms
  }
  return stats
}

function slots(run, workers, warming) {
  assert.equal(run.cuts.length, 20)
  assert.equal(run.placements.length, 20)
  assert.equal(run.outcomes.length, 20)
  const width = workers ? 2 : 0
  for (const [i, p] of run.placements.entries()) {
    const first = warming && i === 0
    assert.deepEqual(
      p,
      {
        actual: width,
        active: width,
        launched: first ? width : 0,
        reused: first ? 0 : width,
        workPerSlot: workers ? { 0: 4, 1: 4 } : {},
      },
      'unexpected launch, fallback or worker participation at job ' + (i + 1),
    )
  }
  return { submitted: fixture.samples.length * 8 }
}

function readRun(name, config, mode = 'measure') {
  try {
    const r = raw(name)
    assert.equal(r.raw, 10000)
    const stats = config.batch ? slots(r, config.worker, mode === 'warmup') : liveMetrics(r, config)
    if (mode === 'measure') {
      if (name.startsWith('baseline/') || name.startsWith('final/')) counts.measuredRuns++
      else counts.crossedRuns++
      if (config.worker) {
        if (name.startsWith('pairs-variant3/')) counts.rejectedChangeWorkerJobs += r.placements.length
        else counts.workerJobs += r.placements.length
        counts.launches += sum(r.placements.map((p) => p.launched))
        counts.reuses += sum(r.placements.map((p) => p.reused))
      }
    }
    const elapsed = r.stats.elapsedMs
    assert.ok(Number.isFinite(elapsed) && elapsed >= sum(r.cuts))
    stats.elapsedMs = elapsed
    stats.rawPerSecond = (r.raw * 1000) / elapsed
    stats.gcCount = r.gc.length
    stats.gcPerSecond = (1000 * r.gc.length) / elapsed
    stats.allocatedBytes = null
    if (mode === 'allocation') {
      assert.equal(r.allocation.interval, 32768)
      assert.ok(r.allocation.samples > 0 && r.stats.estimatedAllocatedBytes > 0)
      stats.estimatedAllocatedBytes = r.stats.estimatedAllocatedBytes // Individual sampled sizes were not archived.
    } else {
      assert.equal(r.allocation, null)
      stats.estimatedAllocatedBytes = null
    }
    percentiles(stats, r.cuts, 'evaluationMs')
    assert.deepEqual(r.stats, stats)
    const id = config.batch ? 'batch' : config.id.split('-')[0].replace('live6', 'live0')
    reference[id] ??= r.outcomes
    assert.deepEqual(r.outcomes, reference[id])
    return r
  } catch (error) {
    throw Error(name, { cause: error })
  }
}

assert.equal(hash(readFileSync(join(dir, 'baseline.mjs'))), published.runner)
assert.equal(published.cases.length, 16)
const cases = Object.fromEntries(published.cases.map((c) => [c.id, c]))
const ids = Array.from({ length: 7 }, (_, i) => 'live' + i)
assert.deepEqual(Object.keys(cases), [
  ...ids.flatMap((k) => [k + '-full', k + '-dirty']),
  'serial',
  'workers',
])
for (const [i, key] of ids.entries())
  for (const full of [true, false]) {
    const id = key + (full ? '-full' : '-dirty')
    assert.deepEqual(cases[id], {
      id,
      active: [1, 64, 256][i] ?? 1,
      inactive: i === 3 ? 100 : i === 4 ? 1000 : 0,
      worlds: i === 5 ? 8 : 1,
      record: i === 6,
      full,
    })
  }
for (const worker of [true, false]) {
  const id = worker ? 'workers' : 'serial'
  assert.deepEqual(cases[id], {
    id,
    worker,
    batch: true,
    worlds: 8,
    active: 1,
    inactive: 0,
    record: false,
  })
}

// The stored comparison uses the sibling full/serial row. The release decision also needs
// the frozen 04A limits. Recompute both independently.
function comparisons(stats, budget) {
  return [...ids, 'batch'].map((k) => {
    const batch = k === 'batch'
    const reference = batch ? 'serial' : k + '-full',
      trial = batch ? 'workers' : k + '-dirty'
    const a = budget[reference],
      b = stats[trial]
    const withinBudget = batch
      ? b.rawPerSecond.median >= a.rawPerSecond.median &&
        b.evaluationMsP99.median <= a.evaluationMsP99.median
      : b.commitMs.median <= a.commitMs.median && b.rebuildMs.median <= a.rebuildMs.median
    return {
      reference,
      trial,
      equivalent: true,
      limits: batch
        ? { rawPerSecond: 'min', evaluationMsP99: 'max' }
        : { commitMs: 'max', rebuildMs: 'max' },
      withinBudget,
    }
  })
}
const stages = {}
for (const phase of ['baseline', 'final']) {
  const publishedStage = published[phase]
  const report = raw(phase + '/report'),
    manifest = raw(phase + '/manifest')
  assert.deepEqual(raw(phase + '/fixture'), fixture)
  assert.deepEqual(
    [manifest.smoke, manifest.count, manifest.repeats, manifest.warmups],
    [false, 10000, 5, 1],
  )
  assert.deepEqual(manifest.cases, published.cases)
  assert.equal(manifest.env.runner, published.runner)
  assert.equal(manifest.env.source, published.sources[phase === 'baseline' ? 'before' : 'variant2'])
  assert.equal(manifest.fixtureDigest, published.fixtureDigest)
  for (const [key, v] of Object.entries(published.machine))
    assert.deepEqual(key === 'node' ? manifest.env.runtime.node : manifest.env[key], v)
  for (const key of ['source', 'commit', 'clockResolutionMs'])
    assert.equal(manifest.env[key], publishedStage[key])
  const stats = (stages[phase] = {})
  let accepted = 0
  for (const c of published.cases) {
    const key = c.id,
      base = phase + '/' + key + '-',
      compact = publishedStage.trials[key]
    const runs = five.map((i) => readRun(base + i, c))
    const probe = readRun(base + 'allocation', c, 'allocation')
    const outcome = hash(JSON.stringify(runs[0].outcomes))
    assert.equal(compact.digest, outcome)
    const estimate = probe.stats.estimatedAllocatedBytes
    assert.deepEqual(compact.estimation, { ...probe.allocation, estimatedHostBytes: estimate })
    if (c.batch) {
      const warm = readRun(base + 'warmup', c, 'warmup')
      assert.equal(compact.warmupFirstJobMs, warm.cuts[0])
      assert.equal(compact.warmupLaunches, c.worker ? 2 : 0)
      assert.deepEqual(
        compact.jobs,
        runs.map((v) => v.cuts),
      )
      const width = c.worker ? 2 : 0
      assert.deepEqual(
        compact.placements,
        runs.map((v) => ({
          jobs: 20,
          launched: 0,
          reused: width * 20,
          minActive: width,
          maxActive: width,
          workPerSlot: v.placements[0].workPerSlot,
        })),
      )
    } else accepted += sum(runs.map((r) => r.stats.accepted))
    const summaries = (stats[key] = {})
    const series = {}
    for (const metric of Object.keys(runs[0].stats)) {
      if (['allocatedBytes', 'estimatedAllocatedBytes'].includes(metric)) {
        summaries[metric] = null
        continue
      }
      series[metric] = runs.map((r) => r.stats[metric])
      const d = (summaries[metric] = distribution(series[metric]))
      if (metric.includes('Ms')) d.threshold = Math.max(d.mad, manifest.env.clockResolutionMs)
    }
    assert.deepEqual(compact.measures, series, key)
    assert.deepEqual(
      report.summary[key],
      { outcome, stats: summaries, estimatedHostBytes: estimate },
      key,
    )
  }
  const elapsed = (k) => stats[k + '-full'].elapsedMs.median
  assert.deepEqual(report.costs, {
    worldsMs: elapsed('live5') - elapsed('live0'),
    recordMs: elapsed('live6') - elapsed('live0'),
  })
  assert.deepEqual(report.issues, [])
  for (const item of [report, publishedStage]) {
    assert.deepEqual(item.comparisons, comparisons(stats, stats))
    assert.deepEqual(
      item.missing,
      Object.keys(cases).map((id) => id + '.allocatedBytes'),
    )
    assert.deepEqual([item.complete, item.valid, item.withinBudget], [true, true, null])
  }
  console.log(phase, {
    accepted,
    serial: stats.serial.rawPerSecond.median,
    workers: stats.workers.rawPerSecond.median,
    p99: stats.workers.evaluationMsP99.median,
    fixedBudgetMisses: comparisons(stats, stages.baseline)
      .filter((x) => !x.withinBudget)
      .map((x) => x.trial),
  })
}

// The crossed runs use independent hosts and alternating order. Keep pairwise changes
// separate from the difference of the two group medians, including the sign for throughput.
const paired = new Map()
function cross(kind, key, metrics, files, orders) {
  const runs = five.map((n) => {
    const [a, b] = files(n).map(([file, c]) => readRun(file, c).stats)
    const order = n % 2 ? 'AB' : 'BA'
    assert.deepEqual(orders[n - 1], order)
    return { a, b, order }
  })
  for (const metric of metrics) {
    const rows = runs.map((pair) => {
      const a = pair.a[metric],
        b = pair.b[metric]
      return { order: pair.order, a, b, gain: metric === 'rawPerSecond' ? b - a : a - b }
    })
    const { median: gain, mad } = distribution(rows.map((x) => x.gain))
    const limit = stages.baseline[key][metric]
    const threshold = limit.threshold ?? limit.mad
    const a = middle(rows.map((x) => x.a)),
      b = middle(rows.map((x) => x.b))
    paired.set([kind, key, metric].join('/'), {
      kind,
      key,
      metric,
      a,
      b,
      gain,
      mad,
      threshold,
      improved: gain > threshold && gain > mad,
      rows,
    })
  }
}
for (const [kind, indices, metrics] of [
  ['variant1', [0, 4, 2], ['commitMs', 'elapsedMs', 'evaluationMsP95']],
  ['variant2', [0, 2], ['evaluationMsP95', 'evaluationMsP99', 'elapsedMs', 'commitMs']],
  ['integrated', [4], ['commitMs', 'elapsedMs']],
]) {
  const folder = 'pairs-' + kind
  const report = raw(folder + '/report')
  assert.equal(report.source, published.fixtureDigest)
  for (const i of indices) {
    const key = 'live' + i + '-dirty'
    cross(
      kind,
      key,
      metrics,
      (n) => ['A', 'B'].map((v) => [folder + '/' + key + '-' + n + '-' + v, cases[key]]),
      report.pairs[key].map((p) => p.order),
    )
  }
}
for (const [kind, folder] of [
  ['policy', 'interleaved'],
  ['final-policy', 'final-interleaved'],
  ['variant3', 'pairs-variant3'],
]) {
  const report = raw(folder + '/report')
  assert.equal(report.fixture, published.fixtureDigest)
  const trial = kind === 'variant3'
  const files = (n) =>
    trial
      ? [
          [folder + '/A-' + n, cases.workers],
          [folder + '/B-' + n, cases.workers],
        ]
      : [
          [folder + '/serial-' + n, cases.serial],
          [folder + '/workers-' + n, cases.workers],
        ]
  for (const [file, c] of files('warmup')) readRun(file, c, 'warmup')
  const orders = report.pairs.map((p) =>
    trial ? p.order : p.order.map((k) => ({ serial: 'A', workers: 'B' })[k]).join(''),
  )
  cross(kind, 'workers', ['rawPerSecond', 'evaluationMsP99'], files, orders)
}
assert.equal(published.paired.length, paired.size)
for (const row of published.paired) {
  const id = [row.kind, row.key, row.metric].join('/')
  assert.deepEqual(row, paired.get(id), id)
  paired.delete(id)
}
assert.equal(paired.size, 0)
const trial = stages.final.workers,
  frozen = stages.baseline.serial
console.log({
  ...counts,
  crossedMetrics: published.paired.length,
  throughputMargin: trial.rawPerSecond.median - frozen.rawPerSecond.median,
  p99MarginMs: frozen.evaluationMsP99.median - trial.evaluationMsP99.median,
  missingAllocationsPerStage: published.final.missing.length,
  evidenceVerified: true,
  withinBudget: published.final.withinBudget,
})
