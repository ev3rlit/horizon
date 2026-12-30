import { z } from 'zod'
import { normalizePolicy, rejectPolicy, type Policy } from '../cpu/policy.js'
import type { Plan } from '../declaration/compiler.js'
import { checkTree, freeze } from '../declarations.js'
import type { EngineIssue, Result, SourcePath } from '../result.js'
import type { AsyncWorldSession, WorldSessionOptions } from '../worlds/resident.js'
import type { CpuUsage } from '../cpu/index.js'
import type { ExecutionBatch, ExecutionBatchSnapshot } from './batch-types.js'
import { describeTarget, type Job } from './policy-plan.js'

type Target = Plan | Job
const workloadSchema = z.strictObject({
  key: z.string().min(1),
  units: z.int().nonnegative().optional(),
  expectedRounds: z.int().positive().optional(),
  weights: z
    .array(
      z
        .int()
        .min(1)
        .max(2 ** 32),
    )
    .optional(),
})
/** Optional pre-execution estimates. Weights follow independent group order. */
export type Workload = Readonly<
  Omit<z.output<typeof workloadSchema>, 'weights'> & { weights?: readonly number[] }
>
type WorldOptions = Pick<
  WorldSessionOptions,
  'driver' | 'coLocate' | 'onPublished' | 'limits' | 'resume'
>
export type RequestOptions<T extends Target> = Readonly<
  {
    policy?: Policy
    workload?: Workload
  } & (T extends Job
    ? { resume?: ExecutionBatchSnapshot }
    : { world?: WorldOptions; nextIds?: readonly string[] })
>
export type Requested<T extends Target = Target> = Readonly<{ target: T; options: RequestOptions<T> }>
/** Snapshot of resource selection and observed physical placement. */
export type Decision = Readonly<{
  logical: number
  groups: number
  maximum: number
  available: number
  width: number
  actual: number
  slots: readonly number[]
  placement: readonly number[]
  origin: Readonly<Record<'width' | 'placement' | 'goal', SourcePath>>
  constraints: readonly Readonly<{ path: SourcePath; limit: number }>[]
  goal: 'throughput' | 'lowLatency'
  reason: string
  fallback?: string
  cause?: EngineIssue
  scores: Readonly<Record<number, number>>
  winner?: number
  learning: string
  activeSlots: number
  reused: number
  launched: number
}>
export type Opened<T extends Target> = (T extends Job ? ExecutionBatch : AsyncWorldSession) & {
  decision(): Decision
}
export type OpenGroup<T extends readonly Requested[]> = {
  readonly [K in keyof T]: Opened<T[K]['target']>
}
/** A single project budget. Sessions returned from a group have independent lifetimes. */
export type PolicyHost = Readonly<{
  open<T extends Target>(target: T, policy?: Policy): Promise<Result<Opened<T>>>
  open<T extends Target>(request: Requested<T>): Promise<Result<Opened<T>>>
  openTogether<const T extends readonly [Requested, ...Requested[]]>(
    requests: T,
  ): Promise<Result<OpenGroup<T>>>
  inspect(): CpuUsage & { readonly idle: number; readonly limit: number }
  close(): Promise<void>
}>

const built = new WeakSet<object>()
export const isRequest = (item: unknown): item is Requested =>
  !!item && typeof item === 'object' && built.has(item)
function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
    rejectPolicy('invalid', ['options'])
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== 'string' || !keys.includes(key) || !d.enumerable || !('value' in d))
      rejectPolicy('invalid', ['options', String(key)])
  }
}
/** Pin the input data for one open. No policy function runs and no worker starts here. */
export function request<T extends Target>(
  target: T,
  options: RequestOptions<NoInfer<T>> = {} as RequestOptions<T>,
): Requested<T> {
  const job = !!describeTarget(target).source
  fields(options, ['policy', 'workload', ...(job ? ['resume'] : ['world', 'nextIds'])])
  const world = (options as RequestOptions<Plan>).world
  if (world !== undefined) fields(world, ['driver', 'coLocate', 'onPublished', 'limits', 'resume'])
  const callback = world?.onPublished
  if (callback !== undefined && typeof callback !== 'function')
    rejectPolicy('invalid', ['world', 'onPublished'])
  const data = { ...options, ...(world && { world: { ...world } }) }
  if (data.world) delete (data.world as { onPublished?: unknown }).onPublished
  const saved = world?.resume
  if (saved !== undefined) {
    fields(saved, ['version', 'data'])
    if (saved.version !== 1 || !(saved.data instanceof Uint8Array))
      rejectPolicy('invalid', ['world', 'resume'])
    delete (data.world as { resume?: unknown }).resume
  }
  if (options.policy !== undefined) Object.assign(data, { policy: normalizePolicy(options.policy) })
  checkTree(data)
  const copy = structuredClone(data)
  if (copy.workload !== undefined && !workloadSchema.safeParse(copy.workload).success)
    rejectPolicy('invalid', ['workload'])
  if (copy.world && callback) Object.assign(copy.world, { onPublished: callback })
  if (copy.world && saved) {
    const bytes = new Uint8Array(saved.data)
    Object.assign(copy.world, {
      resume: Object.freeze({
        version: 1,
        get data() {
          return bytes.slice()
        },
      }),
    })
  }
  const value = Object.freeze({ target, options: freeze(copy) as RequestOptions<T> })
  built.add(value)
  return value
}
