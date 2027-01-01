import { withLavaPage } from './gpu.mjs'
import { recipe } from './recipe.mjs'
import { output } from './play.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const seeds = [29, 29, 101, 71, 42, 29, 101, 71, 42, 29, 101, 71, 42, 29, 29]
const docs = Object.fromEntries([...new Set(seeds)].map((s) => [s, recipe('finish', s)]))
assert.deepEqual(docs[29], JSON.parse(readFileSync(output + '/material.json', 'utf8')))
const result = await withLavaPage(async (page, { browser }) => ({
  browser: browser.version(),
  ...(await page.evaluate((x) => globalThis.measure(x), { docs, seeds })),
}))
const { maps, pair, references, odd, oddPair } = result
const errors = {}
function compare(ref, actual) {
  assert.equal(actual.state, 'ok')
  for (const key of ['count', 'mass', 'mean', 'variance', 'covariance', 'correlation']) {
    const left = [ref[key]].flat(),
      right = [actual[key]].flat()
    const error = Math.max(...left.map((n, i) => Math.abs(n - right[i])))
    errors[key] = Math.max(errors[key] ?? 0, error)
    assert(
      error <=
        { count: 0, mass: 0, correlation: 1e-4, mean: 1e-6, variance: 1e-6, covariance: 1e-7 }[key],
      JSON.stringify({ key, error, ref, actual }),
    )
  }
}
for (const [i, run] of maps.runs.entries()) {
  const ref = references.find((r) => r.source === run.seed).runs[0]
  assert.deepEqual(run.hash, ref.hash)
  assert.deepEqual(run.hash, maps.runs.find((r) => r.seed === run.seed).hash)
  compare(run.stats, pair.runs[i].stats)
}
assert.equal(new Set(maps.runs.map((r) => r.hash[2])).size, 4)
compare(odd.runs[0].stats, oddPair.runs[0].stats)
const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}
function summary(s) {
  const warm = s.runs.slice(1).filter((r) => r.changed)
  return {
    n: warm.length,
    residentMs: median(s.residentMs),
    setupMs: s.setupMs,
    firstMs: s.runs[0].executeMs,
    pipelines: s.pipelines,
    modules: s.modules,
    executeMs: median(warm.map((r) => r.executeMs)),
    readMs: median(warm.map((r) => r.readMs)),
    totalMs: median(warm.map((r) => r.totalMs)),
    bytes: s.textureBytes,
    returnedBytes: warm[0].returnedBytes,
  }
}
console.log(
  JSON.stringify({ summary: { maps: summary(maps), pair: summary(pair), errors }, ...result }, null, 2),
)
