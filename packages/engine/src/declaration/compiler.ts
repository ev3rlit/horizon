import type { z } from 'zod'
import { linkPolicy } from '../cpu/plan.js'
import { normalizePolicy, rejectPolicy, policy, type Policy } from '../cpu/policy.js'
import type { CompileOptions } from '../composition/algebra.js'
import type { Part } from '../composition/dsl.js'
import { freeze, member } from '../declarations.js'
import { readJSON } from '../json-source.js'
import { attempt, EngineFault, schemaIssue, type SourcePath } from '../result.js'
import { projectSchema, linkValidated, type ClockPolicy } from '../worlds/definition.js'
import { createPlan, type WorldPlan } from '../worlds/plan.js'
import { check, invalid } from './data.js'
import {
  compact,
  declarationSchema,
  worldSchema,
  type Binding,
  type Instance,
  type Scene,
  type World,
} from './schema.js'
import * as component from './component.js'
import * as entity from './entity.js'
import * as event from './event.js'
import * as world from './world.js'

type Document = z.output<typeof declarationSchema>
type Library = Omit<Document, 'definitions' | 'instances'> & {
  definitions: Extract<Document['definitions'][number], { game: unknown }>[]
}
export type Project = Library & { instances: Instance[] }
export type Desired = Readonly<
  Required<Pick<Instance, 'id' | 'kind' | 'definition' | 'state' | 'seed'>> & {
    clock: Readonly<ClockPolicy>
  }
>
export type IR = Readonly<Library & { instances: Readonly<Record<string, Desired>> }>
export type RuntimePart = World | Scene | Instance | Binding | Project | Policy

function read(input: unknown): Project {
  check(input)
  const declaration = member(input, 'executionPolicy')
  const executionPolicy =
    declaration === undefined ? undefined : normalizePolicy(declaration, ['executionPolicy'])
  const parsed = declarationSchema.safeParse(input)
  if (!parsed.success) {
    // Both authoring forms have kind "world". When only one body is
    // present retain its precise diagnostic instead of a union error.
    const [collection, index] = parsed.error.issues[0]?.path ?? []
    if (collection === 'definitions' && typeof index === 'number') {
      const value = member(member(input, collection), index)
      const schema = member(value, 'game') !== undefined ? worldSchema : compact
      const definition = schema.safeParse(value)
      if (!definition.success) throw new EngineFault(schemaIssue(definition.error, [collection, index]))
    }
    throw new EngineFault(schemaIssue(parsed.error))
  }
  const source = parsed.data
  const definitions = source.definitions.map((d) => {
    if ('game' in d) return d
    const entities = d.entities.map((row) =>
      entity.define(
        row.id,
        ...Object.entries(row.components).map(([id, value]) =>
          typeof value === 'number'
            ? component.define(id, value)
            : component.vector(id, value.x, value.y, value.z),
        ),
      ),
    )
    return worldSchema.parse(world.define(d.id, ...entities))
  })
  const instances = Array.isArray(source.instances)
    ? source.instances
    : Object.entries(source.instances).map(([id, item]) => {
        if (item.id !== id) invalid('key', ['instances', id, 'id'], item.id)
        return item
      })
  return freeze({ ...source, definitions, instances, ...(executionPolicy && { executionPolicy }) })
}

export function define(...parts: Part<RuntimePart>[]): Project {
  check(parts)
  const definitions: World[] = [],
    scenes: Scene[] = [],
    routes: Binding[] = [],
    instances: Instance[] = []
  const policies: Policy[] = []
  let contexts: Project['contexts'] | undefined
  for (const [i, part] of parts.flat().entries()) {
    switch (part.kind) {
      case 'execution.policy':
        policies.push(normalizePolicy(part, ['parts', i]))
        break
      case 'world':
        definitions.push(part)
        break
      case 'scene':
        scenes.push(part)
        break
      case 'event.route':
        routes.push(part)
        break
      case 'world.instance':
        instances.push(part)
        break
      case 'runtime': {
        const nested = read(part)
        if (nested.executionPolicy) policies.push(nested.executionPolicy)
        definitions.push(...nested.definitions)
        scenes.push(...nested.scenes)
        instances.push(...nested.instances)
        routes.push(...nested.routes)
        if (nested.contexts.inputs.length || nested.contexts.derived?.length) {
          if (contexts) invalid('duplicate', ['parts', i, 'contexts'])
          contexts = nested.contexts
        }
        break
      }
      default:
        invalid('part', ['parts', i])
    }
  }
  return read({
    kind: 'runtime',
    version: 1,
    definitions,
    scenes,
    routes,
    instances,
    ...(contexts && { contexts }),
    ...(policies.length && { executionPolicy: policy(...policies.map((item) => item.rules)) }),
  })
}

