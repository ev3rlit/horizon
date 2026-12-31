/** Reusable, serializable event predicates. Timers belong to the input session. @module */
import { z } from 'zod'
const duration = z.int().nonnegative()
const channel = z.string().min(1)
export const schema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.enum([
      'pressed',
      'released',
      'down',
      'up',
      'changed',
      'toggle',
      'once',
      'risingEdge',
      'fallingEdge',
    ]),
  }),
  z.strictObject({ op: z.enum(['entered', 'exited', 'crossed']), threshold: z.number() }),
  z.strictObject({
    op: z.enum(['hold', 'tap', 'delay', 'throttle', 'debounce', 'buffer', 'during']),
    us: duration,
  }),
  z.strictObject({ op: z.enum(['repeat', 'pulse', 'every']), us: duration.positive() }),
  z.strictObject({
    op: z.literal('multiTap'),
    us: duration,
    gapUs: duration,
    count: z.int().positive(),
  }),
  z.strictObject({
    op: z.enum(['sequence', 'simultaneous']),
    channels: z.array(channel).min(1),
    us: duration,
    overlap: z.boolean().optional(),
  }),
  z.strictObject({ op: z.enum(['chord', 'until']), channel }),
])
export type Pattern = z.infer<typeof schema>
export type Duration =
  { ms: number } | { us: number } | { seconds: number } | { ticks: number; hz: number }
function micros(d: Duration) {
  if ('ticks' in d)
    return Number.isSafeInteger(d.ticks) && Number.isSafeInteger(d.hz) && d.hz > 0
      ? Math.ceil((d.ticks * 1e6) / d.hz)
      : NaN
  return 'ms' in d ? d.ms * 1000 : 'seconds' in d ? d.seconds * 1e6 : d.us
}
export const pressed = (): Pattern => ({ op: 'pressed' })
export const released = (): Pattern => ({ op: 'released' })
export const down = (): Pattern => ({ op: 'down' })
export const up = (): Pattern => ({ op: 'up' })
export const changed = (): Pattern => ({ op: 'changed' })
export const toggle = (): Pattern => ({ op: 'toggle' })
export const once = (): Pattern => ({ op: 'once' })
export const entered = (threshold: number): Pattern => ({ op: 'entered', threshold })
export const exited = (threshold: number): Pattern => ({ op: 'exited', threshold })
export const crossed = (threshold: number): Pattern => ({ op: 'crossed', threshold })
export const hold = (d: Duration): Pattern => ({ op: 'hold', us: micros(d) })
export const tap = (d: Duration): Pattern => ({ op: 'tap', us: micros(d) })
export const multiTap = (count: number, d: Duration, gap: Duration = d): Pattern => ({
  op: 'multiTap',
  count,
  us: micros(d),
  gapUs: micros(gap),
})
export const doubleTap = (d: Duration, gap: Duration = d): Pattern => multiTap(2, d, gap)
export const repeat = (d: Duration): Pattern => ({ op: 'repeat', us: micros(d) })
export const pulse = (d: Duration): Pattern => ({ op: 'pulse', us: micros(d) })
export const every = (d: Duration): Pattern => ({ op: 'every', us: micros(d) })
export const throttle = (d: Duration): Pattern => ({ op: 'throttle', us: micros(d) })
export const debounce = (d: Duration): Pattern => ({ op: 'debounce', us: micros(d) })
export const delay = (d: Duration): Pattern => ({ op: 'delay', us: micros(d) })
export const buffer = (d: Duration): Pattern => ({ op: 'buffer', us: micros(d) })
export const during = (d: Duration): Pattern => ({ op: 'during', us: micros(d) })
export const until = (channel: string): Pattern => ({ op: 'until', channel })
export const chord = (channel: string): Pattern => ({ op: 'chord', channel })
export const risingEdge = (): Pattern => ({ op: 'risingEdge' })
export const fallingEdge = (): Pattern => ({ op: 'fallingEdge' })
type Group = Extract<Pattern, { channels: string[] }>
export const sequence = (channels: string[], window: Duration, overlap = false): Group => ({
  op: 'sequence',
  channels,
  us: micros(window),
  overlap,
})
export const simultaneous = (channels: string[], window: Duration): Group => ({
  op: 'simultaneous',
  channels,
  us: micros(window),
})
export const within = (window: Duration, pattern: Extract<Pattern, { channels: string[] }>) => ({
  ...pattern,
  us: micros(window),
})
