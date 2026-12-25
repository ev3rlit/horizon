import { array, fail, freeze, keys, record } from './contracts.js'
import { evaluateQuery, matches, query, type TagQuery } from './tags.js'
import type { AbilityDefinition } from './definitions.js'
export interface TagRelationshipInput {
  readonly abilityQuery: unknown
  readonly requirements?: unknown
  readonly cancelQuery?: unknown
  readonly blockQuery?: unknown
  readonly cancelWhenOwnerGainsTags?: unknown
}
export interface TagRelationship {
  readonly abilityQuery: TagQuery
  readonly requirements: TagQuery
  readonly cancelQuery: TagQuery
  readonly blockQuery: TagQuery
  readonly cancelWhenOwnerGainsTags: TagQuery
}
export function relationships(input: readonly TagRelationshipInput[] = []): readonly TagRelationship[] {
  return freeze(
    array(input).map((value) => {
      const r = record(value)
      keys(r, ['abilityQuery', 'requirements', 'cancelQuery', 'blockQuery', 'cancelWhenOwnerGainsTags'])
      if (r.abilityQuery === undefined) fail('MissingAbilityQuery')
      return {
        abilityQuery: query(r.abilityQuery),
        requirements: query(r.requirements),
        cancelQuery: query(r.cancelQuery ?? { op: 'Any' }),
        blockQuery: query(r.blockQuery ?? { op: 'Any' }),
        cancelWhenOwnerGainsTags: query(r.cancelWhenOwnerGainsTags ?? { op: 'Any' }),
      }
    }),
  )
}
export function abilityMatches(definition: AbilityDefinition, q: TagQuery): boolean {
  return evaluateQuery(q, (t) =>
    [definition.id, ...definition.data.assetTags].some((owned) => matches(owned, t)),
  )
}
export function mappedRelationships(
  definition: AbilityDefinition,
  mappings: readonly TagRelationship[],
): readonly TagRelationship[] {
  return mappings.filter((r) => abilityMatches(definition, r.abilityQuery))
}
