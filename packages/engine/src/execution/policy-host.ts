import { rootOf, type CpuLease } from '../cpu/internal.js'
import { platformOf, type PlatformBinding } from '../cpu/platform.js'
import {
  isAlgorithm,
  makeRegistry,
  normalizePolicy,
  rejectPolicy,
  type AlgorithmBinding,
  type Policy,
} from '../cpu/policy.js'
import type { Plan, Project } from '../declaration/compiler.js'
import { asIssue, EngineFault, err, issue, ok, type EngineIssue } from '../result.js'
import { register } from './batch-plan.js'
import type { ExecutionAdapter } from './batch-types.js'
import { adapterList, type AdapterBinding, type Job } from './policy-plan.js'
import { isRequest, request, type PolicyHost, type Requested } from './policy-request.js'
import { allocate } from './policy-allocation.js'
import { Histories } from './policy-history.js'
import { located, prepare, select, type Stage } from './policy-admission.js'
import { sessionFor } from './policy-session.js'

type Binding = AlgorithmBinding | AdapterBinding | PlatformBinding
type Close = () => Promise<void>
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }
function problem(code: string, cause?: unknown) {
  return new EngineFault(
    issue('policy.' + code, { ...(cause !== undefined && { cause: asIssue(cause) }) }),
  )
}
async function settle(calls: Promise<unknown>[]) {
  const errors = await Promise.allSettled(calls)
  const first = errors.find((r) => r.status === 'rejected')
  if (first) throw problem('cleanup', first.reason)
}
// A serial retry is safe only if *every* failure occurred before start and
// belongs to an unavailable installation. Never mask a bad checkpoint, an
// aborted group or an unconfirmed cleanup behind another worker's error.
function unavailable({ code, context }: EngineIssue) {
  return (
    code === 'execution.adapter' ||
    (code === 'execution.unsupported' && context.workerPhase === 'hello') ||
    code === 'world.unsupported' ||
    /^(execution|world)\.worker(Busy|Capacity|Exit|Lost|Timeout|Protocol)$/.test(code)
  )
}
function bindingsOf(bindings: Binding[]) {
  let platform: ReturnType<typeof platformOf>
  const algorithms: AlgorithmBinding[] = [],
    adapters: ExecutionAdapter[] = []
  for (const [i, b] of bindings.entries()) {
    const installed = adapterList(b),
      entry = platformOf(b)
    if (installed) adapters.push(...installed)
    else if (isAlgorithm(b)) algorithms.push(b)
    else if (entry && !platform) platform = entry
    else rejectPolicy('registration', ['bindings', i])
  }
  return { platform, registry: makeRegistry(algorithms), find: register(adapters) }
}

/** Share a CPU budget and adaptive history across reusable world and clock plans.
 * Bind a platform entry to enable workers. Closing a host never closes a borrowed pool. */
