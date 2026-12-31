// The authoring surface supplies the complete default registry. Selected
// entry points depend only on algebra-core and the chosen implementations.
import { algebra } from './algebra-core.js'
import { equals } from './dsl.js'
import type { Bounds, Expression } from './schema.js'
import type { Field, Space } from '../field/scalar.js'
import type { Track } from '../animation/track.js'
import * as math from '../bundle/math.js'
import {
  magnitude as length2,
  interpolate as mix,
  remap as transfer,
  sqrt,
  blend as convex,
  isSafeInteger as safeInteger,
} from '../bundle/math.js'
import { keyed } from '../bundle/random.js'
import { durationTicks as duration } from '../bundle/time.js'
import { sample as readField } from '../bundle/field.js'
import { sample as animationSample, blend as animationBlend } from '../bundle/animation.js'

export * from './algebra-core.js'
export { animationBlend }
/** Whole values in [-(2^53 - 1), 2^53 - 1]. Never round or clamp the input. */
export const isSafeInteger = (value: Expression) => equals(safeInteger(null, value), 1)

/** Convert an authored interval to the nearest integer microsecond. */
export const durationTicks = (seconds: Expression) => duration(null, seconds)

/** Mix two values by a weight. A weight outside 0 to 1 is rejected. */
export const blend = (from: Expression, to: Expression, weight: Expression) =>
  convex(null, from, to, weight)
/** Square root. A negative value fails with math.negativeRoot. */
export const squareRoot = (value: Expression) => sqrt(null, value)
/** Length of a two-dimensional vector. */
export const magnitude = (x: Expression, y: Expression) => length2(null, x, y)
/** Linear interpolation. An amount outside 0 to 1 extrapolates. */
export const interpolate = (from: Expression, to: Expression, amount: Expression) =>
  mix(null, from, to, amount)
/** A fraction from 0 up to 1 that belongs to a pair of whole numbers and a seed. It consumes no
 * random stream, so any order of evaluation gives the same values. */
export const keyedRandom = (x: Expression, y: Expression, seed: Expression) => keyed(null, x, y, seed)
const endpoints = ({ min, max }: Bounds) => ({ min, max })
/** Map a value linearly from one range to another. A value outside the first range fails. */
export const mapRange = (value: Expression, from: Bounds, to: Bounds) =>
  transfer({ from: endpoints(from), to: endpoints(to) }, value)
/** A position in a coordinate space for sampleAt. */
export const coordinates = <S extends Space>(space: S, x: Expression, z: Expression) => ({ space, x, z })
/** Read a spatial field at a position. A position outside the field is rejected. */
export const sampleAt = <S extends Space>(
  field: Field<S>,
  at: { space: NoInfer<S>; x: Expression; z: Expression },
) => readField({ field, space: at.space }, at.x, at.z)
export const sampleTrack = (source: Track, time: Expression) => animationSample(source, time)
export const numeric = {
  sin: math.sin,
  cos: math.cos,
  tan: math.tan,
  asin: math.asin,
  acos: math.acos,
  atan: math.atan,
  atan2: math.atan2,
  pow: math.pow,
  exp: math.exp,
  log: math.log,
  ceil: math.ceil,
  sign: math.sign,
  fract: math.fract,
  smoothstep: math.smoothstep,
}
export const standardAlgebra = algebra(
  ...Object.values(numeric),
  length2,
  mix,
  transfer,
  readField,
  sqrt,
  animationSample,
  convex,
  animationBlend,
  duration,
  safeInteger,
  keyed,
)
