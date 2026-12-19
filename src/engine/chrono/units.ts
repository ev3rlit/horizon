import { timeUnit, type Seconds } from '../composition/schema.js'
import { Duration, ParseDuration } from './go/duration.js'

export const seconds = (value: number) => timeUnit.parse(value)
export const minutes = (value: number) => seconds(value * 60)
export const hours = (value: number) => minutes(value * 60)
export const milliseconds = (value: number) => seconds(value / 1000)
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

/** A game interval must be exactly representable in scheduler ticks. */
export function duration(first: Span, ...rest: Span[]): Seconds {
  const value = span(first, ...rest)
  if (value.Nanoseconds() % 1000n !== 0n)
    throw new RangeError('The simulation clock requires whole microseconds')
  return seconds(Number(value.Microseconds()) / 1e6)
}
