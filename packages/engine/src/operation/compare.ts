import * as derived from '../composition/derived.js'
import * as dsl from '../composition/dsl.js'
import type { Operand, Operation } from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'
import type { Condition } from '../composition/schema.js'

type Numeric = Operand<number>
const lift =
  <A extends unknown[]>(declare: (...args: any[]) => Condition) =>
  (...args: A) =>
    lower(declare(...args)) as Operation<boolean>

/** True when the first number is greater than the second. */
export const above = lift<[left: Numeric, right: Numeric]>(dsl.above)
/** True when the first number is less than the second. */
export const below = lift<[left: Numeric, right: Numeric]>(dsl.below)
/** True when the value is at least the minimum. */
export const atLeast = lift<[value: Numeric, minimum: Numeric]>(dsl.atLeast)
/** True when the value is at most the maximum. */
export const atMost = lift<[value: Numeric, maximum: Numeric]>(derived.atMost)
/** True when the value is inside a range, including both ends. */
export const between = lift<[value: Numeric, minimum: Numeric, maximum: Numeric]>(dsl.between)
/** True when two scalars are the same value of the same type. */
export const equals = lift<[left: Operand, right: Operand]>(dsl.equals)
