import { z } from 'zod'
import { cadence, frequency } from './core.js'
import { cadenceSchema } from './core-signals.js'
import { passThrough } from './contracts.js'
import { elapsed } from './program.js'
import { parse, text } from './protocol.js'

export const timing = z.strictObject({
  cadence: cadenceSchema.shape.id.describe('Name of this sampling clock'),
  frequency: cadenceSchema.shape.trigger.shape.count.describe('Number of ticks per window'),
  window: text.describe('Elapsed duration of one window (default 1s)').optional(),
  passThrough,
})

export function samplingFrequency(count: number, window?: string) {
  const path = ['arguments', 'window']
  const duration =
    window === undefined
      ? undefined
      : parse(cadenceSchema.shape.trigger.shape.window, elapsed(window, undefined, path), path)
  return frequency(count, duration)
}
export function samplingClock(args: z.output<typeof timing>) {
  return cadence(args.cadence, samplingFrequency(args.frequency, args.window))
}
