import * as cpu from '../reference/model.mjs'
import * as series from './series.mjs'
import { createExecutionHost } from 'everlight-engine/execution'
import { transport } from '../../multicore-execution/04/transport.mjs'
import { openVillages, referenceVillages, confirm } from '../../multicore-execution/04/world.mjs'
import { openTerrain, expectedTerrain } from '../../multicore-execution/04/execution.mjs'
import { fieldsProbe } from '../../multicore-execution/04/fields.mjs'
import { canonical } from '../../multicore-execution/04/canonical.mjs'
import {
  now,
  us,
  check,
  take,
  equal,
  digest,
  memory,
  resolution,
} from '../../multicore-execution/04/common.mjs'

const machine = WEB ? navigator.hardwareConcurrency : (await import('node:os')).availableParallelism()
const uniform = [4, 4, 4, 4, 4, 4]
const skew = [9, 1, 7, 1, 5, 1]
const policies = {
  S: cpu.serial(),
  D: cpu.adaptive(),
  T: cpu.compose(cpu.adaptive(), cpu.lowLatency()),
  F2: cpu.fixed(2),
  R: cpu.compose(cpu.fixed(2), cpu.roundRobin()),
  B: cpu.compose(cpu.fixed(2), cpu.balance()),
  G: cpu.available(),
  U: cpu.algorithm('studio.workload', 1, { grain: 1536 }),
}
const registry = new Map([
  [
    'studio.workload@1',
    ({ available, units }, { grain }) => Math.min(available, Math.ceil(units / grain)),
  ],
])
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
function clean(port) {
  equal({ used: 0, retiring: 0, pending: 0, bytes: 0 }, port.root.inspect(), 'balance')
  equal(0, port.info().alive, 'workers alive')
}
function choose(port, policy, history, kind, weights) {
  const { used, retiring } = port.root.inspect()
  const units = kind === 'terrain' ? 4096 : sum(weights)
  const context = cpu.resolve(
    { logical: machine, slots: port.root.size, used, retiring, groups: weights.length, units },
    [{ name: 'execution', policy: policies[policy] }],
  )
  const d = cpu.decide(context, history, registry)
  const placement = kind === 'world' || !d.width ? [] : cpu.assign(weights, d.width, context.placement)
  return {
    ...d,
    kind,
    units,
    used,
    retiring,
    maximum: context.maximum,
    available: context.available,
    goal: context.goal.op,
    weights,
    placement,
  }
}
async function openSeries(port, decision, generation, resume) {
  const { width, weights, placement } = decision
  const host = take(createExecutionHost([series.adapter]))
  const input = series.source(weights, generation)
  const options = width
    ? { mode: 'parallel', placement: 'sessions', workers: width, pool: port.root }
    : { mode: 'serial' }
  if (width) {
    equal(weights.length, placement.length)
    equal(width, new Set(placement).size)
    check(
      placement.every((v) => Number.isInteger(v) && v >= 0 && v < width),
      'invalid slot',
    )
    globalThis.policySlots = Object.freeze([...placement])
  }
  let batch
  try {
    batch = take(await host.openExecutionBatch(input, resume ? { ...options, resume } : options))
  } finally {
    delete globalThis.policySlots
  }
  equal(width, batch.execution().workers)
  return {
    async advance(seq) {
      return take(await batch.advance(series.requests(input, seq)))
    },
    async save() {
      return take(await batch.checkpoint())
    },
    info: () => batch.execution(),
    close: () => batch.close(),
  }
}
function verifyInstall(decisions) {
  const exec = decisions.find((d) => d.kind !== 'world')
  const installs = globalThis.policyInstalls
  equal(exec?.width ?? 0, installs.length, 'installation count')
  for (const { local, ids } of installs) {
    const want = exec.placement.flatMap((v, i) => (v === local ? [exec.kind + i] : []))
    equal(want, ids, 'worker ownership')
  }
  return installs
}
function checkSeries(input, rows, saved, count) {
  for (const [i, r] of rows.entries()) {
    equal(i + 1, r.publication)
    equal(
      input.sessions.map((s) => s.scope),
      r.rows.map((x) => x.scope),
    )
    equal(
      series.expected(
        input.sessions.map((s) => s.config.weight),
        i + 1,
      ),
      r.rows.map((x) => x.outputs),
      'series',
    )
  }
  equal(
    input.sessions,
    saved.sessions.map(({ scope, config }) => ({ scope, config })),
  )
  equal(
    input.sessions.map(() => count),
    saved.sessions.map((s) => s.lastSeq),
  )
}
const terrainOptions = (width) => ({ kind: 'sessions', n: 32, workers: width })
const worldOptions = (n, width) => ({ kind: 'resident', n, workers: width || 1 })
const sideFor = (width) => (width ? 'B' : 'A')

