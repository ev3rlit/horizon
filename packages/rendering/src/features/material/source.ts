import { planMaterial, type MaterialExecution } from './planning'
import { materialBake, type MaterialBakeRequest } from './device-bake'
import { z } from 'zod'
import { attempt, checkTree, defineCall, EngineFault, library } from '../../engine'
import { idSchema } from '../../ir/schema'
import { canonical, freeze } from '../../ir/data'
import { fail, type FaultPath } from '../../ir/fault'
import { hashText } from '../../shader/hash'
import { defineMaterial } from './define'
import { steps, type Node, type NodeKind, type Surface } from './node'

export const materialName = z.string().regex(/^[a-zA-Z][\w.-]*$/)
export const materialRef = z.strictObject({ ref: materialName, port: materialName.optional() })
const program = z.strictObject({ version: z.literal(1), compose: z.array(z.json()).min(1).max(1024) })
export const finishOptions = z.strictObject({ id: idSchema, body: program, out: materialRef })
type Ref = z.output<typeof materialRef>
type Options = Record<string, unknown>
type Outputs = Readonly<Record<string, Node>>
type Lookup = <K extends NodeKind>(ref: Ref, kind: K, unit?: string) => Node<K>
type Port = Readonly<{ kind: NodeKind; unit?: string }>
type Ports = Readonly<Record<string, Port>>
export type MaterialFunction = Readonly<{
  schema: z.ZodObject
  outputs: Ports
  build?: (options: Options, read: Lookup) => Outputs
  definition?: MaterialDefinition
  revision: string
}>
export type MaterialDefinition = Readonly<{
  use: string
  inputs: Readonly<
    Record<string, Port | { kind: 'number'; unit: string; min: number; max: number; default?: number }>
  >
  body: unknown
  outputs: Readonly<Record<string, Ref>>
}>
/** Bind a strict, versioned option schema to a trusted, side-effect free material constructor. */
export function materialFunction<S extends z.ZodObject>(
  schema: S,
  outputs: Ports,
  build: (options: z.output<S>, read: Lookup) => Outputs,
  revision = '1',
): MaterialFunction {
  return { schema, outputs, build: (options, read) => build(options as z.output<S>, read), revision }
}
export type MaterialOrigin = Readonly<{
  path: FaultPath
  call: readonly string[]
  use: string
  ports: Readonly<Record<string, number | null>>
  inputs: readonly string[]
  channels: readonly string[]
  steps: readonly number[]
}>
export type MaterialPlan = Readonly<{
  id: string
  surface: Surface
  origins: readonly MaterialOrigin[]
  stepOrigins: readonly (readonly string[][])[]
  steps: readonly Readonly<{
    op: string
    version: number
    output: NodeKind
    args: readonly number[]
    literals: readonly number[]
    reads: readonly string[]
    frequency: 'static' | 'input' | 'pixel'
    derivative: boolean
    uses: readonly string[]
    key: string
    channels: readonly string[]
  }>[]
}>
const channels = [
  'color',
  'alpha',
  'roughness',
  'metallic',
  'occlusion',
  'emissive',
  'height',
  'slope',
  'wetness',
  'shading',
  'reactive',
]
const written: Readonly<Record<string, string>> = {
  paint: 'color',
  polish: 'roughness',
  metal: 'metallic',
  occlude: 'occlusion',
  emit: 'emissive',
  cut: 'alpha',
  shade: 'shading',
  detail: 'slope',
  react: 'reactive',
}
// An exact CPU projection through operations that leave the requested component
// unchanged. Falling back to the entire surface is safe for a blend or a wet film.
export function projectionInput(steps: MaterialPlan['steps'], index: number): number | undefined {
  const step = steps[index]
  const lane = step.op
  const slot = ['color', 'roughness', 'metallic'].indexOf(lane)
  if (slot < 0 && lane !== 'occlusion') return
  let from = steps[step.args[0]]
  while (from) {
    if (from.op === 'surface') return slot >= 0 ? from.args[slot] : undefined
    if (from.op === 'displace') {
      from = steps[from.args[0]]
      continue
    }
    const changed = written[from.op]
    if (!changed) return
    if (changed === lane) return from.args[1]
    from = steps[from.args[0]]
  }
}

