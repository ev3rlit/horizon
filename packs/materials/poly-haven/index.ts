/** Authoring selection. Export selected graphs for a game with packMaterialGraph. */
import { catalogEntries, catalogEntry, openCatalogEntry } from '@everlight/materials'

export { catalogRevision } from '@everlight/materials'
export const entries = Object.freeze(
  catalogEntries.filter((entry) => entry.use.startsWith('catalog.ph.')),
)
const keys = new Set(entries.map((entry) => entry.use))

export function open(key: string, variant?: string) {
  const entry = catalogEntry(key)
  if (!keys.has(entry.use)) throw new RangeError('Not in the Poly Haven pack: ' + key)
  return openCatalogEntry(entry.use, variant)
}
