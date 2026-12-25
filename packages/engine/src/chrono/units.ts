import { timeUnit, type Seconds } from '../composition/schema.js'
import { Duration, ParseDuration } from './go/duration.js'

/** A duration in seconds, for wait, every, boost and other game times. */
export const seconds = (value: number) => timeUnit.parse(value)
/** A duration in minutes, stored as seconds. */
export const minutes = (value: number) => seconds(value * 60)
/** A duration in hours, stored as seconds. */
export const hours = (value: number) => minutes(value * 60)
/** A duration in milliseconds, stored as seconds. */
export const milliseconds = (value: number) => seconds(value / 1000)
/** A duration in microseconds, stored as seconds. This is the resolution of the game clock. */
export const microseconds = (value: number) => seconds(value / 1e6)

export type Span = string | Duration | Seconds

function asDuration(value: Span) {
  if (value instanceof Duration) return value
  if (typeof value === 'number') return new Duration(Math.round(seconds(value) * 1e9))
  if (typeof value !== 'string' || value.length > 128)
    throw new RangeError('Expected a Go duration of up to 128 characters')
  return ParseDuration(value)
}

/** Sum signed, nanosecond-precision spans before crossing the simulation boundary. */
export function span(first: Span, ...rest: Span[]) {
  return rest.reduce<Duration>((sum, part) => sum.Add(asDuration(part)), asDuration(first))
}

/** Add time spans into one game duration. A game interval must be exactly representable in
 * scheduler ticks. */
export function duration(first: Span, ...rest: Span[]): Seconds {
  const value = span(first, ...rest)
  if (value.Nanoseconds() % 1000n !== 0n)
    throw new RangeError('The simulation clock requires whole microseconds')
  return seconds(Number(value.Microseconds()) / 1e6)
}
