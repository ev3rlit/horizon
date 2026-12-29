import { z } from 'zod'
import { materialTransferSchema } from './optical-transfer'
import { attempt, checkTree, EngineFault, type EngineIssue, type Result } from '../../engine'
import { canonical, freeze, same } from '../../ir/data'
import { fault } from '../../ir/fault'
import { parseSource, type RenderingSource } from '../../ir/source'
import { hashText } from '../../shader/hash'
import type { MaterialGrid, MaterialTile } from './bake'
import { createGraphEvaluator } from './graph-evaluation'
import { field } from './field'
import { color, surface } from './surface'
import type { Color, Field, Node, Point, Slope, Surface } from './node'
import {
  materialName,
  materialRef,
  materialSource,
  type MaterialDefinition,
  type MaterialPlan,
} from './source'
import { applyMaterialVariant, type MaterialOverride } from './variants'
import {
  graphDefinitions,
  placeholder as isPlaceholder,
  tupleInput,
  graphFinish,
  projectCatalog,
  definitionCatalog,
  materialGraphCommandSchema,
  type GraphFunctions,
  type MaterialGraphCommand,
  type MaterialGraphEntry,
  type MaterialGraphPalette,
  type MaterialGraphPort,
} from './graph-catalog'

export {
  graphValue,
  materialGraphCommandSchema,
  type MaterialGraphCommand,
  type MaterialGraphEntry,
  type MaterialGraphInput,
  type MaterialGraphPalette,
  type MaterialGraphPort,
} from './graph-catalog'

type Ref = z.output<typeof materialRef>
type Call = { use: string; options: { as: string } & Record<string, unknown> }
type Finish = { id: string; body: { version: 1; compose: Call[] }; out?: Ref }
/** Optional physical and optical companion, pinned alongside an editable graph. */
export const materialCatalogBindingSchema = z.strictObject({
  use: z.string().regex(/^[a-zA-Z][\w.-]*@\d+$/),
  extentM: z.tuple([z.number().positive(), z.number().positive()]).readonly().nullable(),
  variant: z.string().min(1).optional(),
  optics: materialTransferSchema.optional(),
  response: z.array(z.string().min(1)).readonly().optional(),
})
export type MaterialCatalogBinding = z.output<typeof materialCatalogBindingSchema>
type Draft = {
  source: RenderingSource
  finish: string
  definitions: MaterialDefinition[]
  catalog?: MaterialCatalogBinding
}
export type MaterialGraphFile = Readonly<{
  kind: 'material.graph'
  catalog?: MaterialCatalogBinding
  version: 1
  source: RenderingSource
  finish: string
  definitions: readonly MaterialDefinition[]
}>
export type MaterialGraphSnapshot = Readonly<{
  catalog?: MaterialCatalogBinding
  digest: string
  source: RenderingSource
  finish: string
  calls: readonly Call[]
  out?: Ref
  definitions: readonly MaterialDefinition[]
  issues: readonly EngineIssue[]
  valid: boolean
  canUndo: boolean
  canRedo: boolean
  /** The most recently resolved surface. When invalid, this belongs to lastGoodDigest. */
  plan?: MaterialPlan
  lastGoodDigest?: string
  diff: ReturnType<typeof difference>
}>
export type MaterialGraphConfig = Readonly<{
  functions: GraphFunctions
  palette?: MaterialGraphPalette
  source?: unknown
  finish?: string
  definitions?: readonly MaterialDefinition[]
}>

