import { z } from 'zod'
import { freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { Algebra } from '../composition/algebra.js'
import { compileIndex } from '../composition/materialized.js'
import { isNode, mapChildren } from '../composition/record-tree.js'
import {
  read,
  type Operand,
  type Operation,
  type OutputOf,
  type Value,
} from '../composition/record-language.js'
import type { Ports } from '../composition/record-plan.js'
import { linkQuery } from '../composition/record-query.js'
import { normalize, type Declaration, type Document } from './normal.js'
import {
  analyzeMeasures,
  analyzePrefix,
  diagnostics,
  rowProjection,
  type Inspection,
} from './optimizer.js'
import { analyzeSequence } from './sequence.js'
import { selectColumns } from './projection.js'
import { openSession, type Context, type Session } from './session.js'
import { kernels } from './kernels.js'

export type Inputs = Readonly<Record<string, z.ZodType>>
export type References<I extends Inputs> = { readonly [K in keyof I]: Operation<z.output<I[K]>> }
export type CompileOptions<I extends Inputs = Inputs> = {
  /** Schema of each value the operation may read. */
  inputs?: I
  /** Reads provided by the host or another domain. */
  ports?: Ports
  /** Versioned numeric operations. The standard set by default. */
  algebra?: Algebra
  /** Turn single transformations off to compare results. All are on by default. */
  optimize?: { fuse?: boolean; fold?: boolean; share?: boolean }
}

const slotName = /^[A-Za-z][A-Za-z0-9_]*$/
/** Declare what an operation reads. Each result refers to a value that the
 * host supplies when the operation runs. */
export function inputs<const I extends Inputs>(schemas: I): References<I> {
  return freeze(
    Object.fromEntries(Object.keys(schemas).map((name) => [name, read('input.' + name)])),
  ) as References<I>
}

/** Known columns of a list of records. Extra columns are only accepted from a
 * loose schema, so every other name is a mistake. */
function columnsOf(schema: z.ZodType | undefined) {
  if (!(schema instanceof z.ZodArray)) return
  const row = schema.element
  if (!(row instanceof z.ZodObject)) return
  const rest = row.def.catchall
  return !rest || rest instanceof z.ZodNever ? Object.keys(row.shape) : undefined
}

const plain = [z.ZodNumber, z.ZodString, z.ZodBoolean, z.ZodNull, z.ZodEnum, z.ZodLiteral]
// Reuse the first connection's rows only for plain data. Custom checks,
// coercions and transforms may call the host while validating the table.
function replayable(schema: z.ZodType) {
  if (!(schema instanceof z.ZodArray) || schema.def.checks?.length) return false
  const row = schema.element
  return (
    row instanceof z.ZodObject &&
    !row.def.checks?.length &&
    (!row.def.catchall || row.def.catchall instanceof z.ZodNever) &&
    Object.values(row.shape).every(
      (field) =>
        field instanceof z.ZodType &&
        plain.some((kind) => field instanceof kind) &&
        !field.def.checks?.length &&
        !('coerce' in field.def && field.def.coerce),
    )
  )
}

/** Whether parsing alone guarantees detached JSON data. A schema that lets
 * unknown values through needs a separate walk over the whole input. */
function describesAll(schema: unknown): boolean {
  if (plain.some((type) => schema instanceof type)) return true
  if (schema instanceof z.ZodArray) return describesAll(schema.element)
  if (schema instanceof z.ZodNullable) return describesAll(schema.unwrap())
  if (schema instanceof z.ZodUnion) return schema.options.every(describesAll)
  return (
    schema instanceof z.ZodObject &&
    (!schema.def.catchall || schema.def.catchall instanceof z.ZodNever) &&
    Object.values(schema.shape).every(describesAll)
  )
}

/** The incremental index reads one collection, as its whole input. */
function rebase(node: Value, slot: string): Value {
  if (!isNode(node)) return node
  if ('read' in node) return node.read === 'input.' + slot ? { read: 'input' } : node
  return mapChildren(node, (child) => rebase(child, slot))
}

export type Eligibility =
  { eligible: true; dependencies: readonly string[] } | { eligible: false; reason: string }
export type Explanation = {
  document: Document
  inputs: readonly string[]
  reads: readonly string[]
  ports: readonly string[]
  optimizations: {
    fused: number
    folded: number
    /** Collections evaluated once, with every place that uses each. */
    shared: Readonly<Record<string, readonly (readonly (string | number)[])[]>>
  }
  /** Whether each input can be kept current from its changes alone. */
  incremental: Readonly<Record<string, Eligibility>>
}
/** A linked operation. It holds no input, clock, subscription or counter, so
 * any number of worlds can open it. */
export type Plan<T = unknown, I extends Inputs = Inputs> = Readonly<{
  document: Document<T>
  /** Start an independent execution. The first result is ready when it returns. */
  open(context: Context<I>): Result<Session<T>>
  /** Describe reads, applied transformations and update strategy. */
  explain(): Explanation
}>

/** Check and link an operation once. Nothing is read or calculated. A mistake
 * is returned with the path of the expression that contains it. */
export function compile<T, const I extends Inputs = {}>(
  declaration: Declaration<T>,
  options?: CompileOptions<I>,
): Result<Plan<T, I>>
export function compile<const O extends Operand, const I extends Inputs = {}>(
  declaration: O,
  options?: CompileOptions<I>,
): Result<Plan<OutputOf<O>, I>>
export function compile(declaration: Declaration | Operand, options: CompileOptions = {}) {
  return attempt(() => link(declaration, options), 'compile', 'operation.invalid')
}

function link<T, I extends Inputs>(
  declaration: Declaration<T> | Operand,
  options: CompileOptions<I> & { [diagnostics]?: Inspection },
) {
  const { algebra, optimize = {} } = options
  const provided = options.ports ?? {}
  for (const name of Object.keys(provided))
    if (Object.hasOwn(kernels, name) && provided[name] !== kernels[name])
      throw new EngineFault(issue('operation.duplicate', { phase: 'compile', path: ['ports', name] }))
  const ports = options.ports ? { ...provided, ...kernels } : kernels
  const schemas: Inputs = { ...options.inputs }
  const names = Object.keys(schemas)
  for (const name of names)
    if (!slotName.test(name))
      throw new EngineFault(issue('operation.input', { phase: 'compile', path: ['inputs', name] }))
  const described = new Set(names.filter((name) => describesAll(schemas[name])))
  const { share = true, fuse = true, fold = true } = optimize
  const normal = normalize(declaration, new Set(names), share)
  const { document, origins, uses } = normal
  const ir = { value: document.value as Value, views: { ...document.views } }
  const columns = (path: string) => {
    const [root, slot, ...rest] = path.split('.')
    return root === 'input' && !rest.length ? columnsOf(schemas[slot]) : undefined
  }
  const common = { algebra, share, columns }
  // The index evaluates single rows. A read of the host could change without
  // any row changing.
  const portIn = (node: Value): string | undefined => {
    if (!isNode(node)) return
    let found = 'op' in node && Object.hasOwn(provided, node.op) ? node.op : undefined
    mapChildren(node, (child) => {
      found ??= portIn(child)
      return child
    })
    return found
  }
  let host: string | undefined
  if (Object.keys(provided).length) {
    host = portIn(ir.value)
    for (const view of Object.values(ir.views)) host ??= portIn(view)
  }
  // Host reads are observable, including on failure. Locate their errors on
  // the first pass. Pure plans link the ordered evaluator only on failure.
  let ordered: ReturnType<typeof linkQuery> | undefined
  const reference = () => (ordered ??= linkQuery(ir, ports, { ...common, fuse: false, origins }))
  let main: ReturnType<typeof linkQuery>
  try {
    const prefix = fuse && analyzePrefix(ir.value, schemas)
    main = host
      ? reference()
      : linkQuery(ir, ports, {
          ...common,
          fuse,
          fold,
          ...(prefix && { prefix: { ...prefix, visit: options[diagnostics]?.visit } }),
        })
  } catch (error) {
    reference()
    throw error
  }
  const measures = analyzeMeasures(normal, schemas, provided, options[diagnostics]?.multi)
  options[diagnostics]?.report?.(freeze(measures.decision))
  // Validate the authored query first. Only the physical query loses the
  // shared view; diagnostics and error replay still have both source paths.
  const combined = host || options[diagnostics]?.combine === false ? undefined : measures.candidate
  const projection = selectColumns(normal, schemas)
  options[diagnostics]?.report?.(freeze(projection.decision))
  const projected = host || options[diagnostics]?.project === false ? undefined : projection.candidate
  const candidate = !host && analyzeSequence(ir.value, schemas)
  const inspect = options[diagnostics]
  inspect?.report?.(
    freeze({
      rule: 'sequence',
      reason: candidate ? candidate.kind : 'unsupported',
      paths: [],
      columns: [],
    }),
  )
  const switches = inspect?.sequences
  if (
    candidate &&
    fuse &&
    (typeof switches === 'object' ? switches[candidate.kind] : switches) !== false
  ) {
    const visit = inspect?.visit
    const strategy =
      candidate.kind === 'every'
        ? { prefix: { ...candidate.prefix, visit } }
        : { sequence: { ...candidate, visit } }
    main = linkQuery(ir, ports, { ...common, fuse, fold, ...strategy })
  }
  const physical = combined ?? projected ?? ir.value
  if (combined || projected) main = linkQuery({ value: physical }, ports, { ...common, fuse, fold })
  const indexes = new Map<string, ReturnType<typeof prepareIndex>>()
  function prepareIndex(slot: string) {
    const value = rebase(physical, slot)
    const query = { value }
    const index = compileIndex(query, {
      kernels,
      algebra,
      opening: inspect?.opening,
      projectRow: (node) => rowProjection(node, schemas[slot]),
    })
    const initial =
      inspect?.opening?.shareInitial === false || !replayable(schemas[slot])
        ? 'separate'
        : inspect?.opening?.skipInitialFields === false
          ? 'share'
          : 'rows'
    return { query, index, initial } as const
  }
  function index(slot: string) {
    let found = indexes.get(slot)
    if (!found) indexes.set(slot, (found = prepareIndex(slot)))
    return found
  }
  function eligibility(slot: string): Eligibility {
    if (host) return { eligible: false, reason: 'Reads ' + host + ' from the host' }
    try {
      return { eligible: true, dependencies: [...index(slot).index.deps] }
    } catch (error) {
      return { eligible: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }
  const plan: Plan<T, I> = Object.freeze({
    document: document as Document<T>,
    open: (context: Context<I>) => {
      // A live clock is an observable host read on every full update.
      const strategy =
        combined && typeof context.tick === 'function'
          ? () => ({ eligible: false as const, reason: 'Reads a clock from the host' })
          : eligibility
      return openSession<T>(
        { schemas, described, main, reference, index, eligibility: strategy },
        context as Context,
      )
    },
    explain: () =>
      freeze({
        document,
        inputs: names,
        reads: main.analysis.paths,
        ports: main.dependencies.reads,
        optimizations: {
          fused: main.analysis.fused,
          folded: main.analysis.folded ?? 0,
          shared: combined ? {} : { ...uses },
        },
        incremental: Object.fromEntries(names.map((name) => [name, eligibility(name)])),
      }),
  })
  return plan
}
