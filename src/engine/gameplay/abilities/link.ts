import { calculationDependencies } from './inspection.js'
import { sequenceAbility } from './program.js'
import { bodySchema, type BodyBinding } from './area.js'
import type { AbilityContinuation } from './suspension.js'
import type { ProcessorDependencies } from '../../composition/processor.js'
import { z } from 'zod'
import { EngineFault, issue, type SourcePath } from '../../result.js'
import { checkTree } from '../../declarations.js'
import { referenceSchema, type Ref, type DataValue, type Game } from '../../composition/schema.js'
import { CommandError, fail, synchronous, record } from './contracts.js'
import { DefinitionRegistry, type AttributeDefinition } from './definitions.js'
import { AttributeModel } from './attributes.js'
import { Calculations, type CalculationExtensions } from './extensions.js'
import { extensionId } from './tags.js'
import { createGasProfiles, GAS_PROFILES, type GasProfile } from './profiles/index.js'
import type { AbilityRegistration, AbilityImplementation, SessionOptions } from './runtime.js'

export type Implementations = Readonly<Record<string, AbilityImplementation | AbilityRegistration>>
export type GameplayContent = {
  definitions: readonly unknown[]
  /** Existing content samples the host clock. Deadline mode also wakes
   * the same simulation at the next active effect or task boundary. */
  scheduling?: 'sample' | 'deadlines'
  profiles?: readonly GasProfile[]
  actors?: readonly {
    id: string
    attributes: readonly string[]
    body?: BodyBinding
    grants?: readonly string[]
    sets?: readonly string[]
    timeOrder?: number
  }[]
  samples?: readonly { signal: Ref; actor: string; attribute: string; missing?: number }[]
  inputs?: readonly { entity: string; output: string; actor: string; event: string }[]
  random?: 'simulation'
  origins?: readonly {
    kind: string
    id: string
    from: string
    paths: readonly (readonly (string | number)[])[]
  }[]
}
const name = z.string().min(1)
const dependencySchema = z.strictObject({
  reads: z.array(name),
  writes: z.array(name),
  emits: z.array(name),
})
const content = z.strictObject({
  definitions: z.array(z.unknown()),
  scheduling: z.enum(['sample', 'deadlines']).default('sample'),
  profiles: z.array(z.enum(GAS_PROFILES)).default([]),
  actors: z
    .array(
      z.strictObject({
        id: name,
        attributes: z.array(name),
        body: bodySchema.optional(),
        grants: z.array(name).default([]),
        sets: z.array(name).default([]),
        timeOrder: z.int().default(0),
      }),
    )
    .default([]),
  samples: z
    .array(
      z.strictObject({
        signal: referenceSchema.required({ entity: true }),
        actor: name,
        attribute: name,
        missing: z.number().optional(),
      }),
    )
    .default([]),
  inputs: z.array(z.strictObject({ entity: name, output: name, actor: name, event: name })).default([]),
  random: z.literal('simulation').optional(),
  origins: z
    .array(
      z.strictObject({
        kind: name,
        id: name,
        from: name,
        paths: z.array(z.array(z.union([name, z.int().nonnegative()]))),
      }),
    )
    .default([]),
})

