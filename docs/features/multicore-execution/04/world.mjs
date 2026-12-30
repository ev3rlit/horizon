import { canonical } from './canonical.mjs'
import { parallel, runtime, sequence, snapshot, world } from 'everlight-engine'
import { asWorldPool, worldBuild } from 'everlight-engine/worlds'
import { worldPool } from 'engine-internal/worlds/pool.js'
import { Laboratory, original, project, baseline, settlement } from 'lab/laboratory.ts'
import { Laboratory as FrozenLaboratory } from 'legacy-lab/laboratory.ts'
import { villageDriver } from 'lab/driver.ts'
import { skewDriver } from './driver.mjs'
import { now, us, check, take, equal, pair, digest, memory } from './common.mjs'
import { transport } from './transport.mjs'

const plan = runtime.compile(project)
const seeds = (n) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => ['Village' + (i + 1), i + 1]))
const projection = (targets, name = 'detail') => ({ name, targets })
const snapshotRows = (lab) =>
  lab.worlds.map(({ handle, state, tick, log }) => ({
    id: handle.id,
    generation: handle.generation,
    tick,
    state,
    log,
  }))

// The legacy lab uses one ordinary, synchronous WorldRuntime. Read the controls
// in the same order as the driver record, without relying on worker placement.
export function referenceVillages(n, count, audit = 0) {
  const lab = new FrozenLaboratory(Infinity)
  try {
    lab.advance(86)
    lab.split(n)
    const history = [],
      observed = []
    for (let i = 0; i < count; i++) {
      const cursors = lab.worlds.map((b) => b.log.length)
      lab.advance()
      history.push(
        lab.worlds.flatMap((b, j) =>
          b.log.slice(cursors[j]).map((decision) => ({ id: b.handle.id, decision })),
        ),
      )
      if (i < audit) observed.push(structuredClone(snapshotRows(lab)))
    }
    return { history, final: snapshotRows(lab), observed }
  } finally {
    lab.close()
  }
}

export async function openVillages(cfg, side, port, slots = cfg.workers) {
  const { n, kind, reason } = cfg
  const legacy = kind === 'worldAuto' && reason === 'unsupported'
  const pool = legacy
    ? worldPool(slots, () => {
        throw Error('legacy port must not start')
      })
    : asWorldPool(port.root, slots)
  const driver = kind === 'skew' ? skewDriver : villageDriver
  const deployment = { environment: cfg.host, observation: 'confirm-' + n }
  const profile = {
    version: 1,
    workers: slots,
    reportId: '04-candidate-only',
    ...deployment,
    build: worldBuild(runtime.core(plan), driver),
    driver,
    planId: plan.hash,
    declaration: plan.ir,
    groups: [[original.id]],
  }
  if (reason === 'build') profile.build += '-other'
  if (reason === 'observation') profile.observation += '-other'
  const auto = kind === 'worldProfile' || kind === 'worldAuto'
  const options =
    side === 'A'
      ? { mode: 'serial' }
      : auto
        ? { mode: 'auto', pool, profile: reason === 'unmeasured' ? undefined : profile, deployment }
        : { mode: 'parallel', pool }
  let session
  try {
    const start = now()
    session = await runtime.runAsync(plan, { ...options, driver })
    const installed = now()
    const originalHandle = session.execution().owners[0].world
    const selected = side === 'A' || kind === 'worldAuto' ? 'serial' : 'resident'
    equal(selected, session.execution().selected, 'world placement')
    if (side === 'B' && auto)
      equal(
        kind === 'worldProfile'
          ? 'measured'
          : reason === 'build' || reason === 'observation'
            ? 'profile-mismatch'
            : reason,
        session.execution().reason,
        'selection',
      )
    const step = async (targets, inputs, projection) =>
      take(await session.drive({ targets, inputs, projection }))
    for (let i = 0; i < 86; i++) await step([originalHandle], {}, projection([]))
    const fork = now()
    const copies = Array.from({ length: n }, (_, i) =>
      snapshot.restore(baseline, world.instance('Village' + (i + 1), settlement.id)),
    )
    take(
      await session.dispatch({
        verb: 'execute',
        operation: sequence(
          snapshot.capture(original, baseline.id),
          parallel(copies),
          world.dispose(original),
        ),
      }),
    )
    const split = now()
    const placement = session.execution()
    const byId = new Map(placement.owners.map((row) => [row.world.id, row.world]))
    const keys = seeds(n)
    const handles = Object.keys(keys).map((id) => byId.get(id))
    check(handles.every(Boolean), 'missing village')
    const distinct = new Set(placement.owners.map((o) => o.slot))
    equal(selected === 'serial' ? 1 : slots, distinct.size, 'slot count')
    const views = {
      headless: projection([]),
      grid: projection(handles, 'maps'),
      pair: projection(handles.slice(0, 2)),
      all: projection(handles),
    }
    const details = async () => (await step([], {}, views.all)).shown
    return {
      installed: us(installed - start),
      beforeSplit: us(fork - installed),
      split: us(split - fork),
      placement,
      advance: (seq, view = 'headless') => step(handles, seq === 1 ? keys : {}, views[view]),
      details,
      async save() {
        const frames = await details()
        const observed = take(await session.dispatch({ verb: 'observe' }))
        const data = await session.checkpoint()
        return { frames, observed, bytes: data.data.byteLength }
      },
      info: () => session.execution(),
      async close() {
        await session.close()
        await pool.close()
      },
    }
  } catch (e) {
    await session?.close()
    await pool.close()
    throw e
  }
}

