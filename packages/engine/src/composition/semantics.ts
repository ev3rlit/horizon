import { freeze } from '../declarations.js'
import type { SourcePath } from '../result.js'
import type { Count, Game, Location } from './schema.js'
import { accessWalker } from './access.js'
import type { GamePlan } from './simulation.js'

/** Return a compiled game in one canonical form, for comparison. Normalize the compiled, detached
 * declaration. The linker already hoists embedded EML definitions and validates references and
 * defaults. Only erase optional empty collections and explicit defaults at known schema sites.
 * Qualify local references on concrete rows. System and template owners are late-bound, and
 * opaque primitive options must stay untouched. Never reorder a rule, handler, field, operand or
 * opaque extension option. */
export function normalizeGame({ ir }: GamePlan): Game {
  const game = structuredClone(ir)
  for (const row of game.entities) {
    if (!row.relations?.length) delete row.relations
    if (!row.omit?.length) delete row.omit
    if (!row.bases?.length) delete row.bases
    if (row.values && !Object.keys(row.values).length) delete row.values
    const qualify = (node: Location | Count) => {
      if (node.kind !== 'related') node.entity ??= row.id
    }
    const access = accessWalker({ read: qualify, write: qualify, relation: qualify })
    for (const component of row.components)
      if (component.kind === 'derive') access.inspect(component.value, [])
    for (const rule of row.rules) access.rule(rule, [])
  }
  for (const system of game.systems) if (!system.allowEmpty) delete system.allowEmpty
  if (!game.queries?.length) delete game.queries
  if (!game.relationTypes?.length) delete game.relationTypes
  if (game.types && !Object.keys(game.types).length) delete game.types
  if (game.functions && !Object.keys(game.functions).length) delete game.functions
  if (game.templates && !Object.keys(game.templates).length) delete game.templates
  return freeze(game)
}

function difference(a: unknown, b: unknown, path: SourcePath): SourcePath | undefined {
  if (a === b) return
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return path
  const keys = Object.keys(a)
  // A struct's order can affect validation and slots. Options belong to
  // the registered operation and its binder may inspect key order.
  const ordered = path.at(-1) === 'fields' || path.includes('options')
  const other = Object.keys(b)
  for (const [index, key] of keys.entries()) {
    const at = [...path, Array.isArray(a) ? index : key]
    if (!Object.hasOwn(b, key) || (ordered && other[index] !== key)) return at
    const changed = difference(Reflect.get(a, key), Reflect.get(b, key), at)
    if (changed) return changed
  }
  if (other.length !== keys.length) {
    const extra = other.find((key) => !Object.hasOwn(a, key))!
    return [...path, Array.isArray(b) ? Number(extra) : extra]
  }
}

/** Structural equivalence under the same operation registry and version
 * contracts. A differing declaration is not proof of differing behavior. */
export function compareGames(left: GamePlan, right: GamePlan) {
  const path = left === right ? undefined : difference(normalizeGame(left), normalizeGame(right), [])
  return path ? freeze({ equal: false as const, path }) : Object.freeze({ equal: true as const })
}