/** Migrate definition-level routes only when their two bindings are unambiguous. */
export function from(source: unknown, ...parts: Part<Instance>[]): Project {
  check(source)
  check(parts)
  const { definitions, scenes, contexts, routes } = projectSchema.parse(source)
  const instances = parts.flat()
  function resolve(definition: string, index: number, side: string) {
    const matches = instances.filter((i) => i.definition === definition)
    if (matches.length !== 1) invalid('binding', ['routes', index, side], definition)
    return world.ref(matches[0].id)
  }
  return read({
    kind: 'runtime',
    version: 1,
    instances,
    contexts,
    definitions: definitions.map((d) => ({ kind: 'world', ...d })),
    scenes: scenes.map((s) => ({ kind: 'scene', ...s })),
    routes: routes.map(({ id, from, to, output, event: name, field, target, ...options }, i) =>
      event.route(
        id,
        event.from(resolve(from, i, 'from'), output),
        event.to(resolve(to, i, 'to'), name, { ...(field && { field }), ...(target && { target }) }),
        options,
      ),
    ),
  })
}

function worldBody<T extends { kind: string }>({ kind: _, ...body }: T) {
  return body
}
function unique(items: readonly { id: string }[], collection: string) {
  const names = new Set<string>()
  for (const [index, { id }] of items.entries()) {
    if (names.has(id)) invalid('duplicate', [collection, index, 'id'], id)
    names.add(id)
  }
}
export function normalize(input: unknown): IR {
  const project = read(input)
  const library = new Map(project.definitions.map((def) => [def.id, def]))
  for (const key of ['definitions', 'instances', 'scenes', 'routes'] as const) unique(project[key], key)
  const indexed = Array.isArray(member(input, 'instances'))
  const desired = project.instances.map((spec, i): Desired => {
    const def =
      library.get(spec.definition) ??
      invalid('definition', ['instances', indexed ? i : spec.id, 'definition'], spec.definition)
    return {
      kind: spec.kind,
      id: spec.id,
      definition: spec.definition,
      state: spec.state ?? 'running',
      clock: { ...def.clock, ...spec.clock },
      seed: spec.seed ?? 0,
    }
  })
  // Instance dictionaries have no semantic key order. Use the scheduler's
  // locale-independent ID order for generations, linking and time zero.
  desired.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const instances = Object.fromEntries(desired.map((spec) => [spec.id, spec]))
  return freeze({ ...project, instances })
}

type Edge = Readonly<{ path: SourcePath; target: SourcePath }>
export type Plan = Readonly<{ ir: IR; dependencies: readonly Edge[]; hash: string }>
const links = new WeakMap<Plan, WorldPlan>()
export function linked(plan: Plan): WorldPlan {
  return links.get(plan) ?? invalid('plan', [])
}

// Schemas fix the order of named fields, but open records (e.g. context
// defaults) preserve the writer's insertion order. Use the same ordering as
// structural comparison for both the wire format and its fingerprint. Never
// sort arrays: their order includes component layouts and effect sequences.
function encode(ir: IR) {
  return JSON.stringify(ir, (_, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const keys = Object.keys(value)
    if (keys.every((key, i) => !i || keys[i - 1] < key)) return value
    const sorted: Record<string, unknown> = Object.create(null)
    for (const key of keys.sort()) sorted[key] = Reflect.get(value, key)
    return sorted
  })
}

