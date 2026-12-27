import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

// This file has no runtime dependency on the arena, workers or Python.
export const budgets = { p95Ms: 250, peakBytes: 2 * 1024 ** 3, metric: 'transitionsPerSec' }
const routes = ['serial', 'pool', 'grpc', 'policy']
const ensure = (value, reason) => {
  if (!value) throw Error('benchmark.' + reason)
}
const exact = (a, b, key) => ensure(isDeepStrictEqual(a, b), key)

export function schedule(plan) {
  const { worlds, workers, batch, rounds, seconds, warmup, pairs, paths } = plan
  for (const [name, list, allowed] of [
    ['worlds', worlds, [1, 64, 256, 1024]],
    ['workers', workers, [1, 2, 4, 8]],
    ['batch', batch, [1, 16, 64]],
    ['routes', paths, routes],
  ])
    ensure(
      Array.isArray(list) &&
        list.length > 0 &&
        list.length === new Set(list).size &&
        list.every((n) => allowed.includes(n)),
      name,
    )
  for (const [name, value, min, max] of [
    ['rounds', rounds, 1, 1000],
    ['seconds', seconds, 0, 60],
    ['warmup', warmup, 0, 10],
    ['pairs', pairs, 1, 5],
  ])
    ensure(Number.isInteger(value) && value >= min && value <= max, name)
  ensure(plan.seed === 71 && plan.limit === 120, 'inputs')
  const rows = []
  for (const size of worlds) {
    const widths = batch.filter((n) => n <= size).sort((a, b) => a - b)
    for (const route of paths) {
      for (const lanes of route === 'serial' ? [0] : workers.filter((n) => n <= size)) {
        for (let pair = 1; pair <= pairs; pair++) {
          for (const width of pair % 2 ? widths : widths.toReversed()) {
            rows.push({ route, worlds: size, workers: lanes, pair, batch: width })
          }
        }
      }
    }
  }
  ensure(rows.length, 'empty')
  return rows
}

function difference(a, b, path = 'frame') {
  if (isDeepStrictEqual(a, b)) return
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const mismatch = difference(a[k], b[k], path + '.' + k)
      if (mismatch) return mismatch
    }
  }
  return { path, expected: a, actual: b }
}

// Preserve the first failing input and event index. Slot and decision are
// matched before comparing masks, actual ticks, rewards and ordered events.
export function compareRows(expected, actual) {
  const key = (r) => r.slot + '/' + r.round
  const rows = new Map(actual.map((r) => [key(r), r]))
  ensure(rows.size === actual.length, 'duplicate')
  ensure(expected.length === actual.length, 'length')
  for (const row of expected) {
    const found = rows.get(key(row))
    ensure(found, 'missing.' + key(row))
    const mismatch = difference(row.frame, found.frame)
    if (mismatch)
      throw Error(
        'benchmark.mismatch ' +
          JSON.stringify({
            slot: row.slot,
            round: row.round,
            decision: row.frame.decision,
            tick: row.frame.tick,
            input: row.frame.input,
            ...mismatch,
          }),
      )
    rows.delete(key(row))
  }
  return expected.length
}

export function verdict(baseline, candidate) {
  ensure(baseline.length === 5 && candidate.length === 5, 'pairs')
  for (const row of [...baseline, ...candidate])
    ensure(
      [row.transitionsPerSec, row.p95Ms, row.peakBytes].every((x) => Number.isFinite(x) && x > 0),
      'measurement',
    )
  const base = baseline.map((r) => r.transitionsPerSec)
  const alt = candidate.map((r) => r.transitionsPerSec)
  const median = (a) => a.toSorted((a, b) => a - b)[2]
  const spread = Math.max(...base) - Math.min(...base)
  const gain = median(alt) - median(base)
  const wins = alt.filter((x, i) => x > base[i]).length
  const withinBudget = candidate.every(
    (r) => r.p95Ms <= budgets.p95Ms && r.peakBytes <= budgets.peakBytes,
  )
  return { wins, spread, gain, withinBudget, adopt: wins >= 4 && gain > spread && withinBudget }
}

