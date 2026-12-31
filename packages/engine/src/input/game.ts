import { z } from 'zod'
import { committedColumns, type Processor } from '../composition/processor.js'
import type { Game, Query } from '../composition/schema.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { fixedMembers, projectRows } from '../metrics/expression-rows.js'
import { sourceShape } from '../metrics/measurement-shape.js'
import { EngineFault, issue } from '../result.js'
import type { Bindings, Session } from './types.js'

type Projection = Readonly<Record<string, readonly string[]>>
type Visibility = false | null | readonly string[]
export interface GameQueries {
  /** Pin all currently projected rows and submit later changes as a single input commit. */
  bind(session: Session, clock?: (tick: number) => number): () => void
  /** Restrict a query to visible entities, revoke it with false, or restore full access with null. */
  visibility(name: string, access: Visibility): void
  /** Count actual upstream projections independently of derived context results. */
  reads(): Readonly<Record<string, number>>
}

const columns = z.record(id, z.array(id).min(1))
function reject(code: string, path: (string | number)[] = []): never {
  throw new EngineFault(issue('input.' + code, { path }))
}

function describe(game: Game, keys: Projection) {
  return Object.entries(keys).map(([name, fields]) => {
    const query = game.queries?.find((q) => q.id === name)
    if (!query) reject('query', [name])
    if (
      new Set(fields).size !== fields.length ||
      fields.some((k) => !query.requires.includes(k) || ['id', 'generation', 'relations'].includes(k))
    )
      reject('field', [name])
    return { name, query, fields }
  })
}

function project(query: Query, names: readonly string[], visibility: readonly string[] | null) {
  const columns = Object.fromEntries(names.map((name) => [name, name]))
  const path = ['queries', query.id]
  const shape = sourceShape({ kind: 'query', query: query.id, columns }, undefined, undefined, path)
  return projectRows(query, columns, shape, path, visibility)
}

/** Link declared game queries to an input session at commit boundaries, without a display metric. */
export function gameQueries(
  name: string,
  options: { reads?: readonly string[] } = {},
): Processor<GameQueries> & { declare(sources: Projection): Game } {
  id.parse(name)
  const grants = options.reads === undefined ? undefined : new Set(options.reads)
  return {
    id: name,
    version: 1,
    declare(sources) {
      checkTree(sources)
      const parameters = columns.parse(sources)
      return freeze({
        version: 1,
        entities: [],
        systems: [],
        processors: [{ id: name, version: 1, parameters }],
      })
    },
    link(parameters, path, game) {
      const keys = columns.parse(parameters)
      const plans = describe(game, keys)
      for (const p of plans) if (grants && !grants.has(p.name)) reject('forbidden', [...path, p.name])
      return {
        dependencies: { reads: plans.map((p) => p.name), writes: [], emits: [] },
        validateStructure(next) {
          describe(next, keys)
        },
        open(host, saved) {
          const view = new Map<string, Visibility>()
          // Only retain restrictions, never a restored grant or a list of private entity IDs.
          if (saved !== undefined) for (const name of z.array(id).parse(saved)) view.set(name, false)
          const current: Bindings = {}
          const reads: Record<string, number> = Object.fromEntries(plans.map((p) => [p.name, 0]))
          const listeners = new Map<Session, (value: Bindings) => void>()
          const dirty = new Set<string>()
          const members = new Map<string, Set<string>>()
          let token: object | undefined
          let revision = 0,
            tick = 0,
            closed = false
          // A detachment is itself a provider revision. Reattaching at the same game
          // tick must not reuse the tombstone's revision.
          const cursors = new WeakMap<Session, number>()
          function install(session: Session, value: Bindings, atUs?: number) {
            const last = cursors.get(session) ?? -1
            const delta = Object.fromEntries(
              Object.entries(value).map(([name, p]) => [
                name,
                { ...p, revision: Math.max(p.revision, last + 1) },
              ]),
            )
            const result = session.commit(delta, atUs)
            if (result.ok) cursors.set(session, Math.max(revision, last + 1))
            return result
          }
          function invalidate(session: Session) {
            listeners.delete(session)
            install(
              session,
              Object.fromEntries(plans.map((p) => [p.name, { revision, authorized: false }])),
            )
          }
          return {
            api: {
              bind(session, clock) {
                if (closed || listeners.has(session)) reject('binding')
                function deliver(value: Bindings) {
                  const result = install(session, value, clock?.(tick))
                  if (!result.ok) throw new EngineFault(result.error)
                }
                deliver(current)
                listeners.set(session, deliver)
                return () => {
                  if (listeners.get(session) === deliver) invalidate(session)
                }
              },
              visibility(key, access) {
                const plan = plans.find((p) => p.name === key)
                if (closed || !plan || !host.invalidate) reject('binding')
                if (Array.isArray(access) && !fixedMembers(plan.query)) reject('visibility')
                const next = access === false || access === null ? access : z.array(id).parse(access)
                if (sameData(view.get(key) ?? null, next)) return
                host.invalidate!(() => {
                  view.set(key, next)
                  dirty.add(key)
                })
              },
              reads: () => ({ ...reads }),
            },
            settle(receipt) {
              const run = host.simulation()
              const changed = token !== run.structure
              token = run.structure
              tick = receipt.tick
              revision = receipt.sequence
              const journal = committedColumns(receipt, run)
              const pending: Bindings = {}
              for (const { name, query, fields } of plans) {
                const access = view.get(name) ?? null
                const reset = dirty.delete(name) || changed
                if (!reset && access === false) continue
                // The journal is borrowed only while all processors settle. Stable component
                // membership allows skipping select() itself, before row projection begins.
                if (!reset && fixedMembers(query) && journal && members.has(name)) {
                  let relevant = false
                  for (const slot of journal.previous.keys()) {
                    const [entity, component] = journal.names[slot].split('.')
                    if (members.get(name)!.has(entity) && fields.includes(component)) {
                      relevant = true
                      break
                    }
                  }
                  if (!relevant) continue
                }
                if (access === false) {
                  members.delete(name)
                  pending[name] = { revision, authorized: false }
                } else {
                  reads[name]++
                  const rows = project(query, fields, access)(run, receipt)
                  members.set(name, new Set(rows.map((r) => r.id)))
                  if (!reset && sameData(current[name]?.value, rows)) continue
                  pending[name] = { revision, generation: run.generation, value: structuredClone(rows) }
                }
              }
              if (!Object.keys(pending).length) return
              Object.assign(current, pending)
              return () => {
                for (const send of listeners.values()) send(pending)
              }
            },
            save: () => [...view].filter(([, access]) => access !== null).map(([key]) => key),
            dispose() {
              closed = true
              for (const session of listeners.keys()) invalidate(session)
            },
          }
        },
      }
    },
  }
}
