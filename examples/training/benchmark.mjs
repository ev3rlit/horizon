import { execFile } from 'node:child_process'
import { cpus, platform, release, totalmem } from 'node:os'
import { parseArgs, promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { Simulation, ended } from '../../packages/engine/src/simulation/driver.ts'
import { simulationPool } from '../../packages/engine/src/simulation/pool.ts'
import { budgets, compareRows, schedule, compareReport } from './compare.mjs'

const exec = promisify(execFile)
const python = process.env.H6_PYTHON ?? 'python3'
const profile = fileURLToPath(new URL('./python/profile_arena.py', import.meta.url))
const now = () => performance.now()
const idle = { blue: 0, red: 0 }
const config = { seed: 71, limit: 120, episode: 1, arena: {} }
const compact = ({ token, ...data }) => ({ decision: token.decision, ...data })

// One serial oracle per identical episode key, with at most ten decisions.
// A frozen model is checked by replaying its actual joint inputs. Fixed replays
// use explicit wait actions independently of what the worker sent back.
function audit(job) {
  const reference = new Simulation('oracle')
  const frames = []
  const count = Array(job.worlds).fill(0)
  const generations = new Map()
  let checked = 0,
    ticks = 0,
    episodes = 0,
    early = 0,
    reward = 0,
    error,
    validationMs = 0
  const start = reference.reset(config)
  function accept(slot, f) {
    if (error) return
    const t = now()
    try {
      if (!Number.isInteger(slot) || slot < 0 || slot >= count.length) throw Error('benchmark.slot')
      const round = count[slot]
      const previous = generations.get(slot)
      const initial = f.reason === 'initial'
      if (initial) {
        if (previous && (f.token.generation <= previous || round % 10 !== 0))
          throw Error('benchmark.generation')
        generations.set(slot, f.token.generation)
      } else if (!previous || previous !== f.token.generation) throw Error('benchmark.stale')
      if (!initial && round % 10 === frames.length) {
        const action = job.route === 'policy' ? f.input.actions : idle
        frames.push(reference.step(reference.observe().token, action))
      }
      const expected = initial ? start : frames[round % 10]
      compareRows([{ slot, round, frame: compact(expected) }], [{ slot, round, frame: compact(f) }])
      if (!initial) {
        count[slot]++
        checked++
        ticks += f.ticks
        reward += f.rewards.blue
        if (ended(f)) {
          episodes++
          if (f.ticks < 12) early++
        }
      }
    } catch (e) {
      error = e
    } finally {
      validationMs += now() - t
    }
  }
  function verify(result, point) {
    if (error) throw error
    if (
      count.some((n) => n !== result.rounds) ||
      checked !== result.transitions ||
      result.ticks !== ticks ||
      episodes !== result.episodes ||
      early !== result.early ||
      Math.abs(reward - result.reward) > 1e-5
    )
      throw Error('benchmark.totals')
    const first = compact(frames[0])
    let wireChecked = 0
    if (point) {
      const expected = point(first)
      wireChecked = compareRows(
        count.map((_, i) => ({ slot: 'W' + i, round: 0, frame: expected })),
        result.points.map(({ slot, ...frame }) => ({ slot, round: 0, frame })),
      )
      delete result.points
    }
    return { checked, wireChecked, first, validationMs }
  }
  return { accept, verify, close: () => reference.dispose() }
}

function diff(after, before) {
  return Object.fromEntries(
    [
      'computeMs',
      'copyMs',
      'queueMs',
      'messages',
      'discarded',
      'traceErrors',
      'stepMs',
      'resetMs',
      'steps',
      'resets',
    ].map((key) => [key, (after[key] ?? 0) - (before[key] ?? 0)]),
  )
}

async function direct(job, plan, sample) {
  const { route, worlds, batch, workers } = job
  const slots = Array.from({ length: worlds }, (_, slot) => slot)
  const pool = route === 'pool' ? simulationPool({ workers, capacity: worlds }) : undefined
  const games = pool ? [] : slots.map((i) => new Simulation('W' + i))
  const frames = []
  const oracle = audit(job)
  let actual, proof, observed, coldMs
  async function run(seconds, rounds, check) {
    const latency = []
    let ticks = 0,
      episodes = 0,
      early = 0,
      stepCalls = 0,
      resetCalls = 0,
      reward = 0,
      steps = 0,
      resetMs = 0,
      stepMs = 0
    async function reset(ids) {
      const t = now()
      const rows = pool
        ? await pool.batch(ids.map((slot) => ({ slot, kind: 'reset', config })))
        : undefined
      resetCalls++
      for (const [i, slot] of ids.entries()) {
        if (rows && !rows[i].ok) throw Error(rows[i].error)
        frames[slot] = rows ? rows[i].value : games[slot].reset(config)
        if (check) oracle.accept(slot, frames[slot])
      }
      resetMs += now() - t
    }
    await reset(slots)
    coldMs ??= resetMs
    resetMs = resetCalls = 0
    const previous = pool?.inspect() ?? {}
    const start = now()
    while (steps < rounds || now() - start < seconds * 1000) {
      const done = []
      for (let i = 0; i < worlds; i += batch) {
        const t = now()
        const group = slots.slice(i, i + batch)
        const rows = pool
          ? await pool.batch(
              group.map((slot) => ({ slot, kind: 'step', token: frames[slot].token, actions: idle })),
            )
          : undefined
        if (!pool) for (const slot of group) frames[slot] = games[slot].step(frames[slot].token, idle)
        const elapsed = now() - t
        stepCalls++
        latency.push(elapsed)
        stepMs += elapsed
        for (const [index, slot] of group.entries()) {
          if (rows) {
            if (!rows[index].ok || rows[index].slot !== slot)
              throw Error(rows[index].error ?? 'benchmark.slot')
            frames[slot] = rows[index].value
          }
          const f = frames[slot]
          if (check) oracle.accept(slot, f)
          ticks += f.ticks
          reward += f.rewards.blue
          if (ended(f)) {
            done.push(slot)
            episodes++
            if (f.ticks < 12) early++
          }
        }
      }
      if (done.length) await reset(done)
      steps++
      sample()
    }
    const elapsedMs = now() - start
    const transitions = steps * worlds
    latency.sort((a, b) => a - b)
    const quantile = (p) => latency[Math.ceil(p * latency.length) - 1]
    observed = diff(pool?.inspect() ?? {}, previous)
    return {
      rounds: steps,
      transitions,
      ticks,
      episodes,
      early,
      failures: 0,
      reward,
      stepCalls,
      resetCalls,
      queryCalls: 0,
      elapsedMs,
      p50Ms: quantile(0.5),
      p95Ms: quantile(0.95),
      p99Ms: quantile(0.99),
      transitionsPerSec: (transitions * 1000) / elapsedMs,
      ticksPerSec: (ticks * 1000) / elapsedMs,
      episodesPerSec: (episodes * 1000) / elapsedMs,
      stepMs,
      resetMs,
    }
  }
  let warmupMs = 0
  try {
    if (plan.warmup) {
      const warmup = await run(plan.warmup, 1, false)
      warmupMs = warmup.elapsedMs
    }
    actual = await run(plan.seconds, plan.rounds, true)
    proof = oracle.verify(actual)
  } finally {
    oracle.close()
    for (const g of games) g.dispose()
    await pool?.close()
  }
  const after = pool?.inspect()
  return {
    ...observed,
    ...actual,
    ...proof,
    coldMs,
    warmupMs,
    remainingWorlds: after?.worlds ?? 0,
    borrowed: after?.borrowed ?? 0,
  }
}

async function rpc(job, plan, model) {
  const { serve, point } = await import('./server.mjs')
  let oracle, session, before, actual, proof, observed, coldMs
  let warmupMs = 0
  const started = now()
  const service = await serve({
    capacity: job.worlds,
    workers: job.workers,
    limit: plan.limit,
    trace: (record) => {
      if (session !== record.session) {
        oracle?.close()
        session = record.session
        before = service.inspect()
        oracle = audit(job)
        // A measured replay opens a fresh session after warmup. These two
        // wall times include the respective cold reset and session turnover.
        if (coldMs === undefined) coldMs = now() - started
        else warmupMs = now() - started - coldMs
      }
      oracle.accept(Number(record.slot.slice(1)), record.frame)
    },
  })
  try {
    const args = [
      profile,
      service.address,
      '--check',
      '--worlds',
      job.worlds,
      '--batch',
      job.batch,
      '--rounds',
      plan.rounds,
      '--seed',
      plan.seed,
      '--seconds',
      plan.seconds,
      '--warmup',
      plan.warmup,
    ]
    if (job.route === 'policy') args.push('--model', model)
    const { stdout } = await exec(python, args.map(String), {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      timeout: 240000,
      maxBuffer: 16 * 1024 ** 2,
    })
    ;[actual] = JSON.parse(stdout)
    observed = diff(service.inspect(), before)
    if (observed.steps !== actual.stepCalls || observed.traceErrors) throw Error('benchmark.server')
    proof = oracle.verify(actual, point)
  } finally {
    oracle?.close()
    await service.close()
  }
  const after = service.inspect()
  return {
    ...observed,
    ...actual,
    ...proof,
    coldMs,
    warmupMs,
    remainingWorlds: after.worlds,
    borrowed: after.borrowed,
  }
}

async function measure(job, plan, model, device) {
  global.gc?.()
  const rssBeforeBytes = process.memoryUsage.rss()
  let rssPeakBytes = rssBeforeBytes
  const sample = () => {
    rssPeakBytes = Math.max(rssPeakBytes, process.memoryUsage.rss())
  }
  const timer = setInterval(sample, 20)
  const began = now()
  let row
  try {
    row = ['serial', 'pool'].includes(job.route)
      ? await direct(job, plan, sample)
      : await rpc(job, plan, model)
  } finally {
    clearInterval(timer)
  }
  sample()
  global.gc?.()
  const rssAfterBytes = process.memoryUsage.rss()
  return {
    job,
    device,
    ...row,
    rssBeforeBytes,
    rssPeakBytes,
    rssAfterBytes,
    peakBytes: rssPeakBytes + (row.rssBytes ?? 0),
    totalMs: now() - began,
    earlyFraction: row.episodes ? row.early / row.episodes : 0,
  }
}

export async function benchmark(options = {}) {
  const numbers = (value) => value.split(',').map(Number)
  const plan = {
    worlds: numbers(options.worlds ?? '64'),
    workers: numbers(options.workers ?? (options.worlds?.split(',').includes('1') ? '1,2,4' : '2,4')),
    batch: numbers(options.batch ?? '1,16,64'),
    paths: (options.routes ?? 'serial,pool,grpc').split(','),
    seed: config.seed,
    limit: config.limit,
    pairs: Number(options.pairs ?? 1),
    rounds: Number(options.rounds ?? 1),
    warmup: Number(options.warmup ?? 0),
    seconds: Number(options.seconds ?? 0),
    budgets,
  }
  const jobs = schedule(plan)
  if (plan.worlds.includes(1024) && (!options['memory-checked'] || totalmem() < budgets.peakBytes))
    throw Error('benchmark.memory')
  const environment = {
    node: process.version,
    os: [platform(), release(), process.arch].join('/'),
    cpu: cpus()[0].model,
    cores: cpus().length,
    memoryBytes: totalmem(),
    build: 'source-tsx/arena-v1',
    gc: !!global.gc,
  }
  if (plan.paths.some((r) => r === 'grpc' || r === 'policy')) {
    environment.python = (await exec(python, ['--version'])).stdout.trim()
  }
  if (plan.paths.includes('policy')) {
    if (!options.model) throw Error('benchmark.model')
    environment.model = JSON.parse(readFileSync(options.model + '.json', 'utf8')).sha256
  }
  const report = { version: 1, plan, environment, rows: [] }
  for (const job of jobs) {
    const row = await measure(job, plan, options.model, environment)
    report.rows.push(row)
    if (options.verbose)
      console.error(
        JSON.stringify({
          job,
          transitions: row.transitions,
          stepCalls: row.stepCalls,
          p95Ms: row.p95Ms,
        }),
      )
  }
  report.results = compareReport(report)
  return report
}

if (import.meta.main) {
  const fields = [
    'worlds',
    'workers',
    'routes',
    'batch',
    'rounds',
    'seconds',
    'warmup',
    'pairs',
    'model',
  ]
  const { values } = parseArgs({
    options: {
      ...Object.fromEntries(fields.map((name) => [name, { type: 'string' }])),
      verbose: { type: 'boolean' },
      'memory-checked': { type: 'boolean' },
    },
  })
  console.log(JSON.stringify(await benchmark(values), null, 2))
}
