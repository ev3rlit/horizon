import { z } from 'zod'

const key = z
  .string()
  .min(1)
  .max(128)
  .refine((k) => k.trim() === k && !['__proto__', 'constructor', 'prototype'].includes(k))
const names = z
  .array(key)
  .min(1)
  .refine((items) => new Set(items).size === items.length)
const constraints = z.record(key, key).readonly()
const metric = z.number().nonnegative()
/** A bound is meaningful only with its unit, reference and aggregation. */
export const requirementSchema = z.strictObject({
  requires: names.readonly(),
  conditions: constraints.optional(),
  max: z.record(key, metric).readonly().optional(),
  maxLagTicks: z.int().nonnegative().optional(),
  estimated: z.boolean().optional(),
})
export const supplySchema = z
  .strictObject({
    provides: names.readonly(),
    conditions: constraints.optional(),
    bounds: z
      .record(
        key,
        z
          .strictObject({
            value: metric,
            proof: z.enum(['bound', 'estimate']),
          })
          .readonly(),
      )
      .readonly()
      .optional(),
    lost: z.array(key).readonly().optional(),
  })
  .refine((v) => !v.lost?.some((k) => v.provides.includes(k)), 'A lost channel cannot be supplied')

export type Requirement = Readonly<z.output<typeof requirementSchema>>
export type Supply = Readonly<z.output<typeof supplySchema>>
export type Mismatch = Readonly<{
  kind: 'missing' | 'lost' | 'condition' | 'unknown' | 'estimate' | 'limit' | 'stale' | 'invalid'
  key: string
  actual?: string | number
  expected?: string | number
}>

/** Compare two public data contracts, independently of scheduling, access rights and residency.
 * Metric and condition keys are domain-qualified (including units); missing evidence never means zero.
 */
export function match(request: Requirement, offer: Supply, lagTicks = 0) {
  const reasons: Mismatch[] = []
  const demand = requirementSchema.safeParse(request),
    supply = supplySchema.safeParse(offer)
  if (!demand.success || !supply.success || !Number.isSafeInteger(lagTicks) || lagTicks < 0)
    return {
      ok: false,
      reasons: [
        { kind: 'invalid', key: !demand.success ? 'request' : !supply.success ? 'offer' : 'lagTicks' },
      ] as Mismatch[],
    }
  if (lagTicks > (request.maxLagTicks ?? 0))
    reasons.push({
      kind: 'stale',
      key: 'lagTicks',
      expected: request.maxLagTicks ?? 0,
      actual: lagTicks,
    })
  for (const key of [...request.requires].sort()) {
    if (!offer.provides.includes(key))
      reasons.push({ kind: offer.lost?.includes(key) ? 'lost' : 'missing', key })
  }
  for (const key of Object.keys(request.conditions ?? {}).sort()) {
    const supplied =
      offer.conditions && Object.hasOwn(offer.conditions, key) ? offer.conditions[key] : undefined
    const expected = request.conditions![key]
    if (supplied !== expected)
      reasons.push({
        kind: 'condition',
        key,
        expected,
        ...(supplied !== undefined && { actual: supplied }),
      })
  }
  for (const key of Object.keys(request.max ?? {}).sort()) {
    const bound = offer.bounds && Object.hasOwn(offer.bounds, key) ? offer.bounds[key] : undefined
    const expected = request.max![key]
    if (!bound) reasons.push({ kind: 'unknown', key, expected })
    else if (bound.proof === 'estimate' && !request.estimated)
      reasons.push({ kind: 'estimate', key, expected, actual: bound.value })
    else if (bound.value > expected) reasons.push({ kind: 'limit', key, expected, actual: bound.value })
  }
  return { ok: reasons.length === 0, reasons }
}

/** A threshold rule may skip an exact calculation only if the entire certified interval agrees. */
export function atLeast(interval: readonly [number, number], threshold: number): boolean | null {
  const [lo, hi] = interval
  if (![lo, hi, threshold].every(Number.isFinite) || lo > hi) throw new RangeError('Invalid interval')
  return lo >= threshold ? true : hi < threshold ? false : null
}
