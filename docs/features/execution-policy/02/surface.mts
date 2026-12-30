// 02 design consumer only. Declarations below are targets, not public implementations.
// Use today's engine types at every boundary that is already public.
import { z } from 'zod'
import type * as current from '../../../../packages/engine/src/declaration/index.js'
import type * as work from '../../../../packages/engine/src/execution/index.js'
import type { CompileOptions } from '../../../../packages/engine/src/composition/algebra.js'
import type { CpuPool, CpuUsage } from '../../../../packages/engine/src/cpu/index.js'
import type { CpuHandlers } from '../../../../packages/engine/src/cpu/worker.js'
import type { Result, SourcePath, EngineIssue } from '../../../../packages/engine/src/result.js'

type Json = work.ExecutionData
type Rule = Readonly<
  | {
      op:
        | 'serial'
        | 'parallel'
        | 'available'
        | 'adaptive'
        | 'roundRobin'
        | 'balance'
        | 'throughput'
        | 'lowLatency'
    }
  | { op: 'fixed' | 'reserve' | 'limit'; count: number }
  | { op: 'scale'; factor: number }
  | { op: 'algorithm'; id: string; version: number; params: Readonly<Record<string, Json>> }
>
type Part = Rule | readonly Rule[]
type Policy = Readonly<{ kind: 'execution.policy'; version: 1; rules: readonly Rule[] }>
type Project = current.Project & { readonly executionPolicy?: Policy }
type Facts = Readonly<{ available: number; groups: number; units: number }>
type Binding = { readonly [binding]: 'algorithm' | 'adapters' | 'platform' }
type Lifetime = { readonly [binding]: 'fresh' | 'reuse' }
declare const binding: unique symbol

declare namespace cpu {
  function compose(...pieces: Part[]): readonly Rule[]
  function serial(): Rule
  function parallel(): Rule
  function fixed(count: number): Rule
  function available(): Rule
  function adaptive(): Rule
  function balance(): Rule
  function roundRobin(): Rule
  function reserve(count: number): Rule
  function limit(count: number): Rule
  function scale(factor: number): Rule
  function throughput(): Rule
  function lowLatency(): Rule
  function register<P extends Record<string, Json>>(
    id: string,
    version: number,
    parameters: z.ZodType<P>,
    choose: (facts: Facts, params: Readonly<P>) => number,
  ): Binding
  function algorithm(id: string, version: number, params: Readonly<Record<string, Json>>): Rule
  function fresh(): Lifetime
  function reuse(): Lifetime
}
type Platform = {
  workers(entry: URL, lifetime?: Lifetime): Binding
  borrow(root: CpuPool): Binding
}
declare const node: Platform & { serveNodeCpuWorker(handlers: CpuHandlers, lifetime?: Lifetime): void }
declare const web: Platform & { serveWebCpuWorker(handlers: CpuHandlers, lifetime?: Lifetime): void }

declare namespace runtime {
  function define(...parts: (current.RuntimePart | readonly current.RuntimePart[] | Policy)[]): Project
  function compile(source: current.Declaration, policy?: Policy): current.Plan
  function compile(source: current.Declaration, options: CompileOptions, policy?: Policy): current.Plan
}

declare const job: unique symbol
type Job = { readonly [job]: 'cpu.batch' }
type Target = current.Plan | Job
type Workload = Readonly<{
  key: string
  units?: number
  expectedRounds?: number
  weights?: readonly number[]
}>
type Options<T extends Target> = {
  policy?: Policy
  workload?: Workload
} & (T extends Job
  ? { resume?: work.ExecutionBatchSnapshot }
  : {
      world?: Omit<current.WorldSessionOptions, 'pool' | 'mode' | 'deployment' | 'profile'>
      nextIds?: readonly string[]
    })
type Requested<T extends Target> = Readonly<{ target: T; options: Options<T> }>
type Decision = Readonly<{
  logical: number
  groups: number
  maximum: number
  available: number
  width: number
  actual: number
  slots: readonly number[]
  placement: readonly number[]
  origin: Readonly<Record<'width' | 'placement' | 'goal', SourcePath>>
  reason: string
  constraints: readonly Readonly<{ path: SourcePath; limit: number }>[]
  goal: 'throughput' | 'lowLatency'
  fallback?: string
  cause?: EngineIssue
  scores: Readonly<Record<string, number>>
  winner?: number
  learning: string
  activeSlots: number
  reused: number
  launched: number
}>
type Opened<T extends Target> = (T extends Job ? work.ExecutionBatch : current.AsyncWorldSession) & {
  decision(): Decision
}
type OpenGroup<T extends readonly Requested<Target>[]> = {
  readonly [K in keyof T]: Opened<T[K]['target']>
}
type PolicyHost = Readonly<{
  open<T extends Target>(target: T, policy?: Policy): Promise<Result<Opened<T>>>
  open<T extends Target>(request: Requested<T>): Promise<Result<Opened<T>>>
  openTogether<const T extends readonly [Requested<Target>, ...Requested<Target>[]]>(
    requests: T,
  ): Promise<Result<OpenGroup<T>>>
  inspect(): CpuUsage & { readonly idle: number; readonly limit: number }
  close(): Promise<void>
}>
declare namespace execution {
  function policy(...parts: Part[]): Policy
  function withPolicy<T extends current.Plan | work.ExecutionPlan>(plan: T, policy: Policy): T
  function compileExecution(
    doc: work.ExecutionDocument,
    registry: work.Registry,
    policy?: Policy,
  ): Result<work.ExecutionPlan>
  function adapters(...adapters: work.ExecutionAdapter[]): Binding
  function batch(
    plan: work.ExecutionPlan,
    registration: work.ExecutionRegistration,
    owners: readonly work.ExecutionOwner[],
  ): Job
  function request<T extends Target>(target: T, options?: Options<NoInfer<T>>): Requested<T>
  function host(project?: Project | Policy, ...bindings: Binding[]): PolicyHost
}

