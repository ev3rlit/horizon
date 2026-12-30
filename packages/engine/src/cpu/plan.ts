import { normalizePolicy, rejectPolicy, type PlanScope, type Policy } from './policy.js'

// Private capabilities keep the CPU module agnostic to each domain's link table.
// A cache fingerprint never confers access to an existing plan's budget.
type Link = Readonly<{
  project?: Policy
  plans: readonly PlanScope[]
  fork: () => object
}>
const links = new WeakMap<object, Link>()
export function policyLink(plan: object) {
  return links.get(plan) ?? rejectPolicy('unlinked', ['plan'])
}

export function linkPolicy<T extends object>(
  plan: T,
  fork: () => T,
  project?: Policy,
  policy?: Policy,
  parents: readonly PlanScope[] = [],
): T {
  const scope: PlanScope = Object.freeze({ key: plan, ...(policy && { policy }) })
  links.set(plan, Object.freeze({ project, plans: Object.freeze([...parents, scope]), fork }))
  return plan
}

export function derivePolicy<T extends object>(plan: T, policy: Policy): T {
  const link = policyLink(plan)
  const next = normalizePolicy(policy, ['plans', link.plans.length, 'policy'])
  return linkPolicy(link.fork(), link.fork, link.project, next, link.plans) as T
}