/** The IR holds only values. Host code is supplied separately at link time. */
export function gameplay(data: GameplayContent): Game {
  checkTree(data)
  return {
    version: 1,
    entities: [],
    systems: [],
    processors: [{ id: 'Gameplay', version: 1, parameters: z.json().parse(data) }],
  }
}
function combine<T>(a: Record<string, T>, b: Record<string, T>) {
  for (const id of Object.keys(b)) if (Object.hasOwn(a, id)) fail('DuplicateExtension', id)
  return { ...a, ...b }
}
function mergeExtensions(base: CalculationExtensions, user: CalculationExtensions = {}) {
  const merged: CalculationExtensions = {}
  for (const group of new Set([
    ...Object.keys(base),
    ...Object.keys(user),
  ] as (keyof CalculationExtensions)[]))
    Object.assign(merged, { [group]: combine<unknown>(base[group] ?? {}, user[group] ?? {}) })
  return merged
}
function linkImplementations(
  definitions: DefinitionRegistry,
  implementations: Implementations,
  options: SessionOptions,
) {
  for (const [id, implementation] of Object.entries(implementations)) {
    extensionId(id)
    if (
      typeof implementation !== 'function' &&
      (!implementation ||
        typeof implementation.execute !== 'function' ||
        typeof implementation.validate !== 'function')
    )
      fail('InvalidCallback')
  }
  const continuations = new Map<string, AbilityContinuation>()
  for (const [id, item] of Object.entries(implementations)) {
    if (typeof item !== 'function' && item.continuation)
      continuations.set(id, {
        requiresWait: item.continuation.requiresWait,
        validatePending:
          item.continuation.validatePending && synchronous(item.continuation.validatePending),
        gate: synchronous(item.continuation.gate),
        resume: synchronous(item.continuation.resume),
      })
  }
  const dependencies: ProcessorDependencies[] = []
  const spatial = new Map<string, 'owner' | 'target'>()
  const calculations = new Calculations(options.extensions)
  const registry = definitions.seal(
    new Set(Object.keys(implementations)),
    (ref) => {
      calculations.validate(ref)
      dependencies.push(calculationDependencies(calculations, ref))
    },
    (definition, dictionary, attributes) => {
      const implementation = implementations[definition.data.implementation]
      if (typeof implementation !== 'function' && implementation) {
        try {
          let required: 'owner' | 'target' | undefined
          synchronous(implementation.validate)(
            definition.data.parameters,
            Object.freeze({
              effect: (id: string) => definitions.effect(id),
              requiresTarget: definition.data.requiresTarget,
              costs: definition.data.costs,
              checkTag: (value: string) => dictionary.check(value),
              hasAttribute: (id: string) => attributes.has(id),
              requireBody: (center: 'owner' | 'target') => {
                if (center === 'target' && !definition.data.requiresTarget) fail('MissingTarget')
                if (required !== 'target') required = center
              },
            }),
          )
          if (required) spatial.set(definition.id, required)
        } catch (e) {
          if (e instanceof CommandError)
            fail(
              e.code,
              'Ability.' +
                definition.id +
                '.data.implementation.parameters' +
                (e.path ? '.' + e.path : ''),
            )
          throw e
        }
        if (implementation.dependencies) {
          const meta = dependencySchema.safeParse(
            synchronous(implementation.dependencies)(definition.data.parameters),
          )
          if (!meta.success)
            fail('InvalidDependencies', 'Ability.' + definition.id + '.data.implementation.id')
          dependencies.push(meta.data)
        }
      }
    },
    (definition) => {
      for (const magnitude of [definition.data.duration, definition.data.period])
        if (
          magnitude?.kind === 'Custom' &&
          calculations.captureMode(magnitude.extension) === 'AtExecution'
        )
          fail('InvalidCaptureMode')
      if (definition.data.durationType !== 'Instant' && !definition.data.period)
        for (const modifier of definition.data.modifiers)
          if (
            modifier.magnitude.kind === 'Custom' &&
            calculations.captureMode(modifier.magnitude.extension) === 'AtExecution'
          )
            fail('InvalidCaptureMode')
    },
  )
  if (registry.status !== 'Succeeded') fail(registry.failures[0]!.code, registry.failures[0]!.path)

  const executors = new Map(
    Object.entries(implementations).map(([id, callback]) => [
      id,
      synchronous(typeof callback === 'function' ? callback : callback.execute),
    ]),
  )
  return { executors, continuations, dependencies, spatial }
}

