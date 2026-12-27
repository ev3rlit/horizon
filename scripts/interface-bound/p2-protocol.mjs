import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hash, json } from './protocol.mjs'

export const plan = {
  input: 'counter',
  commit: 1,
  subjects: ['Ada', 'Bo'],
  revisions: [0, 1],
  route: ['hud', 'cli', 'mcp', 'hud'],
  allowance: 1,
  seed: null,
  runs: 5,
  warmup: 10,
  samples: 100,
  timer: 'process.hrtime.bigint',
  interval: 'first read through last response, including reauthentication',
}

function positive(value) {
  assert.ok(Number.isSafeInteger(value) && value > 0)
}

// Check the saved increments separately from the live adapter assertions. A missing
// initial build is a correctness failure, even if another scope has an extra build.
export function checkSample(row, index) {
  assert.equal(row.index, index)
  for (const key of ['setupNs', 'readsNs', 'finishNs']) positive(row[key])
  const scopes = {}
  let position = 0
  for (const revision of plan.revisions) {
    for (const medium of plan.route) {
      for (const subject of plan.subjects) {
        const entry = row.trace[position++]
        const key = subject + '/' + revision
        const builds = entry.builds
        assert.deepEqual(entry, { subject, revision, medium, builds })
        assert.ok(Number.isSafeInteger(builds) && builds >= 0)
        if (!(key in scopes)) assert.ok(builds > 0, 'missing initial projection')
        scopes[key] = (scopes[key] ?? 0) + builds
      }
    }
  }
  assert.equal(row.trace.length, position)
  assert.deepEqual(row.buildsByScope, scopes)
  const counts = Object.values(scopes)
  const builds = counts.reduce((sum, count) => sum + count, 0)
  assert.ok(Number.isSafeInteger(builds))
  assert.deepEqual(row.stats, {
    checks: 16,
    reads: 16,
    builds,
    delivered: { hud: 8, cli: 4, mcp: 4 },
    submissions: 0,
    confirmations: 0,
  })
  assert.deepEqual(row.outputs, { hudModels: 8, cliJson: 4, mcpJsonRpc: 4, mcpContent: 4 })
  const excess = counts.reduce((sum, n) => sum + Math.max(0, n - plan.allowance), 0)
  assert.equal(row.excess, excess)
  return excess
}

export function summarize(runs) {
  assert.equal(runs.length, plan.runs)
  const pids = new Set()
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
  const excess = []
  const p95 = []
  for (const [position, { run, pid, initNs, rows }] of runs.entries()) {
    assert.equal(run, position + 1)
    positive(pid)
    positive(initNs)
    assert.ok(!pids.has(pid), 'Expected an independent process per run')
    pids.add(pid)
    assert.equal(rows.length, plan.warmup + plan.samples)
    const times = []
    let k = 0
    for (const [index, row] of rows.entries()) {
      const extra = checkSample(row, index)
      if (index < plan.warmup) continue
      times.push(row.readsNs)
      k += extra
      totals.samples++
      for (const key of ['checks', 'reads', 'builds', 'submissions', 'confirmations'])
        totals[key] += row.stats[key]
      for (const [key, n] of Object.entries(row.outputs)) totals[key] += n
      for (const [key, n] of Object.entries(row.buildsByScope)) byScope[key] = (byScope[key] ?? 0) + n
    }
    excess.push(k)
    p95.push(times.sort((a, b) => a - b)[94])
  }
  const [min, , median, , max] = p95.toSorted((a, b) => a - b)
  return {
    K: excess.reduce((sum, n) => sum + n, 0),
    excess,
    totals,
    byScope,
    readsNs: { p95, median, min, max, range: max - min },
    upperNs: max,
  }
}

// Offline only. Read all five raw files, including warmups, without loading the engine.
export function recalculate(dir) {
  const context = json(join(dir, 'context.json'))
  assert.equal(context.stage, 'p2-04a')
  assert.deepEqual(context.plan, plan)
  const { head, environment, source, binaries, tools } = context.original
  assert.match(head, /^[a-f0-9]{40}$/)
  assert.equal(environment.lock, source.files['package-lock.json'])
  assert.deepEqual(environment.options, ['--import', 'tsx'])
  for (const digest of [source.engine, source.cli, binaries.core, binaries.cli, ...Object.values(tools)])
    assert.match(digest, /^[a-f0-9]{64}$/)
  assert.deepEqual(
    context.build.map(({ command }) => command),
    ['npm run build:core', 'npm --prefix packages/cli run build'],
  )
  for (const { ns } of context.build) positive(ns)
  const files = Array.from({ length: plan.runs }, (_, i) => 'run-' + (i + 1) + '.jsonl')
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => name !== 'summary.json')
      .sort(),
    ['context.json', ...files],
  )
  const hashes = { 'context.json': hash(readFileSync(join(dir, 'context.json'))) }
  const runs = files.map((name) => {
    const raw = readFileSync(join(dir, name), 'utf8')
    hashes[name] = hash(raw)
    const [header, ...rows] = raw
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.notEqual(header.pid, context.parent)
    return { ...header, rows }
  })
  return { ...summarize(runs), hashes }
}