async function measure(port, { id, policy, count }, generation, history) {
  const villages = id === 'E2' ? 17 : id === 'E6' ? 12 : 0
  const terrain = id === 'E3' || id === 'E6'
  const weighted = id === 'E4' || id === 'E5'
  const weights = id === 'E5' || (generation >= 13 && generation <= 24) ? skew : uniform
  const decisions = [],
    trace = [],
    rounds = [],
    joint = [],
    worldRows = [],
    execRows = []
  let lab, batch, half
  globalThis.policyInstalls = []
  // A sweep consumes only completed packets. Keep instrumentation and all
  // oracle comparisons outside the timed span of each API call.
  function finish(t) {
    const end = now()
    trace.push(port.sweep(t, end))
    return us(end - t)
  }
  const before = port.info()
  const start = now()
  if (villages) {
    const d = choose(port, policy, history, 'world', Array(villages).fill(1))
    decisions.push(d)
    lab = await openVillages(worldOptions(villages, d.width), sideFor(d.width), port)
  }
  if (terrain) {
    const d = choose(port, policy, history, 'terrain', [1, 1, 1, 1])
    decisions.push(d)
    batch = await openTerrain(terrainOptions(d.width), sideFor(d.width), port)
  }
  if (weighted) {
    const d = choose(port, policy, history, 'series', weights)
    decisions.push(d)
    batch = await openSeries(port, d, generation)
  }
  const open = finish(start)
  const live = port.info()
  equal(sum(decisions.map((x) => x.width)), live.used, 'used')
  equal(live.used, live.alive, 'live workers')
  const installs = verifyInstall(decisions)
  for (let seq = 1; seq <= count; seq++) {
    const t = now()
    if (lab && batch) {
      const both = await Promise.all([
        lab.advance(seq).then((r) => [r, us(now() - t)]),
        batch.advance(seq).then((r) => [r, us(now() - t)]),
      ])
      joint.push([both[0][1], both[1][1]])
      worldRows.push(both[0][0])
      execRows.push(both[1][0])
    } else if (lab) worldRows.push(await lab.advance(seq))
    else execRows.push(await batch.advance(seq))
    if (id === 'E5' && seq === 60) half = await batch.save()
    rounds.push(finish(t))
  }
  const finalStart = now()
  const worldSave = await lab?.save()
  const execSave = await batch?.save()
  const save = finish(finalStart)
  const info = batch?.info()
  const t = now()
  await lab?.close()
  const remainder = port.root.inspect()
  await batch?.close()
  const close = finish(t)
  clean(port)
  if (id === 'E6') equal(decisions[1].width, remainder.used, 'remaining lease')
  const intervals = { open, rounds, save, close }
  const d = decisions[0]
  const score = ['D', 'T'].includes(policy) && id !== 'E6' ? cpu.cost({ op: d.goal }, intervals) : null
  const next = cpu.observe(history, d, score)
  const output = {}
  if (lab) {
    const oracle = referenceVillages(villages, count)
    worldRows.forEach((row, i) => confirm(row, oracle, i + 1, villages))
    equal(oracle.final, worldSave.frames, 'village frames')
    output.world = {
      history: worldRows.map((r) => r.records),
      frames: worldSave.frames,
      observed: worldSave.observed,
    }
  }
  if (terrain) {
    output.terrain = { history: execRows, saved: execSave }
    equal(expectedTerrain(32, 4, count), output.terrain, 'terrain')
  }
  if (weighted) {
    const input = series.source(weights, generation)
    checkSeries(input, execRows, execSave, count)
    if (half) checkSeries(input, [], half, 60)
    output.series = { execRows, execSave, ...(half ? { half } : {}) }
  }
  return {
    decisions,
    installs,
    before,
    live,
    remainder,
    after: port.info(),
    ...intervals,
    ...(lab
      ? {
          world: {
            installed: lab.installed,
            beforeSplit: lab.beforeSplit,
            split: lab.split,
            owners: lab.placement.owners.map((x) => [x.world.id, x.slot]),
            bytes: worldSave.bytes,
          },
        }
      : {}),
    ...(info ? { batch: info } : {}),
    joint,
    trace,
    score,
    history: next,
    digest: await digest(canonical(output)),
    memory: memory(),
  }
}

export async function run(cfg) {
  const { id, policy, opens } = cfg
  const capacity = Math.min(16, machine - 1, id === 'E2' ? 16 : 4)
  check(capacity >= 2 && (id !== 'E6' || capacity === 4), 'host capacity')
  const clockUs = resolution(),
    before = memory()
  const sessions = []
  const start = now()
  const port = transport(capacity)
  const setup = us(now() - start)
  let history = {}
  try {
    for (let i = 1; i <= opens; i++) {
      const row = await measure(port, cfg, i, history)
      history = row.history
      sessions.push(row)
    }
  } finally {
    if (sessions.length !== opens) await port.close()
  }
  const closing = now()
  const final = await port.close()
  return {
    ...cfg,
    capacity,
    logical: machine,
    clockUs,
    setup,
    shutdown: us(now() - closing),
    before,
    after: memory(),
    policyIR: cpu.compose(policies[policy]),
    sessions,
    final,
  }
}

