import { checkTree, freeze } from '../../declarations.js'
import type { Game } from '../../composition/schema.js'
import { fail, record } from './contracts.js'
import type {
  AttributeDefinition,
  EffectData,
  AbilityData,
  Definition,
  Magnitude,
  Modifier,
  Stacking,
  SetData,
} from './definitions.js'
import type { GameplayContent } from './link.js'
import type { CastStep } from './program.js'
import { tag } from './tags.js'

type Entry<T, K extends keyof T> = Pick<T, K> & Partial<Omit<T, K>>
export type AttributeSpec = Entry<AttributeDefinition, 'id' | 'base'>
export type EffectSpec = Partial<Omit<EffectData, 'modifiers' | 'stacking' | 'duration' | 'period'>> & {
  readonly modifiers?: readonly Entry<Modifier, 'operation' | 'attribute' | 'magnitude'>[]
  readonly stacking?: Entry<Stacking, 'grouping'>
  readonly duration?: number | Magnitude
  readonly period?: number | Magnitude
}
/** Conditions, costs, cooldown and triggers of an ability declared with `cast`. */
export type CastSpec = Partial<Omit<AbilityData, 'implementation' | 'parameters'>>
type KitSpec = Partial<Pick<SetData, 'attributes' | 'tags'>> & {
  abilities?: readonly Entry<SetData['abilities'][number], 'definition'>[]
  effects?: readonly Entry<SetData['effects'][number], 'definition'>[]
}
function define<K extends Definition['kind'], T>(kind: K, id: string, data: T) {
  checkTree(data)
  return freeze({ schemaVersion: 1 as const, kind, id: tag(id), data: structuredClone(data) })
}
/** A fixed amount, where a magnitude may also read an attribute or a caller's value. */
export const scalar = (value: number): Magnitude => ({ kind: 'Scalar', value })
/** Declare the attributes an actor starts with, such as Health with its base, min and max. */
export const attributeSet = (id: string, ...attributes: AttributeSpec[]) =>
  define('AttributeSet', id, { attributes })
/** Declare abilities, effects, attributes and tags that are given and removed together. */
export const abilitySet = (id: string, data: KitSpec) => define('AbilitySet', id, data)
/** Declare an effect: attribute changes, granted tags and removals. Without a duration it
 * happens once; with one it ends by itself. */
export function effect(id: string, data: EffectSpec) {
  const { duration, period, ...rest } = data
  return define('Effect', id, {
    durationType: duration === undefined ? 'Instant' : 'Duration',
    ...rest,
    ...(duration !== undefined
      ? { duration: typeof duration === 'number' ? scalar(duration) : duration }
      : {}),
    ...(period !== undefined ? { period: typeof period === 'number' ? scalar(period) : period } : {}),
  })
}
/** A signed contribution to an attribute. A period makes it a repeated
 * transaction; a duration alone makes the contribution reversible. */
export const contribution = (
  id: string,
  attribute: string,
  amount: number | Magnitude,
  spec: Omit<EffectSpec, 'modifiers'> = {},
) =>
  effect(id, {
    ...spec,
    modifiers: [
      { attribute, operation: 'Add', magnitude: typeof amount === 'number' ? scalar(amount) : amount },
    ],
  })
/** Declare an ability as steps that run in order. Steps are data such as `{ op: 'commit',
 * key }` and `{ op: 'apply', effect, to }`; costs and the cooldown are taken only by a
 * commit step. */
export function cast(id: string, spec: CastSpec, ...steps: CastStep[]) {
  const requiresTarget = steps.some((step) => step.op === 'apply' && step.to === 'target')
  return define('Ability', id, {
    requiresTarget,
    ...spec,
    implementation: {
      kind: 'Ability' as const,
      id: 'everlight.sequence',
      version: 1 as const,
      parameters: { steps },
    },
  })
}
export type AbilityAddress = { kind: Definition['kind']; id?: string }
export type AbilityEdit = { path: readonly (string | number)[] } & (
  { op: 'add' | 'replace'; value: unknown } | { op: 'remove' }
)
function select(source: GameplayContent, address: AbilityAddress) {
  const hits = source.definitions
    .map((d) => record(d))
    .filter((d) => d.kind === address.kind && (address.id === undefined || d.id === address.id))
  if (hits.length !== 1) fail(hits.length ? 'AmbiguousDefinition' : 'UnknownDefinition', address.id)
  return hits[0]
}
function edit(data: unknown, change: AbilityEdit) {
  const path = change.path
  const invalid = (): never => fail('InvalidEdit', path.join('.'))
  if (!path.length) invalid()
  for (const [i, key] of path.entries()) {
    if (Array.isArray(data)) {
      if (
        typeof key !== 'number' ||
        !Number.isSafeInteger(key) ||
        key < 0 ||
        key > data.length ||
        (key === data.length && (change.op !== 'add' || i !== path.length - 1))
      )
        return invalid()
      if (i < path.length - 1) data = data[key]
      else if (change.op === 'remove') data.splice(key, 1)
      else data.splice(key, Number(change.op === 'replace'), structuredClone(change.value))
    } else {
      if (
        typeof key !== 'string' ||
        ['__proto__', 'prototype', 'constructor'].includes(key) ||
        !data ||
        typeof data !== 'object'
      )
        return invalid()
      const target = record(data)
      if (Object.hasOwn(target, key) === (i === path.length - 1 && change.op === 'add')) return invalid()
      if (i < path.length - 1) data = target[key]
      else if (change.op === 'remove') delete target[key]
      else target[key] = structuredClone(change.value)
    }
  }
}
/** Addresses are relative to data. Add/remove/replace evaluate in order.
 * The input and previous derivatives remain executable in the same plan. */
export function deriveAbility(
  source: GameplayContent,
  address: AbilityAddress,
  id: string,
  ...edits: AbilityEdit[]
): GameplayContent {
  checkTree(source)
  checkTree(edits)
  const parent = select(source, address)
  if (source.definitions.some((d) => record(d).kind === address.kind && record(d).id === id))
    fail('DuplicateDefinition', id)
  const data = structuredClone(parent.data)
  for (const change of edits) edit(data, change)
  const entry = define(address.kind, id, data)
  const origin = { kind: address.kind, id, from: tag(parent.id), paths: edits.map((e) => [...e.path]) }
  return freeze(
    structuredClone({
      ...source,
      definitions: [...source.definitions, entry],
      origins: [...(source.origins ?? []), origin],
    }),
  )
}
export function inspectAbility(source: GameplayContent | Game, address: AbilityAddress) {
  const content =
    'definitions' in source
      ? source
      : (source.processors?.find((p) => p.id === 'Gameplay')?.parameters as GameplayContent | undefined)
  if (!content) fail('MissingGameplay')
  const definition = select(content, address)
  const ancestors = []
  const visited = new Set<string>()
  let id = tag(definition.id)
  for (;;) {
    if (visited.has(id)) fail('CircularOrigin', id)
    visited.add(id)
    const parent = content.origins?.find((o) => o.kind === address.kind && o.id === id)
    if (!parent) break
    ancestors.push(parent)
    id = parent.from
  }
  return freeze(structuredClone({ definition, ancestors, root: id }))
}
