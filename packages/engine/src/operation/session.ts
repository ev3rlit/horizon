import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import {
  asIssue,
  EngineFault,
  err,
  issue,
  ok,
  schemaIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { receivers } from '../subscription.js'
import {
  connectChanges,
  rowsOf,
  type ChangeSet,
  type ChangeSource,
  type RowData,
} from '../composition/change-set.js'
import { materialize, type compileIndex } from '../composition/materialized.js'
import type { Getter } from '../composition/record-plan.js'
import type { linkQuery } from '../composition/record-query.js'
import type { Eligibility, Inputs } from './plan.js'

/** A value, a function that reads the current one, or a table that reports its
 * changes. */
export type Binding<T> = T | (() => T) | ChangeSource
export type Context<I extends Inputs = Inputs> = {
  inputs?: { readonly [K in keyof I]: Binding<z.input<I[K]>> }
  /** Time of the world in ticks. Zero by default. */
  tick?: number | (() => number)
  /** Seed of the world. Zero by default. */
  seed?: number
  /** Access to the processors that the ports of the plan read. */
  processor?: Getter
}
export type Session<T = unknown> = Readonly<{
  /** Whether changes update the result or start a full evaluation, and why. */
  mode: Readonly<{ kind: 'full' | 'incremental'; reason?: string }>
  /** The latest successful result. */
  read(): T
  /** Read the inputs again and evaluate. A failure keeps the latest result. */
  refresh(): Result<T>
  /** Report each result that differs from the one before. */
  subscribe(listener: (value: T, previous: T) => void): () => void
  statistics(): Readonly<{ evaluations: number; scanned: number; groups: number }>
  /** Release subscriptions and stored results. Safe to call again. */
  dispose(): void
}>

type Link = ReturnType<typeof linkQuery>
export type Linked = {
  schemas: Inputs
  combined: boolean
  /** Inputs whose schema leaves no part unchecked. */
  described: ReadonlySet<string>
  main: Link
  reference: () => Link
  index: (slot: string) => {
    index: ReturnType<typeof compileIndex>
    initial: 'separate' | 'share' | 'rows'
  }
  eligibility: (slot: string) => Eligibility
}

// The same allowance as a direct query, enough for a table of a whole world.
const maxInput = 4_000_000
const maxDepth = 76
function fault(code: string, path: SourcePath, message: string): never {
  throw new EngineFault(issue(code, { phase: 'validation', path, message }))
}
const isSource = (value: unknown): value is ChangeSource =>
  !!value && typeof value === 'object' && 'subscribe' in value && 'dispose' in value
const noProcessor = (): never => {
  throw Error('This context provides no processors')
}

export function readOnce<T>(session: Session<T>): Result<T> {
  try {
    return ok(session.read())
  } finally {
    session.dispose()
  }
}

export function openSession<T>(plan: Linked, context: Context): Result<Session<T>>
export function openSession<T>(plan: Linked, context: Context, once: true): Result<T>
export function openSession<T>(plan: Linked, context: Context, once = false) {
  // A live clock is an observable host read on every full update.
  const liveClock = plan.combined && typeof context.tick === 'function'
  const releases: (() => void)[] = []
  let session: Session<T>
  try {
    const opened = start<T>(plan, context, releases, liveClock, once)
    if ('ok' in opened) return opened
    session = opened
  } catch (error) {
    for (const release of releases) release()
    return err(asIssue(error, 'runtime', 'operation.failed'))
  }
  return once ? readOnce(session) : ok(session)
}

function start<T>(
  plan: Linked,
  context: Context,
  releases: (() => void)[],
  liveClock: boolean,
  once: boolean,
): Session<T> | Result<T> {
  const { schemas, main } = plan
  const bindings: Record<string, unknown> = { ...context.inputs }
  const names = Object.keys(schemas)
  for (const name of Object.keys(bindings))
    if (!Object.hasOwn(schemas, name))
      fault('operation.input', ['inputs', name], 'Unknown input ' + name)
  for (const name of names)
    if (!Object.hasOwn(bindings, name))
      fault('operation.input', ['inputs', name], 'Missing input ' + name)
  const tables = names.filter((name) => isSource(bindings[name]))
  if (tables.length > 1)
    fault('operation.source', ['inputs', tables[1]], 'One execution follows one changing table')
  const [slot] = tables
  const table = slot === undefined ? undefined : (bindings[slot] as ChangeSource)

  const get = context.processor ?? noProcessor
  const run = main.open(get, context.seed)
  let evaluations = 0
  function parse(name: string) {
    const binding = bindings[name]
    const value = typeof binding === 'function' ? binding() : binding
    const path = ['inputs', name]
    try {
      if (!plan.described.has(name)) checkTree(value, maxInput, maxDepth)
    } catch (error) {
      const cause = asIssue(error, 'validation')
      throw new EngineFault({ ...cause, path: [...path, ...cause.path] })
    }
    const parsed = schemas[name].safeParse(value)
    if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, path))
    return parsed.data
  }
  /** Rows of a table are checked once each. The index reads them as they are,
   * so a schema may drop columns but not compute them. */
  function checkRow(row: RowData, id: string | number): RowData {
    const known = rows.get(row)
    if (known) return known
    const schema = schemas[slot] as z.ZodArray<z.ZodType>
    const path: SourcePath = ['inputs', slot, id]
    observe?.('validate')
    const parsed = schema.element.safeParse(row)
    if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, path))
    const data = parsed.data as RowData
    for (const [name, value] of Object.entries(data))
      if (!sameData(value, row[name]))
        fault('operation.source', [...path, name], 'Store the converted value in the table')
    rows.set(row, data)
    return data
  }
  const tableRows = (batch?: ChangeSet) =>
    rowsOf(table!, batch).map((row) => checkRow(row, row[table!.key] as string))
  function resolve(batch?: ChangeSet) {
    return Object.fromEntries(
      names.map((name) => {
        if (name === slot) return [name, tableRows(batch)]
        return [name, parse(name)]
      }),
    )
  }
  const now = () => (typeof context.tick === 'function' ? context.tick() : (context.tick ?? 0))
  function evaluate(input: Record<string, unknown>): T {
    const tick = now()
    evaluations++
    let value: unknown
    try {
      value = run.read(input, tick)
    } catch (error) {
      const original = plan.reference()
      if (original === main) throw error
      // A combined pass may meet a later mistake first. Report the one that
      // the authored order meets, with its place in the declaration.
      value = original.open(get, context.seed).read(input, tick)
    }
    // The result may contain parts of an input that its owner still edits.
    return freeze(structuredClone(value)) as T
  }
  // Snapshot execution has no subscription to release. Reuse the same parser,
  // port opening, ordered error replay and detached result as the first read.
  if (once && !table) return ok(evaluate(resolve()))

  let closed = false,
    publishing = false
  const listeners = receivers<[T, T]>()
  let current: T, published: T
  let incremental: ReturnType<typeof materialize> | undefined
  let observe: ReturnType<typeof compileIndex>['observe']
  const rows = new WeakMap<RowData, RowData>()
  function active() {
    if (closed) throw new EngineFault(issue('operation.closed', { message: 'This execution has ended' }))
  }
  const read = () => (incremental ? (freeze(incremental.read()) as T) : current)
  function publish() {
    if (!listeners.size) return
    const value = read(),
      previous = published
    if (sameData(value, previous)) return
    published = value
    publishing = true
    try {
      listeners.deliver(value, previous)
    } finally {
      publishing = false
    }
  }
  function close() {
    if (closed) return
    closed = true
    listeners.clear()
    for (const release of releases.splice(0)) release()
    current = published = undefined as T
  }

  let mode: Session['mode'] = { kind: 'full', reason: 'The inputs are snapshots' }
  if (!table) current = evaluate(resolve())
  else {
    if (!(schemas[slot] instanceof z.ZodArray))
      fault('operation.source', ['inputs', slot], 'A changing table fills an input that is a list')
    const choice = liveClock
      ? { eligible: false as const, reason: 'Reads a clock from the host' }
      : plan.eligibility(slot)
    mode = choice.eligible ? { kind: 'incremental' } : { kind: 'full', reason: choice.reason }
    // Every participant prepares before any of them changes. A refused row
    // or a failed evaluation therefore leaves the table and all results alone.
    const idle = { install() {}, notify() {} }
    if (choice.eligible) {
      const { index, initial: strategy } = plan.index(slot)
      observe = index.observe
      for (const name of names) if (name !== slot) parse(name)
      const { initial, release } = connectChanges(
        table,
        {
          close,
          prepare({ changes }) {
            for (const { id, after } of changes) if (after) checkRow(after.row, id)
            return idle
          },
        },
        { observe, rowsOnly: strategy === 'rows' },
      )
      releases.push(release)
      const view = materialize(
        table,
        index,
        (error, batch) => {
          try {
            evaluate(resolve(batch))
            return error
          } catch (precise) {
            return precise
          }
        },
        strategy === 'separate' ? undefined : initial,
      )
      incremental = view
      releases.push(view.dispose)
      view.subscribe(publish)
    } else {
      releases.push(
        connectChanges(table, {
          close,
          prepare(batch) {
            const candidate = evaluate(resolve(batch))
            return {
              install() {
                current = candidate
              },
              notify: publish,
            }
          },
        }).release,
      )
    }
  }

  return Object.freeze({
    mode: freeze(mode),
    read() {
      active()
      return read()
    },
    refresh(): Result<T> {
      try {
        active()
        if (publishing)
          throw new EngineFault(
            issue('operation.reentrant', { message: 'A result is still being delivered' }),
          )
        if (!incremental) current = evaluate(resolve())
      } catch (error) {
        return err(asIssue(error, 'runtime', 'operation.failed'))
      }
      publish()
      return ok(read())
    },
    subscribe(listener: (value: T, previous: T) => void) {
      active()
      if (!listeners.size) published = read()
      return listeners.subscribe(listener)
    },
    statistics() {
      const { scanned, groups } = incremental?.statistics() ?? run.statistics()
      return { evaluations, scanned, groups }
    },
    dispose: close,
  })
}
