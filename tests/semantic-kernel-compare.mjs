// Each input is one complete run of semantic-kernel-bench.mjs. Always
// compare repeated medians, never the fastest process in either sample.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const paths = process.argv.slice(2)
const regions = paths[0] === '--regions'
if (regions) paths.shift()
const name = regions ? 'baseline' : 'single-game'
const baseline = read(new URL('../docs/measurements/semantic-kernel/' + name + '.json', import.meta.url))
assert.equal(paths.length, baseline.runs.length, 'Pass three separate benchmark reports')
const candidates = paths.map(read)
for (const { meta, data } of candidates) {
  assert.deepEqual(meta, baseline.meta, 'Use the same host, runtime and workload')
  assert.deepEqual(
    data.map((r) => [r.count, r.regions]),
    baseline.runs[0].map((r) => [r.count, r.regions]),
  )
}
function median(list) {
  assert(list.every((x) => Number.isFinite(x) && x >= 0))
  return list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
}
const results = []
for (const [i, first] of baseline.runs[0].entries()) {
  const before = baseline.runs.map((r) => r[i])
  const after = candidates.map((c) => c.data[i])
  function compare(name, get, floor, noise = 0) {
    const series = before.map(get)
    const reference = median(series)
    const actual = median(after.map(get))
    const spread = Math.max(...series.map((x) => Math.abs(x - reference)))
    const limit = reference + Math.max(reference * floor, 2 * spread, noise)
    results.push({ count: first.count, name, reference, limit, actual, pass: actual <= limit })
  }
  compare('peakProcessKiB', (r) => r.peakProcessKiB, 0.1)
  for (const name of ['compile', 'broadcast', 'targeted', 'publish', 'connect']) {
    const original = first[name]
    for (const row of after) {
      const metric = row[name]
      assert.equal(metric.batch, original.batch)
      assert.equal(metric.itemsPerTick, original.itemsPerTick)
      assert.equal(metric.samplesMs.length, original.samplesMs.length)
      assert.equal(
        metric.medianMs,
        metric.samplesMs.toSorted((a, b) => a - b)[Math.ceil(metric.samplesMs.length / 2) - 1],
      )
      assert.equal(
        metric.p95Ms,
        metric.samplesMs.toSorted((a, b) => a - b)[Math.ceil(metric.samplesMs.length * 0.95) - 1],
      )
    }
    compare(name + '.medianMs', (r) => r[name].medianMs, 0.1)
    compare(name + '.p95Ms', (r) => r[name].p95Ms, 0.2)
    if (name !== 'compile') {
      const sampled = (r) => r[name].sampledBytesPerTick
      const bytes = median(before.map(sampled))
      compare(
        name + '.sampledBytesPerTick',
        sampled,
        0.1,
        3 * Math.sqrt((bytes * baseline.meta.samplingInterval) / original.batch),
      )
    }
  }
}
console.log(JSON.stringify(results, null, 2))
if (results.some((r) => !r.pass)) process.exitCode = 1
