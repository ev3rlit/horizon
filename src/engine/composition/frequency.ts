import type { SourcePath } from '../result.js'
import { CompositionError } from './calculation.js'
import type { FrequencyTrigger } from './schema.js'

/** count evenly spaced occurrences per window, rounded to the nearest
 * microsecond. A half tick belongs to the later tick, like cue() and at(). */
export type Frequency = {
  count: number
  window: number
  period: number
  remainder: number
  bias: number
}
export function frequencyOf(trigger: FrequencyTrigger, path: SourcePath): Frequency {
  const count = trigger.count
  const micros = trigger.window * 1e6
  const window = Math.round(micros)
  if (Math.abs(micros - window) > Number.EPSILON * micros)
    throw new CompositionError(
      [...path, 'window'],
      '반복 구간은 정수 마이크로초로 표현할 수 있어야 합니다.',
      'schedule.window',
    )
  if (count * 1000 > window)
    throw new CompositionError(
      [...path, 'count'],
      '두 실행 사이에는 최소 1밀리초가 필요합니다.',
      'schedule.frequency',
    )
  return {
    count,
    window,
    period: Math.floor(window / count),
    remainder: window % count,
    bias: Math.floor(count / 2),
  }
}

/** Advance one rounded instant without multiplying a potentially large
 * absolute tick. Game timers and independent replay grids use this rule. */
export function advanceFrequency(cursor: { due: number; phase: number }, rate: Frequency) {
  cursor.due += rate.period
  cursor.phase += rate.remainder
  if (cursor.phase >= rate.count) {
    cursor.phase -= rate.count
    cursor.due++
  }
}

// Inverse of floor((index * window + bias) / count). The integer
// fallback is only needed for long seeks or unusually large counts.
export function occurrences({ count, window, bias }: Frequency, elapsed: number) {
  if (elapsed <= 0) return 0
  const scaled = (elapsed + 1) * count
  if (scaled < 2 ** 52) return Math.floor((scaled - 1 - bias) / window)
  return Number((BigInt(elapsed + 1) * BigInt(count) - 1n - BigInt(bias)) / BigInt(window))
}

/** Reconstruct the running remainder exactly once after activation,
 * restore or structural relinking. It never enters the public snapshot. */
export function phaseAt(rate: Frequency, elapsed: number) {
  const index = occurrences(rate, elapsed)
  const scaled = index * rate.remainder + rate.bias
  return scaled < 2 ** 52
    ? scaled % rate.count
    : Number((BigInt(index) * BigInt(rate.remainder) + BigInt(rate.bias)) % BigInt(rate.count))
}
