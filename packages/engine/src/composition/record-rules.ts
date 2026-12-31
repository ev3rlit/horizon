import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { receivers } from '../subscription.js'
import { recordChanges } from './record-changes.js'
import type { ChangeSource } from './change-set.js'
import type { Processor } from './processor.js'
import { standardAlgebra } from './algebra.js'
import { compileRecords, type Ports } from './record-plan.js'
import { programSchema, type Program } from './record-language.js'
import type { DataValue, Game } from './schema.js'
import type { records } from './records.js'

export * from './record-language.js'
export * from './aggregation.js'
export * from './aggregate-query.js'
export { track, type RowEdit, type ChangeSource, type ChangeSet, type RowChange } from './change-set.js'
export { port, type Port, type Ports } from './record-plan.js'

const source = z.strictObject({ initial: z.record(z.string(), z.json()), program: programSchema })
export interface RuleSession<T> {
  track(table: string, key?: string): ChangeSource
  state: T
  read(name: string, input?: unknown): unknown
  subscribe(name: string, listener: (value: unknown, previous: unknown) => void): () => void
  command(name: string, input?: unknown): boolean
  step(): void
  events: unknown[]
}

/** Attach a serializable program to a records partition. Only the original
 * records are saved as mutable state. Views, event buffers and lexical rows
 * are local to a run. Effects commit in order, never during a query. */
export function rules<T extends object>(book: ReturnType<typeof records<T>>, ports: Ports = {}) {
  const { id, version } = book
  const processor: Processor<RuleSession<T>> = {
    id,
    version,
    link(parameters, path, game) {
      const { initial, program } = freeze(source.parse(parameters))
      const storage = book.link(initial, [...path, 'initial'], game)
      const compiled = compileRecords(id, initial, program, ports, { algebra: standardAlgebra })
      const interval = program.clock?.interval
      const samples = program.signals?.map((component) => {
        if (!Object.hasOwn(program.views, component)) throw Error('Missing signal view ' + component)
        return {
          signal: { kind: 'ref' as const, entity: id, component },
          read(api: RuleSession<T>) {
            const result = api.read(component)
            if (typeof result !== 'number' || !Number.isFinite(result))
              throw Error('Expected numeric signal ' + component)
            return result
          },
        }
      })
      return {
        samples,
        dependencies: compiled.dependencies,
        open(host, saved) {
          const backing = storage.open(host, saved),
            state = backing.api,
            events: unknown[] = []
          let live: ReturnType<typeof compiled.open> | undefined
          const tracking = recordChanges(state as Record<string, unknown>)
          const current = () => {
            if (!live) throw Error('Inactive rule session ' + id)
            return live
          }
          const now = () => host.simulation().tick
          const next = (tick: number) =>
            interval && current().active(tick) ? tick + interval - (tick % interval) : null
          let due: number | undefined
          let executing = false
          let notifying = false
          const observers = new Map<
            string,
            {
              value: unknown
              listeners: ReturnType<typeof receivers<[unknown, unknown]>>
            }
          >()
          function publish() {
            tracking.flush()
            if (!observers.size) return
            const updates = [...observers].flatMap(([key, entry]) => {
              const value = current().read(key, now())
              if (sameData(value, entry.value)) return []
              return [{ entry, previous: entry.value, value: freeze(structuredClone(value)) }]
            })
            for (const update of updates) update.entry.value = update.value
            notifying = true
            try {
              let failure: { error: unknown } | undefined
              for (const { entry, value, previous } of updates) {
                try {
                  entry.listeners.deliver(value, previous)
                } catch (error) {
                  failure ??= { error }
                }
              }
              if (failure) throw failure.error
            } finally {
              notifying = false
            }
          }
          function execute<U>(operation: () => U): U {
            if (executing) throw Error('Reentrant rule execution ' + id)
            executing = true
            try {
              return operation()
            } catch (error) {
              tracking.abort()
              throw error
            } finally {
              executing = false
            }
          }
          return {
            api: {
              track(table, key = 'id') {
                current()
                if (executing) throw Error('Cannot track during rule execution')
                if (compiled.replaceable.has(table)) throw Error('Tracked tables require row edits')
                return tracking.track(table, key)
              },
              state,
              events,
              read(name, input) {
                if (executing && !notifying && program.signals?.includes(name))
                  throw Error('Unsettled signal ' + name)
                return current().read(name, now(), input)
              },
              subscribe(name, listener) {
                if (executing) throw Error('Cannot subscribe during rule execution')
                const entry = observers.get(name) ?? {
                  value: freeze(structuredClone(current().read(name, now()))),
                  listeners: receivers<[unknown, unknown]>(),
                }
                observers.set(name, entry)
                const stop = entry.listeners.subscribe(listener)
                return () => {
                  stop()
                  if (!entry.listeners.size && observers.get(name) === entry) observers.delete(name)
                }
              },
              command: (name, input) =>
                execute(() => {
                  const accepted = current().command(name, now(), input)
                  if (accepted) publish()
                  return accepted
                }),
              step() {
                const tick = next(now())
                if (tick !== null) host.simulation().advanceToTick(tick)
              },
            },
            connect(get) {
              live = compiled.open(
                get,
                state as Record<string, unknown>,
                host.simulation().initialSeed,
                (name, value) => {
                  events.push(value)
                  host.publish(name, value)
                },
                tracking,
              )
              live.initialize(now(), saved === undefined)
            },
            ...(interval && {
              nextTick: next,
              beforeSample(tick: number) {
                const old = now()
                if (next(old) !== tick) return
                return () => {
                  execute(() => current().before(old))
                  due = tick
                }
              },
              prepare(tick: number) {
                if (due === tick)
                  return () => {
                    due = undefined
                    execute(() => {
                      current().after(tick)
                      publish()
                    })
                  }
              },
            }),
            save: () => execute(() => backing.save()),
            dispose() {
              tracking.close()
              live = undefined
              for (const entry of observers.values()) entry.listeners.clear()
              observers.clear()
              events.length = 0
              backing.dispose()
            },
          }
        },
      }
    },
  }
  return Object.freeze({
    ...processor,
    declare(initial: T, program: Program): Game {
      const parameters = { initial, program }
      checkTree(parameters)
      return freeze({
        version: 1 as const,
        entities: [],
        systems: [],
        processors: [{ id, version, parameters: structuredClone(parameters) as DataValue }],
      })
    },
  })
}