const fileSchema = z.strictObject({
  kind: z.literal('material.graph'),
  version: z.literal(1),
  source: z.unknown(),
  finish: materialName,
  definitions: graphDefinitions,
  catalog: materialCatalogBindingSchema.optional(),
})
const digest = (value: unknown) => hashText(canonical(value))
function fail(message: string, ...path: string[]): never {
  throw fault('material.graph', path, message)
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function finishOf(draft: Draft) {
  const matches = draft.source.program.compose.filter(
    (c) => c.use === 'finish@1' && c.options.id === draft.finish,
  )
  if (matches.length !== 1) fail('Select one existing finish.', draft.finish)
  return matches[0].options as unknown as Finish
}
function newSource(id: string) {
  return {
    kind: 'rendering.source',
    version: 1,
    id,
    program: {
      version: 1,
      compose: [
        { use: 'room@1', options: {} },
        { use: 'finish@1', options: { id, body: { version: 1, compose: [] } } },
      ],
    },
  }
}
function open(source?: unknown, selection?: string, definitions?: readonly MaterialDefinition[]): Draft {
  const input = typeof source === 'string' ? JSON.parse(source) : source
  if (input !== undefined) checkTree(input)
  const saved = input?.kind === 'material.graph' ? fileSchema.parse(input) : undefined
  const parsed = parseSource(
    saved ? saved.source : input === undefined ? newSource(selection ?? 'material') : input,
  )
  const finish = materialName.parse(
    selection ?? saved?.finish ?? parsed.program.compose.find((c) => c.use === 'finish@1')?.options.id,
  )
  const library = definitions ?? saved?.definitions ?? []
  checkTree(library)
  const draft = {
    source: structuredClone(parsed),
    finish,
    definitions: graphDefinitions.parse(library),
    ...(saved?.catalog && { catalog: saved.catalog }),
  }
  const options = graphFinish.parse(finishOf(draft))
  const names = new Set<string>()
  for (const {
    options: { as },
  } of options.body.compose) {
    if (names.has(as)) fail('Duplicate local name.', as)
    names.add(as)
  }
  return draft
}
function difference(before: readonly Call[], after: readonly Call[]) {
  const rows = (calls: readonly Call[]) =>
    new Map(calls.map((call, index) => [call.options.as, { call, index }]))
  const left = rows(before),
    right = rows(after)
  const added: string[] = [],
    removed: string[] = [],
    changed: string[] = [],
    moved: string[] = []
  for (const name of left.keys()) if (!right.has(name)) removed.push(name)
  for (const [name, { call, index }] of right) {
    const old = left.get(name)
    if (!old) added.push(name)
    else {
      if (!same(old.call, call)) changed.push(name)
      if (old.index !== index) moved.push(name)
    }
  }
  return { added, removed, changed, moved }
}

function references(value: unknown, found = new Set<string>()): Set<string> {
  if (value && typeof value === 'object') {
    if ('ref' in value && typeof value.ref === 'string') found.add(value.ref)
    else for (const part of Object.values(value)) references(part, found)
  }
  return found
}
function rename(value: unknown, old: string, name: string) {
  if (!value || typeof value !== 'object') return
  if ('ref' in value && value.ref === old) value.ref = name
  else for (const part of Object.values(value)) rename(part, old, name)
}
function trace(calls: readonly Call[], as: string) {
  const edges = new Map(calls.map((c) => [c.options.as, references(c.options)]))
  const inverse = new Map<string, Set<string>>()
  for (const [consumer, inputs] of edges)
    for (const source of inputs) {
      if (!inverse.has(source)) inverse.set(source, new Set())
      inverse.get(source)!.add(consumer)
    }
  const walk = (graph: Map<string, Set<string>>) => {
    const seen = new Set<string>([as])
    for (const name of seen) for (const next of graph.get(name) ?? []) seen.add(next)
    seen.delete(as)
    return [...seen]
  }
  return { inputs: [...(edges.get(as) ?? [])], dependencies: walk(edges), affects: walk(inverse) }
}
function compatible(port: MaterialGraphPort, input: MaterialGraphPort) {
  return (
    input.kind === 'reference' || (input.kind === port.kind && (!input.unit || input.unit === port.unit))
  )
}
// In the layer stack, exchanging two adjacent unary layers also changes the order
// of function application. Refuse a fork: its side branch would silently change.
function swapLayers(
  options: Finish,
  lower: Call,
  upper: Call,
  entry: (use: string) => MaterialGraphEntry,
) {
  const source = (call: Call) => {
    const fn = entry(call.use)
    if (fn.outputs.length !== 1 || fn.outputs[0].kind !== 'surface') return
    const port = fn.inputs.find((i) => i.kind === 'surface')
    if (!port) return
    const parsed = materialRef.safeParse(call.options[port.id])
    if (parsed.success) return { id: port.id, ref: parsed.data }
  }
  const a = source(lower),
    b = source(upper)
  if (!a || !b || b.ref.ref !== lower.options.as) return
  const calls = options.body.compose
  if (
    options.out?.ref === lower.options.as ||
    calls.some((c) => c !== upper && references(c.options).has(lower.options.as))
  )
    return
  if (
    Object.entries(upper.options).some(([id, v]) => id !== b.id && references(v).has(lower.options.as))
  )
    return
  const redirect = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    if ('ref' in value && value.ref === upper.options.as) {
      value.ref = lower.options.as
      if ('port' in value) value.port = entry(lower.use).outputs[0].id
    } else for (const item of Object.values(value)) redirect(item)
  }
  for (const c of calls) if (c !== upper && c !== lower) redirect(c.options)
  redirect(options.out)
  upper.options[b.id] = a.ref
  lower.options[a.id] = { ref: upper.options.as }
}

