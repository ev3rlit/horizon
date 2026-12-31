import {
  op,
  type Operand,
  type Operation,
  type Scalar,
  type Value,
} from '../composition/record-language.js'
import { isNode, lower } from '../composition/record-tree.js'
import { port, type Ports } from '../composition/record-plan.js'
import { checkTree } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import { kernelNames } from './kernel-ids.js'

/** Accept a computed value, a literal, or an array of independently computed elements. */
export type Argument<T> =
  | Operation<T>
  | (T extends Scalar
      ? Operand<T>
      : T extends readonly unknown[]
        ? { readonly [K in keyof T]: Argument<T[K]> }
        : T)
type ArgumentsOf<A extends unknown[]> = { [K in keyof A]: Argument<A[K]> }
export type Builder<A extends unknown[], R> = (...args: ArgumentsOf<A>) => Operation<R>

// Use the regular record language even for literal profiles and control nets.
// A saved declaration must never contain a callback, renderer or live object.
const scalar = new Set([
  'local',
  'add',
  'multiply',
  'divide',
  'max',
  'min',
  'above',
  'below',
  'equals',
  'and',
  'or',
  'not',
  'choose',
  'gameTime',
  'gameTick',
])
function expression(value: unknown): Value {
  if (Array.isArray(value)) return { op: 'array', args: value.map(expression) }
  if (value && typeof value === 'object' && !isNode(value)) {
    if ('kind' in value && typeof value.kind === 'string' && scalar.has(value.kind))
      return lower(value as Operand)
    return { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expression(v)])) }
  }
  return lower(value as Operand)
}

// Lowering a profile reads its entries, before compile() checks the finished
// document. Use the same data rules here so a getter or cycle cannot run first.
function argument(value: unknown) {
  if (value && typeof value === 'object' && !isNode(value)) checkTree(value)
  return expression(value)
}

/** A group of typed query ports with stable names and positional arguments. */
export function kernel(prefix: string) {
  const ports: Ports = Object.create(null)
  function define<A extends unknown[], R>(name: string, run: (...args: A) => R): Builder<A, R> {
    const id = 'model_' + prefix + '_' + name
    if (Object.hasOwn(ports, id)) throw Error('Duplicate operation ' + id)
    ports[id] = Object.freeze(
      port<A>('query', Object.freeze({}), run.length, () => (...args: A) => {
        const result = run(...args)
        if (typeof result === 'number' && !Number.isFinite(result))
          throw new EngineFault(issue('math.nonFinite', { phase: 'runtime', path: [id] }))
        return result
      }),
    )
    kernelNames.set(ports[id], id)
    return (...args) => op<R>(id, ...args.map(argument))
  }
  return { define, ports }
}
