import { derivePolicy, policyLink } from '../cpu/plan.js'
import { rejectPolicy, type PlanScope, type Policy } from '../cpu/policy.js'
import type { Plan } from '../declaration/compiler.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, schemaIssue, asIssue } from '../result.js'
import { executionBatchSchema } from './batch-schema.js'
import { register } from './batch-plan.js'
import { graphOf } from './plan.js'
import type { ExecutionPlan } from './types.js'
import type {
  ExecutionAdapter,
  ExecutionBatchSource,
  ExecutionOwner,
  ExecutionRegistration,
} from './batch-types.js'

export { policy } from '../cpu/policy.js'

const job = Symbol('CPU batch')
/** A compiled clock plan bound to portable owners and an adapter reference. */
export type Job = Readonly<{ [job]: 'cpu.batch' }>
const binding = Symbol('CPU adapters')
/** A host-local collection of installed CPU adapters. */
export type AdapterBinding = Readonly<{ [binding]: 'adapters' }>
type TargetInfo = Readonly<{
  project?: Policy
  plans: readonly PlanScope[]
  source?: ExecutionBatchSource
}>
const jobs = new WeakMap<Job, TargetInfo>()
const implementations = new WeakMap<AdapterBinding, readonly ExecutionAdapter[]>()

/** Derive a new plan sharing its parent's semantic link and inherited resource limits. */
export function withPolicy<T extends Plan | ExecutionPlan>(plan: T, policy: Policy): T {
  return derivePolicy(plan, policy)
}

/** Use the verified clock registry to create a reusable, detached batch request. */
export function batch(
  plan: ExecutionPlan,
  registration: ExecutionRegistration,
  owners: readonly ExecutionOwner[],
): Job {
  const graph = graphOf(plan)
  if (!graph) rejectPolicy('unlinked', ['plan'])
  const source = {
    document: graph.document,
    registry: graph.registry,
    adapter: registration,
    sessions: owners,
  }
  try {
    checkTree(source)
  } catch (error) {
    throw new EngineFault(asIssue(error, 'validation', 'policy.invalid'))
  }
  const parsed = executionBatchSchema.safeParse(source)
  if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error))
  const token: Job = Object.freeze({ [job]: 'cpu.batch' })
  jobs.set(token, Object.freeze({ plans: policyLink(plan).plans, source: freeze(parsed.data) }))
  return token
}

export function describeTarget(target: Plan | Job): TargetInfo {
  const info = jobs.get(target as Job)
  if (info) return info
  if (graphOf(target)) rejectPolicy('unlinked', ['plan'])
  const { project, plans } = policyLink(target)
  return { project, plans }
}

/** Capture adapter implementations for installation on one or more independent hosts. */
export function adapters(...items: ExecutionAdapter[]): AdapterBinding {
  const find = register(items)
  const token: AdapterBinding = Object.freeze({ [binding]: 'adapters' })
  implementations.set(token, Object.freeze(items.map((item) => find(item.registration))))
  return token
}
export function adapterList(binding: unknown) {
  return implementations.get(binding as AdapterBinding)
}
