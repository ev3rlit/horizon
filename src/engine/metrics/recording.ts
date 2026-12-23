import { z } from 'zod'
import { interval, invalid, metricKey, metricTick, scalar, type MetricIR } from './schema.js'
import type { MetricValues } from './query.js'
import { viewUnit } from './derived.js'
import { checkedValue } from '../units/range.js'

const point = z.strictObject({ tick: metricTick, value: scalar.nullable() })
export const recordingSchema = z.strictObject({ view: metricKey, points: z.array(point).max(250000) })
export type MetricPoint = Readonly<z.infer<typeof point>>
type Saved = z.infer<typeof recordingSchema>
export type Recordings = ReturnType<ReturnType<typeof linkRecordings>>

/** An optional display history of changes, never an input to gameplay.
 * The point budget can evict older changes without losing source samples. */
export function linkRecordings(ir: MetricIR) {
  const seen = new Set<string>()
  const specs = ir.recordings.map(({ view, retention, maxSamples }, i) => {
    const path = ['recordings', i]
    if (seen.has(view)) invalid('duplicate', [...path, 'view'], { view }, 'compile')
    if (![...ir.views, ...ir.derived].some((row) => row.id === view))
      invalid('view', [...path, 'view'], { view }, 'compile')
    seen.add(view)
    return {
      view,
      limit: maxSamples,
      width: interval(retention, [...path, 'retention']),
      unit: viewUnit(ir, view),
    }
  })
  return function open(tick: number, values: MetricValues, saved?: Saved[]) {
    if (saved && saved.length !== specs.length) invalid('snapshot', ['recordings'], {}, 'validation')
    const entries = specs.map(({ view, limit, width, unit }, i) => {
      let head = 0,
        points: MetricPoint[] = []
      if (!saved) points.push(Object.freeze({ tick, value: values[view] }))
      else {
        const entry = saved[i]
        const path = ['recordings', i]
        if (
          entry.view !== view ||
          entry.points.length > limit ||
          (entry.points.length && entry.points.at(-1)!.value !== values[view]) ||
          (!entry.points.length && tick < width)
        )
          invalid('snapshot', path, {}, 'validation')
        for (const [j, p] of entry.points.entries()) {
          const last = points.at(-1)
          if (
            p.tick > tick ||
            p.tick <= tick - width ||
            (last && (last.tick > p.tick || last.value === p.value))
          )
            invalid('snapshot', [...path, 'points', j], {}, 'validation')
          if (unit && p.value !== null) checkedValue(unit, p.value, [...path, 'points', j, 'value'])
          points.push(p)
        }
      }
      return {
        view,
        read: () => points.slice(head),
        update(at: number, before: MetricValues, after: MetricValues) {
          const value = after[view]
          if (before[view] !== value) points.push(Object.freeze({ tick: at, value }))
          head = Math.max(head, points.length - limit)
          while (points[head]?.tick <= at - width) head++
          if (head && head * 2 >= points.length) {
            points = points.slice(head)
            head = 0
          }
        },
      }
    })
    return {
      update(at: number, before: MetricValues, after: MetricValues) {
        for (const item of entries) item.update(at, before, after)
      },
      read(view: string) {
        const item =
          entries.find((item) => item.view === view) ?? invalid('recording', ['view'], { view })
        return Object.freeze(item.read())
      },
      save: () => entries.map((item) => ({ view: item.view, points: item.read() })),
      dispose() {
        entries.length = 0
      },
    }
  }
}
