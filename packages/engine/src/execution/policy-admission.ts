import {
  type Policy,
  type Resolution,
  resolvePolicy,
  rejectPolicy,
  makeRegistry,
} from '../cpu/policy.js'
import type { CpuLease } from '../cpu/internal.js'
import type { Plan } from '../declaration/compiler.js'
import { sameData } from '../declarations.js'
import { EngineFault, issue, asIssue, type SourcePath } from '../result.js'
import { preparePolicyWorld } from '../worlds/resident-session.js'
import { register } from './batch-plan.js'
import { preparePolicyBatch } from './batch.js'
import { describeTarget } from './policy-plan.js'
import { placement, type Quota } from './policy-allocation.js'
import { adaptive, type Histories } from './policy-history.js'
import type { Requested, RequestOptions } from './policy-request.js'
import type { Job } from './policy-plan.js'

type Environment = {
  logical: number
  limit: number
  project?: Policy
  projectKey: object
  ids: (key: object) => number
  find: ReturnType<typeof register>
  registry: ReturnType<typeof makeRegistry>
}

export function located(error: unknown, i: number) {
  const failure = asIssue(error, 'runtime', 'policy.invalid')
  return new EngineFault(issue(failure.code, { ...failure, path: ['requests', i, ...failure.path] }))
}