function project(value: Node): Surface {
  switch (value.gives) {
    case 'surface':
      return value as Surface
    case 'color':
      return surface.of({ color: value as Color })
    case 'field':
      return surface.of({ color: color.scale([1, 1, 1], value as Field) })
    case 'slope':
      return surface.of({ slope: value as Slope })
    case 'point':
      return surface.of({
        color: color.mix([0, 0, 0], [1, 1, 1], field.add(0.5, field.coordinate('x', value as Point))),
      })
    default:
      return fail('This port needs an explicit projection.', value.gives)
  }
}

type Commands = MaterialGraphCommand | readonly MaterialGraphCommand[]

export const materialProposalSchema = z.strictObject({
  kind: z.literal('material.proposal'),
  version: z.literal(1),
  title: z.string().min(1).max(200),
  baseDigest: z.string().min(1),
  commands: z.array(materialGraphCommandSchema).min(1).max(1024),
})
export type MaterialProposal = z.output<typeof materialProposalSchema>

/** A session holds only detached source revisions. Render plans and cached pixels never enter the file. */
export function createMaterialGraph(config: MaterialGraphConfig) {
  const { functions } = config
  const builtins = projectCatalog(functions, config.palette)
  const history: Draft[] = [],
    future: Draft[] = []
  const entries = (draft: Draft) => [...builtins, ...definitionCatalog(functions, draft.definitions)]
  let resolved: { key: string; library: ReturnType<typeof materialSource> } | undefined
  function prepared(draft: Draft) {
    const key = digest(draft.definitions)
    if (resolved?.key !== key)
      resolved = { key, library: materialSource({ functions, definitions: draft.definitions }) }
    return resolved.library
  }
  const lookup = (draft: Draft, use: string) =>
    entries(draft).find((c) => c.use === use) ?? fail('Unknown versioned function.', use)

  function evaluate(draft: Draft, previous?: MaterialGraphSnapshot): MaterialGraphSnapshot {
    const options = finishOf(draft)
    graphFinish.parse(options)
    const calls = options.body.compose
    const key = digest(draft)
    const resolver = prepared(draft)
    definitionCatalog(functions, draft.definitions)
    const issues: EngineIssue[] = []
    if (!calls.length)
      issues.push(fault('material.empty', ['body', 'compose'], 'Add a material function.').data)
    if (!options.out) issues.push(fault('material.output', ['out'], 'Choose a surface output.').data)
    let plan: MaterialPlan | undefined
    if (calls.length && options.out) {
      const result = resolver.resolve(options)
      if (result.ok) plan = result.value
      else issues.push(result.error)
    }
    return freeze({
      ...draft,
      digest: key,
      calls,
      out: options.out,
      issues,
      valid: !!plan,
      canUndo: !!history.length,
      canRedo: !!future.length,
      plan: plan ?? previous?.plan,
      lastGoodDigest: plan ? key : previous?.lastGoodDigest,
      diff: difference(previous?.calls ?? [], calls),
    })
  }
  let draft = open(config.source, config.finish, config.definitions)
  let current = evaluate(draft)
  function edit(work: Draft, command: MaterialGraphCommand): Draft {
    if (command.op === 'load') return open(command.source, command.finish, command.definitions)
    if (command.op === 'define') {
      work.definitions.push(command.definition)
      return work
    }
    const options = finishOf(work)
    const calls = options.body.compose
    const find = (as: string) =>
      calls.find((c) => c.options.as === as) ?? fail('Unknown local name.', as)
    const unique = (as: string) => {
      if (calls.some((c) => c.options.as === as)) fail('Duplicate local name.', as)
      return as
    }
    const fresh = (base: string) => {
      let name = base
      for (let i = 2; calls.some((c) => c.options.as === name); i++) name = base + '.' + i
      return name
    }
    const output = (ref: Ref) => {
      const ports = lookup(work, find(ref.ref).use).outputs
      return (
        ports.find((p) => p.id === ref.port) ??
        (!ref.port && ports.length === 1 ? ports[0] : fail('Select a declared output port.', ref.ref))
      )
    }
    if (command.op === 'extract' || command.op === 'inline') {
      const selected = command.op === 'extract' ? command.calls : [command.as]
      if (new Set(selected).size !== selected.length) fail('Select each call once.')
      selected.forEach(find)
      const expected = calls.filter((c) => selected.includes(c.options.as))
      const change =
        command.op === 'extract'
          ? {
              op: 'extract',
              expected,
              path: [expected[0].options.as],
              as: command.as,
              use: command.use,
              ...(command.inputs && { inputs: command.inputs }),
            }
          : { op: 'inline', expected: expected[0], path: [command.as] }
      const variant = unwrap(
        applyMaterialVariant(
          work.source,
          {
            finish: work.finish,
            baseDigest: digest(work.source),
            changes: [change] as MaterialOverride['changes'],
          },
          { functions, definitions: work.definitions },
        ),
      )
      return {
        ...open(variant.source, work.finish, variant.definitions),
        ...(work.catalog && { catalog: work.catalog }),
      }
    }
    if (command.op === 'add') {
      const entry = lookup(work, command.use)
      const as = command.as ? unique(command.as) : fresh(command.use.split('@')[0])
      const values = Object.fromEntries(
        Object.entries(entry.defaults).filter(([, v]) => !isPlaceholder(v)),
      )
      calls.push({ use: entry.use, options: { ...structuredClone(values), ...command.options, as } })
      const surfaces = entry.outputs.filter((o) => o.kind === 'surface')
      if (!options.out && surfaces.length === 1)
        options.out = entry.outputs.length === 1 ? { ref: as } : { ref: as, port: surfaces[0].id }
      return work
    }
    const call = find(command.as),
      index = calls.indexOf(call)
    switch (command.op) {
      case 'rename':
        if (command.as === command.name) break
        call.options.as = unique(command.name)
        rename(options, command.as, command.name)
        break
      case 'duplicate':
        calls.splice(index + 1, 0, {
          use: call.use,
          options: {
            ...structuredClone(call.options),
            as: command.name ? unique(command.name) : fresh(command.as),
          },
        })
        break
      case 'move': {
        if (command.index >= calls.length) fail('Outside the composition.', command.as)
        if (Math.abs(command.index - index) === 1)
          swapLayers(
            options,
            calls[Math.min(index, command.index)],
            calls[Math.max(index, command.index)],
            (use) => lookup(work, use),
          )
        calls.splice(index, 1)
        calls.splice(command.index, 0, call)
        const { dependencies, affects } = trace(calls, command.as)
        if (
          calls.slice(0, command.index).some((c) => affects.includes(c.options.as)) ||
          calls.slice(command.index + 1).some((c) => dependencies.includes(c.options.as))
        )
          fail('A producer must precede its consumers.', command.as)
        break
      }
      case 'remove':
        calls.splice(index, 1)
        if (options.out?.ref === command.as) delete options.out
        for (const target of calls)
          for (const [id, value] of Object.entries(target.options)) {
            if (references(value).has(command.as)) delete target.options[id]
          }
        break
      case 'replace': {
        const next = lookup(work, command.use)
        const values: Record<string, unknown> = {}
        for (const input of next.inputs) {
          if (tupleInput(input.id, next.defaults)) continue
          const value = Object.hasOwn(call.options, input.id) ? call.options[input.id] : input.default
          if (value !== undefined && !isPlaceholder(value)) values[input.id] = structuredClone(value)
        }
        calls[index] = { use: command.use, options: { ...values, ...command.options, as: command.as } }
        break
      }
      case 'output': {
        const ref = command.port ? { ref: command.as, port: command.port } : { ref: command.as }
        if (output(ref).kind !== 'surface') fail('Select a surface for the final output.', ref.ref)
        options.out = ref
        break
      }
      case 'connect':
      case 'disconnect':
      case 'set': {
        const input =
          lookup(work, call.use).inputs.find((i) => i.id === command.input) ??
          fail('Unknown input.', command.as, command.input)
        const assign = (value: unknown) => {
          const part = tupleInput(input.id, call.options)
          if (part) part.values[part.index] = value
          else call.options[input.id] = value
        }
        if (command.op === 'connect') {
          if (!input.connectable || !compatible(output(command.from), input))
            fail('Incompatible port kind or unit.', command.as, input.id)
          const source = command.from.ref
          const dependencies = trace(calls, source).dependencies
          if (source === command.as || dependencies.includes(command.as))
            fail('This connection would create a cycle.', command.as, input.id)
          // A newly added producer can be wired into an older call. Move only its dependency chain.
          const earlier = new Set([source, ...dependencies])
          const move = calls.slice(index + 1).filter((c) => earlier.has(c.options.as))
          for (const item of move) calls.splice(calls.indexOf(item), 1)
          calls.splice(index, 0, ...move)
          assign(command.from)
        } else if (command.op === 'disconnect') {
          if (input.default !== undefined && !isPlaceholder(input.default))
            assign(structuredClone(input.default))
          else delete call.options[input.id]
        } else {
          if (references(command.value).size) fail('Use connect for a reference.', command.as, input.id)
          assign(command.value)
        }
        break
      }
    }
    return work
  }

  function propose(commands: Commands, expectedDigest?: string) {
    return attempt(
      () => {
        if (expectedDigest !== undefined && expectedDigest !== current.digest)
          fail('Stale graph revision.', 'digest')
        checkTree(commands)
        const batch = z
          .array(materialGraphCommandSchema)
          .min(1)
          .max(1024)
          .parse(structuredClone(Array.isArray(commands) ? commands : [commands]))
        let work = structuredClone(draft)
        for (const command of batch) work = edit(work, command)
        return evaluate(open({ kind: 'material.graph', version: 1, ...work }), current)
      },
      'validation',
      'render.material.graph',
    )
  }
  function publish(next: MaterialGraphSnapshot) {
    draft = {
      source: next.source,
      finish: next.finish,
      definitions: [...next.definitions],
      ...(next.catalog && { catalog: next.catalog }),
    }
    current = freeze({ ...next, canUndo: !!history.length, canRedo: !!future.length })
    return current
  }
  function restore(from: Draft[], to: Draft[]) {
    return attempt(
      () => {
        const target = from.at(-1) ?? fail('No revision in this direction.')
        const next = evaluate(target, current)
        to.push(draft)
        from.pop()
        return publish(next)
      },
      'validation',
      'render.material.history',
    )
  }

  const evaluator = createGraphEvaluator()
  const cache = new Map<string, MaterialTile>()
  let bytes = 0,
    hits = 0,
    misses = 0
  function inspect(
    as: string,
    port?: string,
    grid: MaterialGrid = { width: 64, height: 64, extentM: draft.catalog?.extentM ?? [1, 1] },
  ): Result<MaterialTile> {
    return attempt(
      () => {
        if (draft.catalog?.extentM === null)
          fail('Physical extent needs independent confirmation.', draft.catalog.use, 'extentM')
        grid.signal?.throwIfAborted()
        const needed = new Set([as, ...trace(current.calls, as).dependencies])
        const compose = current.calls.filter((c) => needed.has(c.options.as))
        const out = port ? { ref: as, port } : { ref: as }
        const plan = unwrap(
          prepared(draft).preview({ id: draft.finish, body: { version: 1, compose }, out }, project),
        )
        const root = plan.steps.at(-1)!
        const inputs = Object.fromEntries(root.reads.map((id) => [id, grid.inputs?.[id]]))
        const key = digest({
          root: root.key,
          width: grid.width,
          height: grid.height,
          extentM: grid.extentM,
          region: grid.region,
          samples: grid.samples,
          inputs,
        })
        const cached = cache.get(key)
        if (cached && cached.width * cached.height * 64 <= (grid.budgetBytes ?? Infinity)) {
          hits++
          cache.delete(key)
          cache.set(key, cached)
          return structuredClone(cached)
        }
        misses++
        const tile = evaluator.sample(plan, grid)
        const size = tile.width * tile.height * 64,
          limit = 16 * 1024 * 1024
        if (size <= limit) {
          while (bytes + size > limit) {
            const oldest = cache.keys().next().value!
            const victim = cache.get(oldest)!
            bytes -= victim.width * victim.height * 64
            cache.delete(oldest)
          }
          cache.set(key, structuredClone(tile))
          bytes += size
        }
        return tile
      },
      'runtime',
      'render.material.preview',
    )
  }
  return {
    read: () => current,
    save: (): MaterialGraphFile => freeze({ kind: 'material.graph', version: 1, ...draft }),
    catalog(query = ''): readonly MaterialGraphEntry[] {
      const text = query.toLowerCase().trim()
      return entries(draft).filter((c) =>
        [
          c.use,
          c.label,
          c.category,
          c.description,
          ...c.inputs.flatMap((p) => [
            p.id,
            p.kind,
            p.unit ?? '',
            ...(Array.isArray(p.schema.enum) ? p.schema.enum.map(String) : []),
          ]),
          ...c.outputs.flatMap((p) => [p.id, p.kind, p.unit ?? '']),
        ].some((s) => s.toLowerCase().includes(text)),
      )
    },
    compatible(as: string, input: string) {
      const target = current.calls.find((c) => c.options.as === as) ?? fail('Unknown local name.', as)
      const socket =
        lookup(draft, target.use).inputs.find((i) => i.id === input) ?? fail('Unknown input.', as, input)
      const blocked = new Set([as, ...trace(current.calls, as).affects])
      return current.calls
        .filter((c) => !blocked.has(c.options.as))
        .flatMap((c) =>
          lookup(draft, c.use)
            .outputs.filter((p) => socket.connectable && compatible(p, socket))
            .map((p) => ({ ref: c.options.as, port: p.id })),
        )
    },
    trace(as: string) {
      const origins = current.valid ? current.plan?.origins.filter((o) => o.call[0] === as) : undefined
      return { ...trace(current.calls, as), channels: [...new Set(origins?.flatMap((o) => o.channels))] }
    },
    inspect,
    cache: () => ({ entries: cache.size, bytes, hits, misses, ...evaluator.status() }),
    clearCache() {
      cache.clear()
      bytes = 0
      hits = 0
      misses = 0
      evaluator.clear()
    },
    profile(grid: MaterialGrid = { width: 16, height: 16, extentM: draft.catalog?.extentM ?? [1, 1] }) {
      return attempt(
        () => {
          if (draft.catalog?.extentM === null)
            fail('Physical extent needs independent confirmation.', draft.catalog.use, 'extentM')
          if (!current.valid || !current.plan) return fail('Choose a valid surface before profiling.')
          return evaluator.profile(current.plan, grid)
        },
        'runtime',
        'render.material.profile',
      )
    },
    propose,
    request(prompt: string, selection: readonly string[] = []) {
      for (const id of selection)
        if (!current.calls.some((c) => c.options.as === id)) fail('Unknown local name.', id)
      const catalog = JSON.parse(JSON.stringify(entries(draft))) as MaterialGraphEntry[]
      return freeze({
        kind: 'material.request' as const,
        version: 1 as const,
        prompt,
        baseDigest: current.digest,
        selection: [...selection],
        graph: { kind: 'material.graph' as const, version: 1 as const, ...draft },
        catalog,
        // Zod also places a non-enumerable Standard Schema hook on the conversion.
        responseSchema: structuredClone(z.toJSONSchema(materialProposalSchema, { io: 'input' })),
      })
    },
    review(raw: unknown) {
      return attempt(
        () => {
          checkTree(raw)
          const proposal = materialProposalSchema.parse(structuredClone(raw))
          const after = unwrap(propose(proposal.commands, proposal.baseDigest))
          return freeze({ proposal, before: current, after })
        },
        'validation',
        'render.material.proposal',
      )
    },
    apply(commands: Commands, expectedDigest?: string): Result<MaterialGraphSnapshot> {
      const next = propose(commands, expectedDigest)
      if (!next.ok || next.value.digest === current.digest) return next
      history.push(draft)
      if (history.length > 100) history.shift()
      future.length = 0
      return { ok: true, value: publish(next.value) }
    },
    undo: () => restore(history, future),
    redo: () => restore(future, history),
  }
}
