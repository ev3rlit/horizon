// Read-only 05 cross-check. No imports from the engine, 04 drivers or their validators.
// node scripts/interface-intent/audit-05.mjs | cmp - docs/measurements/interface-intent/integrated-05/performance.json
import assert, { deepStrictEqual as same } from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const root = new URL('../../docs/measurements/interface-intent/', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const json = (path) => JSON.parse(read(path))
const sha = (text) => createHash('sha256').update(text).digest('hex')
const digest = (path) => sha(read(path))
const sum = (list) => list.reduce((a, b) => a + b, 0)
const by = (keys, fn) => Object.fromEntries(keys.map((key) => [key, fn(key)]))
const pick = (object, keys) => by(keys, (key) => object[key])
const matching = (dir, pattern) =>
  readdirSync(new URL(dir + '/', root))
    .filter((f) => pattern.test(f))
    .sort()
const five = [1, 2, 3, 4, 5]
const owners = ['recovery', 'purchase']
const channels = ['p2-source', 'p2-bound']
const baseline = ['panels', 'comparison', 'markers']
const sequence = (inputs) => inputs.flatMap((input) => five.map((run) => ({ input, run })))
const alternateOwners = five.flatMap((run) => owners.map((input) => ({ input, run })))
const integrated = 'integrated-04'
const controls = json('04a/context.json')
const fixtures = by(baseline, (key) => (key === 'panels' ? 'p3-03/' : 'integrated-03/') + key + '.json')
const samples = by(baseline, (key) => json(fixtures[key]))
const metadata = 'index commit reads onCommit afterReads records inputs'.split(' ')
const columns = 'setupNs ownerNs commitNs readsNs beforeNs offNs beforeSetupNs offSetupNs'.split(' ')
const replica = ['poll20Ns', 'confirmNs', 'poll50Ns', 'replicaNs']
const inventory = { stock: 6, cash: 12, items: 2 }
const route = ['hud', 'cli', 'mcp', 'hud']
const requests = [0, 1].flatMap((revision) =>
  route.flatMap((medium) => ['Ada', 'Bo'].map((subject) => ({ subject, revision, medium }))),
)
const scopes = ['Ada/0', 'Bo/0', 'Ada/1', 'Bo/1']
const profile = { runs: 5, warmup: 10, samples: 100, seed: null, timer: 'process.hrtime.bigint' }
const files = new Set()
const positive = (n) => assert(Number.isSafeInteger(n) && n > 0)
const over = (n) => Math.max(n - 1, 0)

function controlsMatch(c) {
  same(c.direct, controls.direct)
  same(c.demo, controls.demo)
  same(c.protocol.columns, [...metadata, ...columns])
  same(c.protocol.purchaseOnly, replica)
  const { recovery, purchase } = c.demo
  same(recovery.command, c.direct.recovery[1].command)
  same(
    recovery.command.value.outputs.map((o) => [o.name, o.value]),
    [
      ['consumed', 0],
      ['healed', 80],
    ],
  )
  same(
    [recovery.plan.requests, recovery.plan.spent, recovery.reach, recovery.at],
    [1, { potions: 1, mana: 0 }, 'met', 'missed'],
  )
  same(purchase.initial.receipt, c.direct.purchase.receipt)
  same(
    [purchase.initial.ledger.requests, purchase.initial.ledger.spent.coin, purchase.confirmed],
    [1, 8, 'applied'],
  )
  same([purchase.outputs, purchase.state], [[2], inventory])
  same([c.direct.purchase.outputs, c.direct.purchase.state], [[2], inventory])
  same([purchase.delayed, purchase.fresh], c.direct.purchase.frames)
  same(c.direct.purchase.frames, [
    { timeUs: 20000, sampleUs: 0, items: 0, cash: 12 },
    { timeUs: 50000, sampleUs: 50000, items: 2, cash: 12 },
  ])
}

function owner(input, row, index) {
  const buying = input === 'purchase'
  const [i, commit, reads, onCommit, afterReads, records, inputs, ...ns] = row
  same([i, commit, reads, onCommit, records, inputs], [index, 1, 8, 1, 2, Number(buying)])
  assert(Number.isSafeInteger(afterReads) && afterReads >= onCommit && afterReads <= onCommit + reads)
  const fields = buying ? [...columns, ...replica] : columns
  same(ns.length, fields.length)
  const times = Object.fromEntries(fields.map((name, i) => [name, ns[i]]))
  assert(times.ownerNs >= times.commitNs + times.readsNs)
  if (buying) same(times.replicaNs, times.poll20Ns + times.confirmNs + times.poll50Ns)
  return { times, excess: over(afterReads), counts: { reads, onCommit, afterReads, records, inputs } }
}

// Rebuild each public value budget per subject and policy revision. A missing
// first construction cannot be offset by an extra construction for another key.
function publicReads(row, bound, index) {
  const builds = by(scopes, () => 0)
  const calls = { hud: 0, cli: 0, mcp: 0 }
  const times = bound
    ? { readsNs: row.readsNs }
    : pick(row, ['elapsedNs', 'setupNs', 'connectNs', 'switchNs'])
  if (bound) {
    same(row.trace.length, 16)
    positive(row.setupNs)
    positive(row.finishNs)
  } else {
    same(row.phase, index < 10 ? 'warmup' : 'sample')
    for (const list of [row.checks, row.views, row.builds, row.readNs]) same(list.length, 16)
    row.readNs.forEach(positive)
    same(row.retained, [0, 2, 0, 2])
    same(row.owner, { ...inventory, requests: 1, spent: 8, reserved: 0, outputs: [2] })
    times.gapNs = row.elapsedNs - row.switchNs - sum(row.readNs)
    times.hudNs = times.cliNs = times.mcpNs = 0
  }
  for (const [i, req] of requests.entries()) {
    const { medium, subject, revision } = req
    const key = subject + '/' + revision
    const n = bound ? row.trace[i].builds : row.builds[i]
    assert(Number.isSafeInteger(n) && n >= 0)
    if (bound) same(row.trace[i], { ...req, builds: n })
    else {
      same(row.checks[i], 1)
      same(row.views[i], scopes.indexOf(key))
      times[medium + 'Ns'] += row.readNs[i]
    }
    if (!builds[key]) positive(n)
    builds[key] += n
    calls[medium]++
  }
  const amount = Object.values(builds)
  const total = sum(amount)
  const excess = sum(amount.map(over))
  if (bound) {
    same(row.stats, {
      checks: 16,
      reads: 16,
      submissions: 0,
      confirmations: 0,
      delivered: calls,
      builds: total,
    })
    same(row.outputs, { hudModels: 8, cliJson: 4, mcpJsonRpc: 4, mcpContent: 4 })
    same(row.buildsByScope, builds)
    same(row.excess, excess)
  } else {
    same(row.responses, { hudFrames: 8, cliJson: 4, mcpJsonRpc: 4, mcpText: 4 })
    same(row.counts, amount)
    same(row.excess, amount.map(over))
  }
  return {
    times,
    excess,
    counts: { checks: bound ? row.stats.checks : sum(row.checks), ...calls, ...builds },
  }
}

function workload(input, row, index) {
  if (owners.includes(input)) return owner(input, row, index)
  same(row.index, index)
  if (channels.includes(input)) return publicReads(row, input === 'p2-bound', index)
  const times = pick(row, ['setupNs', 'elapsedNs', 'finishNs'])
  const { result } = row
  // Compare all behavior fields with the functional examples captured before 04.
  same(result, samples[input])
  if (input === 'panels') {
    same(result.moves.length, 8)
    const last = result.moves.at(-1).generations
    const extra = last - result.initial.generations
    same(extra, sum(result.moves.map((m) => m.delta)))
    same([extra, result.edit.generations - last, result.stale], [0, 1, 'conflict'])
    same([result.requests, result.reserved.coin, result.spent.coin], [0, 0, 0])
    return {
      times,
      excess: extra,
      counts: { moves: result.moves.length, editGenerations: result.editGenerations, conflicts: 1 },
    }
  }
  if (input === 'comparison') {
    same([result.initial, result.rows.length], [2, 8])
    const extra = result.rows.at(-1).simulations - result.initial
    same(extra, sum(result.rows.map((r) => r.delta)))
    same(result.changedInput, {
      result: 'stale',
      reevaluations: 2,
      forecasts: [65, 75],
      hp: 50,
      mana: 1,
      potions: 1,
    })
    return {
      times,
      excess: extra,
      counts: {
        initial: result.initial,
        sorts: result.rows.length,
        reevaluations: result.changedInput.reevaluations,
      },
    }
  }
  same(input, 'markers')
  same(result.frames.length, 8)
  const counts = by(['observations', 'below', 'visibleCommands', 'occludedCommands'], (key) =>
    sum(result.frames.map((f) => f[key])),
  )
  same([counts.observations, counts.below, counts.visibleCommands], [8000, 1600, 800])
  return { times, excess: counts.occludedCommands, counts }
}

// Largest five observations lie above rank 95. Select the next one in each
// process independently, then select the middle of those five values.
function stats(runs, name) {
  const p95 = runs.map((part) => part.map((r) => r.times[name]).sort((a, b) => b - a)[5])
  const [min, , median, , max] = p95.toSorted((a, b) => a - b)
  return { p95, min, max, range: max - min, median }
}

function collect(directory, inputs, summary, extras = []) {
  const legacyP2 = directory.endsWith('p2-04a')
  const context = json(directory + '/context.json')
  const { npm, ...env } =
    context.environment ?? context.original?.environment ?? context.input.environment
  same(env, controls.environment)
  if (npm) same(npm, '11.16.0')
  const spec = context.plan ?? context.protocol
  if (spec) same(pick(spec, Object.keys(profile)), profile)
  if (legacyP2 || context.direct) {
    same(context.stage, directory.split('/').at(-1))
    same(spec.allowance, 1)
  }
  if (context.direct) {
    same(spec.reads, 8)
    if (context.schedule) same(context.schedule, alternateOwners)
    controlsMatch(context)
  }
  if (legacyP2) {
    same(spec.commit, 1)
    if (inputs[0] === 'p2-source') {
      same(
        spec.requests,
        requests.map(({ subject, revision, medium }) => [
          medium.toUpperCase(),
          subject + '-' + revision,
        ]),
      )
    } else {
      same([spec.subjects, spec.revisions, spec.route], [['Ada', 'Bo'], [0, 1], route])
    }
  }
  const pids = new Set()
  const hashes = {}
  for (const f of ['context.json', ...extras])
    hashes[context.direct && f === 'context.json' ? 'context' : f] = digest(directory + '/' + f)
  const data = by(inputs, (input) => {
    const runs = five.map((run) => {
      const file = (legacyP2 ? 'run' : input) + '-' + run + '.jsonl'
      const path = directory + '/' + file
      assert(!files.has(path))
      files.add(path)
      const source = read(path)
      hashes[file] = sha(source)
      const [head, ...rows] = source
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
      same(head.run, run)
      same(head.input, legacyP2 ? undefined : input)
      positive(head.initNs)
      positive(head.pid)
      assert(!pids.has(head.pid))
      pids.add(head.pid)
      same(rows.length, profile.warmup + profile.samples)
      return rows
        .map((row, index) => {
          try {
            const checked = workload(input, row, index)
            Object.values(checked.times).forEach(positive)
            return checked
          } catch (error) {
            throw new Error(path + ' line ' + (index + 2), { cause: error })
          }
        })
        .slice(profile.warmup)
    })
    const rows = runs.flat()
    if (owners.includes(input)) {
      const expected = context.stage === '04a' ? 9 : 1
      assert(
        rows.every((r) => r.counts.afterReads === expected),
        directory + '/' + input + ' owner evaluations',
      )
    }
    const excess = runs.map((run) => sum(run.map((row) => row.excess)))
    const counts = by(Object.keys(rows[0].counts), (key) => sum(rows.map((r) => r.counts[key])))
    const timings = by(Object.keys(rows[0].times), (name) => stats(runs, name))
    const metric = legacyP2 ? summary : (summary.metrics ?? summary)[input]
    same(metric.K, sum(excess))
    same(metric.excess ?? metric.excessByRun, excess)
    for (const name in timings) same(metric[name], timings[name], directory + '/' + input + ' ' + name)
    if (input === 'p2-source') {
      same(metric.checks, counts.checks)
      same(metric.builds, sum(scopes.map((key) => counts[key])))
      same(metric.samples, rows.length)
      same(
        metric.scopes,
        scopes.map((key) => ({
          scope: key.replace('/', '-'),
          reads: rows.length * 4,
          builds: counts[key],
          excess: counts[key] - rows.length,
        })),
      )
      same(metric.responses, {
        hudFrames: counts.hud,
        cliJson: counts.cli,
        mcpJsonRpc: counts.mcp,
        mcpText: counts.mcp,
      })
    }
    if (input === 'p2-bound') {
      same(metric.byScope, pick(counts, scopes))
      same(metric.totals, {
        samples: rows.length,
        checks: counts.checks,
        reads: counts.hud + counts.cli + counts.mcp,
        builds: sum(Object.values(metric.byScope)),
        submissions: 0,
        confirmations: 0,
        hudModels: counts.hud,
        cliJson: counts.cli,
        mcpJsonRpc: counts.mcp,
        mcpContent: counts.mcp,
      })
    }
    const ns = timings.ownerNs ?? timings.elapsedNs ?? timings.readsNs
    return { K: sum(excess), excess, ns, counts }
  })
  same(hashes, summary.hashes, directory + ' digests')
  same(
    matching(directory, /\.jsonl$/),
    Object.keys(hashes)
      .filter((f) => f.endsWith('.jsonl'))
      .sort(),
  )
  return data
}

function check(row, caps) {
  const { K, ns } = row
  const upperNs = Math.min(...Object.values(caps))
  const within = ns.median <= upperNs
  return { K, ns, caps, upperNs, within, pass: within && K === 0 }
}

// The controller prioritizes completion over lack of K gain on a latency-only fix.
// Reject extra records past the first terminal state, including an unused attempt.
function decide(rounds, prior) {
  let best = prior ? 'previous' : null
  let bestK = prior?.bestK ?? null
  let stalled = prior?.stalled ?? 0
  for (const [index, checks] of rounds.entries()) {
    const used = (prior?.used ?? 0) + index
    const K = sum(checks.map((c) => c.K))
    const complete = checks.every((c) => c.pass)
    // The initial compliance check spends no attempt and cannot displace
    // a previously valid P2 result when the new CLI misses its latency cap.
    if (prior && !index) {
      same(bestK, 0)
    } else if (complete || (checks.every((c) => c.within) && (best === null || K < bestK))) {
      best = used
      bestK = K
      stalled = 0
    } else if (index) stalled++
    const reason = complete ? 'complete' : stalled >= 2 ? 'stalled' : used >= 3 ? 'limit' : 'continue'
    if (reason !== 'continue' || index === rounds.length - 1) {
      same(index, rounds.length - 1, 'unexpected measurement after stop')
      return { reason, used, stalled, best, bestK }
    }
  }
}

const previous = json(integrated + '/historical.json')
const archive = by(['source', 'bound'], (family) => {
  const dir = family === 'source' ? '' : 'bound/'
  const channel = 'p2-' + family
  const stages = previous[family]
  same(matching(dir || '.', /^(p2-)?04b-/), ['04b-1'])
  const series = by(['04a', '04b-1', 'p2-04a'], (stage) => {
    const path = dir + stage
    const summary = json(path + '/summary.json')
    const data = collect(path, stage === 'p2-04a' ? [channel] : owners, summary)
    same(digest(path + '/summary.json'), stages.digests[stage])
    same(summary.K, sum(Object.values(data).map((x) => x.K)))
    for (const [key, { K, excess, ns }] of Object.entries(data)) {
      same({ K, excess, ns }, stages.stages[stage][key === channel ? 'p2' : key])
      if (stage === '04a') same(summary.upperNs[key], ns.max)
      if (stage === 'p2-04a') same(summary.upperNs, ns.max)
    }
    return data
  })
  const upperNs = by(owners, (key) => series['04a'][key].ns.max)
  const p2 = series['p2-04a'][channel]
  const ownerRounds = ['04a', '04b-1'].map((stage) =>
    owners.map((key) => check(series[stage][key], { [family]: upperNs[key] })),
  )
  const owner = { ...decide(ownerRounds), upperNs }
  const publicDecision = { ...decide([[check(p2, { [family]: p2.ns.max })]]), upperNs: p2.ns.max }
  same(owner, stages.owner)
  same(publicDecision, stages.p2)
  same([owner.reason, publicDecision.reason], ['complete', 'complete'])
  return { owner, p2: publicDecision, series }
})

const summary = json(integrated + '/summary.json')
const context = json(integrated + '/runs/context.json')
same(
  context.plan.expected,
  by(baseline, (key) => digest(fixtures[key])),
)
same(context.plan.baseline, baseline)
same(context.plan.compliance, [...owners, ...channels])
same(context.plan.order, [...sequence(baseline), ...alternateOwners, ...sequence(channels)])
same(context.controls.direct, sha(JSON.stringify(controls.direct) + '\n'))
same(context.controls.demo, sha(JSON.stringify(controls.demo, null, 2) + '\n'))
same(
  summary.history,
  by(Object.keys(archive), (key) => ({ owner: archive[key].owner, p2: archive[key].p2 })),
)

const inputs = [...owners, ...channels, ...baseline]
const start = collect(integrated + '/runs', inputs, summary, ['baseline.json'])
const frozen = json(integrated + '/runs/baseline.json')
same(frozen, pick(summary.metrics, baseline))
const limits = by(inputs, (key) => {
  if (owners.includes(key))
    return by(Object.keys(archive), (family) => archive[family].owner.upperNs[key])
  if (baseline.includes(key)) return { baseline: start[key].ns.max }
  const family = key.slice(3)
  return { [family]: archive[family].p2.upperNs }
})
const checks = by(inputs, (key) => check(start[key], limits[key]))
same(checks, summary.checks)
for (const key of [...baseline, ...channels]) same(summary.metrics[key].upperNs, checks[key].upperNs)
const failed = inputs.filter((key) => !checks[key].pass)
same(failed, summary.failed)
same(failed, ['p2-source'])
same(summary.K, sum(inputs.map((key) => start[key].K)))
same(summary.changes, 0)
same(summary.next, '04')
const prior = pick(archive.source.p2, ['used', 'stalled'])
same(prior, pick(archive.bound.p2, ['used', 'stalled']))
prior.bestK = archive.source.p2.bestK + archive.bound.p2.bestK
const first = decide([Object.values(checks)], prior)
same(first.reason, 'continue')

const trials = matching(integrated, /^p2-\d+$/)
const rounds = [Object.values(checks)]
const attempts = []
let accepted = checks
for (const [i, trial] of trials.entries()) {
  const path = integrated + '/' + trial
  const details = json(path + '/context.json')
  const report = json(path + '/summary.json')
  const number = prior.used + i + 1
  same([trial, details.number, report.number], ['p2-' + number, number, number])
  same(details.base, digest(integrated + '/summary.json'))
  for (const field of ['environment', 'core', 'editor', 'engine', 'npm'])
    same(details.original[field], context.original[field])
  same(details.schedule, sequence(channels))
  const quality = json(path + '/quality.json')
  same(quality.length, 14)
  // Pin the ordered 04 command list independently of the archived summary.
  same(
    sha(JSON.stringify(quality.map((q) => q.command))),
    '43196537853aa47a6e23571ebf29349dd5e00adf8feaee5a8336a7396bd9c8be',
  )
  for (const row of quality) positive(row.elapsedNs)
  assert(quality.every((q) => q.code === 0))
  same(report.quality, 'pass')
  const rows = collect(path, channels, report, ['quality.json'])
  for (const key of channels) same(report.metrics[key].upperNs, checks[key].upperNs)
  attempts.push(rows)
  accepted = { ...checks, ...by(channels, (key) => check(rows[key], limits[key])) }
  rounds.push(Object.values(accepted))
}
const decision = decide(rounds, prior)
same(decision.reason, 'complete')
const last = prior.used + attempts.length
same(decision.best, last)
same({ ...decision, last, checks: accepted, next: '05' }, json(integrated + '/final.json'))
same(files.size, 95)
// Keep the report small. The comparisons above cover every timing column,
// including setup, controls, individual media, and the delayed replica.
function compact(data) {
  return by(Object.keys(data), (key) => {
    const { K, ns, counts } = data[key]
    return { K, p95Ns: ns.p95, medianNs: ns.median, counts }
  })
}
const result = {
  runs: files.size,
  warmupsChecked: files.size * profile.warmup,
  measured: files.size * profile.samples,
  archive: by(Object.keys(archive), (family) => {
    const { owner, p2, series } = archive[family]
    return { owner, p2, series: by(Object.keys(series), (stage) => compact(series[stage])) }
  }),
  integrated: {
    start: compact(start),
    failed,
    first,
    attempts: attempts.map(compact),
    decision,
    last,
    final: by(inputs, (key) => {
      const { K, ns, caps, upperNs, pass } = accepted[key]
      return { K, medianNs: ns.median, caps, upperNs, pass }
    }),
  },
}
console.log(JSON.stringify(result, null, 2))
