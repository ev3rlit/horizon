import { z } from 'zod'
import { duration, seconds } from '../packages/engine/src/composition'
import { interval } from './interval'

export const front = z
  .strictObject({
    id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
    arrival: z.number().nonnegative().max(86400),
    duration: z.number().min(0.001).max(86400),
    clouds: z.number().min(-1).max(1),
    haze: z.number().nullable(),
    bloom: z.number().nullable(),
    exposure: z.number().nullable(),
  })
  .refine(
    (v) => {
      try {
        duration(seconds(v.arrival))
        duration(seconds(v.duration))
        return v.arrival + v.duration <= 86400
      } catch {
        return false
      }
    },
    {
      message: 'Front times must fit in one simulation day and use whole microseconds',
      path: ['duration'],
    },
  )

export const cycle = z.strictObject({
  id: z.string(),
  probability: z.number().min(0).max(1),
  followUp: interval,
  clearing: interval,
  lightDelay: interval,
  lightDuration: interval,
})
