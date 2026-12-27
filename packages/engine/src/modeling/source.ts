import { z } from 'zod'
import { defineFeature, type FeatureSource } from '../composition/dsl.js'
import { library } from '../composition/library.js'
import { connectionSchema, checkConnection } from '../composition/ports.js'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { documentSchema } from '../operation/normal.js'
import { compile, type Plan } from '../operation/index.js'
import { measureSchema } from '../units/index.js'
import {
  EngineFault,
  asIssue,
  attempt,
  issue,
  schemaIssue,
  type Result,
  type ErrorContext,
  type SourcePath,
} from '../result.js'
import type { ElementKey } from './solid.js'
import {
  surfaceNetworkSchema,
  surfaceOffsetSchema,
  surfaceLayout,
  validateOffset,
  type SurfaceNetwork,
} from './surface-layout.js'

const versioned = z.string().regex(/^[A-Za-z][\w.-]*@[1-9]\d*$/)
const options = z.strictObject({ id }).catchall(z.json())
const call = z.strictObject({ use: versioned, options })
/** The stored calls stay separate from their expansion and all evaluated geometry. */
export const modelSourceSchema = z.strictObject({
  kind: z.literal('modeling.source'),
  version: z.literal(1),
  id,
  library: versioned,
  unit: z.literal('m'),
  angle: z.literal('rad'),
  seed: z.int(),
  program: z.strictObject({ version: z.literal(1), compose: z.array(call).min(1).max(1024) }),
  outputs: z.array(id).min(1).max(1024),
})
export type ModelSource = z.infer<typeof modelSourceSchema>
const vector = z.tuple([z.number(), z.number(), z.number()])
const positive = z.number().positive()
const length = z.union([positive, z.strictObject({ from: id, output: z.literal('value') })])
const element: z.ZodType<ElementKey> = z.lazy(() => z.array(z.union([z.string(), element])).nonempty())
export { element as elementKeySchema }
const box = z.strictObject({ id, width: length, height: length, depth: length })
const placement = z.strictObject({
  id,
  input: id,
  position: vector,
  rotation: vector.optional(),
  scale: vector.optional(),
})
const facing = z.strictObject({
  id,
  input: id,
  axis: vector,
  space: z.enum(['local', 'world']),
  minDot: z.number().min(-1).max(1),
  expect: z.enum(['one', 'nonempty', 'many']),
  pin: element.optional(),
})
const calculation = z.strictObject({
  id,
  operation: documentSchema,
  bindings: z.record(id, z.union([z.number(), measureSchema])),
})
const port = connectionSchema.extend({ id, sample: z.number() })
const bevel = z.strictObject({
  id,
  input: id,
  edges: z.literal('all'),
  distance: positive,
  segments: z.literal(1),
  junction: z.literal('triangle'),
})
const faceEdit = z.strictObject({
  id,
  input: id,
  faces: z.strictObject({ from: id, output: id }),
  distance: positive,
})
const attribute = z.strictObject({ id, input: id, name: z.literal('role'), value: z.string().min(1) })
const faceAttribute = attribute.extend({
  faces: z.union([faceEdit.shape.faces, z.strictObject({ keys: z.array(element).min(1) })]),
  name: z.enum(['role', 'material']),
})
const operand = z.strictObject({ center: vector, size: z.tuple([positive, positive, positive]) })
const boxOperation = z.strictObject({
  id,
  operation: z.enum(['union', 'intersection', 'difference']),
  left: operand,
  right: operand,
})
const standard = {
  'solid.boxBoolean@1': boxOperation,
  'edge.bevel@1': bevel,
  'face.inset@1': faceEdit,
  'face.extrude@1': faceEdit,
  'part.attribute@1': attribute,
  'shape.box@1': box,
  'part.place@1': placement,
  'faces.facing@1': facing,
  'length.operation@1': calculation,
  'length.port@1': port,
}
const repeated = {
  ...standard,
  'faces.attribute@1': faceAttribute,
  'part.instances@1': z.strictObject({
    id,
    input: id,
    operation: documentSchema,
    bindings: z.record(id, z.json()),
  }),
}
const gridCount = z.int().min(2)
const assetRef = z.strictObject({ asset: id, version: z.string().min(1) })
const primitives = {
  ...repeated,
  'distance.sphere@1': z.strictObject({ id, center: vector, radius: positive }),
  'distance.combine@1': z.strictObject({
    id,
    left: id,
    right: id,
    operation: z.enum(['union', 'difference']),
  }),
  'volume.sample@1': z.strictObject({
    id,
    input: id,
    origin: vector,
    spacing: positive,
    count: z.tuple([gridCount, gridCount, gridCount]),
    edge: z.literal('reject'),
  }),
  'volume.surface@1': z.strictObject({ id, input: id, method: z.literal('tetra6'), iso: z.literal(0) }),
  'part.asset@1': assetRef.extend({ id }),
  'part.sculpt@1': z.strictObject({
    id,
    input: id,
    keys: z.array(element).min(1),
    center: vector,
    radius: positive,
    delta: vector,
    falloff: z.literal('quadratic'),
  }),
  'part.skin@1': z.strictObject({
    id,
    input: id,
    rig: assetRef,
    weights: assetRef,
    driver: z.strictObject({ id, unit: z.literal('m/s'), clock: z.literal('tick') }),
  }),
}
const surfaces = {
  ...primitives,
  'surface.network@1': surfaceNetworkSchema,
  'surface.offset@1': surfaceOffsetSchema,
}
function vocabulary(version?: 2 | 3 | 4) {
  return version === 4 ? surfaces : version === 3 ? primitives : version === 2 ? repeated : standard
}
type Steps = typeof surfaces
export type ModelStep = { [K in keyof Steps]: { use: K; options: z.infer<Steps[K]> } }[keyof Steps]
type Recipe = FeatureSource & { declaration: z.ZodType }
type Recorder = Parameters<ReturnType<typeof library>['expand']>[1]
export type ModelDefinitions = Readonly<{
  name: string
  contentId: string
  version?: 2 | 3 | 4
  maxInstances?: number
  search: (text?: string) => readonly { use: string; input: object }[]
  catalog: () => object
  expand: (program: unknown, record?: Recorder) => readonly unknown[]
}>

