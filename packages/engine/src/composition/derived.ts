import { EngineFault, issue } from '../result.js'
import {
  above,
  add,
  and,
  atLeast,
  below,
  choose,
  equals,
  guard,
  maximum,
  minimum,
  multiply,
  not,
  or,
  local,
  parallel,
  randomBetween,
  sequence,
  set,
  withValue,
  type Part,
} from './dsl.js'
import { freeLocals } from './functional.js'
import type { Bounds, Condition, Effect, Expression, Location } from './schema.js'

// Names for common compositions. Each expands to existing nodes, so saved
// games, editors and the compiler need no knowledge of this module.

/** Difference of two expressions. */
export const subtract = (left: Expression, right: Expression) => add(left, multiply(-1, right))
/** The value with its sign reversed. */
export const negate = (value: Expression) => multiply(-1, value)
/** The value without its sign. */
export const absolute = (value: Expression) => maximum(value, negate(value))
/** Limit a value to a range. Use bounds on a component to limit every write to it. */
export const clampTo = (value: Expression, { min, max }: Bounds) => minimum(max, maximum(min, value))

/** True when value is less than or equal to max. */
export const atMost = (value: Expression, max: Expression) => not(above(value, max))
/** Exactly one of the two holds. */
export const xor = (left: Condition, right: Condition) =>
  or(and(left, not(right)), and(not(left), right))
/** True when no condition holds. */
export const none = (...conditions: Part<Condition>[]) => not(or(...conditions))

/** Run the effects only if the condition does not hold. */
export const unless = (condition: Condition, ...effects: Part<Effect>[]) =>
  guard(not(condition), ...effects)

type Case = Extract<Effect, { kind: 'guard' }>
export type Otherwise = { readonly kind: 'otherwise'; readonly effects: Effect[] }
/** The last case of match, run when no guard holds. */
export const otherwise = (...effects: Part<Effect>[]): Otherwise => ({
  kind: 'otherwise',
  effects: effects.flat(),
})
/** Run the first guard that holds, or otherwise when none does. All cases are
 * judged on the same state. A case cannot make a later one run, unlike a
 * sequence of guards. Effects inside one case run in order. */
export function match(...cases: Part<Effect | Otherwise>[]): Effect {
  const invalid = (index: number): never => {
    throw new EngineFault(
      issue('match.case', { phase: 'validation', path: ['cases', index], context: { index } }),
    )
  }
  const list = cases.flat()
  if (!list.length) invalid(0)
  const earlier: Condition[] = []
  return parallel(
    list.map((item, index) => {
      if (item.kind === 'otherwise') {
        if (index !== list.length - 1 || !earlier.length) invalid(index)
        return guard(none(earlier), sequence(item.effects))
      }
      if (item.kind !== 'guard') return invalid(index)
      const { condition, effects } = item as Case
      const branch = guard(earlier.length ? and(none(earlier), condition) : condition, sequence(effects))
      earlier.push(condition)
      return branch
    }),
  )
}

/** Leave one numeric state for another. Nothing happens in any other state. */
export const transition = (
  state: Location,
  from: Expression,
  to: Expression,
  ...effects: Part<Effect>[]
) => guard(equals(state, from), sequence(set(state, to), ...effects))
/** Flip a 0 or 1 column. */
export const toggle = (state: Location) => set(state, subtract(1, state))

const unit: Bounds = { min: 0, max: 1 }
/** Progress that starts slowly and speeds up near 1. Curves over progress, held at both ends
 * outside [0, 1]. */
export const easeIn = (progress: Expression) => {
  const t = clampTo(progress, unit)
  return multiply(t, t)
}
/** Progress that starts fast and slows down near 1. */
export const easeOut = (progress: Expression) => subtract(1, easeIn(subtract(1, progress)))
/** Progress that starts and ends slowly. */
export const smoothstep = (progress: Expression) => {
  const t = clampTo(progress, unit)
  return multiply(multiply(t, t), subtract(3, multiply(2, t)))
}

export type Weighted<T> = { readonly weight: Expression; readonly item: T }
/** Odds relative to the other options, not a percentage. */
export const weight = <T>(weight: Expression, item: T): Weighted<T> => ({ weight, item })
/** One interval per option on a line as long as the total weight. */
function intervals<T>(options: readonly Weighted<T>[], used: unknown[]) {
  const fail = (index: number): never => {
    throw new EngineFault(
      issue('weight.invalid', { phase: 'validation', path: ['options', index], context: { index } }),
    )
  }
  if (!options.length) fail(0)
  let end: Expression = 0
  const rows = options.map(({ weight, item }, index) => {
    if (typeof weight === 'number' && !(weight >= 0 && Number.isFinite(weight))) fail(index)
    // A weight read from state counts as zero while it is negative.
    const size = typeof weight === 'number' ? weight : maximum(0, weight)
    const start = end
    end = typeof start === 'number' && typeof size === 'number' ? start + size : add(start, size)
    return { start, end, item }
  })
  if (end === 0) fail(0)
  // The draw must not hide a local that the caller already reads.
  const taken = freeLocals([...used, ...options.flatMap(({ weight, item }) => [weight, item])])
  let name = 'roll'
  for (let i = 1; taken.has(name); i++) name = 'roll_' + i
  return { rows, name, draw: randomBetween(0, end) }
}
/** Run one group of effects picked at random by weight. The odds are read once, on the state
 * before any of them. */
export function weighted(...options: Part<Weighted<Part<Effect>>>[]): Effect {
  const list = options.flat()
  const { rows, name, draw } = intervals(list, [])
  const roll = local(name)
  return withValue(
    name,
    draw,
    parallel(
      rows.map(({ start, end, item }) =>
        guard(and(atLeast(roll, start), below(roll, end)), sequence(item)),
      ),
    ),
  )
}
/** Name one value picked by weight for the effects that follow. */
export function withWeighted(
  id: string,
  options: readonly Weighted<Expression>[],
  ...effects: Part<Effect>[]
): Effect {
  const { rows, name, draw } = intervals(options, [effects, local(id)])
  // The draw is below the last end, so the last option needs no test.
  const value = rows.reduceRight<Expression | undefined>(
    (rest, { end, item }) => (rest === undefined ? item : choose(below(local(name), end), item, rest)),
    undefined,
  )!
  return withValue(name, draw, withValue(id, value, ...effects))
}
