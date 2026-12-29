// Nonnegative times. Order statistics are monotone in every sample.
// This sensitivity analysis does not change the official coverage gate.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import { hash, read } from './reference.mjs'

const file = (name) => new URL(name, import.meta.url)
const sort = (a) => a.toSorted((a, b) => a - b)
const median = (a) => sort(a)[1]
export function bounds(times, limit) {
  const n = times.length
  assert.ok(n > 0 && Number.isFinite(limit) && limit >= 0)
  const present = sort(times.filter((x) => x !== null))
  assert.ok(present.every((x) => Number.isFinite(x) && x >= 0))
  const missing = n - present.length
  const rank = Math.ceil(0.95 * n)
  const lower = rank > missing ? present[rank - 1 - missing] : 0
  const upper = rank <= present.length ? present[rank - 1] : null
  const over = present.filter((x) => x > limit).length
  assert.equal(lower > limit, over > n - rank)
  return { n, rank, missing, over, lower, upper }
}
export function characterize(runs, limit) {
  assert.equal(runs.length, 3)
  const data = runs.map((a) => bounds(a, limit))
  const minMedian = median(data.map((row) => row.lower))
  const maxMedian = median(data.map((row) => row.upper ?? Infinity))
  return {
    data,
    minMedian,
    maxMedian: Number.isFinite(maxMedian) ? maxMedian : null,
    exceededEvenAtZero: minMedian > limit,
  }
}
function report(mode) {
  assert.ok(['collect', 'offline'].includes(mode))
  const baseline = read(file('timing.json'))
  const limit = baseline.targets.gpu
  const sections = {
    all: [0, 600],
    stationary: [0, 120],
    motion: [120, 360],
    edit: [360, 480],
    return: [480, 600],
  }
  const cases = {}
  for (const side of ['before', 'after']) {
    cases[side] = {}
    for (const [name, measurement] of Object.entries(baseline.workloads[side])) {
      const [scene, api] = name.split('/')
      const inputs = [1, 2, 3].map((i) =>
        readFileSync(file('timing/' + side + '/' + scene + '-' + api + '-' + i + '.json')),
      )
      const runs = inputs.map((buffer, i) => {
        const r = JSON.parse(buffer)
        assert.deepEqual(
          [r.backend, r.work, r.count, r.frames.length, r.env.script],
          [api, scene, 600, 600, baseline.stage],
        )
        const times = r.frames.map((f) => {
          if (f.gpu === null) assert.equal(f.missing, 'saturated')
          else assert.ok(Number.isFinite(f.gpu) && f.missing === undefined)
          return f.gpu
        })
        assert.equal(times.filter((x) => x !== null).length, measurement.valid[i])
        return times
      })
      const result = { input: inputs.map((data) => hash(data)), official: measurement.values.gpu }
      for (const [section, [i, j]] of Object.entries(sections))
        result[section] = characterize(
          runs.map((t) => t.slice(i, j)),
          limit,
        )
      cases[side][name] = result
    }
    assert.equal(Object.keys(cases[side]).length, 12)
  }
  const data =
    JSON.stringify(
      {
        scope:
          'Recorded workload only. Sensitivity of nearest-rank p95 to missing nonnegative GPU durations, per run and by frame interval. Null upper bound means unbounded. The official measurement is never imputed.',
        limit,
        cases,
      },
      null,
      2,
    ) + '\n'
  const name = file('timing-bounds.json')
  if (mode === 'offline') assert.equal(hash(readFileSync(name)), hash(data))
  else writeFileSync(name, data)
  for (const [key, x] of Object.entries(cases.after))
    if (x.official === null) {
      console.log(key, ...Object.keys(sections).map((section) => x[section].minMedian.toFixed(4)))
    }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) report(process.argv[2])
