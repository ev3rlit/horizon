/** Wrap a finite time and test directed marker crossings without loading clocks. @module */
import { finite, duration } from './interval-validation.js'
/** Wrap time into a half-open period including negative times. */
export function loop(t: number, d: number) {
  const n = finite(t) % duration(d)
  return n < 0 ? n + d : n || 0
}
/** Include only the arriving endpoint in a directed marker window. */
export function window(a: number, b: number, x: number) {
  finite(a)
  finite(b)
  finite(x)
  return a < b ? a < x && x <= b : b <= x && x < a
}
