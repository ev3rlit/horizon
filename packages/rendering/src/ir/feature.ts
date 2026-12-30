import { compact, freeze } from './data'
import { fail } from './fault'
import { feature, type Change, type FeatureOptions, type FeaturePart } from './compose'
import { violation } from './parameters'
import type { Capability, Feature, Id, Implementation, Input, Parameter, Read, Update } from './types'

type Common = Readonly<{ unit?: string }>
type Bounds = Common & Readonly<{ minimum?: number; maximum?: number }>
/** Constructors of feature parameters: a default, what it means and its allowed values. */
export const parameter = {
  number: (value: number, description: string, bounds: Bounds = {}) =>
    freeze(compact({ type: 'number' as const, value, description, ...bounds })),
  integer: (value: number, description: string, bounds: Bounds = {}) =>
    freeze(compact({ type: 'integer' as const, value, description, ...bounds })),
  boolean: (value: boolean, description: string) =>
    freeze({ type: 'boolean' as const, value, description }),
  choice: <const C extends readonly (string | number)[]>(
    value: C[number],
    choices: C,
    description: string,
    options: Common = {},
  ) => freeze(compact({ type: 'choice' as const, value, description, choices, ...options })),
  /** Free text, such as a declaration that the host reads as well. */
  text: (value: string, description: string) => freeze({ type: 'text' as const, value, description }),
  /** Linear RGB, or RGB and alpha. */
  color: (value: readonly number[], description: string) =>
    freeze({ type: 'color' as const, value, description }),
  vector: (value: readonly number[], description: string, bounds: Bounds = {}) =>
    freeze(compact({ type: 'vector' as const, value, description, ...bounds })),
} as const

export type Parameters = Readonly<Record<string, Parameter>>
type ValueOf<P extends Parameter> = P extends { type: 'number' | 'integer' }
  ? number
  : P extends { type: 'boolean' }
    ? boolean
    : P extends { type: 'text' }
      ? string
      : P extends { type: 'choice'; choices: readonly (infer C)[] }
        ? C
        : P extends { type: 'color' | 'vector' }
          ? readonly number[]
          : Parameter['value']
/** Options of a feature with every default filled in. */
export type Resolved<P extends Parameters> = Readonly<{ [K in keyof P]: ValueOf<P[K]> }>
export type Options<P extends Parameters> = Partial<Resolved<P>>

export type FeatureDefinition<P extends Parameters = Parameters> = ((options?: Options<P>) => Feature) &
  Readonly<{
    id: Id
    version: number
    category: string
    description: string
    parameters: P
    needs?: readonly Capability[]
    /** Build feature parts from fully resolved values. Call the definition itself to validate options and fill in defaults. */
    build: (options: Resolved<P>) => Change<FeaturePart>
  }>

const definitions = new WeakMap<Feature, FeatureDefinition>()

/** Defines a feature as a function of its options. The options are checked against the
 * parameters, defaults are filled in, and the values used are recorded in the feature. */
export function defineFeature<const P extends Parameters>(
  definition: FeatureOptions &
    Readonly<{ id: Id; parameters: P; build: (options: Resolved<P>) => Change<FeaturePart> }>,
): FeatureDefinition<P> {
  const { build, ...rest } = definition
  freeze(rest)
  const create = (options: Options<P> = {}): Feature => {
    const parameters = resolve(rest.id, rest.parameters, options)
    const values = Object.fromEntries(
      Object.entries(parameters).map(([key, item]) => [key, item.value]),
    ) as Resolved<P>
    const made = feature(rest.id, { ...rest, parameters }, build(freeze(values)))
    definitions.set(made, result as unknown as FeatureDefinition)
    return made
  }
  const { id, category, description, version = 1 } = definition
  const properties = {
    id,
    version,
    category,
    description,
    ...(definition.needs && { needs: definition.needs }),
    parameters: definition.parameters,
    build,
  }
  // `name` and `length` belong to functions, so the contract is attached explicitly.
  const result = Object.assign(create, properties) as FeatureDefinition<P>
  // A default that breaks its own bounds is a mistake of the author, not of the first user.
  resolve(id, definition.parameters, {})
  return Object.freeze(result)
}

