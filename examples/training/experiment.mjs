import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  Simulation,
  rule,
  ended,
  score,
  initialize,
} from '../../packages/engine/src/simulation/index.ts'
import { simulationPool } from '../../packages/engine/src/simulation/pool.ts'
import { arenaConfigSchema } from '../../packages/engine/src/simulation/arena.ts'
import { compileMetrics, summary, observe } from '../../packages/engine/src/metrics/index.ts'
import { executeTrials } from '../../packages/engine/src/trials/index.ts'
import { evaluateWorlds } from '../../packages/engine/src/worlds/index.ts'
import { sameData } from '../../packages/engine/src/declarations.ts'

const controller = z.enum(['rule-v1', 'pursuit-v1'])
const rules = arenaConfigSchema.pick({ damage: true, speed: true, cooldownTicks: true }).required()
const study = z.strictObject({
  version: z.literal(1),
  game: z.literal('arena-v1'),
  seeds: z.array(z.uint32()).min(1).max(128),
  controllers: z.tuple([controller, controller]),
  swap: z.boolean(),
  decisions: z.int().min(1).max(1000),
  maxMatches: z.int().min(1).max(1024),
  obstacles: z.int().min(0).max(64),
  rules,
  candidates: z
    .array(z.strictObject({ field: rules.keyof(), value: z.number() }))
    .min(1)
    .max(3),
  victoryWeight: z.number().nonnegative(),
  maxFailures: z.int().nonnegative(),
})
function validate(source) {
  const spec = study.parse(source)
  if (
    new Set(spec.seeds).size !== spec.seeds.length ||
    new Set(spec.candidates.map((c) => c.field)).size !== spec.candidates.length
  )
    throw Error('study.duplicate')
  if (spec.seeds.length * (spec.swap ? 2 : 1) * (1 + spec.candidates.length) > spec.maxMatches)
    throw Error('study.capacity')
  for (const { field, value } of spec.candidates) {
    if (value === spec.rules[field]) throw Error('study.unchanged')
    rules.parse({ ...spec.rules, [field]: value })
  }
  return spec
}

// Distinct recording formats carry different restoration guarantees. Do not
// route an arena GAS save through the generic WorldSnapshot decoder.
export async function fixedRun(job) {
  if (job.kind === 'trials') return executeTrials(job.source)
  if (job.kind === 'worlds') return evaluateWorlds(job.plan, job.snapshot, job.runs)
  if (job.kind !== 'arena') throw Error('study.unsupported')
  const sim = new Simulation('fixed')
  try {
    const initial = sim.reset(job.config)
    const replay = fixedDecisions(sim, job.inputs)
    return { ...replay, frames: [initial, ...replay.frames] }
  } finally {
    sim.dispose()
  }
}

// A counterfactual input can be impossible under the changed rules. Stop at
// that exact decision and keep the attempted action, never silently re-plan.
function fixedDecisions(sim, inputs) {
  const frames = []
  for (const actions of inputs) {
    const frame = sim.observe()
    if (ended(frame)) break
    try {
      frames.push(sim.step(frame.token, actions))
    } catch (error) {
      if (!['simulation.mask', 'simulation.action'].includes(error.code)) throw error
      return { frames, refused: { decision: frame.token.decision + 1, code: error.code, actions } }
    }
  }
  return { frames }
}

const damagePlan = compileMetrics({
  version: 1,
  scope: 'player',
  clock: 'simulation',
  instruments: [summary('damage')],
  views: [],
})
export function measure(frames, seat, weight) {
  const meter = damagePlan.create(seat)
  let original = 0,
    rescored = 0
  const selected = [0, 0, 0],
    rejected = [0, 0, 0]
  try {
    for (const f of frames.slice(1)) {
      const hits = f.events.filter((e) => e.kind === 'hit' && e.source === seat)
      meter.commit(
        f.atUs,
        hits.map((e) => observe('damage', e.amount)),
      )
      selected[f.input.actions[seat].skill]++
      for (const e of f.events) if (e.kind === 'rejected' && e.source === seat) rejected[e.skill]++
      original += f.rewards[seat]
      rescored += score(f.events, f.ticks, f.reason, seat, weight).reward
    }
    const last = frames.at(-1)
    return {
      seat,
      damage: meter.series('damage')[0]?.sum ?? 0,
      survivalSeconds: last.tick / 120,
      original,
      rescored,
      skills: selected.map((n, i) => ({
        selected: n,
        rejected: rejected[i],
        rate: n ? rejected[i] / n : null,
      })),
    }
  } finally {
    meter.dispose()
  }
}