export function confirm(reply, expected, seq, n) {
  equal(n, reply.rows.length, 'steps')
  for (let i = 0; i < n; i++) {
    const r = reply.rows[i]
    check(r.world.id === 'Village' + (i + 1) && r.steps === 86 + seq && r.status === 'running', () =>
      JSON.stringify(r),
    )
  }
  equal(expected.history[seq - 1], reply.records, 'decisions/' + seq)
}
async function auditWorld(cfg, expected, rounds) {
  const traces = []
  for (const side of ['A', 'B']) {
    const port = transport(cfg.workers)
    let lab
    try {
      lab = await openVillages(cfg, side, port)
      port.reset()
      for (let i = 0; i < rounds; i++) {
        const start = now()
        const report = await lab.advance(i + 1, 'all')
        const trace = port.sweep(start, now())
        if (trace.packets.length) traces.push(trace.packets)
        confirm(report, expected, i + 1, cfg.n)
        equal(expected.observed[i], report.shown, 'world/' + side + '/' + (87 + i))
      }
    } finally {
      await lab?.close()
      await port.close()
    }
  }
  return { traces, proof: { rounds, checked: 2 * cfg.n * rounds, plan: plan.hash } }
}
function auditSync(cfg) {
  const original = new FrozenLaboratory(Infinity)
  const current = new Laboratory(Infinity)
  const rounds = cfg.warm + cfg.count
  try {
    for (const session of [original, current]) {
      session.advance(86)
      session.split(cfg.n)
    }
    for (let i = 0; i < rounds; i++) {
      original.advance()
      current.advance()
      equal(snapshotRows(original), snapshotRows(current), 'synchronous/' + (87 + i))
    }
    return { rounds, checked: cfg.n * rounds }
  } finally {
    original.close()
    current.close()
  }
}
function synchronous(cfg, side) {
  const init = now()
  const lab = side === 'A' ? new FrozenLaboratory(Infinity) : new Laboratory(Infinity)
  const installed = now()
  try {
    lab.advance(86)
    const split = now()
    lab.split(cfg.n)
    const ready = now()
    const elapsed = [],
      ticks = []
    let first
    for (let i = 0; i < cfg.warm + cfg.count; i++) {
      const begin = now()
      lab.advance()
      const delta = us(now() - begin)
      if (i === 0) first = delta
      if (i >= cfg.warm) elapsed.push(delta)
      ticks.push(lab.tick)
    }
    const final = snapshotRows(lab)
    const close = now()
    lab.close()
    return {
      final: canonical(final),
      data: {
        elapsed,
        ticks,
        setup: us(installed - init),
        prelude: us(split - installed),
        split: us(ready - split),
        first,
        close: us(now() - close),
      },
    }
  } catch (e) {
    lab.close()
    throw e
  }
}
export async function setup(cfg) {
  const { kind, n, workers, warm, count } = cfg
  if (kind === 'sync') {
    const proof = auditSync(cfg)
    return (order) =>
      pair(cfg, order, (side) => {
        const arm = synchronous(cfg, side)
        arm.data.proof = proof
        return arm
      })
  }
  const rounds = warm + count
  const expected = referenceVillages(n, rounds, rounds)
  const { proof, traces } = await auditWorld(cfg, expected, rounds)
  expected.observed.length = 0
  const oracle = await digest(expected)
  const render = kind === 'screen' ? (await import('../01/display.mjs')).display : null
  async function arm(side) {
    const view = render?.()
    const start = now()
    const port = transport(workers)
    let lab
    try {
      lab = await openVillages(cfg, side, port)
      const opened = now()
      const init = port.sweep(start, opened)
      const elapsed = [],
        timing = [],
        ticks = [],
        commits = [],
        submitted = [],
        late = [],
        modes = [],
        history = []
      let first,
        epoch = now(),
        peak = memory()
      for (let i = 0; i < rounds; i++) {
        const mode = view ? ((cfg.pilot ? i % 2 === 0 : i % 20 < 10) ? 'grid' : 'pair') : 'headless'
        if (view) {
          if (i === warm) epoch = now() - 250 * i
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, epoch + 250 * i - now())))
        }
        const seq = i + 1
        const begin = now()
        const reply = await lab.advance(seq, mode)
        const end = now()
        if (view) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          view.submit(mode, reply.shown, 86 + seq)
        }
        const frame = now()
        const trace = port.sweep(begin, end)
        if (i === 0) first = us(end - begin)
        if (i >= warm) {
          elapsed.push(us(end - begin))
          timing.push(trace)
          if (view) {
            modes.push(mode)
            submitted.push(us(frame - begin))
            late.push(us(frame - epoch - i * 250))
          }
        }
        confirm(reply, expected, seq, n)
        history.push(reply.records)
        commits.push(reply.commit)
        ticks.push(reply.rows[0].steps)
        if ((i & 15) === 0) peak = Math.max(peak, memory() ?? 0)
      }
      const { frames, observed, bytes } = await lab.save()
      equal(expected.final, frames, 'world final')
      const { placement, installed, beforeSplit, split } = lab
      const final = { history, frames, observed }
      const closing = now()
      await lab.close()
      lab = undefined
      const stopped = await port.close()
      return {
        final: canonical(final),
        data: {
          elapsed,
          timing,
          ticks,
          commits,
          submitted,
          late,
          modes,
          first,
          proof,
          oracle,
          placement,
          peak,
          bytes,
          stopped,
          gpu: view?.gpu,
          open: us(opened - start),
          installed,
          beforeSplit,
          split,
          startup: init,
          close: us(now() - closing),
        },
      }
    } finally {
      await lab?.close()
      await port.close()
      view?.close()
    }
  }
  return async (order) => ({ ...(await pair(cfg, order, arm)), audit: traces })
}
