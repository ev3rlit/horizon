import { z } from 'zod'

// One immutable, local recording. Indexes are meaningful only in this recording.
export const samples = [
  { second: 0, current: 75 },
  { second: 10, current: 68 },
  { second: 20, current: 60 },
  { second: 30, current: 52 },
  { second: 40, current: 40 },
] as const
export const capacity = 100

const index = z
  .int()
  .min(0)
  .max(samples.length - 1)
export const Interval = z
  .strictObject({ from: index, to: index })
  .refine((s) => s.from < s.to)
  .readonly()
export type Interval = z.infer<typeof Interval>
export const full = Interval.parse({ from: 0, to: samples.length - 1 })

export function difference({ from, to }: Interval) {
  return samples[to].current - samples[from].current
}