// Deterministic content fingerprint for caches and diagnostics. Equality never
// relies on a fingerprint.
function fingerprint(ir: IR) {
  const text = encode(ir)
  let value = 2166136261
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619)
  return (value >>> 0).toString(16).padStart(8, '0')
}

/** Compile game semantics independently of host capabilities and physical CPU selection. */
export function compile(input: unknown, policy: Policy): Plan
export function compile(input: unknown, options?: CompileOptions, policy?: Policy): Plan
export function compile(
  input: unknown,
  optionsOrPolicy?: CompileOptions | Policy,
  given?: Policy,
): Plan {
  const isPolicy =
    !!optionsOrPolicy &&
    (Object.hasOwn(optionsOrPolicy, 'kind') || Object.hasOwn(optionsOrPolicy, 'rules'))
  if (isPolicy && given !== undefined) rejectPolicy('conflict', ['plans', 0, 'policy'])
  if (optionsOrPolicy && Object.hasOwn(optionsOrPolicy, 'maxWorkers'))
    rejectPolicy('invalid', ['options', 'maxWorkers'])
  const options = isPolicy ? undefined : (optionsOrPolicy as CompileOptions | undefined)
  const value = isPolicy ? optionsOrPolicy : given
  const planPolicy = value === undefined ? undefined : normalizePolicy(value, ['plans', 0, 'policy'])
  const { executionPolicy, ...game } = normalize(input)
  const ir = freeze(game)
  const dependencies: Edge[] = []
  for (const [i, definition] of ir.definitions.entries()) {
    for (const [j, item] of definition.scenes.entries()) {
      dependencies.push({
        path: ['definitions', i, 'scenes', j, 'scene'],
        target: ['scenes', item.scene],
      })
    }
  }
  for (const item of Object.values(ir.instances)) {
    dependencies.push({
      path: ['instances', item.id, 'definition'],
      target: ['definitions', item.definition],
    })
  }
  function resolve(index: number, side: 'from' | 'to') {
    const ref = ir.routes[index][side].world
    const path = ['routes', index, side, 'world']
    if (ref.generation !== undefined) invalid('generation', [...path, 'generation'], ref.id)
    if (!Object.hasOwn(ir.instances, ref.id)) invalid('instance', [...path, 'id'], ref.id)
    dependencies.push({ path: [...path, 'id'], target: ['instances', ref.id] })
    return ir.instances[ref.id].definition
  }
  const library: z.output<typeof projectSchema> = {
    version: 1,
    contexts: ir.contexts,
    definitions: ir.definitions.map(worldBody),
    scenes: ir.scenes.map(worldBody),
    routes: ir.routes.map(({ from, to, kind: _, ...spec }, i) => ({
      ...spec,
      from: resolve(i, 'from'),
      to: resolve(i, 'to'),
      output: from.output,
      event: to.event,
      ...(to.field && { field: to.field }),
      ...(to.target && { target: to.target }),
    })),
  }
  let core: WorldPlan
  try {
    core = createPlan(linkValidated(freeze(library), options))
  } catch (error) {
    if (error instanceof EngineFault && error.path[0] === 'routes') {
      const [name, index, key, ...rest] = error.path
      const owner =
        key === 'output' ? 'from' : ['event', 'field', 'target'].includes(String(key)) ? 'to' : undefined
      if (owner) throw new EngineFault({ ...error.data, path: [name, index, owner, key, ...rest] })
    }
    throw error
  }
  const hash = fingerprint(ir)
  function fork(): Plan {
    const plan = freeze({ ir, dependencies, hash })
    links.set(plan, core)
    return plan
  }
  return linkPolicy(fork(), fork, executionPolicy, planPolicy)
}
export function planFor(input: unknown): Plan {
  return links.has(input as Plan) ? (input as Plan) : compile(input)
}
export const validate = (source: unknown, options?: CompileOptions) =>
  attempt(() => compile(source, options).ir, 'validation', 'runtime.invalid')
export const serialize = (source: unknown) => encode(normalize(source))
export const parse = (text: string) => normalize(readJSON(text))
export function hash(input: unknown) {
  const { executionPolicy: _, ...game } = normalize(input)
  return fingerprint(game)
}
