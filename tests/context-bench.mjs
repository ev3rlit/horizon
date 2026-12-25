import assert from 'node:assert/strict'
import { cpus, release } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { compileContexts, read, select, set } from '../packages/engine/src/context/index.ts'
import { Graph } from '../packages/engine/src/context/graph.ts'
import { linkContexts } from '../packages/engine/src/context/compile.ts'
import { book, program } from '../examples/reactive-context/declaration.ts'
import { generated } from './context-reference.ts'
import { traceInventory } from './context-trace.mjs'

// Same production linker, operators, constraints, scopes and subscribers for both
// modes. Labels are bounded. Source and scope identities appear in traces only.
const out = resolve(process.env.OUT ?? 'artifacts/reactive-context/benchmark')
const seed = 19127,
  leaves = 32,
  warmup = 12,
  samples = 60,
  passes = 3
const timer = () => performance.now()
const declare = () => compileContexts(program, book.operations)
const plan = declare()
const ids = Array.from({ length: leaves }, (_, i) => 'view' + i)
const cases = ['same', 'one', 'quantity', 'all', 'lifetime']
const modes = ['full', 'incremental']
const environment = {
  node: process.version,
  v8: process.versions.v8,
  icu: process.versions.icu,
  tz: process.versions.tz,
  os: [process.platform, release(), process.arch],
  cpu: cpus()[0].model,
  logicalCpus: cpus().length,
  locale: Intl.DateTimeFormat().resolvedOptions(),
  gc: !!global.gc,
}
assert.ok(global.gc, 'Use node --expose-gc')
function summary(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const p = (n) => sorted[Math.ceil(n * sorted.length) - 1]
  return { n: values.length, median: p(0.5), p95: p(0.95) }
}
function stableHeap() {
  global.gc()
  return process.memoryUsage().heapUsed
}
function session(evaluation) {
  const live = plan.create({ evaluation })
  const root = live.open({ id: 'game', kind: 'game', values: { 'inventory.count': 2 } })
  const scopes = ids.map((id) => live.open({ id, parent: 'game', kind: 'preview' }))
  const delivered = []
  for (const s of scopes) s.observe((delta) => delivered.push(delta))
  return { live, root, scopes, delivered }
}
function startup() {
  const link = [],
    build = []
  for (let i = 0; i < warmup + samples; i++) {
    const start = timer()
    declare()
    const linked = timer()
    const run = session('incremental')
    const ready = timer()
    if (i >= warmup) {
      link.push(linked - start)
      build.push(ready - linked)
    }
    run.live.dispose()
  }
  return { linkMs: summary(link), initialEvaluationAndIndexMs: summary(build), raw: { link, build } }
}
function memory() {
  const before = stableHeap()
  const sessions = Array.from({ length: 16 }, () => session('incremental'))
  const live = stableHeap()
  const scopes = sessions.length * (leaves + 1)
  for (const run of sessions) run.live.dispose()
  sessions.length = 0
  const after = stableHeap()
  return { scopes, before, live, after, bytesPerLiveScope: (live - before) / scopes }
}
// Inputs are produced once, outside all timed sections. The first batch pins
// a value even if it happens to equal the inherited default.
function history(workload) {
  const next = generated(seed)
  const scales = ids.map(() => 1)
  return Array.from({ length: warmup + samples }, (_, i) => {
    const choice = next(leaves)
    scales[choice] = scales[choice] === 1 ? 1.5 : 1
    const flag = i % 2 === 0
    switch (workload) {
      case 'same':
        return { writes: [set('inventory.count', 2)] }
      case 'one':
        return { choice, writes: [set('ui.textScale', scales[choice])] }
      case 'quantity':
        return { writes: [set('inventory.count', flag ? 1 : 2)] }
      case 'all':
        return {
          writes: [
            set('hint.device', flag ? 'gamepad' : 'keyboard'),
            set('ui.textScale', flag ? 1.5 : 1),
            set('ui.theme', flag ? 'light' : 'dark'),
            set('locale.language', flag ? 'en-US' : 'ko-KR'),
            set('inventory.count', flag ? 1 : 2),
          ],
        }
      case 'lifetime':
        return {
          scope: {
            id: 'temporary',
            parent: 'game',
            kind: 'preview',
            values: { 'ui.textScale': scales[choice] },
          },
        }
    }
  })
}
function replay(evaluation, inputs, verify) {
  const { live, root, scopes, delivered } = session(evaluation)
  const receipts = [],
    rows = []
  let counters
  for (const [i, step] of inputs.entries()) {
    delivered.length = 0
    if (i === warmup) counters = live.stats()
    const target = step.choice === undefined ? root : scopes[step.choice]
    const start = timer()
    let staged, end, receipt
    if (step.scope) {
      const item = live.open(step.scope)
      item.observe(() => {})
      const value = item.read('ui.size')
      staged = timer()
      item.dispose()
      end = timer()
      receipt = value
    } else {
      const draft = target.preview(step.writes)
      staged = timer()
      const committed = draft.commit()
      end = timer()
      // Compare order, provenance, values and active edges outside the clock.
      if (verify)
        receipt = [
          committed.scopes.map((s) => [s.id, s.changed, s.providers]),
          delivered.map((s) => [s.id, s.version, s.changed]),
          [root, ...scopes].map((s) =>
            [...plan.ir.inputs, ...plan.ir.derived].map(({ id }) => {
              const { value, provider, reads } = s.inspect(id)
              return [value, provider, reads]
            }),
          ),
        ]
    }
    if (verify) receipts.push(receipt)
    if (i >= warmup) rows.push([staged - start, end - staged, end - start, delivered.length])
  }
  const stats = live.stats()
  assert.equal(stats.subscriptions, leaves)
  live.dispose()
  assert.equal(live.stats().subscriptions, 0)
  assert.equal(live.stats().scopes, 0)
  const totals = Object.fromEntries(
    ['commits', 'changes', 'evaluated', 'invalidated'].map((k) => [k, stats[k] - counters[k]]),
  )
  return { receipts, rows, totals }
}
function check(workload, inputs) {
  const a = replay('full', inputs, true),
    b = replay('incremental', inputs, true)
  for (const [i, r] of a.receipts.entries())
    assert.deepEqual(b.receipts[i], r, JSON.stringify({ seed, workload, i, step: inputs[i] }))
  const events = { same: 0, one: 1, quantity: leaves, all: leaves, lifetime: 0 }
  for (const run of [a, b]) for (const row of run.rows) assert.equal(row[3], events[workload])
  assert.equal(a.totals.commits, b.totals.commits)
  if (workload === 'quantity' || workload === 'one') assert(b.totals.evaluated < a.totals.evaluated)
}
function compare(workload) {
  const inputs = history(workload)
  check(workload, inputs)
  const raw = { full: [], incremental: [] },
    totals = {}
  for (let pass = 0; pass < passes; pass++) {
    for (const mode of pass % 2 ? modes.toReversed() : modes) {
      global.gc()
      const result = replay(mode, inputs, false)
      raw[mode].push(...result.rows)
      if (totals[mode]) assert.deepEqual(result.totals, totals[mode])
      totals[mode] = result.totals
    }
  }
  return Object.fromEntries(
    modes.map((mode) => {
      const col = (i) => raw[mode].map((row) => row[i])
      return [
        mode,
        {
          previewMs: summary(col(0)),
          commitMs: summary(col(1)),
          totalMs: summary(col(2)),
          notifications: col(3)[0],
          countersPerPass: totals[mode],
          raw: raw[mode],
        },
      ]
    }),
  )
}