export function linkContent(
  parameters: DataValue,
  path: SourcePath,
  host: Implementations,
  settings: SessionOptions,
  prepared?: DefinitionRegistry,
) {
  const problem = (code: string, at: SourcePath): never => {
    if (prepared) fail(code, at.join('.'))
    throw new EngineFault(issue('gameplay.' + code, { phase: 'compile', path: [...path, ...at] }))
  }
  const parsed = content.safeParse(parameters)
  if (!parsed.success) return problem('InvalidContent', parsed.error.issues[0].path as SourcePath)
  const data = parsed.data
  const definitions = prepared ?? new DefinitionRegistry()
  const locations = new Map<string, number>()
  for (const [i, input] of data.definitions.entries()) {
    if (!prepared) {
      const result = definitions.prepare(input)
      if (result.status !== 'Succeeded') {
        const error = result.failures[0]
        return problem(error.code, ['definitions', i, ...splitPath(error.path ?? '')])
      }
    }
    const value = record(input)
    locations.set(String(value.kind) + '.' + value.id + '.data', i)
  }
  try {
    const ancestry = new Map<string, string>()
    for (const [i, entry] of data.origins.entries()) {
      const id = entry.kind + '.' + entry.id + '.data',
        parent = entry.kind + '.' + entry.from + '.data'
      if (!locations.has(id) || !locations.has(parent) || ancestry.has(id))
        problem('InvalidOrigin', ['origins', i])
      ancestry.set(id, parent)
      for (let key: string | undefined = parent; key; key = ancestry.get(key))
        if (key === id) problem('CircularOrigin', ['origins', i, 'from'])
    }
    const selected = createGasProfiles(data.profiles)
    const implementations = combine<AbilityRegistration | AbilityImplementation>(
      { ...selected.abilities, 'everlight.sequence': sequenceAbility },
      host,
    )
    const options = {
      ...settings,
      extensions: mergeExtensions(selected.extensions, settings.extensions),
    }
    const { executors, continuations, dependencies, spatial } = linkImplementations(
      definitions,
      implementations,
      options,
    )
    const actors = new Map<string, Set<string>>()
    for (const [i, actor] of data.actors.entries()) {
      const where = ['actors', i]
      if (actors.has(actor.id)) problem('DuplicateActor', [...where, 'id'])
      const attributes = new Set<string>()
      actors.set(actor.id, attributes)
      // Model each installation boundary in the same order as open(). An
      // ability can spend an earlier grant, never one from a later kit.
      const rows: AttributeDefinition[] = []
      const paths = new Map<string, SourcePath>()
      const add = (id: string, at: SourcePath) => {
        const group = definitions.find('AttributeSet', id)
        if (group?.kind !== 'AttributeSet') return problem('UnknownDefinition', at)
        for (const [k, a] of group.data.attributes.entries()) {
          if (attributes.has(a.id)) problem('DuplicateAttribute', at)
          attributes.add(a.id)
          rows.push(a)
          paths.set(a.id, [
            'definitions',
            locations.get('AttributeSet.' + id + '.data')!,
            'data',
            'attributes',
            k,
          ])
        }
      }
      const verify = (at: SourcePath) => {
        try {
          new AttributeModel(rows)
        } catch (error) {
          if (!(error instanceof CommandError)) throw error
          const item = error.path && rows.find((a) => a.maximumAttribute === error.path)
          problem(error.code, item ? [...paths.get(item.id)!, 'maximumAttribute'] : at)
        }
      }
      const grant = (id: string, at: SourcePath) => {
        const d = definitions.find('Ability', id)
        if (d?.kind !== 'Ability') return problem('UnknownDefinition', at)
        if (spatial.has(id) && !actor.body) problem('MissingBody', at)
        for (const [k, cost] of d.data.costs.entries())
          if (!attributes.has(cost.attribute))
            problem('MissingAttribute', [
              'definitions',
              locations.get('Ability.' + id + '.data')!,
              'data',
              'costs',
              k,
              'attribute',
            ])
      }
      actor.attributes.forEach((id, j) => add(id, [...where, 'attributes', j]))
      verify([...where, 'attributes'])
      // A removable kit cannot provide a permanent spatial binding.
      if (actor.body) {
        const reads: string[] = []
        const bind = (v: string | number, ...at: (string | number)[]) => {
          if (typeof v !== 'string') return
          if (!attributes.has(v)) problem('MissingAttribute', [...where, 'body', ...at])
          reads.push(v)
        }
        actor.body.center.forEach((value, axis) => bind(value, 'center', axis))
        if (actor.body.alive) bind(actor.body.alive, 'alive')
        dependencies.push({ reads, writes: [], emits: [] })
      }
      for (const [j, id] of actor.sets.entries()) {
        const at = [...where, 'sets', j]
        const set = definitions.find('AbilitySet', id)
        if (set?.kind !== 'AbilitySet') return problem('UnknownDefinition', at)
        for (const group of set.data.attributes) add(group, at)
        if (set.data.attributes.length) verify(at)
        for (const entry of set.data.abilities) grant(entry.definition, at)
      }
      actor.grants.forEach((id, j) => grant(id, [...where, 'grants', j]))
    }
    for (const [i, sample] of data.samples.entries()) {
      if (!actors.has(sample.actor)) problem('UnknownActor', ['samples', i, 'actor'])
      if (!actors.get(sample.actor)?.has(sample.attribute))
        problem('MissingAttribute', ['samples', i, 'attribute'])
      dependencies.push({ reads: [sample.attribute], writes: [], emits: [] })
    }
    for (const [i, route] of data.inputs.entries()) {
      if (!actors.has(route.actor)) problem('UnknownActor', ['inputs', i, 'actor'])
      try {
        definitions.tags.check(route.event)
      } catch (error) {
        if (!(error instanceof CommandError)) throw error
        problem(error.code, ['inputs', i, 'event'])
      }
    }
    dependencies.unshift(definitions.dependencies(data.inputs))
    const merged = (key: keyof ProcessorDependencies) => [
      ...new Set(dependencies.flatMap((d) => d[key])),
    ]
    return {
      data,
      definitions,
      validateStructure(game: Game) {
        for (const [i, route] of data.inputs.entries())
          if (!game.entities.some((e) => e.id === route.entity))
            problem('UnknownEntity', ['inputs', i, 'entity'])
      },
      requires: data.inputs.map(({ entity }) => ({ entity })),
      executors,
      continuations,
      spatial,
      options,
      dependencies: { reads: merged('reads'), writes: merged('writes'), emits: merged('emits') },
    }
  } catch (error) {
    if (prepared || !(error instanceof CommandError)) throw error
    const address = error.path ?? ''
    for (const [prefix, i] of locations)
      if (address === prefix || address.startsWith(prefix + '.'))
        return problem(error.code, [
          'definitions',
          i,
          'data',
          ...splitPath(address.slice(prefix.length)),
        ])
    return problem(error.code, ['definitions', ...splitPath(address)])
  }
}
function splitPath(path: string): SourcePath {
  // Caller amounts are maps. A dotted tag is one field, not a nested path.
  const tag = path.match(/^(.+?\.(?:values|setByCaller))\.(.+)$/)
  if (tag) return [...splitPath(tag[1]), tag[2]]
  return (path.match(/[^.\[\]]+/g) ?? []).map((v) => (/^\d+$/.test(v) ? Number(v) : v))
}