function checkRun(row, plan, rpc) {
  const { worlds, route } = row.job
  const durations = ['stepMs', 'resetMs', 'validationMs', 'queueMs', 'copyMs', 'computeMs']
  if (rpc) durations.push('protobufMs', 'rpcMs', 'inferenceMs')
  ensure(
    durations.every((k) => Number.isFinite(row[k]) && row[k] >= 0),
    'cost',
  )
  ensure(
    row.coldMs > 0 &&
      Number.isFinite(row.totalMs) &&
      Number.isFinite(row.warmupMs) &&
      (plan.warmup || row.warmupMs === 0) &&
      row.coldMs + row.elapsedMs + row.warmupMs <= row.totalMs + 1,
    'phases',
  )
  ensure(
    [row.p50Ms, row.p95Ms, row.p99Ms, row.roundP50Ms, row.roundP95Ms, row.roundP99Ms].every(
      (n) => Number.isFinite(n) && n > 0 && n <= row.elapsedMs,
    ) &&
      row.roundP50Ms <= row.roundP95Ms &&
      row.roundP95Ms <= row.roundP99Ms,
    'quantiles',
  )
  const memory = [row.rssBeforeBytes, row.rssAfterBytes, row.rssPeakBytes]
  if (rpc) memory.push(row.rssBytes)
  ensure(
    memory.every((n) => Number.isSafeInteger(n) && n > 0) &&
      Math.max(row.rssBeforeBytes, row.rssAfterBytes) <= row.rssPeakBytes &&
      row.peakBytes <= row.device.memoryBytes,
    'memory',
  )
  ensure(
    [row.cancelled, row.recovered, row.queued, row.subscriptions, row.remainingWorkers].every(
      (n) => n === 0,
    ) && row.free === worlds,
    'cleanup',
  )
  ensure(
    row.earlyFraction === 0 &&
      row.reused === (route === 'serial' ? 0 : row.transitions) &&
      (route === 'serial' ? row.messages === 0 : Number.isSafeInteger(row.messages) && row.messages > 0),
    'pool',
  )
  for (const key of ['ticks', 'episodes', 'transitions']) {
    const rate = row[key + 'PerSec']
    ensure(
      Number.isFinite(rate) && Math.abs((row[key] * 1000) / row.elapsedMs - rate) < 1e-6,
      'rate.' + key,
    )
  }
  if (!rpc) return
  ensure(
    row.device.wire?.grpc &&
      row.device.wire?.protobuf &&
      row.resets === row.resetCalls &&
      row.rpcMs > 0 &&
      row.rpcMs <= row.elapsedMs + 1 &&
      row.protobufMs <= row.rpcMs + 1 &&
      (route === 'policy' ? row.inferenceMs > 0 : row.inferenceMs === 0),
    'rpcCost',
  )
  exact(Object.keys(row.wire).sort(), ['GetResult', 'ResetBatch', 'StepBatch'], 'methods')
  for (const [method, calls] of [
    ['GetResult', row.queryCalls],
    ['ResetBatch', row.resetCalls],
    ['StepBatch', row.stepCalls],
  ]) {
    for (const prop of ['sendBytes', 'receiveBytes']) {
      const bytes = row.wire[method][prop]
      ensure(Number.isSafeInteger(bytes) && (calls ? bytes > 0 : bytes === 0), 'payload')
    }
  }
}

