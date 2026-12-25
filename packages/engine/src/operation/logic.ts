import * as derived from '../composition/derived.js'
import * as dsl from '../composition/dsl.js'
import { op, type Operand, type Operation, type OutputOf } from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'
import type { Condition } from '../composition/schema.js'

type Test = Operand<boolean>
const lift =
  <A extends unknown[]>(declare: (...args: any[]) => Condition) =>
  (...args: A) =>
    lower(declare(...args)) as Operation<boolean>

/** True when every condition holds. Later conditions are skipped after a false one. */
export const and = lift<Test[]>(dsl.and)
/** True when any condition holds. Later conditions are skipped after a true one. */
export const or = lift<Test[]>(dsl.or)
/** True when the condition does not hold. */
export const not = lift<[condition: Test]>(dsl.not)
/** True when exactly one of the two holds. */
export const xor = lift<[left: Test, right: Test]>(derived.xor)
/** One of two values. Only the chosen one is evaluated. */
export const choose = <const A extends Operand, const B extends Operand>(
  condition: Test,
  value: A,
  otherwise: B,
): Operation<OutputOf<A> | OutputOf<B>> => op('choose', lower(condition), lower(value), lower(otherwise))