function firstField(a, b, path = '') {
  if (Object.is(a, b)) return
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstField(a[key], b[key], path ? path + '.' + key : key)
      if (d) return d
    }
  } else return { field: path, before: a ?? null, after: b ?? null }
}
export function difference(a, b, keys = ['input', 'state', 'events', 'views', 'rewards', 'reason']) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const frame = b[i] ?? a[i]
    for (const key of keys) {
      const diff = firstField(a[i]?.[key], b[i]?.[key], key)
      if (diff) {
        const event = key === 'events' ? Number(diff.field.split('.')[1]) : -1
        return {
          ...frame.token,
          tick:
            key === 'input'
              ? frame.tick - frame.ticks + 1
              : (b[i]?.events[event]?.tick ?? a[i]?.events[event]?.tick ?? frame.tick),
          ...diff,
          event:
            a[i]?.events.find((e, k) => !sameData(e, b[i]?.events[k])) ??
            b[i]?.events.find((e, k) => !sameData(e, a[i]?.events[k])) ??
            null,
        }
      }
    }
  }
  return null
}
// Replay just the affected prefix with one-turn budgets to locate the exact
// changed physics tick, independently of observation frequency.
function locateState(a, b, initial) {
  const boundary = difference(a.frames, b.frames, ['state'])
  if (!boundary || !boundary.decision) return boundary
  const sims = []
  try {
    for (const row of [a, b]) {
      const sim = initial ? initial.fork() : new Simulation(row.id)
      sims.push(sim)
      if (!initial) sim.reset(row.init.config)
      for (const f of row.frames) {
        if (!f.input) continue
        if (f.token.decision === boundary.decision) {
          sim.act(sim.observe().token, f.input.actions)
          break
        }
        sim.step(sim.observe().token, f.input.actions)
      }
    }
    for (let t = 0; t < 12; t++) {
      const [x, y] = sims.map((sim) => {
        const end = sim.advance(1)
        const { state, tick } = sim.inspect()
        return { state, tick, end }
      })
      const diff = firstField(x.state, y.state, 'state')
      if (diff) return { ...boundary, ...diff, tick: y.tick }
      if (x.end || y.end) break
    }
    return boundary
  } finally {
    for (const sim of sims) sim.dispose()
  }
}

function choose(version, view) {
  if (version === 'rule-v1') return rule(view)
  // A second controller tests fast movement without acquiring hidden positions.
  if (view.mask[1]) return 1
  if (!view.observation[15]) return 0
  if (!view.mask[1] && Math.abs(view.observation[2]) < 0.13) return view.observation[2] > 0 ? 15 : 3
  const direction = rule(view)
  return view.mask[direction + 2] && Math.abs(view.observation[2]) > 0.25 ? direction + 2 : direction
}
const other = (s) => (s === 'blue' ? 'red' : 'blue')

