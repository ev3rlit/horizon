import { z } from 'zod'
import { revisionBook, type SourceRevision } from './source-revisions.js'
import { id } from '../identifier.js'
import { unitSchema } from '../units/catalog.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, asIssue, attempt, issue, type Result, type SourcePath } from '../result.js'
import { defineFeature } from '../composition/dsl.js'
import { library } from '../composition/library.js'
import { executionOrder, DependencyCycle } from '../composition/graph.js'

const versioned = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]*@[1-9][0-9]*$/)
const outputRef = z.strictObject({ from: id, output: id })
export const animationRefSchema = z.union([outputRef, z.strictObject({ input: id })])
const sourceInput = z.union([
  z.strictObject({ asset: id, revision: z.int().nonnegative(), output: id }),
  z.strictObject({ source: id, unit: unitSchema, clock: id }),
  z.strictObject({ source: id, contract: versioned, clock: id }),
])
const calls = z.strictObject({
  version: z.literal(1),
  compose: z
    .array(z.strictObject({ use: versioned, options: z.record(id, z.json()) }))
    .min(1)
    .max(1024),
})
export const animationSourceSchema = z.strictObject({
  kind: z.literal('animation.source'),
  version: z.literal(1),
  id,
  library: versioned,
  inputs: z.record(id, sourceInput),
  program: calls,
  outputs: z.record(id, outputRef).refine((o) => Object.keys(o).length > 0),
})
export type AnimationSource = z.infer<typeof animationSourceSchema>
export type AnimationRef = z.infer<typeof animationRefSchema>
export type AnimationPort = Readonly<{
  kind: string
  skeleton?: string
  geometry?: string
  space?: string
  unit?: string
  clock?: string
  contract?: string
  rate?: number
}>
type Table = Readonly<Record<string, unknown>>
type Ports = Readonly<Record<string, AnimationPort>>
type Socket = { path: string[]; ref: AnimationRef; expect: AnimationPort }
type Invocation = { id: string; sockets: Record<string, Socket>; options: unknown }
type OperationSource = {
  /** Portable definition contents. Without a body, repeated installs must reuse the registered kernel or recipe. */
  body?: unknown
  declaration: z.ZodType<Invocation>
  revision: string
}
type Kernel = OperationSource & {
  outputs: (options: unknown, inputs: Ports) => Ports
  evaluate: (options: unknown, inputs: Table) => Table
}
export type AnimationOperation =
  | Kernel
  | (OperationSource & {
      recipe: (options: unknown, inputs: Ports) => { source: unknown; provider: AnimationProvider }
    })
