import { z } from 'zod'
import { attempt, checkTree, defineCall, EngineFault, err, issue, ok, type Result } from '../engine'
import { compilePlanResult } from '../compile/plan'
import { validateFramePlan } from '../features/frame/check'
import { checkInputUses } from '../compile/inputs'
import { define, type Change, type DocumentPart } from './compose'
import { freeze } from './data'
import { parseDocument } from './document'
import { fail } from './fault'
import type { FeatureDefinition, Options, Parameters } from './feature'
import { idSchema } from './schema'
import { bindingSchema, checkBindings, validateSourceContracts, type RenderPorts } from './semantics'
import type { Capabilities, Document, Parameter, Plan } from './types'

/** Checks the source envelope only. The host's trusted library checks and expands each call once. */
export const renderingSourceSchema = z.strictObject({
  kind: z.literal('rendering.source'),
  contract: z.literal('frame').optional(),
  version: z.literal(1),
  id: idSchema,
  program: z.strictObject({
    version: z.literal(1),
    compose: z
      .array(
        z.strictObject({
          use: z.string().regex(/^[\w.-]+@[1-9]\d*$/),
          options: z.record(z.string(), z.json()),
        }),
      )
      .min(1)
      .max(1024),
  }),
  bindings: z.array(bindingSchema).default([]),
})
export type RenderingSource = z.output<typeof renderingSourceSchema>
export type RenderingLibrary = Readonly<{
  expand(
    program: unknown,
    record?: (call: number, part: number) => void,
  ): readonly Change<DocumentPart>[]
}>
export type RenderingOrigin = Readonly<{
  id: string
  use: string
  path: (string | number)[]
}>
export type ExpandedSource = Readonly<{
  source: RenderingSource
  document: Document
  origins: readonly RenderingOrigin[]
}>
export type CompiledSource = ExpandedSource & Readonly<{ plan: Plan }>

/** Reads a detached editable declaration. Functions and expanded IR cannot be embedded in place of calls. */
export function parseSource(input: unknown): RenderingSource {
  const data = typeof input === 'string' ? JSON.parse(input) : input
  checkTree(data)
  const checked = renderingSourceSchema.safeParse(data)
  if (!checked.success) {
    const detail = checked.error.issues[0]
    const path = detail.path.map((k) => (typeof k === 'number' ? k : String(k)))
    if (detail.code === 'unrecognized_keys') path.push(detail.keys[0])
    fail('schema', path, detail.message, {}, 'validation')
  }
  return freeze(checked.data)
}

function option(item: Parameter): z.ZodType {
  const number = () => {
    let result = item.type === 'integer' ? z.number().int() : z.number()
    if (item.minimum !== undefined) result = result.min(item.minimum)
    if (item.maximum !== undefined) result = result.max(item.maximum)
    return result
  }
  switch (item.type) {
    case 'text':
      return z.string()
    case 'boolean':
      return z.boolean()
    case 'choice':
      return z.literal(item.choices!)
    case 'vector':
      return z.array(number()).length((item.value as readonly number[]).length)
    case 'color':
      return z.array(number()).min(3).max(4)
    default:
      return number()
  }
}

/** Registers the options of a rendering definition with the composition library. */
export function sourceFeature<P extends Parameters>(definition: FeatureDefinition<P>) {
  const entries = Object.entries(definition.parameters).map(([id, item]) => [
    id,
    option(item).default(item.value).describe(item.description),
  ])
  const schema = z.strictObject(Object.fromEntries(entries)) as unknown as z.ZodType<
    Options<P>,
    Options<P>
  >
  return defineCall(schema, (options) => definition(options))
}

