// This module never loads the engine. Each row remains independently replayable.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { base, hash, inputs, protocol, schedule } from './protocol.mjs'
import { distribution } from './integrated-archives.mjs'

export const root = join(base, 'integrated-04')
export const directory = join(root, 'runs')
export const baselines = ['panels', 'comparison', 'markers']
export const transports = ['p2-source', 'p2-bound']
const series = (input) => Array.from({ length: protocol.runs }, (_, i) => ({ input, run: i + 1 }))
export const order = [...baselines.flatMap(series), ...schedule, ...transports.flatMap(series)]
export const file = ({ input, run }) => input + '-' + run + '.jsonl'
export const positive = (n) => assert.ok(Number.isSafeInteger(n) && n > 0)
const sum = (values) => values.reduce((a, b) => a + b, 0)

const expected = {
  panels: '29d75a2798502d56e8d5072e8e2b0213be0efc067172909ceae586cbdb7e1b86',
  comparison: '67adf824b636235428d43e54256dc5cc6260cfb42a3f6c14b2a93afcc896290a',
  markers: 'd7b7d0350ef36bf53cd622141859fc6919e51ba1ee24ac367318e5954e8058a8',
}
const reference = Object.fromEntries(
  baselines.map((input) => {
    const raw = readFileSync(join(base, input === 'panels' ? 'p3-03' : 'integrated-03', input + '.json'))
    assert.equal(hash(raw), expected[input])
    return [input, JSON.parse(raw)]
  }),
)

export const plan = {
  runs: protocol.runs,
  warmup: protocol.warmup,
  samples: protocol.samples,
  timer: protocol.timer,
  seed: null,
  order,
  expected,
  baseline: baselines,
  compliance: [...inputs, ...transports],
  boundaries: {
    panels: ['beforeMove', 'afterSubmit'],
    comparison: ['beforeSort', 'afterSort'],
    markers: ['beforeUpdate', 'afterFrame'],
  },
}

// Only redundant work may vary. Reconstruct *all* dependent counters from individual
// increments, then check the complete result, including the untimed negative controls.
export function checkWork(input, row, index) {
  assert.ok(baselines.includes(input))
  assert.equal(row.index, index)
  for (const n of [row.setupNs, row.elapsedNs, row.finishNs]) positive(n)
  const value = row.result
  const control = structuredClone(reference[input])
  const work =
    input === 'markers'
      ? value.frames.map((frame) => frame.occludedCommands)
      : (value.moves ?? value.rows).map((step) => step.delta)
  assert.equal(work.length, 8)
  for (const n of work) assert.ok(Number.isSafeInteger(n) && n >= 0)
  const extra = sum(work)
  assert.ok(Number.isSafeInteger(extra))
  let accumulated = 0
  for (const [i, delta] of work.entries()) {
    accumulated += delta
    if (input === 'panels') {
      control.moves[i].delta = delta
      control.moves[i].generations = control.initial.generations + accumulated
    } else if (input === 'comparison') {
      control.rows[i].delta = delta
      control.rows[i].simulations = control.initial + accumulated
    } else control.frames[i].occludedCommands = delta
  }
  if (input === 'panels') {
    control.edit.generations += extra
    control.moveGenerations = extra
  } else if (input === 'comparison') control.sortSimulations = extra
  else control.occludedCommands = extra
  assert.deepEqual(value, control)
  return extra
}

export function baseline(input, runs) {
  assert.equal(runs.length, plan.runs)
  const pids = new Set()
  const p95 = { setupNs: [], elapsedNs: [], finishNs: [] }
  const excess = runs.map((run, i) => {
    assert.equal(run.input, input)
    assert.equal(run.run, i + 1)
    positive(run.pid)
    positive(run.initNs)
    assert.ok(!pids.has(run.pid))
    pids.add(run.pid)
    assert.equal(run.rows.length, plan.warmup + plan.samples)
    const counts = run.rows.map((row, j) => checkWork(input, row, j))
    const measured = run.rows.slice(plan.warmup)
    for (const [key, values] of Object.entries(p95))
      values.push(measured.map((row) => row[key]).sort((a, b) => a - b)[94])
    return sum(counts.slice(plan.warmup))
  })
  const K = sum(excess)
  assert.ok(Number.isSafeInteger(K))
  const elapsedNs = distribution(p95.elapsedNs)
  return {
    K,
    excess,
    elapsedNs,
    upperNs: elapsedNs.max,
    setupNs: distribution(p95.setupNs),
    finishNs: distribution(p95.finishNs),
  }
}