// E1. Keep full-state comparisons and deliberately rejected opens outside paired runs.
export async function audit() {
  globalThis.policyInstalls = []
  const port = transport(Math.min(machine - 1, 4))
  check(port.root.size === 4, 'four slots required for E1')
  const results = { logical: machine, probes: [], worlds: [], placement: [] }
  let lab, batch
  try {
    const probe = fieldsProbe()
    probe.verify(true)
    port.verify(true)
    for (const policy of ['G', 'U']) {
      port.reset()
      globalThis.policyInstalls = []
      const d = choose(port, policy, {}, 'terrain', [1, 1, 1, 1])
      batch = await openTerrain(terrainOptions(d.width), 'B', port, probe)
      const installs = verifyInstall([d])
      const history = []
      for (let i = 1; i <= 16; i++) history.push(await batch.advance(i))
      equal(expectedTerrain(32, 4, 16), { history, saved: await batch.save() })
      const grids = probe.take() + port.info().verified
      check(grids >= 128, 'grid audit')
      results.probes.push({ policy, d, installs, grids, workers: port.info().alive })
      await batch.close()
      batch = undefined
      clean(port)
    }
    port.verify(false)
    for (const policy of ['R', 'B']) {
      globalThis.policyInstalls = []
      const d = choose(port, policy, {}, 'series', skew)
      batch = await openSeries(port, d, 1)
      const installs = verifyInstall([d])
      const rows = []
      const input = series.source(skew, 1)
      for (let i = 1; i <= 60; i++) rows.push(await batch.advance(i))
      const saved = await batch.save()
      checkSeries(input, rows, saved, 60)
      await batch.close()
      clean(port)
      globalThis.policyInstalls = []
      const updated = series.source(skew, 2)
      batch = await openSeries(port, d, 2, saved)
      verifyInstall([d])
      for (let i = 61; i <= 120; i++) {
        const r = await batch.advance(i)
        equal(
          series.expected(skew, i),
          r.rows.map((x) => x.outputs),
        )
        equal(
          updated.sessions.map((s) => s.scope),
          r.rows.map((x) => x.scope),
        )
      }
      checkSeries(updated, [], await batch.save(), 120)
      await batch.close()
      batch = undefined
      clean(port)
      results.placement.push({ policy, d, installs, checkpoint: 60, resumedThrough: 120 })
    }
    const width = Math.min(16, machine - 1)
    for (const [n, slots, count] of [
      [17, width, 120],
      [12, 2, 100],
      [12, 4, 100],
    ]) {
      const wp = transport(slots)
      try {
        const expected = referenceVillages(n, count, count)
        lab = await openVillages(worldOptions(n, slots), 'B', wp)
        for (let i = 1; i <= count; i++) {
          const report = await lab.advance(i, 'all')
          confirm(report, expected, i, n)
          equal(expected.observed[i - 1], report.shown, 'full world')
        }
        equal(expected.final, (await lab.save()).frames)
        const owners = lab.placement.owners.map((o) => o.slot)
        await lab.close()
        lab = undefined
        clean(wp)
        results.worlds.push({ n, slots, count, owners, checked: n * count })
      } finally {
        await wp.close()
      }
    }
    // Force allocation conflicts, test serial fallback and reclaim with a live borrower.
    for (const width of [2, 4]) {
      lab = await openVillages(worldOptions(12, width), 'B', port)
      let error = ''
      try {
        const unexpected = await openTerrain(terrainOptions(4), 'B', port)
        await unexpected.close()
      } catch (e) {
        error = e.message
      }
      check(error.includes('execution.workerBusy'), 'missing workerBusy: ' + error)
      const d = choose(port, 'D', {}, 'terrain', [1, 1, 1, 1])
      equal(4 - width, d.width)
      batch = await openTerrain(terrainOptions(d.width), sideFor(d.width), port)
      await lab.close()
      lab = undefined
      equal(d.width, port.root.inspect().used)
      equal(d.width, batch.info().workers)
      const another = await openTerrain(terrainOptions(width), 'B', port)
      equal(4, port.root.inspect().used)
      await another.close()
      equal(expectedTerrain(32, 4, 1).history[0], await batch.advance(1))
      await batch.close()
      batch = undefined
      clean(port)
      ;(results.reentry ??= []).push({
        width,
        refusal: 'execution.workerBusy',
        second: d.width,
        reclaimed: width,
      })
    }
    return results
  } finally {
    await lab?.close()
    await batch?.close()
    results.final = await port.close()
  }
}
