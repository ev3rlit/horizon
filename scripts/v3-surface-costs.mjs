// Recompute device and CPU samples from the submitted frames, including missing data checks.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const folder = process.argv[2]
if (!folder) throw Error('Expected a surface-measure directory')
const report = JSON.parse(readFileSync(join(folder, 'report.json'), 'utf8'))
const { display, measurement: fixture } = JSON.parse(
  readFileSync('docs/features/semantic-spatial-interface/v3/contract-cases.json', 'utf8'),
)
assert.equal(report.state, 'complete')
assert.deepEqual(report.fixture, fixture)
assert.equal(report.font, display.fontSha256)
assert.ok(['persistent', 'instrumentation'].includes(report.mode))
const full = report.mode === 'persistent'
const summary = {}
const count = full ? fixture.runs : 1
assert.equal(report.rows.length, 6 * count)
for (const backend of ['webgpu', 'webgl2'])
  for (const path of ['values', 'widths', 'cameraX']) {
    const subset = report.rows.filter((row) => row.backend === backend && row.path === path)
    assert.equal(subset.length, count)
    const result = (summary[backend + '/' + path] = { K: 0, measurements: [] })
    for (const [index, run] of subset.entries()) {
      assert.equal(run.run, index + 1)
      assert.equal(run.adapter, subset[0].adapter)
      assert.equal(run.browser, subset[0].browser)
      assert.ok(run.adapter && !/fallback|software|llvmpipe|swiftshader/i.test(run.adapter))
      assert.equal(run.warmup.length, full ? fixture.warmup : 0)
      assert.equal(run.records.length, full ? fixture.samples : 1)
      const values = { cpuMs: [], deviceMs: [], elapsedMs: [] }
      let total = 0
      for (const record of [...run.warmup, ...run.records]) {
        assert.deepEqual(
          record.rows.map((r) => r.input),
          fixture[path],
        )
        let cpu = 0,
          gpu = 0
        for (const [step, row] of record.rows.entries()) {
          const value = path === 'values' ? row.input : 75
          const width = path === 'widths' ? row.input : 120
          assert.deepEqual(
            row.checkedValues,
            Array(path === 'values' ? 3 : 1).fill([value, (width * value) / 100]),
          )
          assert.equal(row.hit, width > 108)
          if (path === 'cameraX')
            assert.ok(Math.abs(row.point.x - fixture.expectedX[step]) <= 1e-6 && row.point.y === 540)
          assert.equal(row.costs.length, path === 'values' ? 2 : 1)
          assert.ok(row.prepared >= 0 && row.elapsedMs >= row.prepared)
          cpu += row.prepared
          for (const cost of row.costs) {
            assert.equal(cost.deviceStatus, 'measured')
            assert.ok(cost.deviceMs > 0 && cost.draws > 0 && cost.uploadBytes > 0)
            gpu += cost.deviceMs
          }
        }
        const d = record.changes
        assert.equal(record.sourceChanges, 0)
        const K =
          record.compiles +
          (path === 'values'
            ? d[1].evaluations + d[1].layouts
            : path === 'widths'
              ? d[0].mounts + d[1].mounts + d[2].mounts
              : d.reduce((n, v) => n + v.evaluations + v.glyphs, 0))
        assert.equal(record.K, K)
        assert.equal(record.cpuMs, cpu)
        assert.equal(record.deviceMs, gpu)
        assert.ok(record.elapsedMs >= cpu)
        if (run.warmup.includes(record)) continue
        total += K
        for (const key in values) values[key].push(record[key])
      }
      assert.equal(total, run.K)
      result.K += total
      const costs = Object.fromEntries(
        Object.entries(values).map(([key, array]) => [
          key,
          array.sort((a, b) => a - b)[full ? fixture.rank - 1 : 0],
        ]),
      )
      if (full) assert.deepEqual(costs, run.p95)
      result.measurements.push(costs)
    }
    if (full) {
      for (const key of ['cpuMs', 'deviceMs', 'elapsedMs']) {
        const sorted = result.measurements.map((r) => r[key]).sort((a, b) => a - b)
        result[key] = { medianP95: sorted[2], maxP95: sorted[4] }
      }
    }
  }
console.log(JSON.stringify({ mode: report.mode, summary }, null, 2))
