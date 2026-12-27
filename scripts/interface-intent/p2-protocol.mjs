// Archive validation is offline. Importing this module never constructs a host or starts a client.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { base, hash, json } from './protocol.mjs'

export const source = 'fd3de6cd40913938324d9bd4d7f1d725ecd8629b'
export const directory = join(base, 'p2-04a')
const control = readFileSync(join(base, 'p2-03/repeat.json'))
export const reference = JSON.parse(control)
export const protocol = {
  runs: 5,
  warmup: 10,
  samples: 100,
  allowance: 1,
  timer: 'process.hrtime.bigint',
  seed: null,
  commit: 1,
  timeUs: 20_000,
  control: hash(control),
  scopes: reference.scopes.map(({ scope }) => scope),
  requests: reference.results.map(({ medium, scope }) => [medium, scope]),
  owner: { stock: 6, cash: 12, items: 2, requests: 1, spent: 8, reserved: 0, outputs: [2] },
}
const groups = protocol.requests.map(([, scope]) => protocol.scopes.indexOf(scope))
const positive = (n) => assert.ok(Number.isSafeInteger(n) && n > 0, 'Expected a positive integer')
const sum = (values) => values.reduce((a, b) => a + b, 0)
const times = ['elapsedNs', 'setupNs', 'connectNs', 'switchNs', 'hudNs', 'cliNs', 'mcpNs', 'gapNs']

// Check the responses and the owner's final counters independently of the per-call deltas.
// A missing scope is a functional error, even if another scope was built twice.
export function checkRow(row, index) {
  assert.equal(row.index, index)
  assert.equal(row.phase, index < protocol.warmup ? 'warmup' : 'sample')
  assert.deepEqual(row.owner, protocol.owner)
  assert.deepEqual(row.retained, [0, 2, 0, 2])
  assert.deepEqual(row.responses, reference.responses)
  assert.deepEqual(row.views, groups)
  assert.deepEqual(
    row.checks,
    reference.results.map((r) => r.checks),
  )
  assert.equal(row.readNs.length, groups.length)
  assert.equal(row.builds.length, groups.length)
  for (const n of [row.setupNs, row.connectNs, row.switchNs, row.elapsedNs, ...row.readNs]) positive(n)
  const totals = protocol.scopes.map(() => 0)
  const media = { HUD: 0, CLI: 0, MCP: 0 }
  for (const [i, group] of groups.entries()) {
    const delta = row.builds[i]
    assert.ok(Number.isSafeInteger(delta) && delta >= 0)
    if (!totals[group]) positive(delta)
    totals[group] += delta
    media[protocol.requests[i][0]] += row.readNs[i]
  }
  assert.deepEqual(row.counts, totals)
  assert.deepEqual(
    row.excess,
    totals.map((n) => Math.max(0, n - protocol.allowance)),
  )
  const gapNs = row.elapsedNs - row.switchNs - sum(row.readNs)
  assert.ok(gapNs >= 0, 'Overlapping or incomplete intervals')
  return { ...row, hudNs: media.HUD, cliNs: media.CLI, mcpNs: media.MCP, gapNs }
}

export function summarize(runs) {
  assert.equal(runs.length, protocol.runs)
  const pids = new Set()
  const measured = runs.map(({ run, pid, initNs, rows }, i) => {
    assert.equal(run, i + 1)
    positive(pid)
    positive(initNs)
    assert.ok(!pids.has(pid), 'Each run requires a fresh process')
    pids.add(pid)
    assert.equal(rows.length, protocol.warmup + protocol.samples)
    return rows.map(checkRow).slice(protocol.warmup)
  })
  const rows = measured.flat()
  const byRun = measured.map((samples) => sum(samples.map((row) => sum(row.excess))))
  const scopes = protocol.scopes.map((scope, i) => ({
    scope,
    reads: sum(rows.map((row) => row.views.filter((g) => g === i).length)),
    builds: sum(rows.map((row) => row.counts[i])),
    excess: sum(rows.map((row) => row.excess[i])),
  }))
  const responses = Object.fromEntries(
    Object.keys(reference.responses).map((key) => [key, sum(rows.map((row) => row.responses[key]))]),
  )
  const rank = (a, b) => a - b
  const metrics = {}
  for (const field of times) {
    const p95 = measured.map((samples) => samples.map((row) => row[field]).sort(rank)[94])
    const sorted = p95.toSorted(rank)
    const min = sorted[0],
      max = sorted[4]
    metrics[field] = { p95, median: sorted[2], min, max, range: max - min }
  }
  return {
    samples: rows.length,
    checks: sum(rows.map((row) => sum(row.checks))),
    responses,
    scopes,
    builds: sum(scopes.map((s) => s.builds)),
    excessByRun: byRun,
    K: sum(byRun),
    upperNs: metrics.elapsedNs.max,
    ...metrics,
  }
}

export function recalculate(dir = directory) {
  const files = Array.from({ length: protocol.runs }, (_, i) => 'run-' + (i + 1) + '.jsonl')
  const entries = readdirSync(dir).filter((name) => name !== 'summary.json')
  assert.deepEqual(entries.sort(), ['context.json', ...files], 'Missing, interrupted or unexpected run')
  const raw = (name) => readFileSync(join(dir, name), 'utf8')
  const context = JSON.parse(raw('context.json'))
  assert.equal(context.stage, 'p2-04a')
  assert.equal(context.source, source)
  assert.deepEqual(context.protocol, protocol)
  const hashes = { 'context.json': hash(raw('context.json')) }
  const runs = files.map((name) => {
    const data = raw(name)
    hashes[name] = hash(data)
    const [header, ...rows] = data
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    return { ...header, rows }
  })
  return { ...summarize(runs), hashes }
}

export function verify(dir = directory) {
  const result = recalculate(dir)
  assert.deepEqual(result, json(join(dir, 'summary.json')))
  return result
}
