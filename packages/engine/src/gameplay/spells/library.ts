import { checkTree, freeze, member, sameData } from '../../declarations.js'
import { attempt, type SourcePath } from '../../result.js'
import type { abilitySet, attributeSet } from '../abilities/authoring.js'
import type { GameplayContent } from '../abilities/link.js'
import { Effects } from './effects.js'
import { checked, problem, readAbility, schema, type Ability, type Recipe } from './model.js'
import { lowerAbility } from './program.js'

export type Library = Required<
  Pick<GameplayContent, 'definitions' | 'profiles' | 'origins' | 'scheduling'>
>
export type CatalogEntry = Recipe | ReturnType<typeof abilitySet | typeof attributeSet>
export type Catalog = Pick<GameplayContent, 'definitions' | 'profiles' | 'origins'>

/** Linkable with the same gameplay processor as hand-authored casts and
 * extension implementations. Identical inline effects share one identity. */
function build(
  inputs: readonly unknown[],
  existing?: ReadonlyMap<string, unknown>,
  ordered = false,
): Library {
  checkTree(inputs)
  const definitions: unknown[] = []
  const abilities = new Map<string, Ability>()
  const explicit = ordered
    ? new Set(inputs.filter((x) => member(x, 'kind') === 'effect').map((x) => member(x, 'id')))
    : undefined
  const effects = new Effects(
    explicit
      ? (entry) => {
          if (!explicit.has(entry.id)) definitions.push(entry)
        }
      : undefined,
  )
  let compensation = false
  for (const [i, input] of inputs.entries()) {
    const kind = member(input, 'kind')
    if (ordered && (kind === 'AbilitySet' || kind === 'AttributeSet')) {
      definitions.push(structuredClone(input))
      continue
    }
    const recipe = checked(schema, input, [i])
    if (recipe.kind === 'effect') {
      effects.add(recipe, [i])
      if (explicit?.delete(recipe.id)) definitions.push(effects.definitions.get(recipe.id))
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
    definitions: ordered ? definitions : [...effects.definitions.values(), ...definitions],
    profiles: compensation ? ['gas.bonus-then-base'] : [],
    origins,
  }
  checkTree(result)
  return freeze(result)
}
export const library = (...recipes: Recipe[]) => build(recipes)
export const libraryResult = (...inputs: unknown[]) =>
  attempt(() => build(inputs), 'compile', 'spells.invalid')

// A catalog records addresses in definition data, just like deriveAbility.
// Compare emitted data, since one edit may expand into many instructions.
// The recipe and inspect() still expose the original authoring paths.
function changedFields(parent: unknown, child: unknown): SourcePath[] {
  const paths: SourcePath[] = []
  function visit(a: unknown, b: unknown, path: SourcePath) {
    if (a === b) return
    if (
      a &&
      b &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      Array.isArray(a) === Array.isArray(b)
    ) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        visit(member(a, key), member(b, key), [...path, Array.isArray(a) ? Number(key) : key])
    } else paths.push(path)
  }
  visit(member(parent, 'data'), member(child, 'data'), [])
  return paths
}
type Origin = Library['origins'][number]
function emittedOrigin(origin: Origin, definitions: ReadonlyMap<string, unknown>): Origin {
  const key = origin.kind + '.'
  const paths = changedFields(definitions.get(key + origin.from), definitions.get(key + origin.id))
  return { ...origin, paths }
}
/** Preserve explicit declaration order and leave the clock to the host.
 * Shared inline effects without their own slot precede the first user. */
export function catalog(...entries: CatalogEntry[]): Catalog {
  const { definitions, profiles, origins } = build(entries, undefined, true)
  const table = index(definitions)
  const result = {
    definitions,
    ...(profiles.length && { profiles }),
    ...(origins.length && { origins: origins.map((origin) => emittedOrigin(origin, table)) }),
  }
  checkTree(result)
  return freeze(result)
}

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
  const ancestors = index(origins)
  // A catalog may already describe an identical derivative in emitted
  // coordinates. Accept that exact projection without changing its paths.
  const sources = result.origins.map((origin) => {
    const key = origin.kind + '.'
    const previous = ancestors.get(key + origin.id)
    if (!previous || sameData(previous, origin)) return origin
    if (!definitions.has(key + origin.id) || !definitions.has(key + origin.from)) return origin
    return emittedOrigin(origin, definitions)
  })
  const merged = {
    ...base,
    scheduling: base.scheduling ?? result.scheduling,
    definitions: [...base.definitions, ...additions(definitions, result.definitions, 'definitions')],
    profiles: [...new Set([...(base.profiles ?? []), ...result.profiles])],
    origins: [...origins, ...additions(ancestors, sources, 'origins')],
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
