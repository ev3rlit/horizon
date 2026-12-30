import { claimCpu, isCpuPool, type CpuLease } from '../cpu/internal.js'
import { encode, MiB } from '../cpu/wire.js'
import { checkTree, freeze } from '../declarations.js'
import { asIssue, attempt, err, issue, ok, type Result } from '../result.js'
import { batchPlan, detach, identical, preparePair, register, type BatchPlan } from './batch-plan.js'
import { openOwners } from './batch-owner.js'
import { nextCursor, validateRequests, type Cursor } from './batch-protocol.js'
import { remoteBatch } from './batch-remote.js'
import { reject } from './schema.js'
import type {
  ExecutionAdapter,
  ExecutionBatch,
  ExecutionBatchOptions,
  ExecutionBatchSelection,
  ExecutionBatchSource,
  ExecutionHost,
  ExecutionProfile,
} from './batch-types.js'

type Remote = Awaited<ReturnType<typeof remoteBatch>>
type Selection = Pick<
  ExecutionBatchSelection,
  'requested' | 'selected' | 'workers' | 'reason' | 'sourcePath' | 'profileId'
>

type Deployment = Readonly<{
  platform: 'chrome' | 'node'
  build: string
  environment: string
  observation: string
  approved: readonly ExecutionProfile[]
}>

function choose(plan: BatchPlan, options: ExecutionBatchOptions, installed?: Deployment): Selection {
  const requested = options.mode === undefined ? 'auto' : options.mode
  const fixed = { requested, selected: 'serial', workers: 0 } as const
  const allowed =
    options.mode === 'parallel'
      ? ['placement', 'pool', 'workers']
      : options.mode === 'serial'
        ? []
        : ['profile', 'pool', 'deployment']
  for (const name of Object.keys(options))
    if (name !== 'mode' && name !== 'resume' && !allowed.includes(name)) reject('unsupported', [name])
  if (options.pool !== undefined && !isCpuPool(options.pool)) reject('unsupported', ['pool'])
  if (options.mode === 'serial') return { ...fixed, sourcePath: ['mode'], reason: 'requested' }
  if (options.mode === 'parallel') {
    const { pool, workers, placement } = options
    if (!pool || !Number.isInteger(pool.size)) reject('unsupported', ['pool'])
    if (placement !== 'sessions' && placement !== 'prepare') reject('unsupported', ['placement'])
    if (
      !Number.isInteger(workers) ||
      workers < 1 ||
      workers > pool.size ||
      workers > (placement === 'sessions' ? plan.ids.size : 2)
    )
      reject('unsupported', ['workers'])
    if (placement === 'prepare') {
      if (plan.ids.size !== 1) reject('unsupported', ['sessions'])
      preparePair(plan.nodes)
    }
    return { requested, selected: placement, workers, sourcePath: ['placement'], reason: 'requested' }
  }
  if (requested !== 'auto') reject('unsupported', ['mode'])
  const { pool, profile, deployment } = options
  if (!pool) return { ...fixed, sourcePath: ['pool'], reason: 'no-pool' }
  if (profile === undefined) return { ...fixed, sourcePath: ['profile'], reason: 'unmeasured' }
  checkTree(profile)
  // Deployment evidence is separate from caller data. Only a single verified full-width
  // placement can match, and even a valid report cannot change a resumed owner.
  if (
    !profile ||
    !installed ||
    installed.platform !== 'chrome' ||
    plan.resume ||
    pool.size !== 4 ||
    plan.ids.size !== 4 ||
    profile.kind !== 'sessions' ||
    profile.version !== 1 ||
    !profile.reportId ||
    profile.workers !== 4 ||
    profile.build !== installed.build ||
    profile.environment !== installed.environment ||
    profile.observation !== installed.observation ||
    deployment?.environment !== installed.environment ||
    deployment?.observation !== installed.observation ||
    !identical(profile.source, plan.source) ||
    !installed.approved.some((p) => identical(profile, p))
  )
    return { ...fixed, sourcePath: ['profile'], reason: 'profile-mismatch' }
  return {
    requested,
    selected: 'sessions',
    workers: 4,
    sourcePath: ['profile'],
    profileId: profile.reportId,
    reason: 'measured',
  }
}

