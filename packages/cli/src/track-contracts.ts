import { z } from 'zod'
import { quantitySchema, rangeSchema } from './core.js'
import {
  clipSchema,
  trackSchema,
  type TrackPreview,
  type inspectTrack,
  type inspectClip,
  type Pose,
} from './core-animation.js'

export const trackSummary = z.strictObject({
  unit: trackSchema.shape.unit,
  mode: trackSchema.shape.mode,
  duration: trackSchema.shape.keys.element.shape.at,
  bounds: rangeSchema,
  keys: z.int().positive(),
}) satisfies z.ZodType<ReturnType<typeof inspectTrack>>

const id = clipSchema.shape.channels.element.shape.id
export const clipSummary = z.strictObject({
  duration: trackSummary.shape.duration,
  channels: z.array(trackSummary.omit({ unit: true }).extend({ id })).nonempty(),
}) satisfies z.ZodType<ReturnType<typeof inspectClip>>

export const pose = z.record(id, quantitySchema) satisfies z.ZodType<Pose>

export const trackPreview = z.strictObject({
  position: z.number().nonnegative(),
  value: z.number(),
  ticks: z.array(z.int().nonnegative()),
  values: z.array(z.number()),
  easing: z.array(z.int().nonnegative()),
}) satisfies z.ZodType<TrackPreview>
