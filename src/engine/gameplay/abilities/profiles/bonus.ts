import { boundary, fail, finite, freeze, reject, type Result } from '../contracts.js'
import { clamp } from '../attributes.js'
import { tag } from '../tags.js'
import type { ResourceView, ResourcePlan, ResourceReceipt, ContributionDebit } from '../resources.js'
import type { AbilitySystem } from '../runtime.js'
/** X-RESOURCE-01: capped, additive-only Current consumption, preserving individual owners. */
export function planBonusThenBase(
  view: ResourceView,
  requests: Readonly<Record<string, number>>,
  partial = false,
): ResourcePlan {
  const base: Record<string, number> = Object.create(null),
    contributions: ContributionDebit[] = [],
    expectedCurrent: Record<string, number> = Object.create(null)
  for (const [attribute, request] of Object.entries(requests)) {
    tag(attribute)
    const amount = finite(request)
    if (amount < 0) fail('NegativeCost')
    const value = view.attributes[attribute]
    if (!value) reject('MissingAttribute', attribute)
    const entries = view.contributions.filter((c) => c.attribute === attribute && c.active)
    if (entries.some((c) => c.operation !== 'Add')) reject('UnsupportedSpend', attribute)
    const floor = Math.max(0, value.min ?? 0),
      available = Math.max(0, finite(value.current - floor))
    if (!partial && amount > available) reject('InsufficientResource', attribute)
    const wanted = Math.min(amount, available),
      target = finite(value.current - wanted)
    if (wanted > 0 && target === value.current) {
      if (!partial) fail('ResourceResolutionExceeded', attribute)
      continue
    }
    const remaining = entries.map((c) => c.remaining)
    const raw = (b: number) => finite(b + remaining.reduce((sum, n) => finite(sum + n), 0))
    if (wanted > 0) {
      for (const [index, entry] of entries.entries()) {
        if (entry.original <= 0 || remaining[index]! <= 0) continue
        const currentRaw = raw(value.base)
        if (currentRaw <= target) break
        const debit = Math.min(remaining[index]!, finite(currentRaw - target))
        if (debit > 0) {
          remaining[index] = finite(remaining[index]! - debit)
          contributions.push({
            contribution: entry.contribution,
            modifierIndex: entry.modifierIndex,
            amount: debit,
          })
        }
      }
      const deficit = Math.max(0, finite(raw(value.base) - target)),
        debit = Math.min(Math.max(0, value.base - Math.max(0, value.min ?? 0)), deficit)
      if (debit > 0) base[attribute] = debit
    }
    const actual = clamp(raw(finite(value.base - (base[attribute] ?? 0))), value.min, value.max),
      decreased = finite(value.current - actual)
    const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(value.current), Math.abs(target))
    if (!partial && ((decreased <= 0 && wanted > 0) || Math.abs(actual - target) > tolerance))
      reject('InsufficientResource', attribute)
    expectedCurrent[attribute] = partial ? actual : target
  }
  return freeze({ kind: 'ResourcePlan', base, contributions, expectedCurrent })
}
export interface Consumption {
  readonly requested: number
  readonly consumed: number
  readonly receipt: ResourceReceipt
}
function consumeWithMode(
  actor: AbilitySystem,
  attribute: string,
  amount: number,
  partial: boolean,
): Result<Consumption> {
  const snapshot = actor.resources()
  if (snapshot.status !== 'Succeeded') return snapshot
  const plan = boundary(() =>
    planBonusThenBase(snapshot.value, { [tag(attribute)]: finite(amount) }, partial),
  )
  if (plan.status !== 'Succeeded') return plan
  const result = actor.spendResources(plan.value)
  if (result.status !== 'Succeeded') return result
  const change = result.value.changes[attribute]
  return freeze({
    ...result,
    value: {
      requested: amount,
      consumed: change ? finite(change.before - change.after) : 0,
      receipt: result.value,
    },
  })
}
export const consume = (actor: AbilitySystem, attribute: string, amount: number) =>
  consumeWithMode(actor, attribute, amount, false)
export const consumeUpTo = (actor: AbilitySystem, attribute: string, amount: number) =>
  consumeWithMode(actor, attribute, amount, true)
