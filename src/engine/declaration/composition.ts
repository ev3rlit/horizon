import { conflict } from '../composition/assembly.js'
import * as dsl from '../composition/dsl.js'
import type { Effect } from '../composition/schema.js'
import type { Operation } from './schema.js'
import { data, check } from './data.js'
import type { Part } from '../composition/dsl.js'

type Replacement = Parameters<typeof dsl.override>[0]
type Override<T> = { kind: 'override'; item: T }
export function override<T extends Replacement>(item: T): Override<T>
export function override<T extends Replacement>(...items: Part<T>[]): readonly Override<T>[]
export function override(...items: Part<Replacement>[]): unknown {
  check(items)
  const parts = items.flat().map((item) => dsl.override(item))
  return data(items.length === 1 && !Array.isArray(items[0]) ? parts[0] : parts)
}

export function compose<const T extends readonly unknown[]>(...parts: T) {
  check(parts)
  const result = dsl.compose(...parts)
  // A component bundle has its own conflict policy. Other domains own the
  // namespace for their members, including ordered rules and repeated effects.
  const components = new Set<string>()
  for (const [index, item] of result.entries()) {
    if (
      item &&
      typeof item === 'object' &&
      'kind' in item &&
      'id' in item &&
      typeof item.id === 'string' &&
      ['component', 'derive', 'data'].includes(String(item.kind))
    ) {
      if (components.has(item.id)) {
        // Report the same diagnostic as composition.entity.
        conflict('duplicate', 'components', item.id, index)
      }
      components.add(item.id)
    }
  }
  return data(result)
}
function program(op: 'sequence' | 'parallel') {
  function build(...parts: Part<Effect>[]): Effect
  function build(...parts: Part<Operation>[]): Operation
  function build(...parts: Part<Effect | Operation>[]): Effect | Operation {
    check(parts)
    const flat = parts.flat()
    const operations = flat.filter((item) => item.kind === 'operation')
    if (!operations.length) return data(dsl[op](flat as Effect[]))
    if (operations.length !== flat.length)
      throw new TypeError('Cannot mix game effects and runtime operations')
    return data({ kind: 'operation', op, operations })
  }
  return build
}
export const sequence = program('sequence')
export const parallel = program('parallel')