/** Changes parameter values. A definition gets new defaults; a feature is built again with its
 * recorded values, which works only in the process that built it. */
export function withParameters<P extends Parameters>(
  target: FeatureDefinition<P>,
  values: Options<P>,
): FeatureDefinition<P>
export function withParameters(
  target: Feature,
  values: Readonly<Record<string, Parameter['value']>>,
): Feature
export function withParameters(target: object, options: object): unknown {
  const values = options as Readonly<Record<string, Parameter['value']>>
  if (typeof target === 'function') {
    const definition = target as FeatureDefinition
    const parameters = resolve(definition.id, definition.parameters, values)
    return defineFeature({ ...definition, parameters })
  }
  return rebuild(target as Feature, values)
}
function rebuild(target: Feature, values: Readonly<Record<string, Parameter['value']>>): Feature {
  const definition = definitions.get(target)
  if (!definition)
    fail(
      'definition',
      [target.id],
      `Feature ${target.id} was loaded from data or extended, so there is nothing to rebuild it with. Call its definition instead`,
      { feature: target.id },
      'validation',
    )
  const recorded = Object.fromEntries(
    Object.entries(target.parameters).map(([key, item]) => [key, item.value]),
  )
  return definition({ ...recorded, ...values })
}

function resolve(
  id: Id,
  parameters: Parameters,
  options: Readonly<Record<string, unknown>>,
): Record<string, Parameter> {
  for (const key of Object.keys(options))
    if (!Object.hasOwn(parameters, key))
      fail(
        'unknownParameter',
        [id, 'parameters', key],
        `Feature ${id} has no parameter ${key}`,
        { feature: id, parameter: key, known: Object.keys(parameters) },
        'validation',
      )
  return Object.fromEntries(
    Object.entries(parameters).map(([key, item]) => {
      const value = options[key] === undefined ? item.value : options[key]
      const problem = violation(item, value)
      if (problem)
        fail(
          'parameter',
          [id, 'parameters', key],
          `${id}.${key} ${problem}`,
          { feature: id, parameter: key, value: typeof value === 'number' ? String(value) : value },
          'validation',
        )
      return [key, freeze({ ...item, value: value as Parameter['value'] })]
    }),
  )
}

// ---------------------------------------------------------------- contract

export type FeatureContract = Readonly<{
  id: Id
  version: number
  category: string
  description: string
  /** Resources the feature reads but does not make. Without them it does not compile. */
  requires: readonly Id[]
  /** Resources it uses only when another feature supplies them. */
  optional: readonly Id[]
  /** Resources it declares and writes. */
  provides: readonly Id[]
  /** Resources of other features that it writes, with the stages it uses. */
  modifies: readonly Readonly<{ resource: Id; stages: readonly string[] }>[]
  parameters: Parameters
  slots: Readonly<{
    declares: readonly Id[]
    fills: readonly Id[]
    /** Slots and modules that its shaders use and other features declare. */
    uses: readonly Id[]
  }>
  /** Values that the host has to supply. */
  inputs: readonly Id[]
  /** Capabilities that every implementation needs. */
  capabilities: readonly Capability[]
  implementations: readonly Readonly<{
    id: string
    needs: readonly Capability[]
    passes: readonly Id[]
  }>[]
  views: readonly Id[]
  levers: readonly Id[]
}>

const sorted = <T extends string>(items: Iterable<T>): T[] => [...new Set(items)].sort()
/** Capabilities that an implementation needs. A compute pass that does not name its own needs
 * makes the whole implementation need them; one that does is left out when they are missing. */
export function needsOf(implementation: Implementation): Capability[] {
  const implied = (implementation.passes ?? []).flatMap((pass): Capability[] =>
    pass.type === 'compute' && !pass.needs?.includes('compute') ? ['compute'] : [],
  )
  return sorted([...(implementation.needs ?? []), ...implied])
}