export async function runStudy(source, { workers = 0, traceLimit = 0, traceFrom = 1 } = {}) {
  const spec = validate(source)
  z.int().min(0).max(4096).parse(traceLimit)
  z.int().min(0).parse(traceFrom)
  const matches = [],
    pairs = [],
    trace = []
  let omitted = 0
  const setups = [{ field: 'base' }, ...spec.candidates]
  for (const seed of spec.seeds)
    for (const seat of spec.swap ? ['blue', 'red'] : ['blue']) {
      for (const { field, value } of setups) {
        const config = {
          seed,
          episode: 1,
          limit: spec.decisions * 12,
          layout: { count: spec.obstacles },
          arena: field === 'base' ? spec.rules : { ...spec.rules, [field]: value },
        }
        const id = [field, seed, seat].join('_')
        matches.push({
          id,
          variant: field,
          seed,
          seat,
          init: initialize(config),
          controllers: { [seat]: spec.controllers[0], [other(seat)]: spec.controllers[1] },
          frames: [],
          inputs: [],
        })
      }
    }
  const pool = simulationPool({ capacity: matches.length, workers })
  // Offline addresses are stable across worker counts and independent runs.
  // Only the unmodified live token is accepted by the worker.
  const cursors = new Map()
  function receive(slot, value) {
    const match = matches[slot]
    const frame = { ...value, token: { ...value.token, world: match.id } }
    match.frames.push(frame)
    if (!ended(value)) cursors.set(slot, value)
    else cursors.delete(slot)
    if (traceLimit && frame.token.decision >= traceFrom) {
      if (trace.length < traceLimit) trace.push({ slot, frame })
      else omitted++
    }
  }
  try {
    const initial = await pool.batch(
      matches.map((m, slot) => ({ kind: 'reset', slot, config: m.init.config })),
    )
    for (const row of initial)
      if (row.ok) receive(row.slot, row.value)
      else matches[row.slot].failure = row.error
    for (let d = 0; d < spec.decisions && cursors.size; d++) {
      const jobs = Array.from(cursors, ([slot, frame]) => {
        const m = matches[slot],
          action = (s) => choose(m.controllers[s], frame.views[s])
        const actions = { blue: action('blue'), red: action('red') }
        m.inputs.push(actions)
        return { kind: 'step', slot, token: frame.token, actions }
      })
      for (const row of await pool.batch(jobs)) {
        if (!row.ok) {
          matches[row.slot].failure = row.error
          cursors.delete(row.slot)
        } else receive(row.slot, row.value)
      }
    }
  } finally {
    await pool.close()
  }
  const summary = {}
  for (const m of matches) {
    const counts = (summary[m.variant] ??= {
      wins: 0,
      draws: 0,
      losses: 0,
      limits: 0,
      valid: 0,
      failed: 0,
      missing: 0,
    })
    if (m.failure) {
      counts.failed++
      continue
    }
    const last = m.frames.at(-1)
    if (!last || !ended(last)) {
      counts.missing++
      continue
    }
    m.metrics = measure(m.frames, m.seat, spec.victoryWeight)
    if (last.reason === 'limit') counts.limits++
    else {
      counts.valid++
      counts[last.reason === 'draw' ? 'draws' : last.reason === m.seat ? 'wins' : 'losses']++
    }
    if (m.variant === 'base') continue
    const base = matches.find((b) => b.variant === 'base' && b.seat === m.seat && b.seed === m.seed)
    if (base.failure) continue
    const fixed = await fixedRun({ kind: 'arena', config: m.init.config, inputs: base.inputs })
    // A frame reports its closing tick. Replay the changed interval for fixed
    // inputs too, and do not invent a state for an action that was refused.
    const prefix = fixed.refused ? base.frames.slice(0, fixed.frames.length) : base.frames
    const fixedBoundary = difference(prefix, fixed.frames)
    const fixedFirst = fixedBoundary?.field.startsWith('state.')
      ? locateState({ ...base, frames: prefix }, { id: 'fixed', init: m.init, frames: fixed.frames })
      : fixedBoundary
    const firstState = locateState(base, m)
    const first = difference(base.frames, m.frames)
    pairs.push({
      base: base.id,
      candidate: m.id,
      first: first?.field.startsWith('state.') ? firstState : first,
      firstState,
      fixed: { first: fixedFirst, refused: fixed.refused ?? null },
      outcomes: [base.frames.at(-1).reason, last.reason],
    })
  }
  const failed = Object.values(summary).reduce((n, s) => n + s.failed + s.missing, 0)
  return {
    version: 1,
    engine: 'everlight-0.2.0',
    numeric: 'JS-f64/observation-f32',
    spec,
    matches,
    pairs,
    summary,
    failed,
    passed: failed <= spec.maxFailures,
    trace,
    omitted,
  }
}