async function open(
  find: ReturnType<typeof register>,
  source: ExecutionBatchSource,
  options: ExecutionBatchOptions,
  installed?: Deployment,
): Promise<Result<ExecutionBatch>> {
  const plan = batchPlan(find, source, options.resume)
  let selection = choose(plan, options, installed)
  const { selected, workers } = selection
  const indices = [...plan.ids.values()]
  const owners = openOwners(plan, indices, selected === 'prepare')
  const cursors: Cursor[] = indices.map((i) => ({
    seq: plan.resume?.sessions[i].lastSeq ?? 0,
    attempt: 1,
    next: owners.get(i)!.next(),
  }))
  let lease: CpuLease | undefined,
    remote: Remote | undefined,
    bytes = 0
  function dispose() {
    for (const owner of owners.values()) owner.dispose()
    owners.clear()
  }
  try {
    if (selected !== 'serial') {
      const pool = options.pool!
      const setup = encode(plan.source).size + (plan.resume ? encode(plan.resume).size : 0)
      const scratch = plan.budgets.reduce(
        (sum, { workBytes, replyBytes }) => sum + workBytes + replyBytes,
        0,
      )
      if (plan.budgets.some((b) => b.replyBytes > 8 * MiB)) reject('workerCapacity', ['sessions'])
      bytes = setup * (workers + 1) + scratch * (selected === 'prepare' ? workers : 1)
      lease = claimCpu(pool, workers, bytes)
      remote = await remoteBatch(plan, lease, selected)
      if (!lease.active) reject('closed')
      // Only the workers retain the sessions after preflight succeeds.
      if (selected === 'sessions') dispose()
    }
  } catch (error) {
    try {
      await lease?.release()
    } catch (cleanupError) {
      dispose()
      throw cleanupError
    }
    if (selection.requested !== 'auto') {
      dispose()
      throw error
    }
    // No work was sent and all failed installations are fully retired.
    const problem = asIssue(error)
    const busy = problem.code === 'execution.workerBusy' || problem.code === 'execution.workerCapacity'
    selection = {
      ...selection,
      selected: 'serial',
      workers: 0,
      reason: busy ? 'busy' : 'incompatible',
      sourcePath: problem.path.length ? problem.path : ['pool'],
    }
    lease = undefined
    remote = undefined
    bytes = 0
  }

  let state: ExecutionBatchSelection['state'] = 'open'
  let active: AbortController | undefined
  let publication = 0,
    request = 0
  let retiring: Promise<void> | undefined
  let closing: Promise<void> | undefined
  let wake: (() => void) | undefined
  const remove = lease?.onClose(() => {
    void close().catch(() => {})
  })
  async function cleanup(graceful: boolean) {
    remove?.()
    dispose()
    try {
      if (graceful && lease?.active) await remote?.release()
    } finally {
      await lease?.release()
      bytes = 0
    }
  }
  // Fault handling awaits resource retirement. Closing also waits for the
  // outstanding caller to finish, without making that caller await itself.
  function close(): Promise<void> {
    if (closing) return closing
    state = 'closing'
    const drained =
      active &&
      new Promise<void>((resolve) => {
        wake = resolve
      })
    active?.abort()
    retiring ??= cleanup(!active)
    closing = Promise.all([drained, retiring]).then(() => {
      state = 'closed'
    })
    return closing
  }
  function finished() {
    active = undefined
    wake?.()
    wake = undefined
  }
  function failed(error: unknown, phase: string) {
    const problem = asIssue(error, 'runtime', 'execution.workerProtocol')
    return err(
      issue(problem.code, {
        ...problem,
        ...(problem.code === 'execution.cancelled' && { kind: 'cancelled' as const }),
        context: { ...problem.context, request, phase, lastPublished: publication, resumable: true },
      }),
    )
  }
  function available() {
    if (state === 'running') reject('busy')
    if (state !== 'open' || (lease && !lease.active)) reject('closed')
  }
  async function fault(error: unknown, phase: string) {
    const cancelled = active?.signal.aborted
    if (!retiring) {
      state = 'faulted'
      retiring = cleanup(false)
    }
    try {
      await retiring
    } catch (cleanupError) {
      return failed(cleanupError, 'release')
    }
    if (cancelled)
      return err(
        issue('execution.cancelled', {
          kind: 'cancelled',
          context: { request, phase, lastPublished: publication, resumable: true },
        }),
      )
    return failed(error, phase)
  }
  const batch: ExecutionBatch = {
    async advance(requests, control) {
      let items: ReturnType<typeof validateRequests>
      let signal: AbortSignal | undefined
      try {
        available()
        if (request === Number.MAX_SAFE_INTEGER) reject('workerCapacity')
        request++
        items = validateRequests(plan, cursors, requests)
        signal = control?.signal
        if (signal !== undefined && !(signal instanceof AbortSignal)) reject('request', ['signal'])
        if (signal?.aborted) reject('cancelled')
      } catch (error) {
        return failed(error, 'request')
      }
      state = 'running'
      const controller = (active = new AbortController())
      const cancel = () => controller.abort()
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        const next = publication + 1
        const results = !remote
          ? items.map(({ index, request }) => {
              if (controller.signal.aborted) reject('cancelled')
              return owners.get(index)!.run(request)
            })
          : selected === 'prepare'
            ? [await remote.prepare(owners.get(0)!, items[0].request, next, controller.signal)]
            : await remote.advance(items, next, controller.signal)
        const updated = items.map(({ index, request }, i) => {
          try {
            return nextCursor(plan, cursors[index], request, results[i])
          } catch {
            reject('workerProtocol', ['requests', i], { scope: request.scope.id, seq: request.seq })
          }
        })
        const rows = freeze(results.map((r) => r.row))
        if (controller.signal.aborted || (lease && !lease.active)) reject('cancelled')
        items.forEach(({ index }, i) => {
          cursors[index] = updated[i]
        })
        publication = next
        state = 'open'
        return ok(Object.freeze({ publication, rows }))
      } catch (error) {
        return await fault(error, 'advance')
      } finally {
        signal?.removeEventListener('abort', cancel)
        finished()
      }
    },
    async checkpoint() {
      try {
        available()
        if (cursors.some((c) => c.retry || (c.next === null && c.attempt > 1))) reject('pending')
      } catch (error) {
        return failed(error, 'checkpoint')
      }
      state = 'running'
      const controller = (active = new AbortController())
      try {
        const sessions =
          selection.selected === 'sessions'
            ? await remote!.checkpoint(cursors, controller.signal)
            : [...owners.values()].map((o) => o.save())
        if (controller.signal.aborted || (lease && !lease.active)) reject('cancelled')
        state = 'open'
        return ok(freeze({ version: 1 as const, adapter: plan.source.adapter, sessions }))
      } catch (error) {
        return await fault(error, 'checkpoint')
      } finally {
        finished()
      }
    },
    execution: () =>
      freeze({ ...selection, state, bytes, pending: active ? 1 : 0, lastPublished: publication }),
    close,
  }
  return ok(Object.freeze(batch))
}

/** Register pure CPU adapters for closed, single-clock graphs. Opening a batch is asynchronous even when serial. */
export function createExecutionHost(adapters: readonly ExecutionAdapter[]): Result<ExecutionHost> {
  return executionHostForDeployment(adapters)
}

// Private injection point for deployment builds and acceptance tests. No approved
// report ships in this release and callers cannot opt in by supplying its ID.
export function executionHostForDeployment(
  adapters: readonly ExecutionAdapter[],
  deployment?: Deployment,
): Result<ExecutionHost> {
  return attempt(
    () => {
      const find = register(adapters)
      const installed = deployment && detach(deployment)
      const host: ExecutionHost = {
        async openExecutionBatch(source, options = {}) {
          try {
            return await open(find, source, options, installed)
          } catch (error) {
            return err(asIssue(error, 'runtime', 'execution.adapter'))
          }
        },
      }
      return Object.freeze(host)
    },
    'compile',
    'execution.adapter',
  )
}
