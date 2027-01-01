import { z } from 'zod'
import { digest, snapshot } from '../../cinematic/data.js'
import { EngineFault } from '../../result.js'
import { gradient } from '../math/neighborhood.js'
import { execute, type Descriptor, type Bindings } from './execute.js'
import type { Plan } from './profile.js'
import { grid, type Source, type Lease } from './source.js'

// Bounds are inclusive below and exclusive above. Ties stay in one population.
export const conditionSchema = z
  .strictObject({
    input: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_-]{0,95}$/)
      .refine((k) => !Object.hasOwn(Object.prototype, k)),
    field: z.enum(['value', 'gradient', 'laplacian']),
    unit: z.string().min(1),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .refine(
    (c) => (c.min !== undefined || c.max !== undefined) && (c.min ?? -Infinity) < (c.max ?? Infinity),
    'Expected a nonempty interval',
  )
export type Condition = z.infer<typeof conditionSchema>
type ConditionalResult =
  | { state: 'need'; reason: string }
  | { state: 'ok'; descriptor: Descriptor; selected: number; eligible: number }

function frame({ context, stamp: s }: Source) {
  return digest([
    context,
    s.owner,
    s.scope,
    s.generation,
    s.originRevision,
    s.clock,
    s.at,
    s.commit,
    s.commit === 'static' ? s.revision : null,
  ])
}

/** Apply a conjunction to aligned sample centers, then reuse a compiled spatial request.
 * Derivatives precede selection. The original input, including unselected neighbors, supplies the stencil.
 * Only complete, synchronous grids are supported. An invalid sample is never a negative observation. */
export async function conditionalDescriptor(
  plan: Plan,
  sources: Bindings,
  where: readonly Condition[],
): Promise<ConditionalResult> {
  const tests = z.array(conditionSchema).min(1).max(16).parse(snapshot(where))
  const need = (reason: string) => ({ state: 'need' as const, reason })
  const slots = [
    ...new Set([
      ...tests.map((t) => t.input),
      ...plan.required.filter((k) => !('dimensions' in plan.document.profile.inputs[k])),
    ]),
  ]
  const leases: Lease[] = []
  const first = sources[slots[0]]
  if (!first || !('pin' in first)) return need('missingSource')
  const key = frame(first)
  const { shape, step, axisUnit, boundary } = first.context
  const [width, height] = shape
  const blocks = new Map<string, ReturnType<Lease['read']>>()
  const context: Descriptor['context'] = Object.create(null)
  try {
    for (const slot of slots) {
      if (!Object.hasOwn(sources, slot)) return need('missingSource')
      const source = sources[slot]
      if (!source || !('pin' in source)) return need('missingSource')
      if (frame(source) !== key) return need('alignment')
      if (source.channel.evidence === 'estimated') return need('estimated')
      const lease = source.pin()
      leases.push(lease)
      const block = lease.read([[0, 0], shape])
      if (block.validity.some((v) => v !== 1)) return need('incompleteCoverage')
      const weights = blocks.get(slots[0])?.weights
      if (
        blocks.size &&
        (!!weights !== !!block.weights || weights?.some((w, i) => w !== block.weights![i]))
      )
        return need('weights')
      blocks.set(slot, block)
      context[slot] = { context: source.context, stamp: source.stamp, channel: source.channel }
    }
    // 0 = outside, 1 = selected, 2 = outside the derivative's valid stencil.
    const active = new Uint8Array(width * height).fill(1)
    let eligible = active.length
    const gradients = new Map<string, ReturnType<typeof gradient>>()
    for (const { input, field, unit, min, max } of tests) {
      const { values } = blocks.get(input)!
      const u = context[input].channel.unit
      const expected =
        field === 'value' ? u : field === 'gradient' ? u + '/' + axisUnit : u + '/' + axisUnit + '²'
      if (unit !== expected) return need('unit')
      if (field !== 'value' && !gradients.has(input))
        gradients.set(input, gradient({ width, height, spacing: step, values }, boundary))
      const g = gradients.get(input)
      const plane = field === 'value' ? undefined : field === 'gradient' ? g!.magnitude : g!.laplacian
      for (let i = 0; i < active.length; i++) {
        if (plane && !plane.mask[i]) {
          if (active[i] !== 2) eligible--
          active[i] = 2
          continue
        }
        const x = (plane?.values ?? values)[i]
        if (!Number.isFinite(x)) return need('nonfinite')
        if (active[i] === 1 && (x < (min ?? -Infinity) || x >= (max ?? Infinity))) active[i] = 0
      }
    }
    let selected = 0
    for (let i = 0; i < active.length; i++)
      if (active[i] === 1) selected++
      else active[i] = 0
    if (!selected) return need('empty')
    const lineage = digest(['condition@1', tests, context])
    const bindings: Record<string, Bindings[string]> = Object.create(null)
    for (const slot of plan.required) {
      if ('dimensions' in plan.document.profile.inputs[slot]) {
        if (!Object.hasOwn(sources, slot)) return need('missingRegion')
        bindings[slot] = sources[slot]
        continue
      }
      const { channel, context: c, stamp } = context[slot],
        { values, weights } = blocks.get(slot)!
      bindings[slot] = grid({
        ...c,
        ...channel,
        width,
        height,
        values,
        weights,
        validity: active,
        stamp: { ...stamp, lineage },
      })
    }
    const result = await execute(plan, bindings)
    for (const lease of leases) lease.check()
    if (!result.ok) throw new EngineFault(result.error)
    const descriptor = snapshot({
      ...result.value,
      context,
      input: digest([lineage, result.value.input]),
      profile: digest(['condition@1', tests, result.value.profile]),
    })
    return { state: 'ok', selected, eligible, descriptor }
  } finally {
    for (const lease of leases) lease.release()
  }
}
