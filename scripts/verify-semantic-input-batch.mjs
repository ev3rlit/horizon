// Check an interleaved, prewarmed CPU run against the archived 04A serial budget.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const [dir, fixture] = process.argv.slice(2)
assert.ok(
  dir && fixture,
  'node scripts/verify-semantic-input-batch.mjs <speed directory> <fixture.json>',
)
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const raw = (name) => read(join(dir, name + '.json'))
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const archive = read('docs/measurements/semantic-input/04-20261231.json')
const { env, pairs, summary, outcome, fixture: reportedFixture } = raw('report')
const { count, repeats, fixtureDigest, machine } = archive
assert.deepEqual([count, repeats, archive.warmups], [10000, 5, 1])
assert.equal(reportedFixture, fixtureDigest)
assert.equal(digest(read(fixture)), fixtureDigest)
assert.equal(env.runtime.node, machine.node)
for (const field of ['cpu', 'arch', 'platform', 'release', 'availableParallelism', 'memory'])
  assert.equal(env[field], machine[field], field)
const flagsMatch = isDeepStrictEqual(env.flags, machine.flags)

const median = (series) => {
  assert.equal(series.length, repeats)
  assert.ok(series.every((n) => Number.isFinite(n) && n > 0))
  return series.toSorted((a, b) => a - b)[2]
}
const p99 = (cuts) => {
  assert.equal(cuts.length, 20)
  assert.ok(cuts.every((ms) => Number.isFinite(ms) && ms > 0))
  return cuts.toSorted((a, b) => a - b)[Math.ceil(0.99 * cuts.length) - 1]
}
const rate = (ms) => (1000 * count) / ms
const base = archive.baseline.trials.serial
const rates = base.measures.elapsedMs.map(rate)
const latencies = base.jobs.map(p99)
assert.deepEqual(rates, base.measures.rawPerSecond)
assert.deepEqual(latencies, base.measures.evaluationMsP99)
const budget = { minRawPerSecond: median(rates), maxP99Ms: median(latencies) }

const measured = { jobs: 0, launches: 0, reuses: 0 }
const trials = {}
for (const id of ['serial', 'workers']) {
  assert.equal(outcome, archive.final.trials[id].digest)
  assert.equal(outcome, archive.baseline.trials[id].digest)
  const width = id === 'workers' ? 2 : 0
  const runs = []
  for (let n = 0; n <= repeats; n++) {
    const name = id + '-' + (n || 'warmup')
    const result = raw(name)
    const { placements, cuts, stats, outcomes } = result
    assert.equal(result.raw, count, name)
    assert.equal(stats.submitted, count * 8, name)
    assert.equal(digest(outcomes), outcome, name)
    assert.equal(placements.length, 20, name)
    for (const [i, p] of placements.entries()) {
      const cold = !n && !i ? width : 0
      assert.deepEqual(
        [p.actual, p.active, p.launched, p.reused, p.workPerSlot],
        [width, width, cold, width - cold, width ? { 0: 4, 1: 4 } : {}],
        name + ' job ' + i,
      )
      if (n && width) {
        measured.jobs++
        measured.launches += p.launched
        measured.reuses += p.reused
      }
    }
    const { elapsedMs } = stats
    assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= cuts.reduce((a, b) => a + b, 0), name)
    const rawPerSecond = rate(elapsedMs)
    const evaluationMsP99 = p99(cuts)
    assert.equal(stats.rawPerSecond, rawPerSecond, name)
    assert.equal(stats.evaluationMsP99, evaluationMsP99, name)
    if (n) runs.push({ elapsedMs, rawPerSecond, evaluationMsP99, cuts })
  }
  const medians = {}
  for (const key of ['elapsedMs', 'rawPerSecond', 'evaluationMsP99']) {
    medians[key] = median(runs.map((r) => r[key]))
    assert.equal(medians[key], summary[id][key].median, id + '.' + key)
  }
  trials[id] = { ...medians, runs }
}
assert.deepEqual(measured, { jobs: 100, launches: 0, reuses: 200 })
assert.deepEqual(
  pairs,
  trials.serial.runs.map((s, index) => {
    const w = trials.workers.runs[index]
    return {
      n: index + 1,
      order: index % 2 ? ['workers', 'serial'] : ['serial', 'workers'],
      rateDelta: w.rawPerSecond - s.rawPerSecond,
      latencyDelta: w.evaluationMsP99 - s.evaluationMsP99,
      elapsedDelta: w.elapsedMs - s.elapsedMs,
    }
  }),
)
const withinBudget =
  trials.workers.rawPerSecond >= budget.minRawPerSecond &&
  trials.workers.evaluationMsP99 <= budget.maxP99Ms
console.log(
  JSON.stringify({
    fixtureDigest,
    outcome,
    count,
    repeats,
    env,
    referenceFlags: machine.flags,
    flagsMatch,
    budget,
    measured,
    pairs,
    trials,
    withinBudget,
  }),
)
if (!flagsMatch || !withinBudget) process.exitCode = 1
