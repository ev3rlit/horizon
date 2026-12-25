import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { receivers } from '../subscription.js'
import type { Catalogs } from '../game-data/catalog.js'
import type { Query as CatalogQuery, Row } from '../game-data/schema.js'
import type { Simulation } from './simulation.js'
import { programSchema, valueSchema, type Value } from './record-language.js'
import { compileRecords } from './record-plan.js'
import { projectColumns, type Projection } from './entity-changes.js'
import { materialize } from './materialized.js'
import type { ChangeSource } from './change-set.js'

export const pipelineSchema = z.strictObject({
  value: valueSchema,
  data: programSchema.shape.data.optional(),
  views: programSchema.shape.views.optional(),
})
export type Pipeline = z.infer<typeof pipelineSchema>
export type Planning = { fuse?: boolean }

/** Standalone read-only adapter over the same linker as rows.rules. The caller
 * supplies the authorized snapshot, so facets never need a second world read. */
export function compileQuery(source: Pipeline, options: Planning = {}) {
  if ('incremental' in options) throw Error('Use plan.materialize(source) for incremental queries')
  checkTree(source)
  const ir = freeze(pipelineSchema.parse(source))
  if (ir.views && Object.hasOwn(ir.views, 'result')) throw Error('Reserved view name result')
  const plan = compileRecords(
    'Query',
    {},
    {
      data: ir.data ?? {},
      views: { ...ir.views, result: ir.value },
      commands: {},
    },
    {},
    options,
  )
  const unavailable = (): never => {
    throw Error('Read-only query')
  }
  const run = plan.open(unavailable, {}, 0, unavailable)
  return {
    ir,
    analysis: freeze(plan.analysis),
    statistics: run.statistics,
    materialize: (source: ChangeSource) => materialize(ir, source),
    read(input: unknown, tick = 0) {
      checkTree(input, 4_000_000, 76)
      return run.read('result', tick, input)
    },
  }
}

export type Snapshot = {
  rows: readonly unknown[]
  tick: number
  revision: number
  catalogVersion?: number
}
/** Build an aggregation snapshot from the visible entities of a game query. The host owns the
 * visibility policy. Remove inaccessible roots and edges before materializing columns or sending
 * any row to a branch. */
export function fromQuery(
  run: Simulation,
  query: string,
  projection: Projection,
  visible: (id: string) => boolean,
): Snapshot {
  const { read } = projectColumns(run, projection)
  const rows = run
    .rows(query)
    .filter((row) => visible(row.id))
    .map((row) => {
      const values = read(row.id)
      const relations = Object.fromEntries(
        Object.entries(row.relations).map(([key, edges]) => [
          key,
          edges
            .filter((e) => visible(e.from) && visible(e.to))
            .map(({ from, to, relation, fields }) => ({
              from,
              to,
              relation,
              ...(fields && { fields }),
            })),
        ]),
      )
      return { id: row.id, ...values, relations }
    })
  const catalogVersion = run.ir.catalog?.schemaVersion
  return freeze({
    rows,
    tick: run.tick,
    revision: run.generation,
    ...(catalogVersion && { catalogVersion }),
  })
}
/** Build an aggregation snapshot from the visible rows of a catalog query. */
export function fromCatalog(
  catalog: Catalogs,
  query: CatalogQuery,
  visible: (row: Row) => boolean,
): Snapshot {
  return freeze({
    rows: catalog.query(query).filter(visible),
    tick: 0,
    revision: 0,
    catalogVersion: catalog.schemaVersion,
  })
}

/** Keep the latest result of a record query and notify subscribers after a commit. The publication
 * boundary is explicit. Previewing a candidate cannot move the baseline or notify observers. Only
 * a successful commit publishes. */
export function derive(value: Value, options: Omit<Pipeline, 'value'> = {}) {
  const query = compileQuery({ ...options, value })
  const changes = receivers<[unknown, unknown]>()
  let current: unknown
  let version: Omit<Snapshot, 'rows'> | undefined
  let publishing = false
  return {
    analysis: query.analysis,
    statistics: query.statistics,
    get value() {
      return current
    },
    get version() {
      return version
    },
    subscribe: changes.subscribe,
    commit(snapshot: Snapshot) {
      if (publishing) throw Error('Reentrant query publication')
      const { rows, tick, revision, catalogVersion } = snapshot
      if (
        !Array.isArray(rows) ||
        ![tick, revision, catalogVersion ?? 0].every((n) => Number.isSafeInteger(n) && n >= 0)
      )
        throw Error('Invalid query snapshot')
      const value = query.read(rows, tick)
      checkTree(value, 4_000_000, 76)
      const previous = current
      const changed = !version || !sameData(previous, value)
      if (changed) current = freeze(structuredClone(value))
      version = freeze({ tick, revision, ...(catalogVersion !== undefined && { catalogVersion }) })
      if (changed) {
        publishing = true
        try {
          changes.deliver(current, previous)
        } finally {
          publishing = false
        }
      }
      return current
    },
    dispose: changes.clear,
  }
}
