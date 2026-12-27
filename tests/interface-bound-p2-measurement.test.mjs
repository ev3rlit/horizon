import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { verify } from '../scripts/interface-bound/p2-measure.mjs'
import { checkSample, summarize } from '../scripts/interface-bound/p2-protocol.mjs'

const root = 'docs/measurements/interface-intent/bound/p2-04a/'

function fixture(index, offset = 0, extra = 0) {
  const trace = Array.from({ length: 16 }, (_, i) => ({
    subject: i % 2 ? 'Bo' : 'Ada',
    revision: i < 8 ? 0 : 1,
    medium: ['hud', 'cli', 'mcp', 'hud'][Math.floor(i / 2) % 4],
    builds: i % 8 < 2 ? 1 : i === 15 ? extra : 0,
  }))
  return {
    index,
    setupNs: 7000,
    finishNs: 6000,
    readsNs: index < 10 ? 9999 : offset + 110 - index,
    trace,
    stats: {
      checks: 16,
      reads: 16,
      builds: 4 + extra,
      delivered: { hud: 8, cli: 4, mcp: 4 },
      submissions: 0,
      confirmations: 0,
    },
    outputs: { hudModels: 8, cliJson: 4, mcpJsonRpc: 4, mcpContent: 4 },
    buildsByScope: { 'Ada/0': 1, 'Bo/0': 1, 'Ada/1': 1, 'Bo/1': 1 + extra },
    excess: extra,
  }
}

function synthetic() {
  return [200, 400, 300, 100, 500].map((offset, i) => ({
    pid: 100 + i,
    run: i + 1,
    initNs: 1000,
    rows: Array.from({ length: 110 }, (_, index) =>
      fixture(index, offset, index < 10 ? 50 : index === 10 ? i : 0),
    ),
  }))
}

test('P2 04A · rank each worker separately and exclude warmups from both time and K', () => {
  const result = summarize(synthetic())
  assert.deepEqual(result.readsNs, {
    p95: [295, 495, 395, 195, 595],
    median: 395,
    min: 195,
    max: 595,
    range: 400,
  })
  assert.equal(result.upperNs, 595)
  assert.deepEqual(result.excess, [0, 1, 2, 3, 4])
  assert.equal(result.K, 10)
  assert.equal(result.totals.builds, 2010)
  assert.equal(result.totals.checks, 8000)
  assert.deepEqual(result.byScope, { 'Ada/0': 500, 'Bo/0': 500, 'Ada/1': 500, 'Bo/1': 510 })
})

test('P2 04A · reject missing work even with a compensating build in another scope', () => {
  const row = fixture(10, 0, 1)
  row.trace[8].builds = 0
  row.stats.builds--
  row.buildsByScope['Ada/1'] = 0
  row.excess = 0
  assert.throws(() => checkSample(row, 10), /missing initial projection/)
})

test('P2 04A · reject changed policy, media, costs, checks and malformed timing', () => {
  for (const corrupt of [
    (r) => r.trace.pop(),
    (r) => (r.trace[1].subject = 'Ada'),
    (r) => (r.trace[8].revision = 0),
    (r) => (r.trace[2].medium = 'hud'),
    (r) => (r.trace[2].builds = -1),
    (r) => r.buildsByScope['Bo/0']++,
    (r) => r.excess++,
    (r) => r.stats.reads--,
    (r) => r.stats.checks--,
    (r) => r.stats.delivered.mcp--,
    (r) => r.stats.submissions++,
    (r) => r.stats.confirmations++,
    (r) => r.outputs.mcpContent--,
    (r) => r.outputs.cliJson--,
    (r) => r.outputs.hudModels--,
    (r) => (r.readsNs = 0),
    (r) => (r.setupNs = NaN),
    (r) => (r.finishNs = 0.5),
    (r) => r.index++,
  ]) {
    const row = fixture(0)
    corrupt(row)
    assert.throws(() => checkSample(row, 0), String(corrupt))
  }
})