/** Expands an authored program once. Call positions stay outside the device plan cache. */
export function expandSource(input: unknown, library: RenderingLibrary): Result<ExpandedSource> {
  return attempt(
    () => {
      const source = parseSource(input)
      const calls: number[] = []
      const expanded = attempt(
        () =>
          library.expand(source.program, (call, part) => {
            calls[part] = call
          }),
        'compile',
        'render.expand',
      )
      if (!expanded.ok) {
        const e = expanded.error
        throw new EngineFault(issue(e.code, { ...e, path: ['program', ...e.path], cause: e }))
      }
      const origins: RenderingOrigin[] = []
      expanded.value.forEach((change, index) => {
        const at = calls[index]
        const call = source.program.compose[at]
        if (!call) fail('origin', ['program'], 'Every expanded part must identify its call')
        const visit = (part: Change<DocumentPart>) => {
          if (Array.isArray(part)) return part.forEach(visit)
          if (!('kind' in part))
            fail('part', ['program', 'compose', at], 'Expected a rendering declaration')
          if (part.kind === 'override') return visit(part.part)
          if (part.kind === 'rendering') return [...part.features, ...part.materials].forEach(visit)
          if (part.kind !== 'order')
            origins.push({ id: part.id, use: call.use, path: ['program', 'compose', at, 'options'] })
        }
        visit(change)
      })
      let raw: Document | undefined
      const assembled = attempt(
        () => {
          raw = define(source.id, ...expanded.value)
          const document = parseDocument(raw)
          validateSourceContracts(document)
          return document
        },
        'compile',
        'render.assemble',
      )
      if (!assembled.ok) throw sourceFault(assembled.error, origins, raw)
      return freeze({ source, document: assembled.value, origins })
    },
    'validation',
    'render.source',
  )
}

function sourceFault(
  error: EngineFault['data'],
  origins: readonly RenderingOrigin[],
  document?: Document,
) {
  const [kind, index] = error.path
  const feature =
    kind === 'features' && typeof index === 'number'
      ? document?.features[index]?.id
      : kind === 'materials' && typeof index === 'number'
        ? document?.materials[index]?.id
        : (error.context.feature ?? error.context.id)
  const origin = origins.findLast((o) => o.id === feature)
  if (!origin) return new EngineFault(error)
  const previous = origins.findLast((o) => o.id === error.context.previous)
  return new EngineFault(
    issue(error.code, {
      ...error,
      path: kind === 'bindings' ? error.path : origin.path,
      context: {
        ...error.context,
        use: origin.use,
        origin: origin.path,
        ...(previous && { previousOrigin: previous.path }),
      },
      cause: error,
    }),
  )
}

/** Checks the authored connections before compiling the selected rendering graph. */
export function compileSource(
  input: unknown,
  library: RenderingLibrary,
  capabilities: Capabilities,
  ports?: RenderPorts,
  execution?: import('./types').ExecutionPolicy,
): Result<CompiledSource> {
  const result = expandSource(input, library)
  if (!result.ok) return result
  const { source, document, origins } = result.value
  const checked = checkBindings(source.bindings, ports)
  if (!checked.ok) return checked
  const built = compilePlanResult(document, capabilities, execution)
  if (!built.ok) return err(sourceFault(built.error, origins, document).data)
  if (source.contract === 'frame') {
    const complete = attempt(() => validateFramePlan(built.value), 'compile', 'render.frame')
    if (!complete.ok) return err(sourceFault(complete.error, origins, document).data)
  }
  if (ports && source.bindings.length) {
    const linked = attempt(
      () => checkInputUses(built.value, source.bindings, ports),
      'compile',
      'render.binding',
    )
    if (!linked.ok) return err(sourceFault(linked.error, origins, document).data)
  }
  return ok(freeze({ ...result.value, plan: built.value }))
}

/** Publishes only the newest successfully prepared revision. The previous revision stays live until replacement. */
export function createSourceEditor<T>(
  prepare: (compiled: CompiledSource) => Promise<T>,
  release: (item: T) => void,
) {
  let latest = 0
  let current: Readonly<{ compiled: CompiledSource; item: T }> | undefined
  let closed = false
  return Object.freeze({
    /** Returns the current plan, source and prepared host resources as one revision. */
    read: () => current,
    /** Prepares and publishes one complete revision or releases the superseded candidate. */
    async update(compiled: CompiledSource): Promise<Result<void>> {
      const cancelled = () => err(issue('render.superseded', { kind: 'cancelled', phase: 'effect' }))
      if (closed) return cancelled()
      const revision = ++latest
      let item: T
      try {
        item = await prepare(compiled)
      } catch (error) {
        return attempt(
          () => {
            throw error
          },
          'effect',
          'render.prepare',
        )
      }
      if (revision !== latest || closed) {
        release(item)
        return cancelled()
      }
      const previous = current
      current = Object.freeze({ compiled, item })
      if (previous) release(previous.item)
      return ok(undefined)
    },
    /** Cancels pending replacements and releases the installed resources once. */
    dispose() {
      if (closed) return
      closed = true
      const previous = current
      current = undefined
      if (previous) release(previous.item)
    },
  })
}