// Compare only policies that may be submitted at the present boundary.
// The branch owns neither live delivery nor the right to commit its prediction.
export function planFirst(sim, order = [1, 5, 0], horizon = 10) {
  z.int().min(1).max(10).parse(horizon)
  const start = sim.observe()
  if (ended(start) || !order.length) throw Error('study.boundary')
  const candidates = order
    .map((action) => {
      const fork = sim.fork()
      try {
        let total = 0
        const frames = []
        for (let i = 0; i < horizon; i++) {
          const f = fork.observe()
          const next = fork.step(f.token, {
            blue: i ? rule(f.views.blue) : action,
            red: rule(f.views.red),
          })
          frames.push(next)
          total += next.rewards.blue
          if (ended(next)) break
        }
        return { action, total, frames }
      } finally {
        fork.dispose()
      }
    })
    .sort((a, b) => b.total - a.total || a.action - b.action)
  return { chosen: candidates[0].action, candidates }
}
export function explore() {
  const sim = new Simulation('branch')
  try {
    const config = {
      seed: 71,
      episode: 1,
      layout: { count: 2 },
      arena: { cooldownTicks: 0, damage: 1, dashCost: 20 },
    }
    sim.reset(config)
    for (let i = 0; i < 36; i++) sim.step(sim.observe().token, { blue: 1, red: 1 })
    const original = sim.snapshot()
    let deliveries = 0
    sim.subscribe(() => deliveries++)
    const plan = planFirst(sim)
    const reverse = planFirst(sim, [0, 5, 1])
    // Generation IDs are intentionally unique even for siblings of the same save.
    const content = (plan) =>
      plan.candidates.map(({ action, total, frames }) => ({
        action,
        total,
        frames: frames.map((f) => ({ ...f, token: { ...f.token, generation: 0 } })),
      }))
    if (!sameData(content(plan), content(reverse)) || !sameData(original, sim.snapshot()) || deliveries)
      throw Error('study.isolation')
    const get = (n) => plan.candidates.find((c) => c.action === n).frames
    const attack = get(1),
      dash = get(5)
    const state = locateState({ frames: attack }, { frames: dash }, sim)
    const fixedFork = sim.fork()
    let fixed
    try {
      const actions = attack.map((frame, i) => (i ? frame.input.actions : dash[0].input.actions))
      const replay = fixedDecisions(fixedFork, actions)
      if (difference([dash[0]], [replay.frames[0]])) throw Error('study.firstAction')
      fixed = {
        decisions: replay.frames.length,
        refused: replay.refused ?? null,
        final: replay.frames.at(-1).state,
        first: difference(attack, replay.frames, ['input']),
      }
    } finally {
      fixedFork.dispose()
    }
    if (deliveries || !sameData(original, sim.snapshot())) throw Error('study.isolation')
    const committed = sim.step(sim.observe().token, { blue: plan.chosen, red: 1 })
    const next = { ...config, episode: 2, layout: { count: 4 } }
    const before = sim.inspect().init
    sim.reset(next)
    return {
      config,
      chosen: plan.chosen,
      totals: plan.candidates.map(({ action, total }) => ({ action, total })),
      deliveries,
      committed,
      input: difference(attack, dash, ['input']),
      fixed,
      policy: {
        decisions: dash.length,
        firstFollowup: difference(attack.slice(1), dash.slice(1), ['input']),
      },
      state,
      attack: attack.at(-1).state,
      dash: dash.at(-1).state,
      curriculum: { condition: 'decision >= 37', before, after: sim.inspect().init },
    }
  } finally {
    sim.dispose()
  }
}

if (import.meta.main) {
  const { values: v } = parseArgs({
    options: { spec: { type: 'string' }, out: { type: 'string' }, workers: { type: 'string' } },
  })
  const source = JSON.parse(await readFile(v.spec ?? new URL('./study.json', import.meta.url), 'utf8'))
  const report = await runStudy(source, { workers: Number(v.workers ?? 2) })
  report.branch = explore()
  if (v.out) await writeFile(v.out, JSON.stringify(report) + '\n')
  console.log(
    JSON.stringify(
      {
        summary: report.summary,
        pairs: report.pairs.map((p) => [p.candidate, p.first?.field, p.outcomes]),
        branch: report.branch.totals,
        passed: report.passed,
      },
      null,
      2,
    ),
  )
  if (!report.passed) process.exitCode = 1
}
