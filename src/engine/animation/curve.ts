import { canonical } from '../interval.js'

export const easingCode = { hold: 0, linear: 1, smoothStep: 2 } as const
export type TrackPreview = Readonly<{
  position: number
  value: number
  ticks: readonly number[]
  values: readonly number[]
  easing: readonly number[]
}>
type Columns = { ticks: ArrayLike<number>; values: ArrayLike<number>; easing: ArrayLike<number> }

function interpolate(a: number, b: number, t: number) {
  if (a === b || t === 0) return a
  if (t === 1) return b
  if (a === -b) return canonical((2 * t - 1) * b)
  const value = Math.sign(a) !== Math.sign(b) ? a * (1 - t) + b * t : a + (b - a) * t
  return canonical(Math.min(Math.max(a, b), Math.max(Math.min(a, b), value)))
}

// A compiled plan owns typed arrays. An authoring tool can use the same
// evaluator on a portable copy without re-evaluating key expressions.
export function readCurve({ ticks, values, easing }: Columns, t: number) {
  if (t <= 0) return values[0]
  let left = 0,
    right = ticks.length - 1
  if (t >= ticks[right]) return values[right]
  while (right - left > 1) {
    const mid = (left + right) >>> 1
    if (t < ticks[mid]) right = mid
    else left = mid
  }
  if (easing[left] === easingCode.hold || ticks[left] === t) return values[left]
  const u = (t - ticks[left]) / (ticks[right] - ticks[left])
  return interpolate(
    values[left],
    values[right],
    easing[left] === easingCode.linear ? u : u * u * (3 - 2 * u),
  )
}