/** Install trusted recipes next to the standard calls. A recipe emits ordinary calls with
 * local IDs, naming its single public result with the caller's ID. Version 2 adds face attributes
 * and row placements with a host limit of 65,536 by default. Pin a new content ID on changes. */
export function modelDefinitions(
  name: string,
  contentId: string,
  recipes: Record<string, Recipe> = {},
  options?: { version: 2 | 3 | 4; maxInstances?: number },
): ModelDefinitions {
  versioned.parse(name)
  z.string().min(1).parse(contentId)
  const entries: Record<string, Recipe> = Object.fromEntries(
    Object.entries(vocabulary(options?.version)).map(([use, schema]) => [
      use,
      defineFeature(schema, (options) => ({ use, options })),
    ]),
  )
  for (const [use, recipe] of Object.entries(recipes)) {
    versioned.parse(use)
    if (Object.hasOwn(entries, use)) fail('duplicateFeature', [use])
    entries[use] = recipe
  }
  const features = library(entries)
  return Object.freeze({
    name,
    contentId,
    ...(options && {
      version: options.version,
      maxInstances: z
        .int()
        .positive()
        .parse(options.maxInstances ?? 65536),
    }),
    search: features.search,
    catalog: features.catalog,
    expand: features.expand,
  })
}
export const workshop = modelDefinitions('workshop@1', 'everlight.modeling/1')
/** Opt in to face attributes, derived roles and keyed placements while retaining the v1 document format. */
export const workshopV2 = modelDefinitions('workshop@2', 'everlight.modeling/2', {}, { version: 2 })

/** Enable signed fields, volume extraction and binding to approved shape and rig assets. */
export const workshopV3 = modelDefinitions('workshop@3', 'everlight.modeling/3', {}, { version: 3 })

/** Opt in to shared parametric patches and composable control-point offsets. */
export const workshopV4 = modelDefinitions('workshop@4', 'everlight.modeling/4', {}, { version: 4 })

export function fail(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue('model.' + code, { kind: 'rejection', phase: 'compile', path, context }))
}
export function checked<T>(input: Result<T>): T {
  if (!input.ok) throw new EngineFault(input.error)
  return input.value
}
export function located<T>(prefix: SourcePath, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (error instanceof z.ZodError) throw new EngineFault(schemaIssue(error, prefix))
    const fault = asIssue(error, 'compile', 'model.invalid')
    throw new EngineFault(issue(fault.code, { ...fault, path: [...prefix, ...fault.path] }))
  }
}
type LinkedCall = Readonly<{ step: ModelStep; path: SourcePath; calculation?: Plan }>
export type ModelingPlan = Readonly<{
  source: ModelSource
  contentId: string
  definitionVersion?: 2 | 3 | 4
  maxInstances?: number
  calls: readonly LinkedCall[]
  revision: number
}>

/** Locate an authored argument by ID, including after a reorder. */
export function modelOptionPath(plan: ModelingPlan, callId: string, field: string): SourcePath {
  const index = plan.source.program.compose.findIndex((item) => item.options.id === callId)
  if (index < 0) fail('missing', ['program', 'compose'])
  return ['program', 'compose', index, 'options', field]
}