export interface AnimationProvider {
  library: string
  operations: Record<string, AnimationOperation>
  inputs: Record<
    string,
    {
      declaration: AnimationSource['inputs'][string]
      port: AnimationPort
      validate?: (value: unknown) => boolean
    }
  >
}
/** Register one pure kernel. Only its normalized data and typed sockets pass through expansion. */
export function animationOperation<S extends z.ZodType<{ id: string }>>(
  schema: S,
  definition: {
    body?: unknown
    revision: string
    sockets: (options: z.output<S>) => Record<string, Socket>
    outputs: (options: z.output<S>, inputs: Ports) => Ports
    evaluate: (options: z.output<S>, inputs: Table) => Table
  },
): Kernel {
  const { revision, sockets, outputs, evaluate } = definition
  const feature = defineFeature(schema, (options) => ({
    id: options.id,
    options,
    sockets: sockets(options),
  }))
  return {
    revision,
    ...(definition.body !== undefined && { body: definition.body }),
    declaration: feature.declaration,
    outputs: (o, p) => outputs(o as z.output<S>, p),
    evaluate: (o, p) => evaluate(o as z.output<S>, p),
  }
}
/** Expose a nested library program as a single operation. Outer sockets and inner inputs match by name. */
export function animationSubgraph<S extends z.ZodType<{ id: string }>>(
  schema: S,
  definition: {
    body?: unknown
    revision: string
    sockets: (options: z.output<S>) => Record<string, Socket>
    recipe: (options: z.output<S>, inputs: Ports) => { source: unknown; provider: AnimationProvider }
  },
): AnimationOperation {
  const { revision, sockets, recipe } = definition
  const feature = defineFeature(schema, (options) => ({
    id: options.id,
    options,
    sockets: sockets(options),
  }))
  return {
    revision,
    ...(definition.body !== undefined && { body: definition.body }),
    declaration: feature.declaration,
    recipe: (o, p) => recipe(o as z.output<S>, p),
  }
}
function reject(code: string, path: SourcePath, phase: 'compile' | 'runtime' = 'compile'): never {
  throw new EngineFault(issue('animation.' + code, { kind: 'rejection', phase, path }))
}
function capture<T>(path: SourcePath, run: () => T, phase: 'compile' | 'runtime' = 'compile'): T {
  try {
    return run()
  } catch (error) {
    const cause = asIssue(error, phase, 'animation.kernel')
    throw new EngineFault(issue(cause.code, { ...cause, path: [...path, ...cause.path] }))
  }
}
function requirePort(actual: AnimationPort, expected: AnimationPort, path: SourcePath) {
  for (const [field, v] of Object.entries(expected)) {
    if (actual[field as keyof AnimationPort] !== v)
      reject(field === 'kind' ? 'portKind' : 'portMismatch', path)
  }
}
export type AnimationSample = { values: Table; executed: readonly string[] }
export type BoundAnimation = {
  evaluate: (signals: Table, requested?: readonly string[]) => Result<AnimationSample>
}
export type AnimationNodeTrace = {
  id: string
  use: string
  revision: string
  path: SourcePath
  inputs: Record<string, Socket>
  outputs: Ports
  children?: readonly AnimationNodeTrace[]
}
export type AnimationAsset = Readonly<{
  asset?: string
  revision: number
  output?: string
  value: unknown
}>
export type AnimationPlan = {
  sourceRevision?: SourceRevision
  source: AnimationSource
  order: readonly string[]
  outputs: Ports
  nodes: readonly AnimationNodeTrace[]
  bind: (assets: Record<string, AnimationAsset>) => Result<BoundAnimation>
}
/** Link every branch against the installed library, preserving original option paths even after sorting. */
export function compileAnimationSource(
  document: unknown,
  provider: AnimationProvider,
): Result<AnimationPlan> {
  return compileIn(revisionBook(), document, provider)
}
type Book = ReturnType<typeof revisionBook>
type Linking = { remaining: number; definitions: ReturnType<Book['compile']>; book: Book }
/** Share revision checks only among plans in one explicitly owned project.
 * The host revision is independent of the document format version and each kernel revision. */
