import { z } from 'zod'
import { quantitySchema, rangeSchema } from './core.js'
import {
  clipSchema,
  blendTreeSchema,
  type inspectBlendTree,
  type BlendPreview,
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

export const blendSummary = z.strictObject({
  unit: blendTreeSchema.shape.unit,
  stops: z.array(z.number()).min(2),
  duration: trackSummary.shape.duration,
  bounds: z.record(id, rangeSchema),
}) satisfies z.ZodType<ReturnType<typeof inspectBlendTree>>

export const blendPreview = z.strictObject({
  unit: blendSummary.shape.unit,
  stops: blendSummary.shape.stops,
  channels: z
    .array(
      z.strictObject({
        id,
        unit: trackSummary.shape.unit,
        values: z.array(z.number()).min(2),
      }),
    )
    .nonempty(),
}) satisfies z.ZodType<BlendPreview>

export const pose = z.record(id, quantitySchema) satisfies z.ZodType<Pose>

export const trackPreview = z.strictObject({
  position: z.number().nonnegative(),
  value: z.number(),
  ticks: z.array(z.int().nonnegative()),
  values: z.array(z.number()),
  easing: z.array(z.int().nonnegative()),
}) satisfies z.ZodType<TrackPreview>
