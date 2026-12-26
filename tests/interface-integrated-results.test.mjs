// Read the integrated evidence without importing a benchmark, the engine, or an unstaged
// connection adapter. Work backwards from raw counters and the sixth largest duration.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../docs/measurements/interface-intent/integrated-04/', import.meta.url)
const bytes = (path) => readFileSync(new URL(path, root), 'utf8')
const sha = (value) => createHash('sha256').update(value).digest('hex')
const historical = JSON.parse(bytes('historical.json'))
const summary = JSON.parse(bytes('summary.json'))
const inputs = ['recovery', 'purchase', 'p2-source', 'p2-bound', 'panels', 'comparison', 'markers']

test('04 preserves the complete set, the frozen U and the two previous attempt records', () => {
  assert.equal(
    sha(bytes('historical.json')),
    '0b4318580cb282e83adff9a7534f0f909210387df8267da53b539e11d83c3bc9',
  )
  assert.equal(
    sha(bytes('summary.json')),
    '12ac06595d2d9d7a848849e2857be4f6c1a4f5d9b43ff355ae57dcbae63a1227',
  )
  const names = [
    'context.json',
    'baseline.json',
    ...inputs.flatMap((name) =>
      Array.from({ length: 5 }, (_, index) => name + '-' + (index + 1) + '.jsonl'),
    ),
  ].sort()
  assert.deepEqual(readdirSync(new URL('runs/', root)).sort(), names)
  assert.deepEqual(Object.keys(summary.hashes).sort(), names)
  for (const name of names) assert.equal(sha(bytes('runs/' + name)), summary.hashes[name], name)
  for (const family of ['source', 'bound']) {
    assert.deepEqual(summary.history[family].owner, historical[family].owner)
    assert.deepEqual(summary.history[family].p2, historical[family].p2)
  }
  assert.deepEqual(
    [summary.K, summary.changes, summary.failed, summary.next],
    [0, 0, ['p2-source'], '04'],
  )
})

function read(input, row) {
  if (Array.isArray(row)) {
    assert.deepEqual(row.slice(1, 4), [1, 8, 1])
    assert.equal(row[5], 2)
    return [row[8], row[4] - 1]
  }
  if (input.startsWith('p2-')) {
    const calls = row.trace?.map((call) => call.builds) ?? row.builds
    const counts = [0, 0, 0, 0]
    assert.equal(calls.length, 16)
    for (const [i, value] of calls.entries()) counts[(i < 8 ? 0 : 2) + (i % 2)] += value
    for (const n of counts) assert.ok(n >= 1)
    assert.equal(row.stats?.checks ?? row.checks.reduce((a, b) => a + b), 16)
    return [row.readsNs ?? row.elapsedNs, counts.reduce((a, b) => a + b) - 4]
  }
  const result = row.result
  if (input === 'panels') {
    assert.deepEqual(
      [result.moves.length, result.edit.delta, result.stale, result.requests],
      [8, 1, 'conflict', 0],
    )
    return [row.elapsedNs, result.moves.at(-1).generations - result.initial.generations]
  }
  if (input === 'comparison') {
    assert.deepEqual(
      [
        result.rows.length,
        result.initial,
        result.changedInput.reevaluations,
        result.changedInput.result,
      ],
      [8, 2, 2, 'stale'],
    )
    return [row.elapsedNs, result.rows.at(-1).simulations - result.initial]
  }
  assert.equal(result.frames.length, 8)
  let hidden = 0
  for (const frame of result.frames) {
    assert.deepEqual([frame.observations, frame.below, frame.visibleCommands], [1000, 200, 100])
    hidden += frame.occludedCommands
  }
  return [row.elapsedNs, hidden]
}

