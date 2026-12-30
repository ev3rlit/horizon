/** Predict a position using only the caller's motion and acceleration. @module */
import type { Vec3 } from 'everlight-engine/spatial'
import { finite, vector, xyz } from './vector.js'

/** Extrapolate a point at constant acceleration over a nonnegative horizon. */
export function predict(p: Vec3, v: Vec3, s: number, a: Vec3 = [0, 0, 0]) {
  vector(p)
  vector(v)
  vector(a)
  if (finite(s) < 0) throw RangeError('trajectory.horizon')
  return xyz((i) => p[i] + s * (v[i] + 0.5 * s * a[i]))
}
