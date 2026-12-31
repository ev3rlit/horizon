import * as z from 'zod'
import { gamePartsTable } from './game-tree.js'
import { walkData } from '../declarations.js'
import {
  attempt,
  EngineFault,
  issue,
  resultSchema,
  type Failure,
  type Result,
  type Success,
} from '../result.js'
import type { Part } from './dsl.js'

type Fragment<T> = T | Result<Part<T>>
export type ResultPart<T> = Part<Fragment<T>>
type Member<T> = T extends readonly (infer A)[] ? A : T
type Resolved<T> = T extends Failure ? never : T extends Success<infer U> ? Member<U> : T
const envelope = resultSchema(z.unknown())

/** Resolve only the outer envelopes. A component's options, input data and
 * errors in nested structures never become control flow. Keep dispatch and
 * schema validation in the ordinary constructors. */
export function withParts<T, U>(
  parts: readonly ResultPart<T>[],
  build: (items: T[]) => U,
  mode: 'game' | 'default' = 'default',
): Result<U> {
  return attempt(
    () => {
      const items: T[] = []
      walkData(parts, {
        prefix: ['parts'],
        table: mode === 'game' ? gamePartsTable : undefined,
        checked(part, path) {
          const direct = path.length === 2 && !Array.isArray(part)
          const grouped = path.length === 3 && typeof path[2] === 'number'
          if (!direct && !grouped) return
          if (part && typeof part === 'object' && Object.hasOwn(part, 'ok')) {
            const parsed = envelope.safeParse(part)
            if (!parsed.success || (parsed.data.ok && !Object.hasOwn(part, 'value')))
              throw new EngineFault(
                issue('composition.result', { phase: 'validation', path: [...path] }),
              )
            if (!parsed.data.ok) throw new EngineFault((part as Failure).error)
            const output = parsed.data.value
            if (Array.isArray(output)) for (const item of output) items.push(item)
            else items.push(output as T)
          } else items.push(part as T)
        },
      })
      return build(items)
    },
    'validation',
    'composition.assembly',
  )
}

/** Like compose, but accepts Result parts and returns the errors as data. */
export function composeResult<const T extends readonly unknown[]>(
  ...parts: T
): Result<readonly Resolved<Member<T[number]>>[]> {
  return withParts<unknown, readonly Resolved<Member<T[number]>>[]>(
    parts,
    (items) => Object.freeze(items) as readonly Resolved<Member<T[number]>>[],
  )
}