test('04 independently recovers all seven p95 series, K and cap decisions from 3,500 measured rows', () => {
  const pids = new Set([JSON.parse(bytes('runs/context.json')).parent])
  const fixed = JSON.parse(bytes('runs/baseline.json'))
  for (const input of inputs) {
    const series = []
    let K = 0
    for (let i = 1; i <= 5; i++) {
      const [header, ...rows] = bytes('runs/' + input + '-' + i + '.jsonl')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
      assert.deepEqual([header.input, header.run, rows.length], [input, i, 110])
      assert.ok(!pids.has(header.pid))
      pids.add(header.pid)
      const measured = []
      for (const [index, row] of rows.entries()) {
        assert.equal(row.index ?? row[0], index)
        const [ns, extra] = read(input, row)
        assert.ok(Number.isSafeInteger(ns) && ns > 0 && Number.isSafeInteger(extra) && extra >= 0)
        if (index < 10) continue
        measured.push(ns)
        K += extra
      }
      series.push(measured.sort((a, b) => b - a)[5])
    }
    const [max, , median, , min] = series.toSorted((a, b) => b - a)
    const ns = { p95: series, median, min, max, range: max - min }
    const cap = (family) => historical[family].stages['04a'][input].ns.max
    const upperNs = Object.hasOwn(fixed, input)
      ? max
      : input.startsWith('p2-')
        ? historical[input.slice(3)].stages['p2-04a'].p2.ns.max
        : Math.min(cap('source'), cap('bound'))
    const check = summary.checks[input]
    assert.deepEqual([check.ns, check.K, check.upperNs], [ns, K, upperNs])
    if (Object.hasOwn(fixed, input)) assert.equal(fixed[input].upperNs, max)
    assert.equal(check.pass, K === 0 && median <= upperNs, input)
    assert.equal(check.pass, !summary.failed.includes(input), input)
  }
})

const finished = {
  number: 1,
  hash: 'df4f8a7224b5b000bdd631f709bace16f3de1fb41120b3ea2821a82f5f1fce83',
  controls: 14,
}
test('04 the final P2 comparison honors both original limits without recreating the unaffected inputs', () => {
  const folder = 'p2-' + finished.number + '/'
  const contents = bytes(folder + 'summary.json')
  assert.equal(sha(contents), finished.hash)
  const recorded = JSON.parse(contents)
  const finalReport = JSON.parse(bytes('final.json'))
  const quality = JSON.parse(bytes(folder + 'quality.json'))
  const expected = [...Object.keys(recorded.hashes), 'summary.json'].sort()
  assert.deepEqual(readdirSync(new URL(folder, root)).sort(), expected)
  for (const [name, digest] of Object.entries(recorded.hashes))
    assert.equal(sha(bytes(folder + name)), digest)
  assert.equal(quality.length, finished.controls)
  assert.ok(quality.every((entry) => entry.code === 0))
  assert.deepEqual(
    [
      recorded.quality,
      finalReport.next,
      finalReport.reason,
      finalReport.bestK,
      finalReport.used,
      finalReport.best,
      finalReport.stalled,
    ],
    ['pass', '05', 'complete', 0, finished.number, finished.number, 0],
  )
  const processes = new Set()
  for (const input of inputs) {
    const check = finalReport.checks[input]
    if (!input.startsWith('p2-')) {
      assert.deepEqual(check, summary.checks[input])
      continue
    }
    const series = []
    const groups = [0, 0, 0, 0]
    let excess = 0
    for (let i = 1; i <= 5; i++) {
      const [head, ...rows] = bytes(folder + input + '-' + i + '.jsonl')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
      assert.deepEqual([head.input, head.run, rows.length], [input, i, 110])
      assert.ok(!processes.has(head.pid))
      processes.add(head.pid)
      const times = []
      for (const [index, row] of rows.entries()) {
        assert.equal(row.index, index)
        const [ns, k] = read(input, row)
        if (index < 10) continue
        const calls = row.trace?.map((call) => call.builds) ?? row.builds
        for (const [j, n] of calls.entries()) groups[(j < 8 ? 0 : 2) + (j % 2)] += n
        times.push(ns)
        excess += k
      }
      series.push(times.sort((a, b) => b - a)[5])
    }
    const [max, , median, , min] = series.toSorted((a, b) => b - a)
    const upper = historical[input.slice(3)].stages['p2-04a'].p2.ns.max
    assert.deepEqual(groups, [500, 500, 500, 500])
    assert.deepEqual(check.ns, { p95: series, median, min, max, range: max - min })
    assert.deepEqual([check.upperNs, check.K, excess, check.pass], [upper, 0, 0, true])
    assert.ok(median <= upper)
  }
})
