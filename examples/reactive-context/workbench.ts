import { book, ids, program, project, screens } from './declaration.js'

/** Portable handoff for tools. The first sample comes from the two initial
 * swords. No game, resource handles, subscriptions or editor state are shared. */
export const inventoryDocument = {
  version: 1 as const,
  revision: 1,
  program,
  scopes: [
    { id: 'game', kind: 'game', values: { 'inventory.count': 2 } },
    project,
    ...ids.map((id) => screens[id]),
  ],
  catalog: book.catalog,
  fallback: book.fallback,
  display: [
    'locale.language',
    'ui.theme',
    'ui.size',
    'item.name',
    'inventory.remaining',
    'inventory.equip',
    'voice',
    'subtitle',
    'image',
  ],
}