export function animationRevisionScope() {
  const book = revisionBook()
  return Object.freeze({
    /** Link one immutable source revision. Failed links and binds publish no new identities. */
    compile(
      document: unknown,
      provider: AnimationProvider,
      sourceRevision: SourceRevision,
    ): Result<AnimationPlan> {
      return compileIn(book, document, provider, sourceRevision)
    },
  })
}
function compileIn(
  book: Book,
  document: unknown,
  provider: AnimationProvider,
  sourceRevision?: SourceRevision,
): Result<AnimationPlan> {
  return attempt(() => {
    if (
      sourceRevision !== undefined &&
      !(typeof sourceRevision === 'string'
        ? sourceRevision.trim().length > 0
        : Number.isSafeInteger(sourceRevision) && sourceRevision >= 0)
    )
      reject('sourceRevision', ['id'])
    const definitions = book.compile()
    const result = linkSource(document, provider, [], { remaining: 4096, definitions, book })
    definitions.commit(result.source, sourceRevision)
    return sourceRevision === undefined ? result : Object.freeze({ ...result, sourceRevision })
  }, 'compile')
}
function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function linkSource(
  document: unknown,
  provider: AnimationProvider,
  stack: readonly string[],
  budget: Linking,
): AnimationPlan {
  checkTree(document)
  const source = freeze(animationSourceSchema.parse(document))
  if (source.library !== provider.library) reject('library', ['library'])
  const supplied = new Map<string, AnimationProvider['inputs'][string]>()
  for (const [name, input] of Object.entries(source.inputs)) {
    const entry = Object.hasOwn(provider.inputs, name) && provider.inputs[name]
    if (
      !entry ||
      !sourceInput.safeParse(entry.declaration).success ||
      !sameData(input, entry.declaration)
    )
      reject('input', ['inputs', name])
    if ('source' in input)
      requirePort(
        entry.port,
        'unit' in input
          ? { kind: 'scalar', unit: input.unit, clock: input.clock }
          : { kind: entry.port.kind, contract: input.contract, clock: input.clock },
        ['inputs', name],
      )
    supplied.set(name, { ...entry, port: freeze({ ...entry.port }) })
  }
  const registry = library(provider.operations)
  const parts = capture(['program'], () => registry.expand(source.program))
  const kernels = new Map<string, Kernel['evaluate']>()
  const graph = new Map<string, string[]>()
  const nodes = new Map<
    string,
    { call: Invocation; op: AnimationOperation; path: SourcePath; use: string }
  >()
  for (const [i, call] of parts.entries()) {
    const path = ['program', 'compose', i, 'options'],
      use = source.program.compose[i].use
    if (nodes.has(call.id)) reject('duplicate', [...path, 'id'])
    budget.definitions.install(provider.library, use, provider.operations[use], [
      'program',
      'compose',
      i,
      'use',
    ])
    nodes.set(call.id, { call: freeze(call), op: { ...provider.operations[use] }, path, use })
    graph.set(call.id, [])
  }
  for (const [key, { call, path }] of nodes) {
    for (const socket of Object.values(call.sockets)) {
      const ref = socket.ref
      if ('input' in ref) {
        if (!supplied.has(ref.input)) reject('input', [...path, ...socket.path, 'input'])
      } else {
        if (!nodes.has(ref.from)) reject('missing', [...path, ...socket.path, 'from'])
        graph.get(key)!.push(ref.from)
      }
    }
  }
  let order: string[]
  try {
    order = executionOrder(graph)
  } catch (e) {
    if (e instanceof DependencyCycle) reject('cycle', nodes.get(e.cycle[0])!.path)
    throw e
  }
  const ports = new Map<string, Ports>()
  function resolve(ref: AnimationRef, path: SourcePath) {
    if ('input' in ref) return supplied.get(ref.input)!.port
    const table = ports.get(ref.from)
    if (!table || !Object.hasOwn(table, ref.output)) reject('output', [...path, 'output'])
    return table[ref.output]
  }
  const trace = order.map((key) => {
    const { call, op, path, use } = nodes.get(key)!
    const inputs = Object.fromEntries(
      Object.entries(call.sockets).map(([name, socket]) => {
        const loc = [...path, ...socket.path],
          port = resolve(socket.ref, loc)
        requirePort(port, socket.expect, [...loc, 'input' in socket.ref ? 'input' : 'output'])
        return [name, port]
      }),
    )
    let outputs: Ports, children: readonly AnimationNodeTrace[] | undefined
    if ('recipe' in op) {
      const name = JSON.stringify([provider.library, use])
      if (stack.includes(name)) reject('recursiveRecipe', path)
      if (stack.length >= 16) reject('nesting', path)
      const child = capture(path, () => {
        const nested = op.recipe(call.options, inputs)
        const result = linkSource(nested.source, nested.provider, [...stack, name], budget)
        const names = Object.keys(result.source.inputs)
        if (names.length !== Object.keys(inputs).length) reject('recipeInputs', ['inputs'])
        for (const key of names) {
          if (!Object.hasOwn(inputs, key)) reject('recipeInputs', ['inputs', key])
          requirePort(inputs[key], nested.provider.inputs[key].port, ['inputs', key])
        }
        return result
      })
      children = child.nodes
      outputs = child.outputs
      kernels.set(key, (_, values) => {
        const assets = Object.fromEntries(
          Object.entries(child.source.inputs).flatMap(([k, v]) =>
            'asset' in v ? [[k, { revision: v.revision, value: values[k] }]] : [],
          ),
        )
        return unwrap(unwrap(child.bind(assets)).evaluate(values)).values
      })
    } else {
      if (--budget.remaining < 0) reject('expansionLimit', path)
      kernels.set(key, op.evaluate)
      outputs = freeze(structuredClone(capture(path, () => op.outputs(call.options, inputs))))
    }
    checkTree(outputs)
    ports.set(key, outputs)
    return {
      id: key,
      use,
      path,
      revision: op.revision,
      inputs: call.sockets,
      outputs,
      ...(children && { children }),
    }
  })
  const outputs = Object.fromEntries(
    Object.entries(source.outputs).map(([name, ref]) => [name, resolve(ref, ['outputs', name])]),
  )
  function bind(assets: Record<string, AnimationAsset>): Result<BoundAnimation> {
    return attempt(() => {
      const fixed = new Map<string, unknown>()
      for (const name of Object.keys(assets)) {
        if (!Object.hasOwn(source.inputs, name) || !('asset' in source.inputs[name]))
          reject('asset', ['inputs', name])
      }
      for (const [name, input] of Object.entries(source.inputs)) {
        if (!('asset' in input)) continue
        const asset = Object.hasOwn(assets, name) && assets[name]
        if (
          !asset ||
          asset.revision !== input.revision ||
          (asset.asset !== undefined && asset.asset !== input.asset) ||
          (asset.output !== undefined && asset.output !== input.output) ||
          asset.value === undefined ||
          supplied.get(name)!.validate?.(asset.value) === false
        )
          reject('asset', ['inputs', name])
        if (!stack.length) capture(['inputs', name], () => checkTree(asset.value))
        fixed.set(name, freeze(structuredClone(asset.value)))
      }
      // Recipe sockets can carry a different computed value every tick.
      // Only the root binding represents the host's fixed asset dependencies.
      if (!stack.length) budget.book.bind(source, fixed)
      function evaluate(
        signals: Table,
        requested: readonly string[] = Object.keys(outputs),
      ): Result<AnimationSample> {
        return attempt(() => {
          const memo = new Map<string, Table>()
          const external = new Map(fixed)
          function read(ref: AnimationRef): unknown {
            if ('input' in ref) {
              const name = ref.input
              if (!external.has(name)) {
                const value = signals[name],
                  entry = supplied.get(name)!
                if (
                  !Object.hasOwn(signals, name) ||
                  value === undefined ||
                  (entry.port.kind === 'scalar' && !Number.isFinite(value)) ||
                  entry.validate?.(value) === false
                )
                  reject('sample', ['inputs', name], 'runtime')
                external.set(name, freeze(structuredClone(value)))
              }
              return external.get(name)
            }
            if (!memo.has(ref.from)) {
              const { call, path } = nodes.get(ref.from)!
              const inputs = Object.fromEntries(
                Object.entries(call.sockets).map(([k, s]) => [k, read(s.ref)]),
              )
              const values = capture(path, () => kernels.get(ref.from)!(call.options, inputs), 'runtime')
              for (const name of Object.keys(ports.get(ref.from)!))
                if (!Object.hasOwn(values, name) || values[name] === undefined)
                  reject('output', [...path, name], 'runtime')
              memo.set(ref.from, freeze(values))
            }
            return memo.get(ref.from)![ref.output]
          }
          const values = Object.fromEntries(
            requested.map((name) => {
              if (!Object.hasOwn(outputs, name)) reject('output', ['outputs', name], 'runtime')
              return [name, read(source.outputs[name])]
            }),
          )
          return freeze({ values, executed: [...memo.keys()] })
        })
      }
      return Object.freeze({ evaluate })
    }, 'compile')
  }
  return freeze({ source, order, nodes: trace, outputs, bind })
}
type Fragment = {
  ref: z.infer<typeof outputRef>
  call: AnimationSource['program']['compose'][number]
  parents: readonly Fragment[]
}
/** Share the same fragment across branches. Separate invocations must have separate ids. */
export function animationCall(
  use: string,
  options: AnimationSource['program']['compose'][number]['options'] & { id: string },
  output: string,
  ...parents: Fragment[]
): Fragment {
  return freeze({
    ref: { from: options.id, output },
    call: { use, options: structuredClone(options) },
    parents,
  })
}
/** Collect a DAG in postorder into a portable program. Only explicit references are serialized. */
export function animationRecipe(
  outputs: Record<string, Fragment>,
): Pick<AnimationSource, 'program' | 'outputs'> {
  const visited = new Set<Fragment>(),
    ids = new Set<string>()
  const compose: AnimationSource['program']['compose'] = []
  function visit(f: Fragment) {
    if (visited.has(f)) return
    for (const p of f.parents) visit(p)
    if (ids.has(f.ref.from)) reject('duplicate', ['program', 'compose', compose.length, 'options', 'id'])
    ids.add(f.ref.from)
    visited.add(f)
    compose.push(f.call)
  }
  for (const fragment of Object.values(outputs)) visit(fragment)
  return freeze({
    program: { version: 1 as const, compose },
    outputs: Object.fromEntries(Object.entries(outputs).map(([k, f]) => [k, f.ref])),
  })
}
