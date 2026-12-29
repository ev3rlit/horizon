import { catalogRevision, data } from './data'
import { catalogEntrySchema, type CatalogEntry } from './types'

export { catalogRevision }
export type { CatalogEntry } from './types'

const lookup = new Map<string, CatalogEntry>()
export const catalogEntries: readonly CatalogEntry[] = Object.freeze(
  data.map((row) => {
    const entry = catalogEntrySchema.parse(row)
    for (const key of [entry.id, entry.use, entry.use.split('@')[0]]) {
      if (lookup.has(key)) throw new Error('Duplicate material ' + key)
      lookup.set(key, entry)
    }
    return entry
  }),
)

export function catalogEntry(key: string): CatalogEntry {
  const entry = lookup.get(key)
  if (!entry) throw new RangeError('Unknown material ' + key)
  return entry
}

export function listCatalog({
  query = '',
  after,
  limit = 40,
  revision = catalogRevision,
}: { query?: string; after?: string; limit?: number; revision?: string } = {}) {
  if (revision !== catalogRevision) throw new Error('Outdated catalog revision. Restart search.')
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError('Expected 1 to 100 results.')
  const words = query.toLowerCase().trim().split(/\s+/)
  const matches = catalogEntries.filter((e) => {
    const text = [
      e.label,
      e.use,
      e.category,
      e.family,
      e.route,
      e.primary,
      e.secondary,
      e.join,
      ...e.response,
      ...e.condition,
    ]
      .join(' ')
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
  const start = after ? matches.findIndex((e) => e.use === after) + 1 : 0
  if (after && !start) throw new RangeError('Unknown cursor for this query.')
  const items = matches
    .slice(start, start + limit)
    .map(({ id, use, label, family, route, category, extentM, response, condition }) => ({
      id,
      use,
      label,
      family,
      route,
      category,
      extentM,
      response,
      condition,
    }))
  return {
    revision,
    total: matches.length,
    items,
    ...(start + limit < matches.length && { after: items.at(-1)!.use }),
  }
}