// New controls can freeze a maximum only once. Changed paths use the original caps
// and historical attempt ledgers. Compliance checks are not optimization attempts.
export function verdict(input, metrics, history) {
  const { K } = metrics
  const series = inputs.includes(input)
    ? metrics.ownerNs
    : input === 'p2-bound'
      ? metrics.readsNs
      : metrics.elapsedNs
  const ns = distribution(series.p95)
  assert.deepEqual(series, ns)
  assert.ok(Number.isSafeInteger(K) && K >= 0)
  let caps
  if (inputs.includes(input)) {
    caps = { source: history.source.owner.upperNs[input], bound: history.bound.owner.upperNs[input] }
  } else if (transports.includes(input)) {
    const family = input.split('-')[1]
    caps = { [family]: history[family].p2.upperNs }
  } else {
    assert.ok(baselines.includes(input))
    assert.equal(metrics.upperNs, ns.max)
    caps = { baseline: metrics.upperNs }
  }
  for (const n of Object.values(caps)) positive(n)
  const upperNs = Math.min(...Object.values(caps))
  const within = ns.median <= upperNs
  return { K, ns, caps, upperNs, within, pass: K === 0 && within }
}

export function decision(metrics, history) {
  const measured = [...inputs, ...transports, ...baselines]
  const checks = Object.fromEntries(
    measured.map((input) => [input, verdict(input, metrics[input], history)]),
  )
  const failed = measured.filter((input) => !checks[input].pass)
  return {
    checks,
    failed,
    K: sum(measured.map((input) => checks[input].K)),
    changes: 0,
    next: failed.length ? '04' : '05',
    history: Object.fromEntries(
      ['source', 'bound'].map((family) => {
        const { owner, p2 } = history[family]
        return [family, { owner, p2 }]
      }),
    ),
  }
}

// A previously completed P2 path can miss its frozen time limit on integration with
// zero excess work. Reopen only the affected transport comparison, never its 04A.
export function compareTransports(initial, attempts) {
  const { history } = initial
  const [a, b] = [history.source.p2, history.bound.p2]
  assert.equal(a.used, b.used)
  assert.equal(a.stalled, b.stalled)
  let used = a.used,
    stalled = a.stalled
  let bestK = a.bestK + b.bestK
  let best = 'previous'
  let reason = initial.failed.length
    ? stalled >= 2
      ? 'stalled'
      : used >= 3
        ? 'limit'
        : 'continue'
    : 'complete'
  let checks = initial.checks
  let last = 'integrated'
  for (const input of initial.failed) assert.ok(transports.includes(input))
  for (const attempt of attempts) {
    assert.equal(reason, 'continue', 'Attempt after the stopping condition')
    assert.equal(attempt.number, used + 1)
    assert.ok(['pass', 'fail', 'unsafe'].includes(attempt.quality))
    used++
    last = attempt.number
    if (attempt.quality === 'pass') {
      checks = { ...initial.checks }
      for (const input of transports) checks[input] = verdict(input, attempt.metrics[input], history)
      const K = sum(Object.values(checks).map((row) => row.K))
      // Completion precedes stagnation. With K already zero, meeting the latency
      // limit is sufficient provided all checks (including the other connection) pass.
      if (Object.values(checks).every((row) => row.pass)) {
        best = last
        bestK = 0
        stalled = 0
        reason = 'complete'
      } else if (Object.values(checks).every((row) => row.within) && K < bestK) {
        best = last
        bestK = K
        stalled = 0
      } else stalled++
    } else {
      checks = null
      stalled++
      if (attempt.quality === 'unsafe') reason = 'unsafe'
    }
    if (reason === 'continue' && stalled >= 2) reason = 'stalled'
    if (reason === 'continue' && used >= 3) reason = 'limit'
  }
  return { reason, used, stalled, best, bestK, last, checks, next: reason === 'complete' ? '05' : '04' }
}
