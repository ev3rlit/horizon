import type { Ref } from 'everlight-engine/composition'
import type { WorldHandle, WorldRuntime } from 'everlight-engine/worlds'
import { compileExecution, type Ticket } from 'everlight-engine/execution'
import { EngineFault, ok, type Result } from 'everlight-engine/result'
import type { Observation, Policy, Memory, Provider, PolicyKernels } from './index.js'

export type PolicyClock = {
  /** Monotonic milliseconds in the same domain as Policy.deadline. */
  now(): number
  /** Register a deadline and return its cancellation function. */
  schedule(milliseconds: number, expire: () => void): () => void
}
export type AsyncProvider = (
  x: readonly number[],
  h: readonly number[],
  context: Readonly<{ signal: AbortSignal; observation: Observation; ticket: Ticket }>,
) => ReturnType<Provider> | PromiseLike<ReturnType<Provider>>
export type PolicyInstall = Readonly<{
  spec: Policy
  provider: AsyncProvider
  fallback?: { revision: string; controls: readonly number[] }
}>
export type PolicyBinding = Readonly<{
  entity: string
  inputs: readonly Ref[]
  event: string
  fields?: readonly string[]
  clock: PolicyClock
}>
export type PolicyDecision = Readonly<{
  kind: 'policy' | 'rule'
  revision: string
  observation: Observation
  controls: readonly number[]
  loss: readonly number[]
  elapsed: number
  ticket: Ticket
  next?: Memory
  reason?: string
}>
type Host = Pick<WorldRuntime, 'inspect' | 'read' | 'entity' | 'post'>
function must<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function fail(code: string): never {
  throw RangeError('policy.' + code)
}
/** Connect validated numeric kernels to the engine's pending-ticket and commit protocol. */
export function worldAdapter(kernels: PolicyKernels) {
  return function connect(
    runtime: Host,
    world: WorldHandle,
    binding: PolicyBinding,
    initial: PolicyInstall,
  ) {
    const { event, entity, clock } = binding
    const inputs = structuredClone(binding.inputs),
      fields = binding.fields && [...binding.fields]
    if (
      !event ||
      !entity ||
      !inputs.length ||
      (fields && (!fields.length || fields.some((k) => !k) || new Set(fields).size !== fields.length))
    )
      fail('binding')
    const owner = runtime.entity(world, entity)
    function install(candidate: PolicyInstall) {
      const spec = kernels.define(candidate.spec)
      if (
        spec.inputs !== inputs.length ||
        spec.limits.length !== (fields?.length ?? 1) ||
        typeof candidate.provider !== 'function'
      )
        fail('binding')
      const fallback = structuredClone(candidate.fallback)
      if (fallback) {
        if (!fallback.revision) fail('fallback')
        kernels.project(fallback.controls, spec.limits)
      }
      return { spec, provider: candidate.provider, fallback }
    }
    let active = install(initial)
    const plan = must(
      compileExecution(
        {
          version: 1,
          maps: {},
          sources: {},
          root: {
            kind: 'group',
            id: 'control',
            pause: 'inherit',
            inputs: {},
            outputs: {},
            children: [
              {
                kind: 'unit',
                id: 'infer',
                work: 'predict',
                clock: 'sim',
                when: { kind: 'request', channel: 'control' },
                reads: {},
              },
            ],
          },
        },
        {
          contracts: {},
          work: {
            predict: {
              executor: 'provider',
              inputs: {},
              outputs: {},
              writes: ['hidden'],
              effects: ['input'],
            },
          },
        },
      ),
    )
    let memory: Memory | undefined,
      lastTick = -1,
      cancelPending: (() => void) | undefined,
      closed = false
    function inspect() {
      if (closed) fail('closed')
      const state = runtime.inspect(world)
      if (
        (state.status !== 'running' && state.status !== 'paused') ||
        runtime.entity(world, entity).generation !== owner.generation
      )
        fail('stale')
      return state
    }
    /** Request one action for the current committed world step. Cancelled and stale jobs never enqueue an input. */
    async function request(): Promise<PolicyDecision> {
      if (cancelPending) fail('pending')
      const stamp = inspect(),
        tick = stamp.steps
      if (tick <= lastTick) fail('stale')
      const observation: Observation = {
        world: world.id,
        generation: world.generation,
        entity,
        tick,
        values: inputs.map((r) => {
          const value = runtime.read(world, r)
          return typeof value === 'number' && Number.isFinite(value) ? value : fail('observation')
        }),
      }
      const current = active,
        { spec, provider, fallback } = current
      const { x, h } = kernels.prepare(spec, observation, memory)
      const controller = new AbortController()
      const started = clock.now()
      if (!Number.isFinite(started)) fail('clock')
      let decision: PolicyDecision | undefined
      const session = must(
        plan.open({
          scope: world,
          sources: {},
          initial: {},
          authorize: () => ok({ hidden: entity }),
          prepare: () => ({ status: 'pending' }),
          discard() {
            controller.abort()
          },
          commit() {
            if (!decision || active !== current || inspect().steps !== tick) fail('stale')
            const value = fields
              ? Object.fromEntries(fields.map((k, i) => [k, decision!.controls[i]]))
              : decision.controls[0]
            runtime.post(world, event, value, owner)
            memory = decision.next ?? memory
            lastTick = tick
            return { status: 'committed', warnings: [] }
          },
        }),
      )
      let cancelTimer = () => {}
      let cancelled = false
      let cancelJob!: () => void
      const abort = new Promise<never>((_, reject) => {
        cancelJob = () => {
          cancelled = true
          reject(RangeError('policy.cancelled'))
          session.dispose()
          controller.abort()
        }
      })
      cancelPending = cancelJob
      try {
        const [ticket] = must(
          session.advance({
            clock: 'sim',
            scope: world,
            seq: 1,
            through: stamp.elapsed - stamp.lag,
            channel: 'control',
            inputs: [],
            cuts: {},
          }),
        ).pending
        if (!ticket) fail('ticket')
        const timeout = new Promise<never>((_, reject) => {
          cancelTimer = clock.schedule(spec.deadline, () => {
            reject(RangeError('policy.deadline'))
            controller.abort()
          })
        })
        let reason = 'policy.failed'
        try {
          const response = await Promise.race([
            abort,
            timeout,
            Promise.resolve().then(() => {
              if (controller.signal.aborted) fail('cancelled')
              return provider(x, h, {
                observation: structuredClone(observation),
                ticket,
                signal: controller.signal,
              })
            }),
          ])
          const elapsed = clock.now() - started
          if (!Number.isFinite(elapsed) || elapsed < 0) fail('clock')
          if (elapsed > spec.deadline) fail('deadline')
          const prepared = kernels.infer(spec, () => response, observation, memory)
          const result = kernels.accept(spec, observation, prepared, elapsed)
          decision = { kind: 'policy', revision: spec.revision, observation, ticket, elapsed, ...result }
        } catch (e) {
          if (cancelled) fail('cancelled')
          if (!fallback) throw e
          if (e instanceof RangeError && e.message.startsWith('policy.')) reason = e.message
          const elapsed = clock.now() - started
          if (!Number.isFinite(elapsed) || elapsed < 0) fail('clock')
          decision = {
            kind: 'rule',
            revision: fallback.revision,
            observation,
            ticket,
            elapsed,
            reason,
            ...kernels.project(fallback.controls, spec.limits),
          }
        }
        if (cancelled) fail('cancelled')
        if (inspect().steps !== tick || active !== current) fail('stale')
        const report = must(session.complete({ ticket, result: { status: 'ready', outputs: [] } }))
        const receipt = report.notices[0]?.receipt
        if (!receipt) fail('commit')
        if (receipt.status !== 'committed') throw new EngineFault(receipt.error)
        return structuredClone(decision)
      } finally {
        if (cancelPending === cancelJob) cancelPending = undefined
        session.dispose()
        cancelTimer()
      }
    }
    function cancel() {
      const fn = cancelPending
      cancelPending = undefined
      fn?.()
    }
    return Object.freeze({
      request,
      /** Abort the outstanding provider and discard its native execution ticket. */
      cancel,
      /** Replace a controller at an input boundary. Hidden state always starts fresh on a new revision. */
      replace(next: PolicyInstall) {
        inspect()
        const installed = install(next)
        if (installed.spec.revision === active.spec.revision) fail('revision')
        active = installed
        memory = undefined
        cancel()
      },
      /** Return a detached recurrent state without exposing pending output. */
      read() {
        return structuredClone({
          revision: active.spec.revision,
          memory,
          lastTick,
          pending: !!cancelPending,
        })
      },
      /** Stop accepting work and release an outstanding provider even if it ignores cancellation. */
      dispose() {
        closed = true
        cancel()
      },
    })
  }
}
