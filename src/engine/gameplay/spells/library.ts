import { checkTree, freeze, member, sameData } from '../../declarations.js'
import { attempt } from '../../result.js'
import type { GameplayContent } from '../abilities/link.js'
import { Effects } from './effects.js'
import { checked, problem, readAbility, schema, type Ability, type Recipe } from './model.js'
import { lowerAbility } from './program.js'

export type Library = Required<
  Pick<GameplayContent, 'definitions' | 'profiles' | 'origins' | 'scheduling'>
>

/** Linkable with the same gameplay processor as hand-authored casts and
 * extension implementations. Identical inline effects share one identity. */
function build(inputs: readonly unknown[], existing?: ReadonlyMap<string, unknown>): Library {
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
  effects.validate()
  for (const { id, origin } of effects.recipes()) {
    if (origin && (effects.definitions.has(origin.from) || existing?.has('Effect.' + origin.from)))
      origins.push({ kind: 'Effect', id, ...origin })
  }
  for (const { id, origin } of abilities.values()) {
    if (origin && (abilities.has(origin.from) || existing?.has('Ability.' + origin.from)))
      origins.push({ kind: 'Ability', id, ...origin })
  }
  const result: Library = {
    scheduling: 'deadlines',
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

function identity(entry: unknown) {
  const kind = member(entry, 'kind'),
    id = member(entry, 'id')
  return typeof kind === 'string' && typeof id === 'string' ? kind + '.' + id : undefined
}
function index(entries: readonly unknown[]) {
  const byId = new Map<string, unknown>()
  for (const entry of entries) {
    const key = identity(entry)
    if (key) byId.set(key, entry)
  }
  return byId
}
/** Adding a derivative to an existing library is the same operation as
 * loading it with its parent. Never overwrite a conflicting declaration. */
function additions<T>(existing: ReadonlyMap<string, unknown>, entries: readonly T[], field: string) {
  return entries.filter((entry, i) => {
    const key = identity(entry)
    if (!key || !existing.has(key)) return true
    if (!sameData(existing.get(key), entry))
      problem('DefinitionConflict', [field, i], 'Conflicting ' + field + ' entry ' + key)
    return false
  })
}
export function install(content: GameplayContent, ...recipes: Recipe[]): GameplayContent {
  checkTree(content)
  const base = structuredClone(content)
  const definitions = index(base.definitions),
    origins = base.origins ?? []
  const result = build(recipes, definitions)
  const merged = {
    ...base,
    scheduling: base.scheduling ?? result.scheduling,
    definitions: [...base.definitions, ...additions(definitions, result.definitions, 'definitions')],
    profiles: [...new Set([...(base.profiles ?? []), ...result.profiles])],
    origins: [...origins, ...additions(index(origins), result.origins, 'origins')],
  }
  checkTree(merged)
  return freeze(merged)
}

export function inspect(input: Ability) {
  const recipe = readAbility(input)
  const effects = new Effects()
  const { definition, instructions } = lowerAbility(recipe, effects, [])
  effects.validate()
  return freeze({ recipe, definition, instructions, effects: [...effects.definitions.values()] })
}
