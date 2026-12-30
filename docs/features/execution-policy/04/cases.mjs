import { z } from 'zod'
import { parallel, runtime, sequence, snapshot, world } from 'everlight-engine'
import * as cpu from 'everlight-engine/cpu'
import * as ex from 'everlight-engine/execution'
import * as platform from 'platform'
import { asWorldPool } from 'everlight-engine/worlds'
import {
  project,
  original,
  baseline,
  settlement,
} from '../../../../examples/multi-world-runtime/lab/laboratory.ts'
import { villageDriver } from '../../../../examples/multi-world-runtime/lab/driver.ts'
import {
  terrainExecution,
  terrainAdapter,
} from '../../../../packages/rendering/src/features/field/execution.ts'
import * as series from '../01/series.mjs'
import { request } from '../../multicore-execution/01/execution/terrain.mjs'
import { take, check, equal } from '../../multicore-execution/04/common.mjs'
import { observe } from './trace.mjs'

const custom = cpu.register(
  'studio.workload',
  1,
  z.strictObject({ grain: z.int().positive() }),
  ({ available, units }, { grain }) => Math.min(available, Math.ceil(units / grain)),
)
const policies = {
  S: cpu.serial(),
  D: cpu.adaptive(),
  T: cpu.compose(cpu.adaptive(), cpu.lowLatency()),
  F2: cpu.fixed(2),
  'F2-fresh': cpu.fixed(2),
  F4: cpu.fixed(4),
  R: cpu.compose(cpu.fixed(2), cpu.roundRobin()),
  B: cpu.compose(cpu.fixed(2), cpu.balance()),
  G: cpu.available(),
  U: cpu.algorithm('studio.workload', 1, { grain: 1536 }),
}
export const ir = Object.fromEntries(
  Object.entries(policies).map(([key, value]) => [key, ex.policy(value)]),
)
const entry = new URL('./worker.mjs', import.meta.url)
const poolOf = WEB ? platform.webCpuPool : platform.nodeCpuPool
const adapters = [observe(terrainAdapter), observe(series.adapter)]
export function makeCase(cfg) {
  const { id, settings: s, policy } = cfg
  const n = s.villages
  const order =
    id === 'E6'
      ? cfg.first === 'world'
        ? ['world', 'batch']
        : ['batch', 'world']
      : [n ? 'world' : 'batch']
  const names = Array.from({ length: n ?? 0 }, (_, i) => 'Village' + (i + 1))
  const seeds = Object.fromEntries(names.map((k, i) => [k, i + 1]))
  const split = n && {
    verb: 'execute',
    operation: sequence(
      snapshot.capture(original, baseline.id),
      parallel(names.map((name) => snapshot.restore(baseline, world.instance(name, settlement.id)))),
      world.dispose(original),
    ),
  }
  const isFresh = policy === 'F2-fresh',
    low = policy === 'L' || policy.startsWith('prepare')
  const strategy = id === 'E6' ? (policy === 'F2+F2' ? 'F2' : 'D') : id === 'E8' ? 'F4' : policy
  const limitPlan = (plan) =>
    policy === 'limit2+limit2' ? ex.withPolicy(plan, ex.policy(cpu.limit(2))) : plan
  const worldPlan = n ? limitPlan(runtime.compile(project)) : undefined
  const grid =
    s.grid &&
    terrainExecution(
      Array.from({ length: s.owners }, (_, i) => ({
        scope: { id: 'terrain' + i, generation: 1 },
        config: { id: i, n: s.grid },
      })),
    )
  const sourceAt = (i) =>
    grid || series.source(id === 'E4' ? s.weights[Math.floor(i / s.phase)] : s.weights)
  const base = s.owners ? sourceAt(0) : null
  const plan = base ? limitPlan(take(ex.compileExecution(base.document, base.registry))) : null
  const instances = new Map()
  const sources = Array.from({ length: s.opens ?? 1 }, (_, i) => {
    if (!base) return null
    const data = sourceAt(i)
    const weights = grid ? Array(s.owners).fill(1) : data.sessions.map((x) => x.config.weight)
    const key = String(weights)
    if (!instances.has(key))
      instances.set(key, {
        input: data,
        weights,
        target: ex.batch(plan, data.adapter, data.sessions),
        commands: Array.from({ length: s.rounds }, (_, i) =>
          grid ? grid.sessions.map((x) => request(x.scope, i + 1)) : series.requests(data, i + 1),
        ),
      })
    return instances.get(key)
  })
  let host, pool, legacy, view
  const limit = s.limit && ex.policy(cpu.limit(s.limit))
  const attach = () => {
    if (!low)
      host = ex.host(
        limit,
        platform.workers(entry, isFresh ? cpu.fresh() : cpu.reuse()),
        ex.adapters(...adapters),
        custom,
      )
    else {
      const size = policy === 'L' ? Math.min(16, cfg.logical - 1) : s.limit
      pool = poolOf(size, entry)
      if (policy === 'L') view = asWorldPool(pool, size)
      else legacy = take(ex.createExecutionHost(adapters))
    }
  }
  const inspect = () =>
    host?.inspect() ??
    (pool
      ? { ...pool.inspect(), idle: 0, limit: pool.size }
      : { used: 0, pending: 0, retiring: 0, idle: 0, bytes: 0 })
  function req(kind, i, resume, reclaim) {
    const rule = reclaim
      ? ex.policy(cpu.fixed(reclaim))
      : resume && policy === '4to2'
        ? ir.F2
        : strategy === 'D'
          ? undefined
          : ir[strategy]
    const options = rule ? { policy: rule } : {}
    if (kind === 'world')
      return ex.request(worldPlan, {
        ...options,
        world: { driver: villageDriver, ...(resume ? { resume } : {}) },
        ...(resume ? {} : { nextIds: names }),
        workload: { key: 'village', units: n, expectedRounds: s.rounds },
      })
    const { target, weights } = sources[i]
    return ex.request(target, {
      ...options,
      workload: {
        key: grid ? 'terrain' : 'series',
        units: s.units ?? (s.grid ? s.grid ** 2 * s.owners : 24),
        expectedRounds: s.rounds,
        weights,
      },
    })
  }
  const open = async (kind, i, resume, reclaim) => {
    if (policy === 'L')
      return runtime.runAsync(worldPlan, { mode: 'auto', driver: villageDriver, pool: view })
    if (low)
      return take(
        await legacy.openExecutionBatch(grid, {
          mode: 'parallel',
          pool,
          placement: 'prepare',
          workers: Number(policy.at(-1)),
        }),
      )
    return take(await host.open(req(kind, i, resume, reclaim)))
  }
  const together = async () => take(await host.openTogether(order.map((kind) => req(kind, 0))))
  const close = async () => {
    await view?.close()
    await pool?.close()
    await host?.close()
  }
  return {
    order,
    attach,
    open,
    together,
    close,
    inspect,
    names,
    seeds,
    split,
    sources,
    low,
    limit,
    worldHash: worldPlan?.hash,
    rule: low ? policy : ir[strategy],
    lifetime: low ? 'legacy' : isFresh ? 'fresh' : 'reuse',
  }
}

export function handles(live, names) {
  const info = live.execution()
  const ids = new Map(info.owners.map((row) => [row.world.id, row.world]))
  const targets = names.map((id) => ids.get(id))
  check(targets.every(Boolean), 'village assignment')
  return targets
}
export function describe(kind, live) {
  const selection = live.execution()
  if (kind === 'batch') return selection
  const { selected, reason, lastPublished, owners } = selection
  return {
    selected,
    reason,
    lastPublished,
    owners: owners.map(({ world, slot }) => [world.id, world.generation, slot]),
  }
}
export const drive = (live, targets, inputs = {}, observe = false) =>
  live.drive({
    targets: observe ? [] : targets,
    inputs,
    projection: { name: 'detail', targets: observe ? targets : [] },
  })
export { take, check, equal }
