import { z } from 'zod'
import {
  emissionSchema,
  maxParticles,
  paintSchema,
  vfxSchema,
  type VfxFrame,
  type LayerLayout,
  type VisibleLayer,
  type inspectVfx,
} from './core-vfx.js'
import { editSchemas, sourceSpan } from './declaration-edits.js'
import { locationSchema } from './locations.js'
import { trackSummary } from './track-contracts.js'

const { id } = vfxSchema.shape
const { steps, locatedSteps } = editSchemas(id)
const { shape, color } = paintSchema.shape
const { space, normal, position } = emissionSchema.shape
const capacity = z.int().nonnegative().max(maxParticles)
const size = z.number().nonnegative()
const layout = z.strictObject({
  id,
  shape,
  color,
  source: locationSchema.shape.source,
  count: z.int().positive().max(maxParticles),
  offset: capacity,
  after: z.array(id),
  start: trackSummary.shape.duration,
  end: trackSummary.shape.duration,
}) satisfies z.ZodType<LayerLayout>
export const effectSummary = z.strictObject({
  id,
  steps,
  layers: z.array(layout).max(maxParticles),
  order: z.array(id).max(maxParticles),
  duration: trackSummary.shape.duration,
  capacity,
}) satisfies z.ZodType<ReturnType<typeof inspectVfx>>

export const locatedEffect = effectSummary.extend({
  steps: locatedSteps,
  layers: z.array(layout.extend({ source: sourceSpan })).max(maxParticles),
})

const particle = z.strictObject({ position, velocity: position })
export const visibleLayer = z.strictObject({
  id,
  shape,
  color,
  age: size,
  radius: size,
  opacity: z.number().min(0).max(1),
  points: z.array(particle).min(1).max(maxParticles),
}) satisfies z.ZodType<VisibleLayer>
export const effectFrame = z.strictObject({
  space,
  normal,
  time: size,
  layers: z.array(visibleLayer).max(maxParticles),
}) satisfies z.ZodType<VfxFrame>
const triples = z.array(z.number()).max(3 * maxParticles)
export const effectColumns = z.strictObject({
  positions: triples,
  velocities: triples,
  ages: z.array(z.union([z.literal(-1), size])).max(maxParticles),
  radii: z.array(size).max(maxParticles),
  opacities: z.array(visibleLayer.shape.opacity).max(maxParticles),
})