test('P2 04A · reject a short set, shared process, missing row or broken warmup', () => {
  const runs = synthetic()
  assert.throws(() => summarize(runs.slice(1)))
  runs[1].pid = runs[0].pid
  assert.throws(() => summarize(runs), /independent process/)
  runs[0].rows.pop()
  assert.throws(() => summarize(runs), { actual: 109, expected: 110 })
  const bad = synthetic()
  bad[0].rows[1].stats.checks--
  assert.throws(() => summarize(bad))
})

test('P2 04A · the summary pins the five runs, build context and timing scripts', () => {
  const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
  assert.equal(
    digest(root + 'summary.json'),
    '8f973fa44122f239a40e5d5b916730bd21b2077231c076b105bd9e2751c8dc6d',
  )
  const { original } = JSON.parse(readFileSync(root + 'context.json', 'utf8'))
  for (const [path, expected] of Object.entries(original.tools)) {
    assert.ok(path.startsWith('scripts/interface-intent/'))
    assert.equal(digest(path.replace('scripts/interface-intent/', 'scripts/interface-bound/')), expected)
  }
  assert.deepEqual(verify(root), JSON.parse(readFileSync(root + 'summary.json', 'utf8')))
})

// Use only the raw events and integer times, independent of the producer's parser and ranking.
test('P2 04A · count builds by principal and revision and rank the sixth largest time of each run', () => {
  const saved = JSON.parse(readFileSync(root + 'summary.json', 'utf8'))
  const ranks = []
  const counts = []
  const processes = new Set()
  const totals = {
    samples: 0,
    checks: 0,
    reads: 0,
    builds: 0,
    submissions: 0,
    confirmations: 0,
    hudModels: 0,
    cliJson: 0,
    mcpJsonRpc: 0,
    mcpContent: 0,
  }
  const byScope = {}
  for (let run = 1; run <= 5; run++) {
    const [header, ...rows] = readFileSync(root + 'run-' + run + '.jsonl', 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    processes.add(header.pid)
    assert.equal(header.run, run)
    assert.equal(rows.length, 110)
    const times = []
    let extra = 0
    for (const [index, row] of rows.entries()) {
      assert.equal(row.index, index)
      assert.equal(row.trace.length, 16)
      const builds = new Map()
      for (const [i, entry] of row.trace.entries()) {
        const subject = i % 2 ? 'Bo' : 'Ada'
        const revision = i < 8 ? 0 : 1
        const medium = ['hud', 'hud', 'cli', 'cli', 'mcp', 'mcp', 'hud', 'hud'][i % 8]
        assert.deepEqual([entry.subject, entry.revision, entry.medium], [subject, revision, medium])
        const key = subject + '/' + revision
        if (!builds.has(key)) assert.ok(entry.builds >= 1)
        builds.set(key, (builds.get(key) ?? 0) + entry.builds)
      }
      assert.equal(builds.size, 4)
      if (index < 10) continue
      totals.samples++
      times.push(row.readsNs)
      for (const [key, n] of builds) {
        byScope[key] = (byScope[key] ?? 0) + n
        totals.builds += n
        extra += n - 1
      }
      for (const key of ['checks', 'reads', 'submissions', 'confirmations'])
        totals[key] += row.stats[key]
      for (const [key, n] of Object.entries(row.outputs)) totals[key] += n
    }
    ranks.push(times.sort((a, b) => b - a)[5])
    counts.push(extra)
  }
  assert.equal(processes.size, 5)
  const [max, , median, , min] = ranks.toSorted((a, b) => b - a)
  assert.deepEqual(saved.readsNs, { p95: ranks, median, min, max, range: max - min })
  assert.equal(saved.upperNs, max)
  assert.deepEqual(saved.byScope, byScope)
  assert.deepEqual(saved.totals, totals)
  assert.deepEqual(saved.excess, counts)
  assert.equal(
    saved.K,
    counts.reduce((a, b) => a + b),
  )
})
