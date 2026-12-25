import { array, fail, finite, freeze, integer, keys, record, type Handle } from './contracts.js'
import type { AttributeSnapshot } from './attributes.js'
import type { Operation } from './definitions.js'
import { tag } from './tags.js'
export interface ResourceContribution {
  readonly effect: Handle<'Effect'>
  readonly contribution: Handle<'Contribution'>
  readonly modifierIndex: number
  readonly attribute: string
  readonly operation: Operation
  readonly original: number
  readonly remaining: number
  readonly active: boolean
}
export interface ContributionDebit {
  readonly contribution: Handle<'Contribution'>
  readonly modifierIndex: number
  readonly amount: number
}
export interface ResourceView {
  readonly attributes: AttributeSnapshot
  readonly contributions: readonly ResourceContribution[]
}
/** Positive debits only. The engine verifies ownership and availability before applying them. */
export interface ResourcePlan {
  readonly kind: 'ResourcePlan'
  readonly base: Readonly<Record<string, number>>
  readonly contributions: readonly ContributionDebit[]
  readonly expectedCurrent?: Readonly<Record<string, number>>
}
export interface ResourceReceipt {
  readonly base: Readonly<Record<string, number>>
  readonly contributions: readonly ContributionDebit[]
  readonly changes: Readonly<Record<string, { readonly before: number; readonly after: number }>>
}
export function debitKey(value: Pick<ContributionDebit, 'contribution' | 'modifierIndex'>) {
  return `${value.contribution.id}:${value.modifierIndex}`
}
export function resourcePlan(input: unknown): ResourcePlan {
  const data = record(input)
  if (data.kind !== 'ResourcePlan')
    return freeze({
      kind: 'ResourcePlan',
      base: amounts(data),
      contributions: [],
    })
  keys(data, ['kind', 'base', 'contributions', 'expectedCurrent'])
  const contributions = array(data.contributions ?? []).map((value) => {
    const d = record(value)
    keys(d, ['contribution', 'modifierIndex', 'amount'])
    if (!d.contribution || typeof d.contribution !== 'object') fail('InvalidContribution')
    const amount = finite(d.amount)
    if (amount < 0) fail('NegativeCost')
    return {
      contribution: d.contribution as Handle<'Contribution'>,
      modifierIndex: integer(d.modifierIndex),
      amount,
    }
  })
  const expected =
    data.expectedCurrent === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(record(data.expectedCurrent)).map(([id, n]) => [tag(id), finite(n)]),
        )
  return freeze({
    kind: 'ResourcePlan',
    base: amounts(record(data.base ?? {})),
    contributions,
    expectedCurrent: expected,
  })
}
function amounts(data: Record<string, unknown>): Readonly<Record<string, number>> {
  return Object.fromEntries(
    Object.entries(data).map(([id, value]) => {
      const n = finite(value)
      if (n < 0) fail('NegativeCost')
      return [tag(id), n]
    }),
  )
}
