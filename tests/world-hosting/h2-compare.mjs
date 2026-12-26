// Record with two core output directories, or summarize an existing capture with one JSON path.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const order = 'ABBA' + 'BAAB'
const bench = fileURLToPath(new URL('h2-bench.mjs', import.meta.url))
const [before, after, flag] = process.argv.slice(2)
assert.ok(flag === undefined || flag === '--observe')
if (!before) throw Error('Expected a capture, or two core build directories.')

function record() {
  let setup
  const runs = []
  for (const label of order) {
    const output = execFileSync(
      process.execPath,
      ['--import', 'tsx', bench, label === 'A' ? before : after, ...(flag ? [flag] : [])],
      { encoding: 'utf8' },
    )
    const { samples, ...meta } = JSON.parse(output)
    setup ??= meta
    assert.deepEqual(meta, setup)
    runs.push(samples)
  }
  return { order, setup, runs }
}

function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1)
  const q = (p) => sorted[Math.ceil(p * sorted.length) - 1]
  return { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1), sd: Math.round(Math.sqrt(variance)) }
}

function summarize({ order: sequence, setup, runs }) {
  assert.equal(sequence, order)
  assert.equal(runs.length, order.length)
  assert.equal(setup.mismatches, 0)
  const table = {}
  for (const [key, calls] of Object.entries(setup.calls)) {
    const rows = runs.map((run) => run[key])
    for (const run of rows) {
      assert.equal(run.length, setup.repeats)
      for (const row of run) {
        assert.equal(row.length, setup.columns.length)
        const [total, both, peak, late, overrun] = row
        assert.ok(total >= both && both > 0 && total >= peak && peak > 0)
        assert.ok(Number.isInteger(late) && late >= 0 && late <= calls)
        assert.equal(late > 0, peak > setup.limitNs)
        assert.ok(overrun >= Math.max(0, peak - setup.limitNs) && overrun <= total)
      }
    }
    for (const label of ['A', 'B']) {
      const select = (start, end) =>
        rows.flatMap((r, i) => (sequence[i] === label && i >= start && i < end ? r : []))
      const all = select(0, 8)
      const lateWindows = all.filter((row) => row[3] > 0)
      table[key + '.' + label] = {
        ...(setup.columns.includes('threadUs') && {
          threadUs: distribution(all.map((row) => row[5])),
          gcWindows: all.filter((row) => row[6]).length,
          lateWindows: lateWindows.length,
          lateWithGC: lateWindows.filter((row) => row[6]).length,
          lateBelowHalfBudgetCPU: lateWindows.filter((row) => row[5] * 1000 < setup.limitNs / 2).length,
          lateBelowHalfBudgetCPUWithoutGC: lateWindows.filter(
            (row) => !row[6] && row[5] * 1000 < setup.limitNs / 2,
          ).length,
        }),
        windows: all.length,
        calls: all.length * calls,
        ...distribution(all.map((a) => a[0])),
        halfP50: [0, 4].map((i) => distribution(select(i, i + 4).map((a) => a[0])).p50),
        both: distribution(all.map((a) => a[1])),
        maxCall: Math.max(...all.map((a) => a[2])),
        late: all.reduce((sum, a) => sum + a[3], 0),
        overrun: all.reduce((sum, a) => sum + a[4], 0),
      }
    }
  }
  return table
}

if (after) {
  const capture = record()
  summarize(capture)
  console.log(JSON.stringify(capture).replaceAll(']],"', ']],\n"'))
} else {
  console.log(JSON.stringify(summarize(JSON.parse(readFileSync(before, 'utf8'))), null, 2))
}
