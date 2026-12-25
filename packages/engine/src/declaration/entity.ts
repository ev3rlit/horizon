/**
 * Define and derive entities for a runtime world, and spawn or destroy them.
 * @module
 */
import { entity, type EntityPart, type Part } from '../composition/dsl.js'
import { entitySchema, type Entity } from '../composition/schema.js'
import { freeze } from '../declarations.js'
import { builder, check, data } from './data.js'
import * as structure from '../composition/structure.js'
export const spawn = builder(structure.spawn)
export const destroy = builder(structure.despawn)

export function define(id: string, ...parts: Part<EntityPart>[]): Entity {
  check(parts)
  return freeze(entitySchema.parse(entity(id, ...parts)))
}
export function derive(id: string, base: Entity, ...parts: Part<EntityPart>[]) {
  check([base, parts])
  // The existing Game grammar stores an inherited struct's defaults in
  // a template. Its derived placement contributes local values. An override
  // of the accompanying type still has to match an existing component.
  const items = parts.flat()
  const replaced = new Set(
    items.flatMap((part) =>
      part.kind === 'override' && part.item.kind === 'data' ? [part.item.id] : [],
    ),
  )
  return define(
    id,
    base,
    items.map((part) =>
      id !== base.id &&
      part.kind === 'override' &&
      part.item.kind === 'values' &&
      replaced.has(part.item.component)
        ? part.item
        : part,
    ),
  )
}
export const ref = (id: string) => data({ kind: 'ref', target: 'entity', id })
