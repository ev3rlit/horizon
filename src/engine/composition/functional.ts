import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import { local } from './dsl.js'
import {
  expressionSchema,
  functionSchema,
  type Condition,
  type Effect,
  type Expression,
  type Game,
  type Invoke,
  type Local,
} from './schema.js'

/** What a function may return. Each one is ordinary declaration data. */
export type Body = Expression | Condition | Effect | Effect[]
/** A closed function over expressions. Arguments already supplied stay in
 * bound, so a partially applied function can be inspected, saved and edited. */
export type Lambda<P extends readonly string[] = readonly string[], B extends Body = Body> = {
  readonly kind: 'function'
  readonly parameters: P
  readonly bound?: Readonly<Record<string, Expression>>
  readonly body: B
}

function fault(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'validation', path, context }))
}

// Only these keys hold expressions, conditions or effects. Operation options,
// link filters and policies are opaque data and may contain look-alike nodes.
export const nested = [
  'args',
  'left',
  'right',
  'fallback',
  'condition',
  'conditions',
  'details',
  'value',
  'otherwise',
  'min',
  'max',
  'effects',
  'handlers',
] as const
type Node = Record<string, unknown>
type Scope = ReadonlyMap<string, Expression>

function visit(node: unknown, bound: ReadonlySet<string>, found: (id: string) => void): void {
  if (Array.isArray(node)) return node.forEach((item) => visit(item, bound, found))
  if (!node || typeof node !== 'object') return
  const item = node as Node
  if (item.kind === 'local') {
    if (!bound.has(item.id as string)) found(item.id as string)
    return
  }
  for (const key of nested)
    visit(
      item[key],
      item.kind === 'withValue' && key === 'effects' ? new Set([...bound, item.id as string]) : bound,
      found,
    )
}
export function freeLocals(node: unknown) {
  const ids = new Set<string>()
  visit(node, new Set(), (id) => ids.add(id))
  return ids
}

/** Simultaneous substitution. A withValue inside the body never captures a
 * local supplied by the caller. Rename the inner one when they collide. */
export function substitute(node: unknown, scope: Scope, outside: ReadonlySet<string>): unknown {
  if (Array.isArray(node)) return node.map((item) => substitute(item, scope, outside))
  if (!node || typeof node !== 'object') return node
  const item = node as Node
  if (item.kind === 'local') return scope.get(item.id as string) ?? node
  const copy: Node = { ...item }
  let inner = scope
  if (item.kind === 'withValue') {
    const own = item.id as string
    const names = new Map(scope)
    names.delete(own)
    if (outside.has(own)) {
      const taken = freeLocals(item.effects)
      const rename = (index: number) => own.slice(0, 58) + '_' + index
      let index = 1
      while (outside.has(rename(index)) || taken.has(rename(index))) index++
      copy.id = rename(index)
      names.set(own, local(rename(index)))
      outside = new Set([...outside, rename(index)])
    }
    inner = names
  }
  for (const key of nested)
    if (item[key] !== undefined)
      copy[key] = substitute(item[key], key === 'effects' ? inner : scope, outside)
  return copy
}

/** Names are part of the meaning, so the schema alone cannot check them. */
export function checkFunction(spec: Lambda, path: SourcePath = []) {
  const names = [...spec.parameters, ...Object.keys(spec.bound ?? {})]
  names.forEach((id, index) => {
    if (names.indexOf(id) !== index)
      fault('function.duplicateParameter', [...path, 'parameters'], { id })
  })
  for (const id of freeLocals(spec.body))
    if (!names.includes(id)) fault('function.unbound', [...path, 'body'], { id })
}
/** Validate a function read from JSON, or one assembled by hand. */
export function readFunction(input: unknown): Lambda {
  checkTree(input)
  const spec = functionSchema.parse(input) as Lambda
  checkFunction(spec)
  return freeze(spec)
}

type Arguments<P extends readonly string[]> = { -readonly [K in keyof P]: Expression }
type Locals<P extends readonly string[]> = { readonly [K in P[number]]: Local }
/** Declare a function as data. The builder runs once, here. The result holds
 * its parameters and body, never the callback. */
export function lambda<const P extends readonly string[], B extends Body>(
  parameters: P,
  body: B | ((parameters: Locals<P>) => B),
): Lambda<P, B> {
  const names = Object.fromEntries(parameters.map((id) => [id, local(id)])) as Locals<P>
  return readFunction({
    kind: 'function',
    parameters: [...parameters],
    body: typeof body === 'function' ? body(names) : body,
  }) as Lambda<P, B>
}

