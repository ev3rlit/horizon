// Recompute 03 invariants from archived observations. This never starts a 04 trial.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const base = 'docs/features/semantic-spatial-interface/v3'
const dir = process.argv[2] ?? join(base, 'evidence')
const read = (file) => JSON.parse(readFileSync(join(dir, file + '.json'), 'utf8'))
const cases = JSON.parse(readFileSync(join(base, 'contract-cases.json'), 'utf8'))
const elapsed = (x) => assert.ok(Number.isFinite(x) && x >= 0)
const hostPids = new Set()
for (const name of ['jsx', 'function', 'counter', 'scout']) {
  const data = read('host/' + name + '-1')
  assert.equal(data.input, name)
  assert.equal(data.mode, '03')
  hostPids.add(data.pid)
  assert.deepEqual([data.warmups, data.total, data.samples.length, data.K], [2, 8, 10, 0])
  for (const [i, s] of data.samples.entries()) {
    elapsed(s.elapsedNs)
    assert.deepEqual([s.index, s.warmup, s.checks, s.K], [i, i < 2, 8, 0])
    if (name === 'counter' || name === 'scout')
      assert.deepEqual(
        [s.reads, s.builds, s.snapshots, s.submissions, s.notifications, s.updates, s.revoked],
        [8, 0, 0, 0, 0, 1, true],
      )
    else assert.deepEqual([s.independent, s.sources, s.references, s.normalizations], [8, 16, 8, 0])
  }
}
assert.equal(hostPids.size, 4)
const [web] = read('web/measure')
assert.deepEqual([web.count, web.warmup, web.residual], [8, 2, 0])
assert.deepEqual(web.replacements, { React: 0, JSX: 0, function: 0 })
for (const key of ['P0-C/React', 'P0-C/JSX', 'P0-C/function', 'P0-D/selected', 'P0-D/lang']) {
  const samples = web.samples[key]
  assert.equal(samples.length, 8)
  samples.forEach(elapsed)
}
const ctx = read('web/context')
assert.deepEqual(
  [ctx.pages, ctx.residual, ctx.focusPreserved, ctx.imeCommits, ctx.equipmentRequests],
  [3, [0, 0, 0], true, 0, 0],
)
const { fixture, runs, count } = read('authoring')
assert.deepEqual(fixture, cases.measurement)
assert.deepEqual([runs.length, count], [1, 8])
const expected = {
  values: fixture.values.flatMap((v) => [v, v * 1.2, v, v * 1.2, v, v * 1.2]),
  widths: fixture.widths.flatMap((w) => [w, Number(w > 108)]),
  cameraX: fixture.expectedX.flatMap((x) => [x, 540, 1]),
  review: fixture.widths,
}
for (const [key, values] of Object.entries(expected)) {
  const { K, p95, records } = runs[0][key]
  assert.deepEqual([K, p95, records.length], [0, null, 8])
  for (const row of records) {
    elapsed(row.elapsedMs)
    assert.equal(row.results.length, values.length)
    values.forEach((expected, i) => {
      const actual = row.results[i]
      if (key === 'cameraX' && i % 3 === 0)
        assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-6)
      else assert.equal(actual, expected)
    })
    const { changes, generated, compiles, permissions } = row.observed
    assert.deepEqual([generated, compiles, permissions, row.K], [0, 0, key === 'review' ? 8 : 0, 0])
    assert.equal(changes.length, 4)
    changes.forEach(({ evaluations, layouts }, i) => {
      const selected = key === 'values' && i !== 1
      assert.equal(evaluations, selected ? 8 : 0)
      assert.equal(layouts, selected || (key === 'widths' && i === 3) ? 8 : 0)
    })
  }
}
const installs = read('consumer')
assert.deepEqual(
  installs.map((i) => i.mode),
  ['default', 'relay', 'mixed', 'restored', 'republished'],
)
for (const item of installs.slice(0, 4))
  assert.deepEqual(item.comparison, [
    { count: 2, price: 4 },
    { count: 2, price: 4 },
  ])
assert.deepEqual(installs.at(-1).result, {
  before: [75, 75, 40],
  after: [75, 75, 60],
  requests: 0,
  events: 1,
  control: 'slider',
})
for (const [script, folder] of [
  ['audit', 'surface'],
  ['costs', 'surface-measure'],
]) {
  const report = JSON.parse(
    execFileSync(process.execPath, ['scripts/v3-surface-' + script + '.mjs', join(dir, folder)], {
      encoding: 'utf8',
    }),
  )
  if (script === 'audit') assert.equal(report.readyForDeviceTiming, true)
  else {
    assert.equal(report.mode, 'instrumentation')
    assert.equal(Object.keys(report.summary).length, 6)
    for (const entry of Object.values(report.summary)) assert.equal(entry.K, 0)
  }
}
console.log(
  '03 evidence verified: 4 host inputs, 5 web inputs, 4 CPU inputs, 5 installs, 2 device captures, 6 device measurements. No 04 p95 or U.',
)
