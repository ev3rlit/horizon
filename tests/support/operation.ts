import assert from 'node:assert/strict'
import type { Result } from '../../packages/engine/src/result.js'

export const value = <T>(result: Result<T>): T => {
  assert.ok(result.ok, JSON.stringify(!result.ok && result.error))
  return result.value
}
export const problem = (result: Result<unknown>) => {
  assert.ok(!result.ok, 'expected a failure')
  return result.error
}
/** A repeatable sequence of fractions. */
export function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
