import { z } from 'zod'
import { ref } from '../composition/dsl.js'
import type { DataValue, Game } from '../composition/schema.js'
import type { Processor } from '../composition/processor.js'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { checkedValue } from '../units/range.js'
import { viewUnit } from './derived.js'
import { linkMetrics, type MetricReader } from './runtime.js'
import {
  invalid,
  metricKey,
  metricsSchema,
  scalar,
  observationSchema,
  markSchema,
  type MetricWrite,
} from './schema.js'
import { addSample, channels, checkWrite } from './storage.js'

const amount = z.union([z.literal('output'), scalar])
const write = z.discriminatedUnion('kind', [
  observationSchema.extend({ kind: z.literal('increment'), value: amount.default(1) }),
  observationSchema.extend({ kind: z.enum(['set', 'observe']), value: amount.default('output') }),
  markSchema.extend({
    generation: z.union([z.literal('output'), markSchema.shape.generation]).default('output'),
  }),
])
export const metricCollectorSchema = z.strictObject({
  kind: z.literal('everlight.metrics.collector'),
  owner: id,
  program: metricsSchema.extend({ clock: z.literal('simulation') }),
  collectors: z
    .array(z.strictObject({ output: id, entity: id.optional(), write }))
    .min(1)
    .max(1024),
  samples: z
    .array(z.strictObject({ view: metricKey, component: id, empty: scalar }))
    .max(256)
    .default([]),
})
export type MetricCollection = Omit<z.input<typeof metricCollectorSchema>, 'kind'>
type Collector = z.output<typeof metricCollectorSchema>['collectors'][number]

// Give consumers a real read capability. A type-only omission of commit() would
// still allow unrecorded writes to a processor through plain JavaScript.
export function metricReader(s: MetricReader, report?: (cause: unknown) => void): MetricReader {
  function guard<A extends unknown[]>(fn: (...args: A) => void) {
    if (!report) return fn
    return (...args: A) => {
      try {
        fn(...args)
      } catch (error) {
        report(error)
      }
    }
  }
  return Object.freeze({
    owner: s.owner,
    ir: s.ir,
    get tick() {
      return s.tick
    },
    get nextTick() {
      return s.nextTick
    },
    get values() {
      return s.values
    },
    read: s.read,
    series: s.series,
    history: s.history,
    recording: s.recording,
    lastEvent: s.lastEvent,
    baseline: s.baseline,
    observe: (fn: Parameters<MetricReader['observe']>[0]) => s.observe(guard(fn)),
    subscribe: (key: string, fn: Parameters<MetricReader['subscribe']>[1]) =>
      s.subscribe(key, guard(fn)),
    onClose: s.onClose,
  })
}

const registrations = new WeakSet<Processor>()
export const isMetricProcessor = (processor: Processor) => registrations.has(processor)

export function metricProcessor(name = 'Metrics') {
  id.parse(name)
  const registration: Processor<MetricReader> = {
    id: name,
    version: 1,
    link(parameters, path) {
      const spec = metricCollectorSchema.parse(parameters)
      const linked = linkMetrics(spec.program)
      const { ir } = linked
      const instruments = channels(ir)
      const byOutput = new Map<string, Collector[]>()
      for (const [i, collector] of spec.collectors.entries()) {
        const { output, write } = collector
        const at = [...path, 'collectors', i, 'write']
        if (write.kind === 'mark') {
          if (!ir.views.some((v) => v.since === write.name))
            invalid('mark', [...at, 'name'], { name: write.name }, 'compile')
        } else {
          const target =
            instruments.get(write.metric)?.spec ??
            invalid('missing', [...at, 'metric'], { metric: write.metric }, 'compile')
          const value = write.value === 'output' ? 0 : write.value
          checkWrite(target, { ...write, value }, at)
          if (write.value !== 'output')
            addSample(target, undefined, { tick: 0, labels: write.labels, value }, [...at, 'value'])
        }
        let list = byOutput.get(output)
        if (!list) byOutput.set(output, (list = []))
        list.push(collector)
      }
      return {
        dependencies: {
          reads: [...byOutput.keys()],
          writes: [...ir.instruments, ...ir.views, ...ir.derived].map((s) => name + '.' + s.id),
          emits: ir.alerts.map((a) => a.id),
        },
        samples: spec.samples.map(({ view, component, empty }, i) => {
          const unit = viewUnit(ir, view)
          if (unit) checkedValue(unit, empty, [...path, 'samples', i, 'empty'])
          return { signal: ref(name, component), read: (api) => api.read(view) ?? empty }
        }),
        requires: spec.collectors.map(({ output, entity }) => ({ output, entity })),
        validateStructure(game, graph) {
          const entities = new Set(game.entities.map((e) => e.id))
          const sources = new Map<string, Set<string>>()
          for (const rule of graph.rules) {
            for (const output of rule.emits) {
              if (!byOutput.has(output)) continue
              let set = sources.get(output)
              if (!set) sources.set(output, (set = new Set()))
              set.add(rule.entity)
            }
          }
          for (const [i, { output, entity }] of spec.collectors.entries()) {
            const at = [...path, 'collectors', i]
            if (entity && !entities.has(entity))
              invalid('entity', [...at, 'entity'], { entity }, 'compile')
            if (!(entity ? sources.get(output)?.has(entity) : sources.has(output)))
              invalid('output', [...at, 'output'], { output }, 'compile')
          }
        },
        open(host, saved) {
          const { session, project } =
            saved === undefined ? linked.open(spec.owner) : linked.resume(saved)
          if (session.owner !== spec.owner || session.tick !== host.simulation().tick)
            invalid('snapshot', ['processors', name], { owner: spec.owner }, 'validation')
          if (ir.alerts.length)
            session.observe(({ events }) => {
              let first: { error: unknown } | undefined
              for (const event of events) {
                try {
                  host.publish(event.id, event)
                } catch (error) {
                  first ??= { error }
                }
              }
              if (first) throw first.error
            })
          return {
            api: metricReader(session),
            nextTick: () => session.nextTick,
            project(tick, batch) {
              const writes: MetricWrite[] = []
              for (const output of batch) {
                const sources = byOutput.get(output.name)
                if (!sources) continue
                for (const { entity, write } of sources) {
                  if (entity && entity !== output.entity) continue
                  if (write.kind === 'mark')
                    writes.push({
                      ...write,
                      generation: write.generation === 'output' ? output.value : write.generation,
                    })
                  else
                    writes.push({
                      ...write,
                      value: write.value === 'output' ? output.value : write.value,
                    })
                }
              }
              if (!writes.length && tick === session.tick) return
              return project(tick, writes)
            },
            save: () => session.snapshot() as DataValue,
            dispose: session.dispose,
          }
        },
      }
    },
  }
  const processor = Object.freeze({
    ...registration,
    declare(collection: MetricCollection): Game {
      checkTree(collection)
      const parameters = metricCollectorSchema.parse({
        ...collection,
        kind: 'everlight.metrics.collector',
      })
      return freeze({
        version: 1 as const,
        entities: [],
        systems: [],
        processors: [{ id: name, version: 1, parameters: parameters as DataValue }],
      })
    },
  })
  registrations.add(processor)
  return processor
}