// Time the same number of accepted cells with fixed vs switching active
// dependencies. This includes publishing cells, excludes staging and listeners.
function maintainIndex(switchBranch) {
  const size = 128
  const ir = linkContexts({
    version: 1,
    inputs: ['device', 'left', 'right'].map((id) => ({
      id,
      type: 'string',
      default: id === 'device' ? 'keyboard' : 'A',
    })),
    derived: Array.from({ length: size }, (_, i) => ({
      id: 'hint' + i,
      type: 'string',
      value: select(read('device'), { keyboard: read('left') }, read('right')),
    })),
  })
  const graph = new Graph(ir)
  graph.accept(
    graph.stage(new Map(ir.ir.inputs.map((s) => [s.id, { provider: null, value: s.default }]))),
  )
  const raw = []
  for (let i = 0; i < warmup + samples; i++) {
    const next = switchBranch ? (i % 2 ? 'keyboard' : 'pad') : i % 2 ? 'A' : 'B'
    const delta = graph.stage(
      new Map([[switchBranch ? 'device' : 'left', { provider: null, value: next }]]),
    )
    assert.equal(delta.patch.size, size + 1)
    const start = timer()
    graph.accept(delta)
    const elapsed = timer() - start
    assert.equal(graph.readers('right').length, next === 'pad' ? size : 0)
    if (i >= warmup) raw.push(elapsed)
  }
  graph.clear()
  return {
    size,
    edgesAdded: switchBranch ? size : 0,
    edgesRemoved: switchBranch ? size : 0,
    acceptMs: summary(raw),
    raw,
  }
}
// Each mounted view asks a candidate for three resource keys, just as the
// transition coordinator does. Isolate lookup from expression and I/O time.
function candidateReads(count) {
  const keys = ['font', 'image', 'voice']
  const live = compileContexts({
    version: 1,
    inputs: [{ id: 'locale', type: 'string', default: 'ko-KR' }],
    derived: keys.map((id) => ({ id, type: 'string', value: read('locale') })),
  }).create()
  const root = live.open({ id: 'root' })
  for (let i = 0; i < count; i++) live.open({ id: 'window' + i, parent: 'root' })
  const raw = []
  for (let i = 0; i < warmup + 30; i++) {
    const locale = i % 2 ? 'ko-KR' : 'en-US'
    const before = timer()
    const draft = root.preview([set('locale', locale)])
    const start = timer()
    let found = 0
    for (const scope of draft.result.scopes)
      if (scope.id !== 'root')
        for (const key of keys) found += Number(draft.read(scope.id, key) === locale)
    const sampled = timer()
    draft.commit()
    const end = timer()
    assert.equal(found, count * keys.length)
    if (i >= warmup) raw.push([start - before, sampled - start, end - sampled, end - before])
  }
  live.dispose()
  return {
    count,
    reads: count * keys.length,
    lookupMs: summary(raw.map((r) => r[1])),
    batchMs: summary(raw.map((r) => r[3])),
    raw,
  }
}
await mkdir(out, { recursive: true })
const setup = startup()
const heap = Array.from({ length: 5 }, memory)
const maintenance = { stable: maintainIndex(false), switched: maintainIndex(true) }
const inventory = await traceInventory()
const comparisons = {}
for (const workload of cases) comparisons[workload] = compare(workload)
const resources = [128, 512, 2048].map(candidateReads)
const report = {
  environment,
  seed,
  leaves,
  warmup,
  samples,
  passes,
  inputs: plan.ir.inputs.length,
  derived: plan.ir.derived.length,
  setup,
  maintenance,
  heap,
  inventory,
  comparisons,
  resources,
}
await writeFile(join(out, 'context.json'), JSON.stringify(report, null, 2) + '\n')
console.log(
  JSON.stringify({
    environment,
    seed,
    leaves,
    warmup,
    samples,
    passes,
    linkMs: setup.linkMs,
    buildMs: setup.initialEvaluationAndIndexMs,
    heap: summary(heap.map((row) => row.bytesPerLiveScope)),
  }),
)
for (const [workload, runs] of Object.entries(comparisons))
  for (const [mode, trial] of Object.entries(runs))
    console.log(
      workload,
      mode,
      JSON.stringify({
        totalMs: trial.totalMs,
        commitMs: trial.commitMs,
        perPass: trial.countersPerPass,
      }),
    )
for (const { count, lookupMs, batchMs } of resources)
  console.log('candidate', count, JSON.stringify({ lookupMs, batchMs }))
console.log('Trace and measured samples', join(out, 'context.json'))
