import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

// Independent of the measurement and decision scripts. Pin both manifests so that
// changing a row and regenerating its summary cannot silently change the evidence.
const manifests = {
  '04a': 'a977b85d0d99152df4a1cbc29639dc89d9760a66689fb8bba9b0902d0415053c',
  '04b-1': '43c27b0317dc19cd461f1347dde161821fa1073d8e09e74d1d7b653e32dfb3e2',
}
const inputs = ['recovery', 'purchase']
const counters = ['index', 'commit', 'reads', 'onCommit', 'afterReads', 'records', 'inputs']
const times = 'setupNs ownerNs commitNs readsNs beforeNs offNs beforeSetupNs offSetupNs'.split(' ')
const replica = ['poll20Ns', 'confirmNs', 'poll50Ns', 'replicaNs']
const positive = (n) => Number.isSafeInteger(n) && n > 0
const sum = (values) => values.reduce((total, n) => total + n, 0)

function rank(values, fraction) {
  return values.toSorted((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]
}

const digest = (data) => createHash('sha256').update(data).digest('hex')

function sampleExcess(row, index, purchase) {
  assert.deepEqual(row.slice(0, 4), [index, 1, 8, 1])
  assert.ok(positive(row[4]) && row[4] <= 9)
  assert.deepEqual(row.slice(5, 7), [2, Number(purchase)])
  const durations = row.slice(counters.length)
  assert.equal(durations.length, times.length + (purchase ? replica.length : 0))
  assert.ok(durations.every(positive))
  const [, owner, commit, reads] = durations
  assert.ok(owner >= commit + reads)
  if (purchase) assert.equal(sum(durations.slice(-4, -1)), durations.at(-1))
  return row[4] - 1
}

function audit(stage) {
  const dir = new URL('../docs/measurements/interface-intent/bound/' + stage + '/', import.meta.url)
  function read(file, expectedHash) {
    const bytes = readFileSync(new URL(file, dir))
    assert.equal(digest(bytes), expectedHash, stage + '/' + file)
    return bytes.toString()
  }
  const saved = JSON.parse(read('summary.json', manifests[stage]))
  const context = JSON.parse(read('context.json', saved.hashes.context))
  assert.equal(context.stage, stage)
  assert.equal(context.build.before.ref, context.before)
  // Both stages used one detached HEAD. The source manifest includes the uncommitted code.
  assert.equal(context.build.off.ref, digest(JSON.stringify(context.manifest)))
  assert.equal(context.build.before.preserved, true)
  assert.equal(context.schedule.length, 10)
  assert.deepEqual(context.protocol, {
    runs: 5,
    warmup: 10,
    samples: 100,
    reads: 8,
    allowance: 1,
    seed: null,
    timer: 'process.hrtime.bigint',
    columns: [...counters, ...times],
    purchaseOnly: replica,
  })
  const pids = new Set()
  const metrics = {}
  for (const input of inputs) {
    const purchase = input === 'purchase'
    const columns = purchase ? [...times, ...replica] : times
    const excess = []
    const runs = []
    for (let run = 1; run <= 5; run++) {
      assert.deepEqual(context.schedule[(run - 1) * 2 + Number(purchase)], { input, run })
      const file = input + '-' + run + '.jsonl'
      const [header, ...rows] = read(file, saved.hashes[file])
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
      assert.equal(header.input, input)
      assert.equal(header.run, run)
      assert.ok(positive(header.pid) && positive(header.initNs))
      pids.add(header.pid)
      assert.equal(rows.length, 110)
      const counts = rows.map((row, i) => sampleExcess(row, i, purchase))
      assert.ok(counts.every((n) => n === (stage === '04a' ? 8 : 0)))
      excess.push(sum(counts.slice(10)))
      runs.push(rows.slice(10))
    }
    const group = { K: sum(excess), excess }
    for (const [i, name] of columns.entries()) {
      const p95 = runs.map((rows) =>
        rank(
          rows.map((row) => row[counters.length + i]),
          0.95,
        ),
      )
      const min = Math.min(...p95)
      const max = Math.max(...p95)
      group[name] = { p95, median: rank(p95, 0.5), min, max, range: max - min }
    }
    assert.deepEqual(group, saved[input], stage + '/' + input)
    metrics[input] = group
  }
  assert.equal(pids.size, 10)
  assert.equal(readdirSync(dir).filter((name) => name.endsWith('.jsonl')).length, 10)
  assert.equal(sum(inputs.map((input) => metrics[input].K)), saved.K)
  return { context, metrics, upperNs: saved.upperNs }
}

test('05 · independently derive both K totals, every p95 and the frozen 04A limits from the raw trials', () => {
  const a = audit('04a')
  const b = audit('04b-1')
  for (const field of ['source', 'before', 'head', 'tools', 'environment', 'direct', 'demo'])
    assert.deepEqual(a.context[field], b.context[field])
  assert.equal(a.context.build.off.ref, a.context.source)
  assert.deepEqual(a.context.manifest.files, b.context.manifest.files)
  assert.notEqual(a.context.manifest.engine, b.context.manifest.engine)
  assert.equal(b.upperNs, undefined, '04B must not replace the 04A limits')
  assert.equal(a.context.build.before.js, b.context.build.before.js)
  assert.notEqual(a.context.build.off.js, b.context.build.off.js)
  for (const input of inputs) {
    const baseline = a.metrics[input]
    const candidate = b.metrics[input]
    const limit = baseline.ownerNs.max
    assert.equal(limit, a.upperNs[input])
    assert.equal(baseline.K, 4000)
    assert.equal(candidate.K, 0)
    assert.ok(candidate.ownerNs.median <= limit)
    assert.equal(candidate.ownerNs.p95.length, 5)
  }
})

test('05 · a missing mandatory evaluation cannot masquerade as zero excess', () => {
  const row = [10, 1, 8, 1, 1, 2, 0, 1, 3, 1, 1, 1, 1, 1, 1]
  assert.equal(sampleExcess(row, 10, false), 0)
  assert.throws(() => sampleExcess(row.with(3, 0), 10, false), assert.AssertionError)
  assert.throws(() => sampleExcess(row.with(4, 0), 10, false), assert.AssertionError)
  assert.throws(() => sampleExcess(row.with(2, 7), 10, false), assert.AssertionError)
  assert.throws(() => sampleExcess(row.with(8, 1), 10, false), assert.AssertionError)
  const purchase = [...row.with(6, 1), 2, 3, 4, 9]
  assert.equal(sampleExcess(purchase, 10, true), 0)
  assert.throws(() => sampleExcess(purchase.with(-1, 8), 10, true), assert.AssertionError)
})
