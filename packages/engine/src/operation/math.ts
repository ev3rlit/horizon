import * as algebra from '../composition/algebra.js'
import * as derived from '../composition/derived.js'
import * as dsl from '../composition/dsl.js'
import { op, type Operand, type Operation } from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'
import type { Bounds, Expression } from '../composition/schema.js'

// The same declarations that game rules use, with operations as operands.
// Each function only builds a node. compile binds the shared implementation.
type Numeric = Operand<number>
const lift =
  <A extends unknown[]>(declare: (...args: any[]) => Expression) =>
  (...args: A) =>
    lower(declare(...args)) as Operation<number>

/** Add two numbers. */
export const add = lift<[left: Numeric, right: Numeric]>(dsl.add)
/** Subtract the second number from the first. */
export const subtract = lift<[left: Numeric, right: Numeric]>(derived.subtract)
/** Multiply two numbers. */
export const multiply = lift<[left: Numeric, right: Numeric]>(dsl.multiply)
/** Divide the first number by the second. Division by zero fails. */
export const divide = lift<[left: Numeric, right: Numeric]>(dsl.divide)
/** The remainder of a division, with the sign of the first number. */
export const remainder = (left: Numeric, right: Numeric): Operation<number> =>
  op('mod', lower(left), lower(right))
/** Reverse the sign of a number. */
export const negate = lift<[value: Numeric]>(derived.negate)
/** The size of a number without its sign. */
export const absolute = lift<[value: Numeric]>(derived.absolute)
/** The smaller of two numbers. For the smallest of many rows use collection.min. */
export const minimum = lift<[left: Numeric, right: Numeric]>(dsl.minimum)
/** The larger of two numbers. For the largest of many rows use collection.max. */
export const maximum = lift<[left: Numeric, right: Numeric]>(dsl.maximum)
/** Keep a number inside a range. */
export const clampTo = lift<[value: Numeric, range: Bounds]>(derived.clampTo)
/** The largest whole number that is not above the value. */
export const floor = (value: Numeric): Operation<number> => op('floor', lower(value))
/** The nearest whole number. A half rounds up. */
export const round = (value: Numeric): Operation<number> => op('round', lower(value))
/** Square root. A negative value fails with math.negativeRoot. */
export const squareRoot = lift<[value: Numeric]>(algebra.squareRoot)
/** Length of a two-dimensional vector. */
export const magnitude = lift<[x: Numeric, y: Numeric]>(algebra.magnitude)
/** Linear interpolation. An amount outside 0 to 1 extrapolates. */
export const interpolate = lift<[from: Numeric, to: Numeric, amount: Numeric]>(algebra.interpolate)
/** Mix two values by a weight. A weight outside 0 to 1 is rejected. */
export const blend = lift<[from: Numeric, to: Numeric, weight: Numeric]>(algebra.blend)
/** Map a value linearly from one range to another. A value outside the first range fails. */
export const mapRange = lift<[value: Numeric, from: Bounds, to: Bounds]>(algebra.mapRange)
/** A fraction from 0 up to 1 that belongs to a pair of whole numbers and a seed. */
export const keyedRandom = lift<[x: Numeric, y: Numeric, seed: Numeric]>(algebra.keyedRandom)
/** Accept operations in a numeric primitive. Its implementation still comes
 * from the algebra given to compile. */
export const apply =
  <O, A extends Expression[]>(primitive: (options: O, ...args: A) => Expression) =>
  (options: O, ...args: { [K in keyof A]: Numeric }): Operation<number> =>
    lower(primitive(options, ...(args as unknown as A))) as Operation<number>

/** Sine of a radian angle. */
export const sin = (x: Numeric) => apply(algebra.numeric.sin)(null, x)
/** Cosine of a radian angle. */
export const cos = (x: Numeric) => apply(algebra.numeric.cos)(null, x)
/** Tangent of a radian angle. */
export const tan = (x: Numeric) => apply(algebra.numeric.tan)(null, x)
/** Inverse sine in radians, for inputs in [-1, 1]. */
export const asin = (x: Numeric) => apply(algebra.numeric.asin)(null, x)
/** Inverse cosine in radians, for inputs in [-1, 1]. */
export const acos = (x: Numeric) => apply(algebra.numeric.acos)(null, x)
/** Principal arctangent in radians. */
export const atan = (x: Numeric) => apply(algebra.numeric.atan)(null, x)
/** Signed angle in radians from the positive X axis, Y first. */
export const atan2 = (y: Numeric, x: Numeric) => apply(algebra.numeric.atan2)(null, y, x)
/** Raise a base to a power. Non-finite results fail. */
export const pow = (base: Numeric, exponent: Numeric) => apply(algebra.numeric.pow)(null, base, exponent)
/** Natural exponential. */
export const exp = (x: Numeric) => apply(algebra.numeric.exp)(null, x)
/** Natural logarithm of a positive value. */
export const log = (x: Numeric) => apply(algebra.numeric.log)(null, x)
/** Round toward positive infinity. */
export const ceil = (x: Numeric) => apply(algebra.numeric.ceil)(null, x)
/** Return minus one, zero or one. */
export const sign = (x: Numeric) => apply(algebra.numeric.sign)(null, x)
/** Fraction above the floor, including for negative inputs. */
export const fract = (x: Numeric) => apply(algebra.numeric.fract)(null, x)
/** Cubic interpolation clamped to [0, 1] across strictly increasing edges. */
export const smoothstep = (lo: Numeric, hi: Numeric, x: Numeric) =>
  apply(algebra.numeric.smoothstep)(null, lo, hi, x)
/** Convert degrees to radians. */
export const radians = (degrees: Numeric) => multiply(degrees, Math.PI / 180)
/** Convert radians to degrees. */
export const degrees = (radians: Numeric) => multiply(radians, 180 / Math.PI)