export function host(source?: Project | Policy, ...bindings: Binding[]): PolicyHost {
  if (source !== undefined && source?.kind !== 'runtime' && source?.kind !== 'execution.policy')
    rejectPolicy('invalid', ['project'])
  const declared = source?.kind === 'runtime' ? source.executionPolicy : source
  const project = declared === undefined ? undefined : normalizePolicy(declared)
  const { platform, registry, find } = bindingsOf(bindings)
  const sessions = new Set<Close>()
  const opening = new Set<Promise<unknown>>()
  const used = new WeakMap<object, number>()
  const keys = new WeakMap<object, number>()
  const history = new Histories()
  const projectKey = {}
  let next = 0,
    deciding = false,
    reentry = false
  let pool = platform?.pool
  let closing: Promise<void> | undefined
  const ids = (key: object) => {
    if (!keys.has(key)) keys.set(key, ++next)
    return keys.get(key)!
  }
  const limit = (n: number) => Math.min(16, pool?.size ?? 16, Math.max(0, n - 1))
  function inspect() {
    return Object.freeze({
      ...(pool?.inspect() ?? empty),
      idle: pool ? rootOf(pool).idle : 0,
      limit: limit(platform?.logical() ?? 0),
    })
  }
  function check() {
    if (deciding) {
      reentry = true
      throw problem('reentrant')
    }
    if (closing) throw problem('closed')
  }
  function change(path: readonly object[], width: number) {
    for (const key of path) used.set(key, (used.get(key) ?? 0) + width)
  }
  async function launch(inputs: readonly Requested[]) {
    const started = performance.now()
    const logical = platform?.logical() ?? 0
    const size = limit(logical)
    const capacity = platform?.capacity ?? 0
    const group = prepare(inputs, { logical, limit: size, project, projectKey, ids, registry, find })
    const { items, scopes } = group
    const leases: (CpuLease | undefined)[] = items.map(() => undefined)
    const stages: (Stage | undefined)[] = items.map(() => undefined)
    const ready: number[] = []
    const writers: ReturnType<Histories['begin']>[] = []
    const refund = (i: number) => {
      const lease = leases[i]
      if (lease) {
        change(items[i].quota.path, -lease.slots.length)
        leases[i] = undefined
      }
    }
    async function rollback() {
      const outcomes = await Promise.allSettled(
        items.map(async (_, i) => {
          const stage = stages[i]
          stages[i] = undefined
          try {
            await stage?.close()
          } finally {
            await leases[i]?.release()
            refund(i)
          }
        }),
      )
      const failure = outcomes.find((r) => r.status === 'rejected')
      if (failure) throw problem('cleanup', failure.reason)
    }
    try {
      const quotas = items.map((item) => item.quota)
      if (!platform) {
        const index = quotas.findIndex((q) => q.mode === 'parallel' || q.mode === 'fixed')
        if (index >= 0)
          rejectPolicy('unsupported', ['requests', index, 'policy'], { reason: 'no-entry' })
      }
      const maximum = allocate({ slots: size, bytes: capacity, scopes }, quotas)
      function free() {
        const { used: busy, retiring, bytes } = pool?.inspect() ?? empty
        const balances = new Map<object, number>()
        for (const [key, cap] of scopes) balances.set(key, Math.max(0, cap - (used.get(key) ?? 0)))
        return allocate(
          {
            slots: Math.max(0, size - busy - retiring),
            bytes: Math.max(0, capacity - bytes),
            scopes: balances,
          },
          quotas,
          maximum,
        )
      }
      const available = free()
      const signature = JSON.stringify([logical, items.map((item) => item.signature), maximum])
      const decisions = items.map((item, i) => {
        const key = JSON.stringify([signature, i])
        try {
          const choice = select(item.rules.width, item, maximum[i], available[i], history, key, registry)
          if (reentry) throw problem('reentrant')
          if (item.quota.mode === 'available' || item.quota.mode === 'adaptive') {
            if (item.unsupported) choice.reason = 'incompatible'
            else if (!platform) choice.reason = 'no-entry'
            else if (available[i] < 2) choice.reason = 'insufficient'
          }
          return { key, choice }
        } catch (error) {
          throw located(error, i)
        }
      })
      const strict = quotas.some((q) => ['fixed', 'parallel', 'algorithm'].includes(q.mode))
      // No await between this last check and all reservations. A registered function
      // could have synchronously admitted work on another host using a borrowed root.
      if (strict && pool) {
        let current: number[]
        try {
          current = free()
        } catch (error) {
          throw problem('changed', error)
        }
        if (decisions.some(({ choice }, i) => choice.width > current[i])) throw problem('changed')
      }
      if (decisions.some((d) => d.choice.width)) pool ??= platform!.create(size)
      for (const [i, decision] of decisions.entries()) {
        if (!decision.choice.width) continue
        const item = items[i]
        const root = rootOf(pool!, item.domain)
        if (
          platform?.reuse &&
          items.length === 1 &&
          !item.resumed &&
          item.rules.goal.op === 'throughput' &&
          history.recheck(decision.key, decision.choice)
        ) {
          const width = maximum[i]
          const { cost, extra } = item.amounts[width]
          leases[i] = root.tryReuse(width, cost, item.domain, extra)
          if (leases[i]) decision.choice = { width, reason: 'warm' }
        }
        const { width } = decision.choice
        const { cost, extra } = item.amounts[width]
        leases[i] ??= root.claim(width, cost, item.domain, undefined, platform?.reuse, extra)
        change(item.quota.path, width)
      }
      for (const [i, d] of decisions.entries()) {
        writers.push(history.begin(d.key, d.choice, items[i].resumed ? 'resumed' : undefined))
      }
      async function install() {
        const status = await Promise.allSettled(
          items.map(async (item, i) => {
            stages[i] = await item.install(leases[i])
            ready[i] = performance.now()
          }),
        )
        let first: EngineFault | undefined
        for (const [i, r] of status.entries()) {
          if (r.status !== 'rejected') continue
          const failure = located(r.reason, i)
          if (!unavailable(failure.data)) throw failure
          first ??= failure
        }
        if (first) throw first
      }
      let fallback: EngineIssue | undefined
      try {
        await install()
      } catch (error) {
        const cause = asIssue(error)
        const automatic = !strict && leases.some(Boolean) && !closing
        if (!automatic || !unavailable(cause)) throw error
        await rollback()
        if (closing) throw problem('closed')
        fallback = cause
        for (const writer of writers) writer.finish(0, 'fallback')
        await install()
      }
      // Starting a game can have externally visible effects. Never retry past here.
      for (const [i, stage] of stages.entries()) {
        if (closing) throw problem('closed')
        try {
          await stage!.start()
          // A batch is ready when its owners are installed. Only the world
          // has a separate startup, which can run time-zero game rules.
          if (items[i].domain === 'world') ready[i] = performance.now()
        } catch (error) {
          throw located(error, i)
        }
      }
      if (closing) throw problem('closed')
      const opened = items.map((item, i) => {
        const lease = leases[i],
          stage = stages[i]!
        const base = {
          ...decisions[i].choice,
          logical,
          groups: item.groups,
          maximum: maximum[i],
          available: available[i],
          actual: lease?.slots.length ?? 0,
          slots: lease?.slots ?? [],
          placement: stage.placement,
          origin: item.rules.origin,
          constraints: item.constraints,
          goal: item.rules.goal.op,
          ...(item.unsupported && { cause: item.unsupported }),
          ...(fallback && { fallback: 'installation', cause: fallback }),
        }
        return sessionFor(stage, base, lease, started, ready[i], writers[i], sessions, () => refund(i))
      })
      for (const stage of stages) stage!.publish()
      return ok(Object.freeze(opened))
    } catch (error) {
      for (const writer of writers) writer.finish(0, 'failure')
      await rollback()
      throw error
    } finally {
      // Serial batches transfer their preflight owners to the published session.
      if (!stages.some(Boolean)) group.dispose()
    }
  }
  function submit(inputs: readonly Requested[]) {
    check()
    if (!Array.isArray(inputs) || !inputs.length) rejectPolicy('invalid', ['requests'])
    for (let i = 0; i < inputs.length; i++)
      if (!isRequest(inputs[i])) rejectPolicy('invalid', ['requests', i])
    deciding = true
    reentry = false
    try {
      const task = launch([...inputs])
      opening.add(task)
      const done = () => opening.delete(task)
      void task.then(done, done)
      return task
    } finally {
      deciding = false
    }
  }
  async function open(value: Plan | Job | Requested, policy?: Policy) {
    try {
      if (isRequest(value) && policy !== undefined) rejectPolicy('invalid', ['policy'])
      const result = await submit([
        isRequest(value) ? value : request(value, policy === undefined ? {} : { policy }),
      ])
      return ok(result.value[0])
    } catch (error) {
      return err(asIssue(error, 'runtime', 'policy.invalid'))
    }
  }
  async function openTogether(inputs: readonly Requested[]) {
    try {
      return await submit(inputs)
    } catch (error) {
      return err(asIssue(error, 'runtime', 'policy.invalid'))
    }
  }
  async function shutdown() {
    await Promise.allSettled([...opening])
    try {
      await settle([...sessions].map((close) => close()))
    } finally {
      history.clear()
      if (pool && !platform?.pool) await pool.close()
    }
  }
  return Object.freeze({
    open: open as PolicyHost['open'],
    openTogether: openTogether as PolicyHost['openTogether'],
    inspect,
    close() {
      if (deciding) {
        reentry = true
        return Promise.reject(problem('reentrant'))
      }
      return (closing ??= shutdown())
    },
  })
}
