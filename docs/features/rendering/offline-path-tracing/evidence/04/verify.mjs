// Run from any directory. Optional arguments point to a fresh benchmark and
// allow CPU-only validation while the GPU is reserved by a different session.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { checkMachine, checkCpu, checkDevice, assess, criteria, names, shots } from './evaluate.mjs'
const root = resolve(process.argv[2] ?? fileURLToPath(new URL('A/', import.meta.url)))
const cpuOnly = process.argv[3] === 'cpu'
const { budget } = criteria
const result = {
  environment: checkMachine(root),
  cpu: {},
  preview: {},
  missed: [],
  totalPaths: 0,
  previewFrames: 0,
}
let signature,
  lastEnd = 0
const order = []
for (const api of cpuOnly ? ['cpu'] : ['cpu', 'webgpu', 'webgl2']) {
  const runs = new Map(names.map((name) => [name, []]))
  for (let round = 0; round < budget.warmup + budget.runs; round++) {
    for (const name of names) {
      const row = api === 'cpu' ? checkCpu(root, name, round) : checkDevice(root, api, name, round)
      const start = Date.parse(row.started)
      assert(Number.isFinite(start))
      order.push({
        api,
        round,
        name,
        start,
        seconds: api === 'cpu' ? row.values.verifiedS : row.durationS,
      })
      runs.get(name).push(row)
      if (api === 'cpu') result.totalPaths += row.report.paths
      else {
        result.previewFrames += shots.clip.count
        assert.equal(row.bundle, (signature ??= row.bundle))
      }
    }
  }
  for (const [name, rows] of runs) {
    const summary = assess(api, name, rows)
    if (api === 'cpu')
      result.cpu[name] = {
        ...summary,
        reachedSPP: rows.map((x) => x.reachedSPP),
        publication: rows[0].publication,
        build: rows[0].report.build,
        surface: rows[0].report.cut.signature,
        rss: rows.map((r) => r.resource),
      }
    else
      result.preview[api + '.' + name] = {
        ...summary,
        adapter: rows[0].adapter,
        chrome: rows[0].chrome,
        device: rows[0].device,
        driver: rows[0].driver,
        bundle: signature,
        warnings: rows.map((r) => r.warnings.length),
        distinctReadbacks: [0, 1].map((i) => new Set(rows.map((r) => r.readbacks[i])).size),
        changingPairs: rows.filter((r) => r.readbacks[0] !== r.readbacks[1]).length,
        over100: rows.map((r) => r.over100),
        afterFirstMaxMs: Math.max(...rows.map((r) => r.afterFirstMaxMs)),
      }
    for (const item of summary.missed) result.missed.push({ api, name, item })
  }
}
// Launch order is fixed within each execution path. The two GPU paths can
// interleave rounds but must never overlap each other or a CPU trial.
const seen = {}
for (const { api, round, name, start, seconds } of order.toSorted((a, b) => a.start - b.start)) {
  const index = (seen[api] ??= 0)
  assert.equal(round * names.length + names.indexOf(name), index)
  seen[api]++
  // A CPU epoch is recorded at call time. Use its readback interval here,
  // while retaining the longer wall time (including Node launch) for safety.
  assert(start >= lastEnd - 2, 'Overlapping timed trials')
  lastEnd = start + seconds * 1000
}
result.trials = seen
console.log(JSON.stringify(result, null, 2))
