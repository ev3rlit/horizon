import { canonical } from './canonical.mjs'
import { createExecutionHost } from 'everlight-engine/execution'
import { executionHostForDeployment } from 'engine-internal/execution/batch.js'
import { terrainAdapter, terrainExecution } from 'rendering/features/field/execution.ts'
import { session as originalSession, request } from '../01/execution/terrain.mjs'
import { fieldsProbe } from './fields.mjs'
import { now, us, check, take, equal, pair, digest, memory } from './common.mjs'
import { transport } from './transport.mjs'

const inputs = (n, count) =>
  Array.from({ length: count }, (_, id) => ({
    scope: { id: 'terrain' + id, generation: 1 },
    config: { id, n },
  }))
const countOf = (cfg) => (cfg.mode === 'prepare' || cfg.kind === 'prepare' ? 1 : 4)

// The P0 lane is the same closed 1 Hz graph used to derive E5/E6. No batch
// implementation is shared with this oracle.
export function baselineTerrain(n, count) {
  const owners = inputs(n, count).map(({ config }) => originalSession(config.id, n))
  return {
    advance(seq) {
      return {
        publication: seq,
        rows: owners.map((o, id) => {
          const report = o.start(seq)
          const summary = o.value(report, seq).slice(2)
          return { scope: { id: 'terrain' + id, generation: 1 }, outputs: [summary], report }
        }),
      }
    },
    save: () => owners.map((o) => o.snapshot()),
    close: () => owners.forEach((o) => o.close()),
    info: () => ({ selected: 'P0', workers: 0 }),
  }
}
export function expectedTerrain(n, count, total) {
  const ref = baselineTerrain(n, count)
  try {
    const history = Array.from({ length: total }, (_, i) => ref.advance(i + 1))
    return { history, saved: ref.save() }
  } finally {
    ref.close()
  }
}
export async function openTerrain(cfg, side, port, probe) {
  const { n, kind, workers } = cfg
  const count = countOf(cfg)
  if (kind === 'prior' && side === 'A') return baselineTerrain(n, count)
  const sessions = inputs(n, count)
  const source = terrainExecution(sessions)
  const adapter = probe?.adapter ?? terrainAdapter
  const deployment = { environment: cfg.host, observation: 'all-terrain-summaries' }
  const profile = {
    kind: 'sessions',
    version: 1,
    build: cfg.build,
    reportId: '04-candidate-only',
    ...deployment,
    workers: 4,
    source,
  }
  const measured = kind === 'executionProfile'
  const api = measured
    ? take(
        executionHostForDeployment([adapter], {
          platform: 'chrome',
          build: cfg.build,
          ...deployment,
          approved: [profile],
        }),
      )
    : take(createExecutionHost([adapter]))
  const options =
    side === 'A' || kind === 'prior'
      ? { mode: 'serial' }
      : kind === 'auto'
        ? { mode: 'auto', pool: port.root }
        : measured
          ? { mode: 'auto', pool: port.root, profile, deployment }
          : {
              mode: 'parallel',
              pool: port.root,
              placement: count === 1 ? 'prepare' : 'sessions',
              workers,
            }
  const batch = take(await api.openExecutionBatch(source, options))
  const info = batch.execution()
  const selected =
    options.mode === 'serial' || kind === 'auto' ? 'serial' : count === 1 ? 'prepare' : 'sessions'
  equal(selected, info.selected, 'placement')
  if (options.mode === 'auto') equal(measured ? 'measured' : 'unmeasured', info.reason, 'selection')
  equal(selected === 'serial' ? 0 : workers, info.workers, 'width')
  return {
    advance: async (seq) => take(await batch.advance(sessions.map((s) => request(s.scope, seq)))),
    save: async () => take(await batch.checkpoint()).sessions.map((s) => s.snapshot),
    close: () => batch.close(),
    info: () => batch.execution(),
  }
}

export async function auditTerrain(cfg, expected) {
  const { workers } = cfg,
    count = countOf(cfg)
  const port = transport(workers || 1)
  const probe = fieldsProbe()
  probe.verify(true)
  port.verify(true)
  let checked = 0,
    batch
  const rounds = expected.history.length
  const traces = [],
    verified = {}
  try {
    for (const side of ['A', 'B']) {
      batch = await openTerrain(cfg, side, port, probe)
      port.reset()
      for (let i = 0; i < rounds; i++) {
        const start = now()
        const reply = await batch.advance(i + 1)
        const trace = port.sweep(start, now())
        if (trace.packets.length) traces.push(trace.packets)
        equal(expected.history[i], reply, 'audit/' + side + '/' + (i + 1))
      }
      equal(expected.saved, await batch.save(), 'audit/checkpoint/' + side)
      await batch.close()
      batch = undefined
      verified[side] = probe.take() + port.info().verified
      if (side === 'B' || cfg.kind !== 'prior')
        check(verified[side] >= rounds * count * 2, 'grid audit ' + side)
      checked += verified[side]
      port.reset()
    }
  } finally {
    await batch?.close()
    await port.close()
  }
  check(checked >= rounds * count * 2, 'full grid checks ' + checked)
  return { checked, verified, traces, rounds, fields: 2, grid: cfg.n ** 2 }
}
export async function setup(cfg) {
  const { warm, count, workers, n, kind } = cfg
  const rounds = warm + count
  const expected = expectedTerrain(n, countOf(cfg), rounds)
  const proof = await auditTerrain(cfg, expected)
  const oracle = await digest(expected)
  async function arm(side) {
    const start = now()
    const port = transport(workers || 1)
    const rootOpen = now()
    let batch
    try {
      batch = await openTerrain(cfg, side, port)
      const installed = now()
      const init = port.sweep(start, installed)
      const elapsed = [],
        summaries = [],
        timing = [],
        history = []
      let first,
        peak = memory()
      for (let i = 0; i < rounds; i++) {
        const seq = i + 1
        const begin = now()
        const report = await batch.advance(seq)
        const end = now()
        const trace = port.sweep(begin, end)
        const time = us(end - begin)
        if (!i) first = time
        if (i >= warm) {
          elapsed.push(time)
          timing.push(trace)
        }
        history.push(report)
        summaries.push(report.rows.map((row) => row.outputs[0]))
        if ((i & 15) === 0) peak = Math.max(peak, memory() ?? 0)
      }
      const selection = batch.info()
      const saved = await batch.save()
      const final = { history, saved }
      equal(expected, final, 'terrain/' + side)
      const close = now()
      await batch.close()
      batch = undefined
      const stopped = await port.close()
      const closed = us(now() - close)
      return {
        final: canonical(final),
        data: {
          elapsed,
          timing,
          first,
          summaries,
          selection,
          init,
          open: us(rootOpen - start),
          setup: us(installed - rootOpen),
          close: closed,
          proof: { ...proof, traces: undefined },
          oracle,
          stopped,
          peak,
          snapshot: await digest(canonical(saved)),
          last: history.at(-1).publication,
        },
      }
    } finally {
      await batch?.close()
      await port.close()
    }
  }
  return async (order) => ({ ...(await pair(cfg, order, arm)), audit: proof.traces })
}
