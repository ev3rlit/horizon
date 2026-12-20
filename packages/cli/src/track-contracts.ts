import { z } from 'zod'
import { rangeSchema } from './core.js'
import { trackSchema, type TrackPreview, type inspectTrack } from './core-animation.js'

export const trackSummary = z.strictObject({
  unit: trackSchema.shape.unit,
  mode: trackSchema.shape.mode,
  duration: trackSchema.shape.keys.element.shape.at,
  bounds: rangeSchema,
  keys: z.int().positive(),
}) satisfies z.ZodType<ReturnType<typeof inspectTrack>>

export const trackPreview = z.strictObject({
  position: z.number().nonnegative(),
  value: z.number(),
  ticks: z.array(z.int().nonnegative()),
  values: z.array(z.number()),
  easing: z.array(z.int().nonnegative()),
}) satisfies z.ZodType<TrackPreview>
