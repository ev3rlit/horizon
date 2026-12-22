import { checkTree, freeze } from '../../declarations.js'
import { attempt } from '../../result.js'
import type { GameplayContent } from '../abilities/link.js'
import { Effects } from './effects.js'
import { checked, problem, readAbility, schema, type Ability, type Recipe } from './model.js'
import { lowerAbility } from './program.js'

export type Library = Required<Pick<GameplayContent, 'definitions' | 'profiles' | 'origins'>>

/** Linkable with the same gameplay processor as hand-authored casts and
 * extension implementations. Identical inline effects share one identity. */
function build(inputs: readonly unknown[]): Library {
  checkTree(inputs)
  const effects = new Effects(),
    abilities = new Map<string, Ability>()
  const definitions: unknown[] = []
  let compensation = false
  for (const [i, input] of inputs.entries()) {
    const recipe = checked(schema, input, [i])
    if (recipe.kind === 'effect') {
      effects.add(recipe, [i])
      continue
    }
    if (abilities.has(recipe.id))
      problem('DuplicateAbility', [i, 'id'], 'Duplicate ability ' + recipe.id)
    if (recipe.origin?.from === recipe.id)
      problem('CircularOrigin', [i, 'origin', 'from'], 'An ability cannot derive from itself')
    abilities.set(recipe.id, recipe)
    const result = lowerAbility(recipe, effects, [i])
    definitions.push(result.definition)
    compensation ||= result.compensate
  }
  const origins: Library['origins'][number][] = []
  for (const { id, origin } of abilities.values()) {
    if (origin && abilities.has(origin.from)) origins.push({ kind: 'Ability', id, ...origin })
  }
  const result: Library = {
    definitions: [...effects.definitions.values(), ...definitions],
    profiles: compensation ? ['gas.bonus-then-base'] : [],
    origins,
  }
  checkTree(result)
  return freeze(result)
}
export const library = (...recipes: Recipe[]) => build(recipes)
export const libraryResult = (...inputs: unknown[]) =>
  attempt(() => build(inputs), 'compile', 'spells.invalid')

export function install(content: GameplayContent, ...recipes: Recipe[]): GameplayContent {
  checkTree(content)
  const result = library(...recipes)
  const base = structuredClone(content)
  return freeze({
    ...base,
    definitions: [...base.definitions, ...result.definitions],
    profiles: [...new Set([...(base.profiles ?? []), ...result.profiles])],
    origins: [...(base.origins ?? []), ...result.origins],
  })
}

export function inspect(input: Ability) {
  const recipe = readAbility(input)
  const effects = new Effects()
  const { definition, instructions } = lowerAbility(recipe, effects, [])
  return freeze({ recipe, definition, instructions, effects: [...effects.definitions.values()] })
}
