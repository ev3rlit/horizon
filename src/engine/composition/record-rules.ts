import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import type { Processor } from './processor.js'
import { compileRecords, type Ports } from './record-plan.js'
import { programSchema, type Program } from './record-language.js'
import type { DataValue, Game } from './schema.js'
import type { records } from './records.js'

export * from './record-language.js'
export { port, type Port, type Ports } from './record-plan.js'

const source = z.strictObject({ initial: z.record(z.string(), z.json()), program: programSchema })
export interface RuleSession<T> {
  state: T
  read(name: string, input?: unknown): unknown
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
      const compiled = compileRecords(id, initial, program, ports)
      const interval = program.clock?.interval
      return {
        dependencies: compiled.dependencies,
        open(host, saved) {
          const backing = storage.open(host, saved),
            state = backing.api,
            events: unknown[] = []
          let live: ReturnType<typeof compiled.open> | undefined
          const current = () => {
            if (!live) throw Error('Inactive rule session ' + id)
            return live
          }
          const now = () => host.simulation().tick
          const next = (tick: number) =>
            interval && current().active(tick) ? tick + interval - (tick % interval) : null
          let due: number | undefined
          let executing = false
          function execute<U>(operation: () => U): U {
            if (executing) throw Error('Reentrant rule execution ' + id)
            executing = true
            try {
              return operation()
            } finally {
              executing = false
            }
          }
          return {
            api: {
              state,
              events,
              read: (name, input) => current().read(name, now(), input),
              command: (name, input) => execute(() => current().command(name, now(), input)),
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
                    execute(() => current().after(tick))
                  }
              },
            }),
            save: () => execute(() => backing.save()),
            dispose() {
              live = undefined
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