// These examples must become real, public-import consumers during P4.
export async function consumer(
  towns: current.RuntimePart[],
  doc: work.ExecutionDocument,
  registry: work.Registry,
  owners: work.ExecutionOwner[],
  adapter: work.ExecutionAdapter,
  entry: URL,
) {
  const base = cpu.compose(cpu.reserve(1), cpu.adaptive(), cpu.throughput())
  const project = runtime.define(towns, execution.policy(cpu.compose(base, cpu.balance())))
  const plan = runtime.compile(project, execution.policy(cpu.scale(0.75)))
  const local = execution.withPolicy(plan, execution.policy(cpu.serial()))
  const compiled = execution.compileExecution(doc, registry, execution.policy(cpu.available()))
  if (!compiled.ok) return compiled.error
  const clockPlan = execution.withPolicy(compiled.value, execution.policy(cpu.adaptive()))
  const batch = execution.batch(clockPlan, adapter.registration, owners)
  const params = z.strictObject({ grain: z.int().positive() })
  const byWork = cpu.register('studio.workload', 1, params, ({ available, units }, { grain }) =>
    Math.min(available, Math.ceil(units / grain)),
  )
  const distribute = cpu.algorithm('studio.workload', 1, { grain: 1024 })
  const host = execution.host(
    project,
    node.workers(entry, cpu.reuse()),
    execution.adapters(adapter),
    byWork,
  )
  try {
    const together = await host.openTogether([
      execution.request(plan, { nextIds: ['Village1', 'Village2'] }),
      execution.request(batch, { workload: { key: 'terrain', units: 4096, expectedRounds: 16 } }),
    ])
    if (!together.ok) return together.error
    const [worlds, terrain] = together.value
    const worldSave: Awaited<ReturnType<current.AsyncWorldSession['checkpoint']>> =
      await worlds.checkpoint()
    const batchSave: Result<work.ExecutionBatchSnapshot> = await terrain.checkpoint()
    const liveWidths = [worlds.decision().actual, terrain.decision().actual]
    await Promise.all([worlds.close(), terrain.close()])
    const check = await host.open(local)
    if (check.ok) await check.value.close()
    const verify = await host.open(batch, execution.policy(cpu.serial()))
    if (verify.ok) await verify.value.close()
    const custom = await host.open(
      execution.request(batch, {
        policy: execution.policy(distribute),
        workload: { key: 'terrain', units: 2500 },
      }),
    )
    if (custom.ok) await custom.value.close()
    return { worldSave, batchSave, liveWidths, idle: host.inspect().idle }
  } finally {
    await host.close()
  }
}
export async function refused(
  project: Project,
  clockPlan: work.ExecutionPlan,
  plan: current.Plan,
  batch: Job,
  host: PolicyHost,
  byWork: Binding,
  sharedRoot: CpuPool,
) {
  const params = z.strictObject({ grain: z.int().positive() })
  // @ts-expect-error No worker count fields on compile options.
  runtime.compile(project, { maxWorkers: 4 })
  // @ts-expect-error A policy cannot contain an unregistered callback.
  execution.policy(() => 2)
  // @ts-expect-error A binding is a host capability, never policy data.
  execution.policy(byWork)
  // @ts-expect-error A raw clock plan has no execution adapter or owners.
  await host.open(clockPlan)
  // @ts-expect-error A world may not accept a batch snapshot.
  execution.request(plan, { resume: {} as work.ExecutionBatchSnapshot })
  // @ts-expect-error The new host cannot mix legacy dispatch options with policy declarations.
  execution.request(batch, { workers: 4, mode: 'parallel' })
  // @ts-expect-error Injected functions must be synchronous.
  cpu.register('wrong', 1, params, async () => 1)
  // @ts-expect-error The read-only facts do not expose a pool.
  cpu.register('wrong', 1, params, (facts) => facts.pool.size)
  // @ts-expect-error A borrowed root never accepts a reuse override.
  web.borrow(sharedRoot, cpu.reuse())
}
export function platforms(project: Project, entry: URL, root: CpuPool) {
  return [
    execution.host(project, web.workers(entry)),
    execution.host(project, node.borrow(root)),
    execution.host(execution.policy(cpu.serial())),
  ]
}

export function entry(handlers: CpuHandlers, platform: 'node' | 'web') {
  if (platform === 'node') node.serveNodeCpuWorker(handlers, cpu.reuse())
  else web.serveWebCpuWorker(handlers, cpu.reuse())
}
