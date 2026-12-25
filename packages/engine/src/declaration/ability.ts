/**
 * Define a named ability as effects, grant it to an entity and activate it from outside. For
 * cooldowns, costs, targeting and combat use gameplay.
 * @module
 */
import { z } from 'zod'
import * as dsl from '../composition/dsl.js'
import { conditionSchema, ruleSchema, type Rule, type Effect } from '../composition/schema.js'
import { id } from '../identifier.js'
import { freeze } from '../declarations.js'
import { check, data, invalid } from './data.js'
import { post } from './event.js'
import type { WorldRef } from './schema.js'

// Lower a reusable ability to an ordinary named event rule. This leaves
// ownership, timers, access analysis and snapshot semantics with Game.
export const definitionSchema = z.strictObject({
  kind: z.literal('ability'),
  id,
  effects: ruleSchema.shape.effects,
})
export type Definition = z.infer<typeof definitionSchema>
export function define(name: string, ...parts: dsl.Part<Effect | Rule>[]): Definition {
  check(parts)
  const effects = parts.flat().map((part, index) => {
    if (part.kind !== 'when') return part
    const rule = ruleSchema.parse(part)
    const condition = conditionSchema.safeParse(rule.trigger)
    if (!condition.success || rule.id || rule.access || rule.ports) invalid('guard', ['parts', index])
    return dsl.guard(condition.data, rule.effects)
  })
  return freeze(definitionSchema.parse({ kind: 'ability', id: name, effects }))
}
export function grant(input: Definition) {
  check(input)
  const ability = definitionSchema.parse(input)
  return data(dsl.rule(ability.id, dsl.when(dsl.event(ability.id), ability.effects)))
}
export const activate = (target: WorldRef, name: string, entity?: string) =>
  post(target, name, 1, entity)