function link(source: ModelSource, definitions: ModelDefinitions) {
  const raw = source.program.compose
  const base = (i: number): SourcePath => ['program', 'compose', i, 'options']
  const names = new Map<string, number>()
  for (const [i, item] of raw.entries()) {
    const previous = names.get(item.options.id)
    if (previous !== undefined)
      fail('duplicateId', [...base(i), 'id'], { previousPath: [...base(previous), 'id'] })
    names.set(item.options.id, i)
  }
  const origins: number[] = []
  const expanded = located(['program'], () =>
    definitions.expand(source.program, (call, part) => {
      origins[part] = call
    }),
  )
  if (expanded.length > 1024) fail('limit', ['program', 'compose'])
  const byName = new Map<string, LinkedCall>()
  const publicIds = new Set<string>()
  const privateIds = new Map<number, Set<string>>()
  // Scope the inner calls of a recipe before resolving even forward references.
  const steps = expanded.map((value, k) => {
    const i = origins[k],
      parent = raw[i].options.id
    const item = located(base(i), () => call.parse(value))
    if (!Object.hasOwn(vocabulary(definitions.version), item.use)) fail('recipe', [...base(i)])
    const use = item.use as keyof Steps
    const step = located(
      base(i),
      () => ({ use, options: surfaces[use].parse(item.options) }) as ModelStep,
    )
    if (step.options.id === parent) publicIds.add(parent)
    else {
      if (!privateIds.has(i)) privateIds.set(i, new Set())
      privateIds.get(i)!.add(step.options.id)
    }
    return step
  })
  for (const [i, item] of raw.entries())
    if (!publicIds.has(item.options.id)) fail('recipeOutput', base(i))
  for (const [k, step] of steps.entries()) {
    const i = origins[k],
      path = base(i)
    const scope = (key: string) => (privateIds.get(i)?.has(key) ? raw[i].options.id + '.' + key : key)
    const o = step.options
    o.id = scope(o.id)
    if ('input' in o) o.input = scope(o.input)
    const scopedKey = (key: ElementKey): ElementKey =>
      key.map((v, k) => (typeof v === 'string' ? (k === 0 ? scope(v) : v) : scopedKey(v)))
    if (step.use === 'distance.combine@1') {
      step.options.left = scope(step.options.left)
      step.options.right = scope(step.options.right)
    }
    if (step.use === 'part.sculpt@1') step.options.keys = step.options.keys.map(scopedKey)
    if ('faces' in o) {
      if ('from' in o.faces) o.faces.from = scope(o.faces.from)
      else o.faces.keys = o.faces.keys.map(scopedKey)
    }
    if ('pin' in o && o.pin) o.pin = scopedKey(o.pin)
    if (step.use === 'shape.box@1')
      for (const length of [step.options.width, step.options.height, step.options.depth]) {
        if (typeof length !== 'number') length.from = scope(length.from)
      }
    const previous = byName.get(o.id)
    if (previous) fail('duplicateId', [...path, 'id'], { previousPath: [...previous.path, 'id'] })
    let calculation: Plan | undefined
    if (step.use === 'length.operation@1' || step.use === 'part.instances@1') {
      const { operation, bindings } = step.options
      const schema = step.use === 'length.operation@1' ? z.number() : z.json()
      const inputs = Object.fromEntries(Object.keys(bindings).map((name) => [name, schema]))
      calculation = located([...path, 'operation'], () => checked(compile(operation, { inputs })))
    }
    if (step.use === 'length.port@1') {
      const { source, target } = step.options
      located(path, () => checked(checkConnection({ source, target })))
      if (target.range.unit !== 'm') fail('unit', [...path, 'target', 'range', 'unit'])
      if (target.space !== 'local') fail('space', [...path, 'target', 'space'])
    }
    byName.set(o.id, { step, path, ...(calculation && { calculation }) })
  }
  const calls: LinkedCall[] = []
  const visiting = new Set<string>(),
    seen = new Set<string>()
  const bound = new Set<string>()
  const networks = new Map<string, { network: SurfaceNetwork; triangles: number }>()
  const derivedSurfaces = new Set<string>()
  let triangleBudget = 1048576
  function distance(name: string, path: SourcePath) {
    const producer = visit(name, path)
    if (producer.use !== 'distance.sphere@1' && producer.use !== 'distance.combine@1')
      fail('output', path)
  }
  function visit(name: string, path: SourcePath): ModelStep {
    const call = byName.get(name)
    if (!call) fail('missing', path)
    if (visiting.has(name)) {
      const chain = [...visiting]
      fail('cycle', path, { cycle: [...chain.slice(chain.indexOf(name)), name] })
    }
    const { step, path: p } = call
    if (seen.has(name)) return step
    visiting.add(name)
    if (step.use === 'surface.network@1' || step.use === 'surface.offset@1') {
      const entry =
        step.use === 'surface.network@1'
          ? { network: step.options, triangles: located(p, () => surfaceLayout(step.options)).triangles }
          : (() => {
              const { input } = step.options
              visit(input, [...p, 'input'])
              const entry = networks.get(input) ?? fail('output', [...p, 'input'])
              located(p, () => validateOffset(entry.network, step.options))
              return entry
            })()
      triangleBudget -= entry.triangles
      if (triangleBudget < 0) fail('limit', p)
      networks.set(name, entry)
      derivedSurfaces.add(name)
    } else if (step.use === 'distance.combine@1') {
      distance(step.options.left, [...p, 'left'])
      distance(step.options.right, [...p, 'right'])
    } else if (step.use === 'volume.sample@1') distance(step.options.input, [...p, 'input'])
    else if (step.use === 'volume.surface@1') {
      if (visit(step.options.input, [...p, 'input']).use !== 'volume.sample@1')
        fail('output', [...p, 'input'])
    } else if ('input' in step.options) {
      part(step.options.input, [...p, 'input'], step.use === 'part.instances@1')
      if (derivedSurfaces.has(step.options.input)) {
        if (
          ![
            'part.place@1',
            'part.instances@1',
            'faces.facing@1',
            'part.attribute@1',
            'faces.attribute@1',
          ].includes(step.use)
        )
          fail('surfaceInput', [...p, 'input'])
        derivedSurfaces.add(name)
      }
      if (bound.has(step.options.input)) {
        if (!['part.place@1', 'part.instances@1', 'faces.facing@1'].includes(step.use))
          fail('boundInput', [...p, 'input'])
        bound.add(name)
      }
      if (step.use === 'part.skin@1') bound.add(name)
    }
    if ('faces' in step.options && 'from' in step.options.faces) {
      const { input, faces } = step.options
      const producer = visit(faces.from, [...p, 'faces', 'from'])
      let owner: string | undefined
      if (producer.use === 'faces.facing@1' && faces.output === 'faces') owner = producer.options.input
      if (
        (producer.use === 'faces.attribute@1' && faces.output === 'faces') ||
        (producer.use === 'face.inset@1' && ['inner', 'rim'].includes(faces.output)) ||
        (producer.use === 'face.extrude@1' && ['cap', 'sides'].includes(faces.output))
      )
        owner = producer.options.id
      if (owner === undefined) fail('output', [...p, 'faces', 'output'])
      if (input !== owner) fail('selectionOwner', [...p, 'faces', 'from'])
    }
    if (step.use === 'shape.box@1')
      for (const field of ['width', 'height', 'depth'] as const) {
        const length = step.options[field]
        if (typeof length === 'number') continue
        const value = visit(length.from, [...p, field, 'from'])
        if (value.use !== 'length.operation@1' && value.use !== 'length.port@1')
          fail('output', [...p, field, 'output'])
      }
    visiting.delete(name)
    seen.add(name)
    calls.push(call)
    return step
  }
  function part(name: string, path: SourcePath, allowSet: boolean) {
    const step = visit(name, path)
    if (
      step.use === 'distance.sphere@1' ||
      step.use === 'distance.combine@1' ||
      step.use === 'volume.sample@1' ||
      (!allowSet && step.use === 'part.instances@1') ||
      step.use === 'faces.facing@1' ||
      step.use === 'length.port@1' ||
      step.use === 'length.operation@1'
    )
      fail('output', path)
  }
  for (const [name, call] of byName) visit(name, call.path)
  const outputs = new Set<string>()
  source.outputs.forEach((name, index) => {
    part(name, ['outputs', index], true)
    if (outputs.has(name)) fail('duplicateOutput', ['outputs', index])
    outputs.add(name)
  })
  return calls
}

/** Check and link an immutable source plan without constructing vertices or opening a world. */
export function compileModelSource(
  input: unknown,
  definitions: ModelDefinitions = workshop,
  revision = 0,
): Result<ModelingPlan> {
  return attempt(
    () => {
      checkTree(input)
      const source = modelSourceSchema.parse(input)
      if (source.library !== definitions.name) fail('library', ['library'])
      if (!Number.isSafeInteger(revision) || revision < 0) fail('revision', [])
      const calls = link(source, definitions)
      return freeze({
        source,
        calls,
        contentId: definitions.contentId,
        revision,
        ...(definitions.version && {
          definitionVersion: definitions.version,
          maxInstances: z.int().positive().parse(definitions.maxInstances),
        }),
      })
    },
    'compile',
    'model.invalid',
  )
}