/** Collects every host input that a piece of a document refers to. */
export function inputsOf(value: unknown, found = new Set<Id>()): Set<Id> {
  if (typeof value !== 'object' || value === null) return found
  if ((value as Update).kind === 'onChange' && 'inputs' in value)
    for (const id of value.inputs as readonly Id[]) found.add(id)
  else if ((value as Input).kind === 'input') found.add((value as Input).id)
  else for (const item of Object.values(value)) inputsOf(item, found)
  return found
}

/** Lists the contract of a feature: what it requires, provides, and can be asked for. It is
 * extracted from the passes, so it cannot disagree with what the feature does. */
export function describeFeature(target: Feature | (() => Feature)): FeatureContract {
  const item = typeof target === 'function' ? target() : target
  const all = item.implementations
  const passes = all.flatMap((part) => part.passes ?? [])
  const modules = all.flatMap((part) => part.modules ?? [])
  const slots = all.flatMap((part) => part.slots ?? [])
  const declared = new Set(all.flatMap((part) => part.resources ?? []).map((part) => part.id))
  const written = new Map<Id, Set<string>>()
  const required = new Set<Id>()
  const optional = new Set<Id>()
  const reads = (list: readonly Read[] = []) => {
    for (const access of list) (access.optional ? optional : required).add(access.resource)
  }
  const writes = (resource: Id, stage?: string) => {
    const stages = written.get(resource) ?? new Set()
    if (stage) stages.add(stage)
    written.set(resource, stages)
  }
  const uses = new Set<Id>()
  for (const module of modules) {
    reads(module.reads)
    module.uses?.forEach((id) => uses.add(id))
  }
  for (const slot of slots) slot.uses?.forEach((id) => uses.add(id))
  for (const pass of passes) {
    reads(pass.reads)
    for (const access of pass.writes ?? []) writes(access.resource, access.stage)
    if ('program' in pass) pass.program.uses?.forEach((id) => uses.add(id))
    if (pass.type === 'copy' || pass.type === 'readback' || pass.type === 'present')
      required.add(pass.from)
    if (pass.type === 'copy') writes(pass.to)
    if (pass.type === 'raster') {
      if (pass.depth?.write === false) required.add(pass.depth.resource)
      else if (pass.depth) writes(pass.depth.resource, pass.depth.stage)
      for (const vertices of pass.vertices ?? []) required.add(vertices.buffer)
      if (pass.indices) required.add(pass.indices)
      if ('args' in pass.draw) required.add(pass.draw.args)
    }
    if (pass.type === 'compute' && 'indirect' in pass.workgroups) required.add(pass.workgroups.indirect)
  }
  const own = new Set([...modules, ...slots].map((part) => part.id))
  const made = [...declared].filter((id) => written.has(id))
  const needs = all.map(needsOf)
  const foreign = (ids: Iterable<Id>) => sorted([...ids].filter((id) => !declared.has(id)))
  const requires = foreign(required)
  return freeze({
    id: item.id,
    version: item.version,
    category: item.category,
    description: item.description,
    requires,
    optional: foreign(optional).filter((id) => !requires.includes(id)),
    provides: sorted(made),
    modifies: foreign(written.keys()).map((resource) => ({
      resource,
      stages: [...(written.get(resource) ?? [])],
    })),
    parameters: item.parameters,
    slots: {
      declares: sorted(slots.map((slot) => slot.id)),
      fills: sorted(modules.flatMap((module) => module.fills ?? [])),
      uses: sorted([...uses].filter((id) => !own.has(id))),
    },
    inputs: sorted(inputsOf(all)),
    capabilities: sorted(needs[0].filter((need) => needs.every((list) => list.includes(need)))),
    implementations: all.map((part, i) => ({
      id: part.id,
      needs: needs[i],
      passes: (part.passes ?? []).map((pass) => pass.id),
    })),
    views: sorted(all.flatMap((part) => part.views ?? []).map((view) => view.id)),
    levers: sorted(all.flatMap((part) => part.levers ?? []).map((lever) => lever.id)),
  })
}
