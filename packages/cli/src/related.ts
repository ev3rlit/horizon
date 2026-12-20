import { z } from 'zod'
import { gameSchema, type GamePlan, type Simulation } from './core.js'
import { locationSchema } from './locations.js'
import { reject } from './protocol.js'

const entity = gameSchema.shape.entities.element.shape
const link = entity.relations.unwrap().element.shape
export const edge = z.strictObject({
  from: entity.id,
  relation: link.id,
  to: link.to,
  path: locationSchema.shape.path,
  fields: link.fields,
})
const roles = z.array(entity.id).min(1).max(128)
export const relatedFields = {
  related: z
    .strictObject({ entity: entity.id, relation: link.id, reverse: z.boolean().optional() })
    .optional(),
  include: roles.optional(),
}
type Related = z.output<z.ZodObject<typeof relatedFields>>

/** A declared role can have no edges. Undeclared single links in the game
 * graph are also addressable by their role name. */
export function relationNames(plan: Pick<GamePlan, 'ir' | 'graph'>) {
  const names = new Set<string>()
  for (const type of plan.ir.relationTypes ?? []) {
    names.add(type.id)
    if (type.inverse) names.add(type.inverse)
  }
  for (const edge of plan.graph.relations) names.add(edge.relation)
  return [...names]
}

export function relations(
  run: Simulation,
  query: Related & { named?: string },
  entities: ReadonlySet<string>,
) {
  const { related, include = [], named } = query
  const known = new Set(related || include.length ? relationNames(run) : [])
  const rows = named ? new Map(run.rows(named).map((row) => [row.id, row.relations])) : undefined
  let adjacent: Set<string> | undefined
  if (related) {
    if (!entities.has(related.entity))
      reject('entity.missing', ['arguments', 'relatedTo'], '출발 엔티티가 없습니다.', {
        id: related.entity,
      })
    if (!known.has(related.relation))
      reject('query.relation', ['arguments', 'relation'], '게임에 이 관계가 없습니다.', related)
    adjacent = new Set(
      run
        .relations(related.entity, related.relation, related.reverse)
        .map((edge) => (edge.from === related.entity ? edge.to : edge.from)),
    )
  }
  for (const [i, relation] of include.entries()) {
    if (!known.has(relation))
      reject('query.relation', ['arguments', 'include', i], '게임에 이 관계가 없습니다.', { relation })
  }
  return {
    match(ids: string[]) {
      const order = rows?.keys() ?? adjacent
      if (!order) return ids
      const candidates = new Set(ids)
      // A named query has already evaluated its order and limit. Otherwise
      // use the engine's adjacent-edge order, including for an inverse role.
      return Array.from(order).filter((id) => candidates.has(id) && (!adjacent || adjacent.has(id)))
    },
    project(id: string) {
      if (!include.length && !rows) return {}
      const entries = new Map(Object.entries(rows?.get(id) ?? {}))
      for (const role of include) if (!entries.has(role)) entries.set(role, run.relations(id, role))
      return entries.size ? { relations: Object.fromEntries(entries) } : {}
    },
  }
}
