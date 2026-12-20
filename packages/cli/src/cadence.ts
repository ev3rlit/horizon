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

export function samplingClock(args: z.output<typeof timing>) {
  const path = ['arguments', 'window']
  const duration =
    args.window === undefined
      ? undefined
      : parse(cadenceSchema.shape.trigger.shape.window, elapsed(args.window, undefined, path), path)
  return cadence(args.cadence, frequency(args.frequency, duration))
}
