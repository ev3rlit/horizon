import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { contextKey, invalid, literal, read, select, type Expression } from './schema.js'

const resource = z.string().min(1)
const spec = z.strictObject({
  axes: z.record(contextKey, z.array(resource).min(1)),
  choices: z.array(
    z.strictObject({ id: resource, when: z.record(contextKey, resource), priority: z.int().optional() }),
  ),
  fallback: resource,
})
export type VariantSpec = z.infer<typeof spec>

/** Finite domains make ambiguity a build error. Lower the table to existing
 * conditional reads so all hosts use the same plan and no variant callback. */
export function variant(source: VariantSpec): Expression {
  checkTree(source)
  const { axes, choices, fallback } = spec.parse(source)
  const keys = Object.keys(axes)
  let combinations = 1
  for (const key of keys) {
    if (axes[key].length !== new Set(axes[key]).size) invalid('axis', ['axes', key])
    combinations *= axes[key].length
    if (keys.length > 32 || combinations > 16384) invalid('variants', ['axes', key], { combinations })
  }
  const ranked = choices
    .map(({ when, id, priority = 0 }, index) => {
      for (const [key, value] of Object.entries(when)) {
        if (!Object.hasOwn(axes, key) || !axes[key].includes(value))
          invalid('axis', ['choices', index, 'when', key])
      }
      return { when, id, priority, index, weight: Object.keys(when).length }
    })
    .sort((a, b) => b.weight - a.weight || b.priority - a.priority)
  const match: Record<string, string> = {}
  function lower(depth: number, candidates: typeof ranked): Expression {
    if (!candidates.length) return literal(fallback)
    if (depth === keys.length) {
      const [first, second] = candidates
      if (second && first.weight === second.weight && first.priority === second.priority)
        invalid('ambiguousVariant', ['choices', second.index], {
          match: { ...match },
          other: first.index,
        })
      return literal(first.id)
    }
    const key = keys[depth]
    const cases = Object.fromEntries(
      axes[key].map((value) => {
        match[key] = value
        return [
          value,
          lower(
            depth + 1,
            candidates.filter((c) => !Object.hasOwn(c.when, key) || c.when[key] === value),
          ),
        ]
      }),
    )
    return select(read(key), cases, literal(fallback))
  }
  return lower(0, ranked)
}
