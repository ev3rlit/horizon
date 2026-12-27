import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const base = 'docs/measurements/interface-intent'
export const source = '252df87294e51f3706e81509ee17376007336118'
export const before = '708aa0f936d48630ddba715df553d5b029af9135'
export const hash = (data) => createHash('sha256').update(data).digest('hex')
export const json = (path) => JSON.parse(readFileSync(path, 'utf8'))

// The direct and headless controls were captured in 03, before any timing run.
export const controls = {
  beforeJs: '405e8b6c9aea5f25e3e5ccac26b6dee27db0257ef0eeb17e6df08da965b0cb93',
  sourceJs: '4571133a6f930cd188066ec122c17479fe2e634b24912643f1ee4fa00fd5fa90',
  direct: 'be0db84fd4a2e70fa3237ef44e6054494093e7e2fd0a88631da4e28b63ca65aa',
  demo: '81a0bece06d84909e0ae5baf10828520ec29adafa2a23da139216ad1346bfb13',
}

export const inputs = ['recovery', 'purchase']
const timing = [
  'setupNs',
  'ownerNs',
  'commitNs',
  'readsNs',
  'beforeNs',
  'offNs',
  'beforeSetupNs',
  'offSetupNs',
]
const replica = ['poll20Ns', 'confirmNs', 'poll50Ns', 'replicaNs']
export const protocol = {
  runs: 5,
  warmup: 10,
  samples: 100,
  reads: 8,
  allowance: 1,
  seed: null,
  timer: 'process.hrtime.bigint',
  columns: ['index', 'commit', 'reads', 'onCommit', 'afterReads', 'records', 'inputs', ...timing],
  purchaseOnly: replica,
}

export const schedule = Array.from({ length: protocol.runs }, (_, i) =>
  inputs.map((input) => ({ input, run: i + 1 })),
).flat()

function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const min = sorted[0],
    max = sorted.at(-1)
  return { p95: values, median: sorted[2], min, max, range: max - min }
}

function positive(n) {
  assert.ok(Number.isSafeInteger(n) && n > 0, 'Expected a positive integer, got ' + n)
}

export function checkRow(input, i, values) {
  const columns = input === 'purchase' ? [...protocol.columns, ...replica] : protocol.columns
  assert.equal(values.length, columns.length)
  const row = Object.fromEntries(columns.map((key, j) => [key, values[j]]))
  assert.equal(row.index, i)
  assert.equal(row.commit, 1)
  assert.equal(row.reads, protocol.reads)
  positive(row.onCommit)
  positive(row.afterReads)
  assert.ok(row.afterReads >= row.onCommit)
  assert.equal(row.records, 2)
  assert.equal(row.inputs, input === 'purchase' ? 1 : 0)
  for (const field of timing) positive(row[field])
  assert.ok(row.ownerNs >= row.commitNs + row.readsNs)
  if (input === 'purchase') {
    for (const field of replica) positive(row[field])
    assert.equal(row.replicaNs, row.poll20Ns + row.confirmNs + row.poll50Ns)
  }
  return row
}

export function summarize(runs) {
  assert.equal(runs.length, schedule.length)
  const pids = new Set()
  const result = { K: 0 }
  for (const input of inputs) {
    const fields = input === 'purchase' ? [...timing, ...replica] : timing
    const p95 = Object.fromEntries(fields.map((field) => [field, []]))
    const excess = []
    for (const { run } of schedule.filter((s) => s.input === input)) {
      const block = runs.find((s) => s.input === input && s.run === run)
      assert.ok(block, 'Missing ' + input + '-' + run)
      positive(block.pid)
      positive(block.initNs)
      assert.ok(!pids.has(block.pid), 'Each execution needs its own process')
      pids.add(block.pid)
      assert.equal(block.rows.length, protocol.warmup + protocol.samples)
      const rows = block.rows.map((values, i) => checkRow(input, i, values)).slice(protocol.warmup)
      excess.push(rows.reduce((k, row) => k + Math.max(0, row.afterReads - protocol.allowance), 0))
      for (const field of fields)
        p95[field].push(rows.map((row) => row[field]).sort((a, b) => a - b)[94])
    }
    const times = Object.fromEntries(fields.map((key) => [key, distribution(p95[key])]))
    const K = excess.reduce((a, b) => a + b, 0)
    result[input] = { K, excess, ...times }
    result.K += K
  }
  return result
}

// Offline only. No engine imports, clock reads or fresh trials.
export function recalculate(dir) {
  const context = json(join(dir, 'context.json'))
  assert.deepEqual(context.protocol, protocol)
  assert.equal(context.before, before)
  assert.equal(context.source, source)
  assert.equal(context.build.before.js, controls.beforeJs)
  if (context.stage === '04a') assert.equal(context.build.off.js, controls.sourceJs)
  assert.equal(hash(JSON.stringify(context.direct) + '\n'), controls.direct)
  assert.equal(hash(JSON.stringify(context.demo, null, 2) + '\n'), controls.demo)
  const hashes = { context: hash(readFileSync(join(dir, 'context.json'))) }
  const runs = schedule.map(({ input, run }) => {
    const file = input + '-' + run + '.jsonl'
    const raw = readFileSync(join(dir, file), 'utf8')
    hashes[file] = hash(raw)
    const [header, ...rows] = raw
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(header.input, input)
    assert.equal(header.run, run)
    return { ...header, rows }
  })
  const metrics = summarize(runs)
  if (context.stage === '04a')
    metrics.upperNs = Object.fromEntries(inputs.map((name) => [name, metrics[name].ownerNs.max]))
  return { ...metrics, hashes }
}