export function compareReport({ version, plan, environment, rows }) {
  ensure(
    (version === 1 || version === 2) &&
      environment?.node &&
      environment.cpu &&
      environment.os &&
      environment.build,
    'environment',
  )
  if (version === 2) ensure(['execution', 'fixed'].includes(environment.clock), 'clock')
  exact(plan.budgets, budgets, 'budgets')
  const cases = schedule(plan)
  ensure(rows.length === cases.length, 'incomplete')
  const groups = new Map()
  const firstByInput = new Map()
  for (const [i, row] of rows.entries()) {
    const job = cases[i]
    exact(row.job, job, 'order')
    exact(row.device, environment, 'device')
    const { route, worlds, batch, workers } = job
    const rpc = route === 'grpc' || route === 'policy'
    if (rpc) {
      ensure(environment.python && (route !== 'policy' || environment.model), 'adapter')
      ensure(
        row.worlds === worlds &&
          row.batch === batch &&
          row.seed === plan.seed &&
          row.steps === row.stepCalls,
        'rpc',
      )
    }
    if (version === 2) checkRun(row, plan, rpc)
    const input = route === 'policy' ? 'policy' : 'fixed'
    ensure(
      row.first?.tick === 12 && row.first?.decision === 1 && Array.isArray(row.first?.events),
      'first',
    )
    if (firstByInput.has(input)) exact(firstByInput.get(input), row.first, 'parity')
    else firstByInput.set(input, row.first)
    ensure(
      Number.isSafeInteger(row.rounds) &&
        row.rounds >= plan.rounds &&
        row.elapsedMs >= plan.seconds * 1000 &&
        row.elapsedMs > 0 &&
        (plan.warmup === 0 || row.warmupMs >= plan.warmup * 1000),
      'duration',
    )
    ensure(row.checked === row.transitions && row.transitions === worlds * row.rounds, 'transitions')
    ensure(row.stepCalls === Math.ceil(worlds / batch) * row.rounds, 'calls')
    ensure(
      [row.failures, row.discarded, row.traceErrors, row.borrowed, row.remainingWorlds].every(
        (n) => n === 0,
      ),
      'loss',
    )
    ensure(
      Number.isFinite(row.p99Ms) &&
        row.p50Ms <= row.p95Ms &&
        row.p95Ms <= row.p99Ms &&
        row.p50Ms >= 0 &&
        row.peakBytes === row.rssPeakBytes + (row.rssBytes ?? 0) &&
        row.peakBytes > 0,
      'metrics',
    )
    ensure(Math.abs((row.transitions * 1000) / row.elapsedMs - row.transitionsPerSec) < 1e-6, 'rate')
    if (rpc) {
      ensure(
        row.wireChecked === (version === 2 ? row.transitions : worlds) &&
          row.wire.StepBatch.sendBytes > 0 &&
          row.wire.StepBatch.receiveBytes > 0,
        'wire',
      )
      for (const key of ['sendBytes', 'receiveBytes'])
        ensure(row[key] === Object.values(row.wire).reduce((n, r) => n + r[key], 0), 'bytes')
    }
    ensure(row.resetCalls === Math.floor(row.rounds / 10) && row.queryCalls === 0, 'controlCalls')
    ensure(
      row.ticks === row.transitions * 12 &&
        row.episodes === Math.floor(row.rounds / 10) * worlds &&
        row.early === 0,
      'workload',
    )
    if (route !== 'policy') {
      const wait = { move: [0, 0], skill: 0 }
      exact(row.first.input, { actions: { blue: wait, red: wait }, atUs: 8333 }, 'fixed')
      ensure(Math.abs(row.reward + 0.001 * row.transitions) < 1e-5, 'reward')
    }
    const key = [route, worlds, workers].join('/')
    if (!groups.has(key)) groups.set(key, [])
    const entries = groups.get(key)
    entries.push(row)
  }
  const results = []
  for (const [group, entries] of groups) {
    const baseline = entries.filter((r) => r.job.batch === 1)
    const candidate = entries.filter((r) => r.job.batch === 64)
    const eligible =
      version === 2 &&
      plan.isolated === true &&
      plan.warmup === 10 &&
      plan.seconds === 60 &&
      baseline.length === 5 &&
      candidate.length === 5
    results.push({ group, eligible, ...(eligible ? verdict(baseline, candidate) : { adopt: false }) })
  }
  return results
}

if (import.meta.main) {
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  console.log(JSON.stringify(compareReport(report), null, 2))
}
