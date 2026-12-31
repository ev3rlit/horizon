// Recompute the V8 deltas from the original per-run files, independently of the
// measurement module. Only validated evidence goes to stdout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, evidence = 'docs/measurements/semantic-input/04-20261231.json'] = process.argv.slice(2)
assert.ok(dir, 'node scripts/verify-semantic-input-allocations.mjs <directory> [04.json]')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const raw = (name) => read(join(dir, name + '.json'))
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const reference = read(evidence)
const manifest = raw('manifest')
const { smoke, count, repeats, warmups, fixtureDigest, cases, env } = manifest
const report = raw('report')
assert.deepEqual([smoke, count, repeats, warmups, cases.length], [false, 10000, 5, 1, 16])
assert.match(manifest.allocation, /total_allocated_bytes/)
assert.equal(fixtureDigest, reference.fixtureDigest)
assert.equal(hash(raw('fixture')), fixtureDigest)
assert.deepEqual(cases, reference.cases)
assert.deepEqual(Object.keys(report.summary).sort(), cases.map((c) => c.id).sort())
assert.deepEqual([report.smoke, report.valid, report.complete], [false, true, true])
assert.deepEqual(report.issues, [])
assert.deepEqual(report.missing, [])

const last = new Map()
function bytes({ threadId, before, after, bytes }, name) {
  assert.ok([threadId, before, after, bytes].every(Number.isSafeInteger), name)
  assert.ok(before > 0 && after > before && before >= (last.get(threadId) ?? 0), name)
  last.set(threadId, after)
  assert.equal(bytes, after - before, name)
  return after - before
}

function median(series, summary, name) {
  const values = series.toSorted((a, b) => a - b)
  const median = values[2]
  const mad = values.map((v) => Math.abs(v - median)).sort((a, b) => a - b)[2]
  assert.deepEqual(summary, { median, min: values[0], max: values[4], mad }, name)
  return median
}

const trials = {}
let measuredRuns = 0,
  workerJobs = 0,
  workerLaunches = 0,
  workerReuses = 0
for (const c of cases) {
  const { id } = c
  const digest = reference.final.trials[id].digest
  const summary = report.summary[id]
  assert.equal(summary.outcome, digest, id)
  const host = [],
    workers = [],
    total = [],
    bounds = []
  let threadIds
  // The saved batch warmup must contain the only launches. Never charge it to a measured run.
  for (let i = c.batch ? 0 : 1; i <= repeats; i++) {
    const name = id + '-' + (i || 'warmup')
    const { raw: n, outcomes, placements, cuts, allocation, stats } = raw(name)
    assert.equal(n, count, name)
    assert.equal(hash(outcomes), digest, name)
    if (c.batch) {
      assert.equal(stats.submitted, count * c.worlds, name)
      assert.equal(cuts.length, 20, name)
      assert.equal(placements.length, 20, name)
      const width = c.worker ? 2 : 0
      for (const [j, p] of placements.entries()) {
        const launches = i === 0 && j === 0 ? width : 0
        assert.deepEqual(
          [p.actual, p.active, p.launched, p.reused, p.workPerSlot],
          [width, width, launches, width - launches, c.worker ? { 0: 4, 1: 4 } : {}],
          name + ' job ' + j,
        )
        if (i && c.worker) {
          workerJobs++
          workerLaunches += p.launched
          workerReuses += p.reused
        }
      }
      if (!i) continue
    } else {
      for (const field of ['accepted', 'processed', 'delivered'])
        assert.equal(stats[field], count * c.worlds, name)
      assert.deepEqual([stats.loss, stats.missed], [0, 0], name)
      if (!c.full) assert.deepEqual([stats.unrelatedReads, stats.unrelatedConditions], [0, 0], name)
    }
    assert.ok(allocation?.host && Array.isArray(allocation.workers), name + ' missing V8 counters')
    assert.equal(allocation.workers.length, c.worker ? 2 : 0, name)
    const rows = [allocation.host, ...allocation.workers]
    const ids = rows.map((r) => r.threadId)
    assert.equal(ids[0], 0, name)
    assert.ok(
      ids.slice(1).every((v, j) => v > ids[j]),
      name,
    )
    threadIds ??= ids
    assert.deepEqual(ids, threadIds, name + ' changed threads')
    const [h, ...rest] = rows.map((r) => bytes(r, name))
    const w = rest.reduce((a, b) => a + b, 0)
    assert.ok(Number.isSafeInteger(h + w), name)
    assert.deepEqual([stats.hostAllocatedBytes, stats.workerAllocatedBytes], [h, w], name)
    assert.equal(allocation.allocatedBytes, h + w, name)
    assert.equal(stats.allocatedBytes, h + w, name)
    assert.equal(stats.estimatedAllocatedBytes ?? null, null, name)
    host.push(h)
    workers.push(w)
    total.push(h + w)
    bounds.push(rows.map((r) => [r.before, r.after]))
    measuredRuns++
  }
  trials[id] = {
    digest,
    threadIds,
    host,
    workers,
    total,
    bounds,
    median: {
      host: median(host, summary.stats.hostAllocatedBytes, id),
      workers: median(workers, summary.stats.workerAllocatedBytes, id),
      total: median(total, summary.stats.allocatedBytes, id),
    },
  }
}
assert.deepEqual([measuredRuns, workerJobs, workerLaunches, workerReuses], [80, 100, 0, 200])
console.log(
  JSON.stringify({
    counter: 'node:v8 getHeapStatistics().total_allocated_bytes',
    layout:
      'Bytes. bounds[run][threadIds index] = [before, after]. Host thread ID is 0. Warmups excluded.',
    fixtureDigest,
    count,
    repeats,
    warmups,
    env,
    measuredRuns,
    workerJobs,
    workerLaunches,
    workerReuses,
    trials,
  }),
)