/** Supply every remaining argument and expand to the plain declaration. A
 * name refers to a function of the enclosing game and stays a reference. */
export function invoke(source: string, ...args: Expression[]): Invoke
export function invoke<const P extends readonly string[], B extends Body>(
  source: Lambda<P, B>,
  ...args: Arguments<P>
): B
export function invoke(source: string | Lambda, ...args: Expression[]): Body {
  if (typeof source === 'string') return { kind: 'invoke', function: source, args }
  const { parameters, bound, body } = readFunction(source)
  if (args.length !== parameters.length)
    fault('function.arity', ['parameters'], { expected: parameters.length, received: args.length })
  const scope = new Map(Object.entries(bound ?? {}))
  parameters.forEach((id, index) => scope.set(id, expressionSchema.parse(args[index])))
  const outside = new Set([...scope.values()].flatMap((value) => [...freeLocals(value)]))
  const result = substitute(body, scope, outside)
  checkTree(result)
  return freeze(result) as Body
}

/** Name functions once for a whole game. Fragments that share a name must
 * agree on its definition. */
export const functions = (definitions: Record<string, Lambda>): Game => ({
  version: 1,
  entities: [],
  systems: [],
  functions: definitions as Game['functions'],
})

type Rest<P extends readonly unknown[], A extends readonly unknown[]> = P extends readonly [
  ...{ [K in keyof A]: unknown },
  ...infer R,
]
  ? R
  : never
type Prefix<P extends readonly unknown[]> = P extends readonly [infer H, ...infer T]
  ? [] | [H, ...Prefix<T>]
  : []
type Callable = (...args: never[]) => unknown

/** Fix the leading arguments. Function data stays data. An authoring function,
 * including a primitive, becomes another authoring function. */
export function partial<
  const P extends readonly string[],
  B extends Body,
  const A extends Prefix<Arguments<P>>,
>(source: Lambda<P, B>, ...args: A): Lambda<Extract<Rest<P, A>, readonly string[]>, B>
export function partial<A extends readonly unknown[], R extends readonly unknown[], T>(
  source: (...args: [...A, ...R]) => T,
  ...args: A
): (...rest: R) => T
export function partial(source: Lambda | Callable, ...args: unknown[]): unknown {
  if (typeof source === 'function')
    return (...rest: unknown[]) => source(...([...args, ...rest] as never[]))
  const { parameters, bound, body } = readFunction(source)
  if (args.length > parameters.length)
    fault('function.arity', ['parameters'], { expected: parameters.length, received: args.length })
  const supplied = { ...bound, ...Object.fromEntries(args.map((value, i) => [parameters[i], value])) }
  return readFunction({
    kind: 'function',
    parameters: parameters.slice(args.length),
    ...(Object.keys(supplied).length > 0 && { bound: supplied }),
    body,
  })
}

export type Curried<A extends readonly unknown[], T> = A extends readonly [infer H, ...infer R]
  ? (value: H) => Curried<R, T>
  : T
/** Accept one argument at a time. Optional and rest parameters have no fixed
 * count, so pass the number of arguments to collect for those functions. */
export function curry<const P extends readonly string[], B extends Body>(
  source: Lambda<P, B>,
): Curried<Arguments<P>, B>
export function curry<A extends readonly unknown[], T>(source: (...args: A) => T): Curried<A, T>
export function curry(source: Callable, arity: number): (value: unknown) => unknown
export function curry(source: Lambda | Callable, arity?: number): unknown {
  const call = typeof source === 'function' ? source : partial(invoke as Callable, source as never)
  const count = arity ?? (typeof source === 'function' ? length(source) : source.parameters.length)
  if (!Number.isSafeInteger(count) || count < 1)
    fault('function.arity', ['parameters'], { received: count })
  const collect =
    (args: readonly unknown[]) =>
    (value: unknown): unknown => {
      const next = [...args, value]
      return next.length === count ? call(...(next as never[])) : collect(next)
    }
  return collect([])
}
// A primitive takes its options followed by one argument per parameter, but
// reports only the options as its JavaScript length.
function length(source: Callable) {
  const { operation } = source as { operation?: { parameters: readonly string[] } }
  return operation ? operation.parameters.length + 1 : source.length
}
