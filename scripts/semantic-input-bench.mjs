// From the repository root, run with Node --expose-gc and --smoke, --measure or --batch.
// Each invocation writes a fresh directory. Keep the fixture and per-run samples with the report.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Session } from 'node:inspector/promises'
import { availableParallelism, arch, cpus, platform, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { getHeapStatistics } from 'node:v8'
import { isMainThread } from 'node:worker_threads'
import { register } from 'tsx/esm/api'
import { allocationMeter } from './semantic-input-allocation.mjs'

// CPU workers deliberately start without their parent's loader flags.
register()
const [cpu, node, execution, input, pattern, operation, query] = await Promise.all(
  ['cpu', 'cpu/node', 'execution', 'input', 'pattern', 'operation', 'query'].map(
    (name) => import('everlight-engine/' + name),
  ),
)
const now = () => performance.now()
const take = (result) => {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const sum = (xs) => xs.reduce((n, x) => n + x, 0)
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const quantile = (xs, p) =>
  xs.length ? [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1] : null
const median = (xs) => quantile(xs, 0.5)
const percentiles = (key, xs) =>
  Object.fromEntries([50, 95, 99].map((p) => [key + 'P' + p, quantile(xs, p / 100)]))

function environment() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
  const source = createHash('sha256')
  const files = git(
    'ls-files',
    '-co',
    '--exclude-standard',
    '-z',
    '--',
    'packages/engine/src',
    'package.json',
    'tsconfig.json',
    'package-lock.json',
  )
    .split('\0')
    .filter(Boolean)
  for (const file of files.sort())
    source.update(file).update('\0').update(readFileSync(file)).update('\0')
  let clockResolutionMs = Infinity
  for (let i = 0; i < 10000; i++) {
    const t = now(),
      step = now() - t
    if (step > 0) clockResolutionMs = Math.min(step, clockResolutionMs)
  }
  return {
    cpu: cpus()[0]?.model,
    availableParallelism: availableParallelism(),
    platform: platform(),
    release: release(),
    arch: arch(),
    memory: totalmem(),
    runtime: process.versions,
    flags: process.execArgv,
    commit: git('rev-parse', 'HEAD').trim(),
    source: source.digest('hex'),
    runner: createHash('sha256')
      .update(readFileSync(new URL(import.meta.url)))
      .digest('hex'),
    clockResolutionMs,
  }
}

const seed = 17
const bindings = {
  VehicleOccupancy: { revision: 0, value: [{ Driver: 1 }] },
  Idle: { revision: 0, value: false },
}
const modes = ['press', 'axis', 'chord', 'query', 'edit']
function fixture(count) {
  const size = count / modes.length
  const samples = [],
    controls = {}
  const segments = modes.map((mode) => {
    const start = samples.length
    for (let i = 0; i < size; i++) {
      const n = samples.length
      let channel = 'keyboard.Space',
        value = i % 2 === 0,
        atUs = (n + 1) * 1000
      if (mode === 'axis') {
        channel = 'gamepad.LeftStick'
        value = i === size - 1 ? [0, 0] : [(((i * seed) % 101) - 50) / 50, 0.25]
      }
      if (mode === 'chord') {
        channel = i % 4 === 0 || i % 4 === 3 ? 'keyboard.ShiftLeft' : 'keyboard.Space'
        value = i % 4 < 2
        atUs -= (i % 2) * 1000
      }
      if (!i) controls[n] = { mode }
      if (mode === 'query' && i % 4 === 0) {
        // Alternate changes to a dependency and an unrelated port at a closed cut.
        controls[n] = {
          ...controls[n],
          commit:
            i % 8 === 0
              ? { VehicleOccupancy: { revision: i + 1, value: [{ Driver: i % 16 === 0 ? 2 : 1 }] } }
              : { Other: { revision: i + 1, value: i } },
        }
      }
      if (mode === 'edit' && i % (size / 10) === 0) controls[n] = { mode, priority: i / (size / 10) + 1 }
      if (mode === 'edit' && i === 0)
        controls[n].commit = { VehicleOccupancy: { revision: size + 1, value: [{ Driver: 1 }] } }
      samples.push({ sourceId: mode, sourceEpoch: 1, sequence: i + 1, atUs, channel, value })
    }
    return { mode, start, end: samples.length, count: size }
  })
  return { seed, bindings, segments, controls, samples }
}

function documentFor({ active, inactive }, { mode, priority = 0 }) {
  const axis = mode === 'axis'
  const action = axis
    ? input.action('Look', { type: 'vector2', aggregate: 'average' })
    : input.action('Jump', { type: 'boolean', aggregate: 'any' })
  const match = operation.collection.some(
    query.rows('VehicleOccupancy', { driver: 'Driver' }),
    operation.compare.equals(operation.field('driver'), input.playerSlot()),
  )
  const mappings = Array.from({ length: active }, (_, i) =>
    input.bind(
      'm' + i,
      axis ? 'gamepad.LeftStick' : 'keyboard.Space',
      action,
      axis ? {} : mode === 'chord' ? pattern.chord('keyboard.ShiftLeft') : pattern.pressed(),
    ),
  )
  return input.define({
    actions: [action],
    contexts: [
      input.context('Play', { active: match, mappings, consume: 'propagate', priority }),
      ...Array.from({ length: inactive }, (_, i) =>
        input.context('Idle' + i, { active: input.source('Idle'), mappings: [] }),
      ),
    ],
  })
}

// Exact counters are per isolate. Arm the responder before installing the worker handler.
let meter
if (!isMainThread) allocationMeter()

async function observe(run, profileHeap, workers = 0) {
  global.gc()
  await setImmediate()
  const gc = []
  const observer = new PerformanceObserver((list) =>
    gc.push(
      ...list.getEntries().map((e) => ({ start: e.startTime, ms: e.duration, kind: e.detail.kind })),
    ),
  )
  const supportsGc = PerformanceObserver.supportedEntryTypes.includes('gc')
  if (supportsGc) observer.observe({ entryTypes: ['gc'] })
  const inspector = new Session()
  const interval = 32768
  // Heap sampling on the host alone would bias the serial/worker comparison.
  const sampling = profileHeap && !meter
  if (sampling) {
    inspector.connect()
    await inspector.post('HeapProfiler.startSampling', {
      samplingInterval: interval,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    })
  }
  try {
    // A negative count denotes worker warmup: the pool doesn't exist at its start.
    const before = meter && workers >= 0 ? await meter.snapshot(workers) : undefined
    const start = now()
    const result = await run()
    const end = now()
    const counters = before && (await meter.finish(before))
    const allocation = sampling
      ? (await inspector.post('HeapProfiler.stopSampling')).profile.samples
      : null
    await setImmediate()
    await setImmediate()
    const collections = supportsGc ? gc.filter((e) => e.start >= start && e.start < end) : null
    return {
      ...result,
      gc: collections,
      allocation: counters ?? (sampling ? { interval, samples: allocation.length } : null),
      stats: {
        ...result.stats,
        ...percentiles('evaluationMs', result.cuts),
        ...(result.latency && percentiles('sourceToActionMs', result.latency)),
        elapsedMs: end - start,
        rawPerSecond: (1000 * result.raw) / (end - start),
        gcCount: collections?.length ?? null,
        gcPerSecond: collections ? (1000 * collections.length) / (end - start) : null,
        allocatedBytes: counters?.allocatedBytes ?? null,
        hostAllocatedBytes: counters?.host.bytes ?? null,
        workerAllocatedBytes: counters ? sum(counters.workers.map((w) => w.bytes)) : null,
        estimatedAllocatedBytes: allocation?.length ? sum(allocation.map((e) => e.size)) : null,
      },
    }
  } finally {
    observer.disconnect()
    if (sampling) inspector.disconnect()
  }
}

async function live(data, c, profileHeap = false) {
  const docs = Object.fromEntries(
    Object.entries(data.controls)
      .filter(([, v]) => v.mode)
      .map(([n, v]) => [n, documentFor(c, v)]),
  )
  const initial = take(input.compile(docs[0]))
  const options = {
    seed,
    bindings,
    full: c.full,
    record: c.record,
    trace: true,
    traceLimit: Number.MAX_SAFE_INTEGER,
    retention: 128,
  }
  const sessions = Array.from({ length: c.worlds }, (_, i) =>
    take(input.open(initial, { ...options, scope: 'World' + i })),
  )
  const opened = sessions.map((s) => s.metrics())
  const events = sessions.map(() => []),
    cuts = [],
    latency = [],
    commits = [],
    edits = []
  let accepted = 0,
    processed = 0,
    peak = 0,
    unrelatedReads = 0,
    unrelatedConditions = 0,
    missed = 0
  try {
    const measured = await observe(() => {
      for (let i = 0; i < data.samples.length;) {
        const from = i,
          atUs = data.samples[i].atUs
        while (data.samples[i]?.atUs === atUs) i++
        for (const [world, s] of sessions.entries()) {
          if (from && docs[from]) {
            const start = now()
            take(s.edit(docs[from], s.revision))
            edits.push({ world, from, ms: now() - start })
          }
          const commit = data.controls[from]?.commit
          if (commit) {
            const before = s.metrics(),
              start = now()
            take(s.commit(commit))
            const ms = now() - start,
              after = s.metrics()
            const queries =
              (after['input.context.query.reads'] ?? 0) - (before['input.context.query.reads'] ?? 0)
            const conditions =
              after['input.context.invalidations'] - before['input.context.invalidations']
            commits.push({ world, from, ms, queries, conditions })
            if (commit.Other) {
              unrelatedReads += queries
              unrelatedConditions += conditions
            }
          }
          for (let n = from; n < i; n++) {
            assert.equal(take(s.submit(data.samples[n])).status, 'accepted')
            accepted++
          }
          const before = s.metrics()
          peak = Math.max(peak, before['input.queue.depth'])
          const start = now()
          const report = take(s.advance(atUs))
          cuts.push(now() - start)
          events[world].push(...report.events)
          processed += report.processed
          const after = s.metrics()
          const count = (after['input.latency.samples'] ?? 0) - (before['input.latency.samples'] ?? 0)
          const emitted = report.events.filter((e) => e.phase === 'triggered').length
          // A sum for multiple publications is not a latency sample.
          if (count === 1 && emitted === 1)
            latency.push(
              after['input.latency.source_to_action'] - (before['input.latency.source_to_action'] ?? 0),
            )
          else missed += emitted
        }
      }
      const metrics = sessions.map((s) => s.metrics())
      const total = (name) =>
        metrics.every((m) => Number.isFinite(m['input.' + name]))
          ? sum(metrics.map((m, i) => m['input.' + name] - (opened[i]['input.' + name] ?? 0)))
          : null
      const delivered = total('events.processed')
      const loss = accepted - processed
      return {
        raw: processed / c.worlds,
        metrics,
        opened,
        cuts,
        latency,
        commits,
        edits,
        stats: {
          accepted,
          processed,
          delivered,
          peak,
          loss,
          lossRate: loss / accepted,
          unrelatedReads,
          unrelatedConditions,
          mappings: total('mapping.evaluations'),
          mappingMs: total('mapping.duration'),
          queryReads: total('context.query.reads'),
          queryMs: total('context.query.duration'),
          conditions: total('context.invalidations'),
          commits: commits.length,
          commitMs: sum(commits.map((e) => e.ms)),
          edits: edits.length,
          editMs: sum(edits.map((e) => e.ms)),
          missed,
        },
      }
    }, profileHeap)
    const replay = []
    if (c.record)
      for (const [i, s] of sessions.entries()) {
        const recording = s.recording()
        for (const kind of ['raw', 'semantic']) {
          const start = now()
          const result = take(
            input.replay(initial, recording, { scope: s.scope, kind, full: c.full, retention: 128 }),
          )
          replay.push({ world: i, kind, ms: now() - start, logicalUs: recording.throughUs })
          assert.deepEqual(result, events[i])
        }
      }
    // Compare compilation independently of the live install, which always migrates from the previous plan.
    let previous = initial
    const rebuilds = []
    for (const [index, doc] of Object.entries(docs).slice(1)) {
      const start = now()
      const plan = take(input.compile(doc, previous.catalog, c.full ? undefined : previous))
      rebuilds.push({ from: Number(index), ms: now() - start })
      previous = plan
    }
    const outcomes = sessions.map((s, i) => {
      const hash = createHash('sha256')
      for (const e of events[i]) hash.update(JSON.stringify(e))
      for (const e of s.trace())
        if (e.kind === 'mapping' || e.kind === 'invalidated') hash.update(JSON.stringify(e))
      return digest([hash.digest('hex'), s.contexts(), s.state('Jump'), s.state('Look')])
    })
    return {
      ...measured,
      outcomes,
      replay,
      rebuilds,
      stats: {
        ...measured.stats,
        rebuildMs: sum(rebuilds.map((t) => t.ms)),
        ...Object.fromEntries(replay.map((r) => [r.kind + 'ReplayMs', r.ms])),
      },
    }
  } finally {
    for (const s of sessions) s.close()
  }
}

// A worker lane is a closed raw timeline with fixed bindings, not a transferable live Session.
// Use identical independent lane boundaries in the serial and worker trials.
function batchRunner(data, c) {
  // A 2,000-sample lane reserves more than the 8 MiB CPU reply budget. These are
  // independent jobs for both policies. Keep every four-sample chord together.
  const jobs = []
  for (const { start, end, mode } of data.segments) {
    for (let from = start; from < end; from += 500) {
      // Each independent lane opens a new session whose first source sequence is one.
      const samples = data.samples
        .slice(from, Math.min(from + 500, end))
        .map((s, i) => ({ ...s, sequence: i + 1 }))
      jobs.push(
        Array.from({ length: c.worlds }, (_, i) => ({
          scope: 'World' + i,
          seed,
          full: true,
          bindings,
          document: documentFor(c, { mode }),
          samples,
          throughUs: samples.at(-1).atUs,
        })),
      )
    }
  }
  const policy = c.worker
    ? execution.policy(cpu.parallel(), cpu.limit(2))
    : execution.policy(cpu.serial())
  // Both ends opt into reuse. Only the first untimed pass may create workers.
  const adapters = execution.adapters(input.executionAdapter)
  const host = c.worker
    ? execution.host(undefined, node.workers(new URL(import.meta.url), cpu.reuse()), adapters)
    : execution.host(undefined, adapters)
  const run = async (warmup = false, profileHeap = false) => {
    const rows = []
    const measured = await observe(
      async () => {
        const cuts = [],
          placements = []
        for (const job of jobs) {
          const start = now()
          const { decision, rows: published, workPerSlot } = take(await input.batch(host, job, policy))
          cuts.push(now() - start)
          assert.equal(published.length, job.length)
          const { actual, activeSlots: active, launched, reused, fallback } = decision
          if (c.worker) {
            assert.ok(!fallback && active === 2 && actual === 2, 'two CPU workers required')
            if (!warmup) assert.ok(launched === 0 && reused === 2, 'cold worker in steady-state run')
          } else assert.equal(actual, 0)
          placements.push({ actual, active, launched, reused, workPerSlot })
          rows.push(published)
        }
        return {
          raw: data.samples.length,
          placements,
          cuts,
          stats: { submitted: data.samples.length * c.worlds },
        }
      },
      profileHeap,
      c.worker ? (warmup ? -1 : 2) : 0,
    )
    return { ...measured, outcomes: rows.map(digest) }
  }
  return { run, close: () => host.close() }
}

function summarize(runs, resolution) {
  return Object.fromEntries(
    Object.keys(runs[0].stats).map((key) => {
      const values = runs.map((r) => r.stats[key])
      if (!values.every(Number.isFinite)) return [key, null]
      const m = median(values),
        mad = median(values.map((v) => Math.abs(v - m)))
      return [
        key,
        {
          median: m,
          min: Math.min(...values),
          max: Math.max(...values),
          mad,
          ...(key.includes('Ms') && { threshold: Math.max(mad, resolution) }),
        },
      ]
    }),
  )
}
function cases() {
  const base = { active: 1, inactive: 0, worlds: 1, record: false }
  return [
    ...[
      {},
      { active: 64 },
      { active: 256 },
      { inactive: 100 },
      { inactive: 1000 },
      { worlds: 8 },
      { record: true },
    ].flatMap((change, i) =>
      [true, false].map((full) => ({
        id: 'live' + i + (full ? '-full' : '-dirty'),
        ...base,
        ...change,
        full,
      })),
    ),
    ...[false, true].map((worker) => ({
      id: worker ? 'workers' : 'serial',
      ...base,
      worlds: 8,
      batch: true,
      worker,
    })),
  ]
}
// Keep both hosts open across all five pairs. Alternate which one goes first.
async function compareBatch(data, env, save) {
  const serial = batchRunner(
    data,
    cases().find((c) => c.batch && !c.worker),
  )
  const workers = batchRunner(
    data,
    cases().find((c) => c.worker),
  )
  const owners = { serial, workers }
  const results = { serial: [], workers: [] }
  const pairs = []
  let outcome
  try {
    for (let n = 0; n <= 5; n++) {
      const order = !n || n % 2 ? ['serial', 'workers'] : ['workers', 'serial']
      const stats = {}
      for (const id of order) {
        const result = await owners[id].run(n === 0)
        save(id + '-' + (n || 'warmup'), result)
        outcome ??= digest(result.outcomes)
        assert.equal(digest(result.outcomes), outcome)
        stats[id] = result.stats
        if (n) results[id].push({ stats: result.stats })
        console.log(id, n, stats[id].rawPerSecond, stats[id].evaluationMsP99)
      }
      if (n)
        pairs.push({
          n,
          order,
          rateDelta: stats.workers.rawPerSecond - stats.serial.rawPerSecond,
          latencyDelta: stats.workers.evaluationMsP99 - stats.serial.evaluationMsP99,
          elapsedDelta: stats.workers.elapsedMs - stats.serial.elapsedMs,
        })
    }
    const summary = Object.fromEntries(
      Object.entries(results).map(([id, rows]) => [id, summarize(rows, env.clockResolutionMs)]),
    )
    save('report', { env, fixture: digest(data), pairs, summary, outcome })
  } finally {
    await Promise.all([serial.close(), workers.close()])
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      smoke: { type: 'boolean' },
      measure: { type: 'boolean' },
      batch: { type: 'boolean' },
      exact: { type: 'boolean' },
      out: { type: 'string' },
    },
  })
  assert.ok(
    [values.smoke, values.measure, values.batch].filter(Boolean).length === 1 && values.out && global.gc,
    'node --expose-gc scripts/semantic-input-bench.mjs (--smoke | --measure | --batch) [--exact] --out <new directory>',
  )
  const smoke = !!values.smoke,
    count = smoke ? 100 : 10000,
    repeats = smoke ? 1 : 5
  const data = fixture(count)
  if (values.exact || getHeapStatistics().total_allocated_bytes !== undefined) meter = allocationMeter()
  const env = environment()
  const save = (name, data) =>
    writeFileSync(join(values.out, name + '.json'), JSON.stringify(data) + '\n')
  mkdirSync(values.out)
  save('fixture', data)
  if (values.batch) return compareBatch(data, env, save)
  save('manifest', {
    smoke,
    count,
    repeats,
    warmups: 1,
    env,
    fixtureDigest: digest(data),
    cases: cases(),
    live: 'One advance reader per scope; all mapping traces. Milliseconds. Start after open, end before replay and independent recompile. Peak sampled before each advance. Raw rate counts each original once.',
    batch:
      'Independent fixed-binding jobs of up to 500 samples within each segment, 8 scopes. One shared host per policy. Launch, warmup and host close excluded. Includes request, lane setup, delivery, merge and session close. No in-lane edits or provider commits. Batch latency covers all lanes together.',
    allocation: meter
      ? 'V8 total_allocated_bytes deltas per isolate (host + participating workers), including harness, excluding native/external memory. Worker reads bracket the timed section. No sampling.'
      : 'Host V8 isolate including harness. One separate untimed sampling pass per case. Worker heaps and exact totals unavailable.',
  })
  const summary = {},
    comparisons = [],
    costs = {},
    issues = []
  for (const c of cases()) {
    const owner = c.batch ? batchRunner(data, c) : undefined
    const run = (warmup = false, profileHeap = false) =>
      owner ? owner.run(warmup, profileHeap) : live(data, c, profileHeap)
    const runs = []
    try {
      console.log(c.id)
      const warm = await run(true)
      const expected = digest(warm.outcomes)
      if (c.batch) save(c.id + '-warmup', warm)
      for (let n = 0; n < repeats; n++) {
        const result = await run()
        save(c.id + '-' + (n + 1), result)
        runs.push({ stats: result.stats, outcomes: result.outcomes })
        if (
          digest(result.outcomes) !== expected ||
          result.raw !== count ||
          result.stats.loss ||
          result.stats.missed ||
          (!c.full && !c.batch && (result.stats.unrelatedReads || result.stats.unrelatedConditions))
        )
          issues.push(c.id + ': invalid counts or output differs from warmup')
        if (
          !c.batch &&
          (result.stats.delivered !== result.stats.accepted ||
            result.stats.mappingMs == null ||
            result.stats.gcCount == null)
        )
          issues.push(c.id + ': missing measurement')
      }
      const stats = summarize(runs, env.clockResolutionMs)
      const outcome = digest(runs[0].outcomes)
      summary[c.id] = { stats, outcome }
      if (!stats.allocatedBytes && meter) throw Error('Incomplete allocation counters')
      if (!stats.allocatedBytes) {
        const profile = await run(false, true)
        assert.equal(digest(profile.outcomes), outcome, 'allocation probe changed results')
        save(c.id + '-allocation', profile)
        summary[c.id].estimatedHostBytes = profile.stats.estimatedAllocatedBytes
      }
      if (!runs.every((r) => digest(r.outcomes) === outcome)) issues.push(c.id + ': unstable outcome')
      const ref = c.worker ? 'serial' : !c.batch && !c.full ? c.id.replace('dirty', 'full') : null
      if (ref) {
        const prior = summary[ref]
        if (!prior) {
          issues.push(c.id + ': missing reference')
          continue
        }
        const limits = c.worker
          ? { rawPerSecond: 'min', evaluationMsP99: 'max' }
          : { commitMs: 'max', rebuildMs: 'max' }
        const pass = Object.entries(limits).every(([name, dir]) =>
          dir === 'max'
            ? stats[name].median <= prior.stats[name].median
            : stats[name].median >= prior.stats[name].median,
        )
        comparisons.push({
          reference: ref,
          trial: c.id,
          equivalent: outcome === prior.outcome,
          limits,
          withinBudget: smoke ? null : pass,
        })
        if (outcome !== prior.outcome) issues.push(c.id + ': outcome differs')
      }
    } catch (error) {
      const details = String(error.stack ?? error).slice(0, 2000)
      console.error(c.id, details)
      issues.push(c.id + ': ' + details)
    } finally {
      await owner?.close()
      save('report', { smoke, summary, comparisons, issues, costs, complete: false })
    }
  }
  const baseline = summary['live0-full']
  if (baseline) {
    for (const [key, id] of [
      ['worlds', 'live5-full'],
      ['record', 'live6-full'],
    ]) {
      if (summary[id])
        costs[key + 'Ms'] = summary[id].stats.elapsedMs.median - baseline.stats.elapsedMs.median
    }
    if (summary['live6-full']?.outcome !== baseline.outcome) issues.push('recording changed results')
  }
  const valid = issues.length === 0
  const missing = Object.entries(summary)
    .filter(([, result]) => result.stats.allocatedBytes === null)
    .map(([id]) => id + '.allocatedBytes')
  const withinBudget = smoke || missing.length ? null : valid && comparisons.every((p) => p.withinBudget)
  save('report', {
    smoke,
    summary,
    comparisons,
    issues,
    missing,
    costs,
    complete: true,
    valid,
    withinBudget,
  })
  console.log({ smoke, valid, withinBudget, out: values.out, issues })
  if (!valid) process.exitCode = 1
}
if (isMainThread) await main().finally(() => meter?.close())
else
  node.serveNodeCpuWorker(
    { execution: execution.executionWorker([input.executionAdapter]) },
    cpu.reuse(),
  )