export function prepare(inputs: readonly Requested[], env: Environment) {
  const items: Item[] = []
  const owners = new Set<string>(),
    writes = new Set<string>()
  const scopes = new Map<object, number>()
  const scopePaths = new Map<object, SourcePath>()
  const pending = new Set<ReturnType<typeof preparePolicyBatch>>()
  const dispose = () => {
    for (const batch of pending) batch.dispose()
  }
  try {
    inputs.forEach((input, i) => {
      try {
        const result = prepareItem(input, env, scopes, scopePaths)
        items.push(result)
        if (result.batch) {
          pending.add(result.batch)
          for (const name of result.owners) {
            if (owners.has(name)) rejectPolicy('conflict', ['sessions'])
            owners.add(name)
          }
          for (const key of result.batch.writes.keys()) {
            if (writes.has(key)) rejectPolicy('conflict', ['sessions'], { target: key })
            writes.add(key)
          }
        }
      } catch (error) {
        throw located(error, i)
      }
    })
    return { items, scopes, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export type Item = ReturnType<typeof prepareItem>
function prepareItem(
  { target, options }: Requested,
  env: Environment,
  scopes: Map<object, number>,
  scopePaths: Map<object, SourcePath>,
) {
  const info = describeTarget(target)
  if (info.project && env.project && !sameData(info.project, env.project))
    rejectPolicy('projectMismatch', ['project'])
  const project = env.project ?? info.project
  const rules = resolvePolicy(project, info.plans, options.policy)
  const rule = rules.width
  if (rule.op === 'algorithm') env.registry.validate(rule)
  const constraints: { path: SourcePath; limit: number }[] = []
  const path: object[] = []
  let cap = env.limit
  let capPath: SourcePath | undefined
  const keys = [env.projectKey, ...info.plans.map((p) => p.key)]
  for (let level = 0; level <= keys.length + 1; level++) {
    for (const entry of rules.constraints) {
      if (entry.level !== level) continue
      const r = entry.rule
      const previous = cap
      cap =
        r.op === 'scale'
          ? Math.floor(cap * r.factor)
          : Math.min(cap, r.op === 'limit' ? r.count : Math.max(0, env.logical - r.count))
      if (cap < previous) capPath = entry.path
      constraints.push({ path: entry.path, limit: cap })
    }
    if (level > 0 && level <= keys.length) {
      const key = keys[level - 1]
      // A sibling may introduce a tighter project cap than this request.
      if (cap < (scopes.get(key) ?? Infinity)) {
        scopes.set(key, cap)
        if (capPath) scopePaths.set(key, capPath)
      }
      path.push(key)
    }
  }
  const { world, nextIds } = options as RequestOptions<Plan>
  const { resume } = options as RequestOptions<Job>
  const w = info.source ? undefined : preparePolicyWorld(target as Plan, world, nextIds)
  const groups = w?.groups ?? info.source!.sessions.length
  const count = w?.order.length ?? groups
  const workload = options.workload
  const weights = workload?.weights ?? Array<number>(count).fill(1)
  if (weights.length !== count || !Number.isSafeInteger(weights.reduce((s, x) => s + x, 0)))
    rejectPolicy('invalid', ['workload', 'weights'])
  const unsupported = w?.unsupported
  if (unsupported && (rule.op === 'fixed' || rule.op === 'parallel'))
    throw new EngineFault(issue('policy.unsupported', { kind: 'rejection', cause: unsupported }))
  const batch = info.source ? preparePolicyBatch(env.find, info.source, resume) : undefined
  try {
    const amounts = [{ cost: 0, extra: 0, map: [] as readonly number[] }]
    const cost = [0]
    if (rule.op !== 'serial' && !unsupported) {
      for (let k = 1; k <= Math.min(cap, groups); k++) {
        const map = placement(weights, k, rules.placement.op === 'balance')
        const bytes = w ? w.cost(k) : batch!.cost(k)
        const extra = w ? w.transient(k) : batch!.transient(k, map)
        if (!Number.isSafeInteger(bytes + extra)) break
        amounts.push({ cost: bytes, extra, map })
        cost.push(Math.max(cost[k - 1], bytes + extra))
      }
    }
    const quota: Quota = {
      mode: rule.op,
      limit: cost.length - 1,
      cost,
      path,
      ...(rule.op === 'fixed' && { count: rule.count }),
    }
    if (rule.op === 'fixed' || rule.op === 'parallel') {
      const source =
        quota.limit < Math.min(cap, groups)
          ? { reason: 'cost', path: w ? ['world', 'limits'] : ['sessions'] }
          : groups < cap
            ? { reason: 'groups', path: w ? ['world'] : ['sessions'] }
            : { reason: capPath ? 'limit' : 'slots', path: capPath ?? ['root', 'slots'] }
      quota.origin = { ...source, scopes: scopePaths }
    }
    const units = workload?.units ?? groups
    const reg = info.source?.adapter
    const signature = [
      env.ids(info.plans[0].key),
      project,
      info.plans.map((p) => p.policy),
      options.policy,
      reg ?? world?.driver,
      groups,
      units,
      workload?.key,
      workload?.expectedRounds,
    ]
    return {
      quota,
      amounts,
      groups,
      units,
      signature,
      rules,
      constraints,
      batch,
      unsupported,
      domain: batch ? ('execution' as const) : ('world' as const),
      owners:
        info.source?.sessions.map(({ scope }) =>
          JSON.stringify([reg!.id, reg!.version, reg!.schema, scope.id]),
        ) ?? [],
      resumed: !!(world?.resume || resume),
      install(lease?: CpuLease) {
        const { map } = amounts[lease?.slots.length ?? 0]
        return w ? w.install(lease, map, weights) : batch!.install(lease, map)
      },
    }
  } catch (error) {
    batch?.dispose()
    throw error
  }
}
export type Stage = Awaited<ReturnType<Item['install']>>
export function select(
  rule: Resolution['width'],
  item: Item,
  maximum: number,
  available: number,
  history: Histories,
  key: string,
  registry: Environment['registry'],
) {
  switch (rule.op) {
    case 'serial':
      return { width: 0, reason: 'serial' }
    case 'fixed':
      return { width: rule.count, reason: 'fixed' }
    case 'algorithm':
      return {
        width: registry.choose(rule, { groups: item.groups, available, units: item.units }),
        reason: 'algorithm',
      }
    case 'adaptive':
      return adaptive(maximum, available, history.peek(key))
    default:
      return { width: available, reason: rule.op }
  }
}