// Each surface lane carries the mask of final channels that depend on it. A field
// projected from a surface can drive a different channel several layers later.
const lane = Object.fromEntries(channels.map((name, i) => [name, i]))
const projections = new Set(['color', 'roughness', 'occlusion', 'metallic', 'wetness', 'relief'])
function effects(nodes: Node[]) {
  const outputs = new Map<Node, number>()
  const lanes = new Map<Node, number[]>()
  const root = nodes.at(-1)!
  lanes.set(
    root,
    channels.map((_, i) => 1 << i),
  )
  outputs.set(root, (1 << channels.length) - 1)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const item = nodes[i],
      required = outputs.get(item) ?? 0
    if (!required) continue
    const op = item.op ?? ''
    const write = written[op]
    const source = lanes.get(item)
    const read = (name: string) => source?.[lane[name]] ?? 0
    item.args.forEach((arg, k) => {
      let mask = required
      if (arg.gives === 'surface') {
        const dest = lanes.get(arg) ?? channels.map(() => 0)
        lanes.set(arg, dest)
        mask = 0
        function demand(name: string, target: number) {
          dest[lane[name]] |= target
          mask |= target
        }
        if (projections.has(op)) {
          if (op === 'relief') {
            demand('height', required)
            demand('slope', required)
          } else demand(op, required)
        } else if (source && (write || op === 'wet' || op === 'cover' || op === 'displace')) {
          for (const name of channels) if (name !== write || op === 'detail') demand(name, read(name))
          if (op === 'cover') {
            // Height and slope set the blend weight, including the antialiased border.
            demand('height', required)
            demand('slope', required)
          } else if (op === 'wet') {
            const pond = read('roughness') | read('slope') | read('occlusion') | read('wetness')
            demand('metallic', read('color'))
            demand('height', pond)
            demand('slope', pond)
          }
        } else {
          // Opaque device extension. It can read any part of the input.
          for (const name of channels) demand(name, required)
        }
      } else if (op === 'surface') {
        mask = [
          read('color'),
          read('roughness'),
          read('metallic'),
          read('height') | read('slope'),
          read('slope'),
        ][k]
      } else if (op === 'displace') mask = read('height') | read('slope')
      else if (write) mask = read(write)
      else if (op === 'wet') {
        mask = read('color') | read('roughness')
        if (k === 1) mask |= read('wetness') | read('occlusion') | read('slope')
      }
      outputs.set(arg, (outputs.get(arg) ?? 0) | mask)
    })
  }
  return (item: Node) => channels.filter((_, i) => ((outputs.get(item) ?? 0) & (1 << i)) !== 0)
}
function describe(surface: Surface) {
  const ids = new Map<Node, number>()
  const rows: MaterialPlan['steps'][number][] = []
  const nodes = steps(surface)
  const affected = effects(nodes)
  for (const item of nodes) {
    if (item.role === 'below') fail('material.scope', ['out'], 'Unbound lower surface')
    const args = item.args.map((n) => ids.get(n)!)
    const reads = [
      ...new Set([...args.flatMap((i) => rows[i].reads), ...(item.input ? [item.input] : [])]),
    ].sort()
    const op = item.op ?? 'device'
    const key = hashText(
      canonical([
        op,
        1,
        item.gives,
        item.literals,
        item.input,
        item.code,
        item.uses,
        item.uniforms,
        args.map((i) => rows[i].key),
      ]),
    )
    ids.set(item, rows.length)
    rows.push({
      op,
      version: 1,
      output: item.gives,
      args,
      literals: item.literals ?? [],
      reads,
      frequency:
        item.derives || args.some((i) => rows[i].frequency === 'pixel')
          ? 'pixel'
          : reads.length
            ? 'input'
            : 'static',
      derivative: !!item.derives,
      uses: item.uses ?? [],
      key,
      channels: affected(item),
    })
  }
  return { ids, rows }
}
type Value = { node: Node; unit?: string }
type Scope = Map<string, Record<string, Value>>
const registered = /^[\w.-]+@[1-9]\d*$/
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key)
const names = (o: object) => Object.keys(o).sort()
function bind(value: unknown, options: Options, path: FaultPath): unknown {
  if (Array.isArray(value)) return value.map((v, i) => bind(v, options, [...path, i]))
  if (!value || typeof value !== 'object') return value
  if ('arg' in value) {
    if (
      typeof value.arg !== 'string' ||
      !own(options, value.arg) ||
      value.arg === 'as' ||
      names(value).length !== 1
    )
      fail('material.argument', path, 'Unknown definition argument')
    return options[value.arg]
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bind(v, options, [...path, k])]))
}
function lookup(scope: Scope, ref: Ref, path: FaultPath) {
  const result = scope.get(ref.ref)
  if (!result) fail('material.reference', path, 'Expected an earlier call', { actual: ref })
  const keys = names(result)
  const key = ref.port ?? (keys.length === 1 ? keys[0] : '')
  if (!own(result, key))
    fail('material.port', path, 'Choose a declared output port', { actual: ref, expected: keys })
  return result[key]
}
/** Publish a composable definition in a project catalog, preserving its body for inspection and inlining. */
export function materialRecipe(def: MaterialDefinition, outputs: Ports = {}): MaterialFunction {
  checkTree(def)
  const fields: Record<string, z.ZodType> = { as: materialName }
  for (const [k, input] of Object.entries(def.inputs)) {
    if (k === 'as' || !materialName.safeParse(k).success)
      fail('material.parameter', [def.use, k], 'Invalid argument name')
    if (input.kind === 'number') {
      if (!(
        Number.isFinite(input.min) &&
        Number.isFinite(input.max) &&
        input.max >= input.min &&
        input.unit
      ))
        fail('material.range', [def.use, k], 'Invalid numeric port')
      const schema = z.number().min(input.min).max(input.max)
      fields[k] = input.default === undefined ? schema : schema.prefault(input.default)
    } else fields[k] = materialRef
  }
  const definition = freeze(structuredClone(def))
  return {
    schema: z.strictObject(fields),
    outputs,
    revision: hashText(canonical(definition)),
    definition,
  }
}
/** Create a private library. Only shallow data crosses the general composition boundary. */
export function materialSource(config: {
  request?: Readonly<Record<string, MaterialBakeRequest | MaterialExecution>>
  functions: Readonly<Record<string, MaterialFunction>>
  definitions?: readonly MaterialDefinition[]
  trace?: (plan: MaterialPlan) => void
}) {
  const functions = new Map(Object.entries(config.functions))
  for (const def of config.definitions ?? []) {
    if (functions.has(def.use)) fail('material.duplicate', [def.use], 'Duplicate material definition')
    functions.set(def.use, materialRecipe(def))
  }
  const entries = [...functions].map(([use, fn]) => {
    if (!registered.test(use) || !fn.schema.shape.as)
      fail('material.version', [use], 'Expected a versioned function and an as option')
    return [use, defineCall(fn.schema, (options) => ({ use, options }))] as const
  })
  const calls = library(Object.fromEntries(entries))
  const manifest = [...functions].map(([use, f]) => ({
    use,
    definitionDigest: f.definition ? f.revision : hashText(canonical([use, f.revision, f.outputs])),
    dependencies: f.definition
      ? program.parse(f.definition.body).compose.map((c) => (c as { use: string }).use)
      : [],
    schemaDigest: hashText(canonical(z.toJSONSchema(f.schema, { io: 'input' }))),
    outputs: f.outputs,
  }))
  function resolve(
    options: z.output<typeof finishOptions>,
    preview?: (value: Node) => Surface,
  ): MaterialPlan {
    const owners = new Map<Node, string[][]>()
    const origins: {
      path: FaultPath
      call: string[]
      use: string
      outputs: Record<string, Value>
      inputs: string[]
      created: Node[]
    }[] = []
    let count = 0,
      refs = 0
    function expand(
      body: unknown,
      stack: string[],
      trail: string[],
      prefix: FaultPath,
      initial: Scope,
    ): Scope {
      if (stack.length > 16) fail('material.limit', prefix, 'Definition nesting exceeds 16')
      const scope = new Map(initial)
      const result = calls.expandResult(body)
      if (!result.ok) throw new EngineFault({ ...result.error, path: [...prefix, ...result.error.path] })
      for (const [i, { use, options: o }] of result.value.entries()) {
        const path = [...prefix, 'compose', i, 'options']
        if (++count > 16384) fail('material.limit', path, 'Too many expanded calls')
        const as = o.as as string
        if (scope.has(as)) fail('material.duplicate', [...path, 'as'], 'Duplicate local name', { as })
        const fn = functions.get(use)!
        const call = [...trail, as]
        const inputs: string[] = []
        const read: Lookup = (ref, kind, unit) => {
          const site = [...path, Object.keys(o).find((k) => o[k] === ref) ?? 'ref']
          if (++refs > 65536) fail('material.limit', site, 'Too many references')
          const value = lookup(scope, ref, site)
          if (value.node.gives !== kind || (unit !== undefined && unit !== value.unit))
            fail('material.port', site, 'Incompatible material port', {
              expected: { kind, unit },
              actual: { kind: value.node.gives, unit: value.unit },
            })
          inputs.push(ref.ref)
          return value.node as Node<typeof kind>
        }
        let outputs: Record<string, Value>
        if (fn.definition) {
          if (stack.includes(use))
            fail('material.cycle', path, 'Recursive material definition', { stack, use })
          const d = fn.definition
          const params: Options = { ...o }
          const external: Scope = new Map()
          for (const [k, input] of Object.entries(d.inputs)) {
            if (input.kind === 'number') continue
            const node = read(o[k] as Ref, input.kind, input.unit)
            const local = 'arg.' + k
            external.set(local, { value: { node, unit: input.unit } })
            params[k] = { ref: local }
          }
          const inner = expand(
            bind(d.body, params, path),
            [...stack, use],
            call,
            [...path, 'body'],
            external,
          )
          outputs = Object.fromEntries(
            Object.entries(d.outputs).map(([k, ref]) => [
              k,
              lookup(inner, ref, [...path, 'outputs', k]),
            ]),
          )
        } else {
          const made = fn.build!(o, read)
          if (canonical(names(made)) !== canonical(names(fn.outputs)))
            fail('material.port', path, 'Constructor result ports differ from its declaration')
          outputs = Object.fromEntries(
            Object.entries(made).map(([k, node]) => {
              const port = fn.outputs[k]
              if (node.gives !== port.kind)
                fail('material.port', path, 'Unexpected output type', {
                  expected: port.kind,
                  actual: node.gives,
                })
              return [k, { node, unit: port.unit }]
            }),
          )
        }
        const created: Node[] = []
        // Stop at the previous call boundary, even when an input is referenced several times.
        const visit = (node: Node) => {
          if (owners.has(node)) return
          owners.set(node, [call])
          created.push(node)
          node.args.forEach(visit)
        }
        for (const { node } of Object.values(outputs)) {
          if (owners.has(node)) owners.get(node)!.push(call)
          else visit(node)
        }
        scope.set(as, outputs)
        origins.push({ path, call, use, outputs, inputs, created })
      }
      return scope
    }
    const scope = expand(options.body, [], [], ['body'], new Map())
    const selected = lookup(scope, options.out, ['out']).node
    const root = preview ? preview(selected) : selected
    if (root.gives !== 'surface')
      fail('material.output', ['out'], 'A finish must return a surface', { actual: root.gives })
    const surface = root as Surface
    const { ids, rows } = describe(surface)
    return freeze({
      id: options.id,
      surface,
      steps: rows,
      stepOrigins: [...ids.keys()].map((n) => owners.get(n) ?? []),
      origins: origins.map(({ outputs, created, ...rest }) => ({
        steps: created.flatMap((n) => (ids.has(n) ? [ids.get(n)!] : [])).sort((a, b) => a - b),
        channels: [
          ...new Set(created.flatMap((n) => (ids.has(n) ? rows[ids.get(n)!].channels : []))),
        ].sort(),
        ...rest,
        ports: Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, ids.get(v.node) ?? null])),
      })),
    })
  }
  return {
    manifest: freeze(manifest),
    search: calls.search,
    /** Project one intermediate output into the same evaluator without changing the authored finish. */
    preview: (input: unknown, project: (value: Node) => Surface) =>
      attempt(
        () => {
          checkTree(input)
          return resolve(finishOptions.parse(input), project)
        },
        'validation',
        'render.material.preview',
      ),
    resolve: (input: unknown) =>
      attempt(
        () => {
          checkTree(input)
          return resolve(finishOptions.parse(input))
        },
        'validation',
        'render.material',
      ),
    entry: defineCall(finishOptions, (options) => {
      const plan = resolve(options)
      const request = config.request?.[plan.id]
      const baked = request
        ? 'capabilities' in request
          ? planMaterial(plan.id, plan.surface, request)
          : materialBake(plan.id, plan.surface, request)
        : undefined
      const material = defineMaterial(plan.id, baked?.surface ?? plan.surface)
      config.trace?.(plan)
      return baked?.feature ? [baked.feature, material] : material
    }),
  }
}
