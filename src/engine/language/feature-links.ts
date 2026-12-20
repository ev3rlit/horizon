import { descend } from '../declarations.js'
import { symbolSchema, type OptionSymbol } from '../composition/symbols.js'
import { id } from '../identifier.js'
import type { SourcePath } from '../result.js'
import type { Cursor } from './cursor.js'

type FeatureInfo = { kind?: string; fields: Map<string, OptionSymbol[]> }
export type FeatureLookup = (use: unknown) => FeatureInfo | undefined
const roles = symbolSchema.array().max(32)

// The catalog follows registrations, including aliases. Interpret hints
// from trusted schemas only. Never evaluate features on partial documents.
export function featureLookup(catalog: () => object | undefined): FeatureLookup {
  let info: Map<string, FeatureInfo> | undefined
  return (use) => {
    if (typeof use !== 'string') return
    if (!info) {
      const calls = descend(catalog(), ['properties', 'compose', 'items', 'oneOf'])
      info = new Map()
      if (Array.isArray(calls))
        for (const call of calls) {
          const name = descend(call, ['properties', 'use', 'const'])
          if (typeof name !== 'string') continue
          const options = descend(call, ['properties', 'options'])
          const kind = descend(options, ['x-everlight-kind'])
          const properties = descend(options, ['properties'])
          const fields = new Map<string, OptionSymbol[]>()
          if (properties && typeof properties === 'object')
            for (const [key, property] of Object.entries(properties)) {
              const metadata = descend(property, ['x-everlight-symbols'])
              if (metadata === undefined) continue
              const result = roles.safeParse(metadata)
              if (result.success) fields.set(key, result.data)
            }
          info.set(name, { ...(typeof kind === 'string' && { kind }), fields })
        }
    }
    return info.get(use)
  }
}

/** A use site can see only its own list, including forward declarations.
 * Keep all origins while a duplicate name is being repaired. */
export function optionLinks(
  { key, path, root }: Pick<Cursor, 'key' | 'path' | 'root'>,
  lookup: FeatureLookup,
) {
  const at = path.length - 4
  const field = path[at + 3]
  if (
    key ||
    path[at] !== 'compose' ||
    typeof path[at + 1] !== 'number' ||
    path[at + 2] !== 'options' ||
    typeof field !== 'string'
  )
    return
  const prefix = path.slice(0, at + 1)
  const calls = descend(root, prefix)
  if (!Array.isArray(calls)) return
  const info = lookup(descend(calls, [path[at + 1], 'use']))
  const spaces = new Set(
    info?.fields
      .get(field)
      ?.filter((s) => s.kind === 'refer')
      .map((s) => s.space),
  )
  if (!spaces.size) return
  const matches: { name: string; path: SourcePath }[] = []
  for (const [index, call] of calls.entries()) {
    const entry = lookup(descend(call, ['use']))
    if (!entry) continue
    const options = descend(call, ['options'])
    for (const [option, symbols] of entry.fields) {
      if (
        !symbols.some(
          (role) =>
            role.kind === 'declare' &&
            spaces.has(role.space) &&
            role.requires.every((key) => descend(options, [key]) != null),
        )
      )
        continue
      const name = descend(options, [option])
      if (typeof name === 'string' && id.safeParse(name).success)
        matches.push({ name, path: [...prefix, index, 'options', option] })
    }
  }
  return matches
}
