import { lastSimulationTick } from '../chrono/ticks.js'
import { compileQuery } from '../composition/aggregate-query.js'
import { read } from '../composition/record-language.js'
import { sum, count, avg, min, max, reduce } from '../composition/aggregation.js'
import { freeze } from '../declarations.js'
import { isTemperature } from '../units/catalog.js'
import { invalid, interval, type MetricIR, type Mark } from './schema.js'
import type { SourcePath } from '../result.js'
import type { Channels, Sample } from './storage.js'
import { linkDerived } from './derived.js'

export type MetricValue = number | null
export type MetricValues = Readonly<Record<string, MetricValue>>
export type Baseline = Readonly<{ view: string; generation: number; tick: number; total: number }>
export type Baselines = Map<string, Baseline>
type View = MetricIR['views'][number]
type Reading = { value: MetricValue; due: number }
export type QueryState = {
  readings: Map<string, Reading>
  values: MetricValues
  nextTick: number | null
}

// Use the same reducers (including exact summation) as ordinary records.
const reducers = { sum, count, avg, min, max }
function statistic(spec: View) {
  const { op } = spec
  if (op === 'delta') return (xs: number[]) => (xs.length ? xs[xs.length - 1] - xs[0] : null)
  if (op === 'quantile')
    return (xs: number[]) => {
      if (!xs.length) return null
      xs.sort((a, b) => a - b)
      return xs[Math.max(0, Math.ceil(spec.quantile! * xs.length) - 1)]
    }
  if (op === 'variance' || op === 'stddev')
    return (xs: number[]) => {
      if (!xs.length) return null
      let mean = 0,
        m2 = 0,
        n = 0
      for (const x of xs) {
        const difference = x - mean
        mean += difference / ++n
        m2 += difference * (x - mean)
      }
      return op === 'variance' ? m2 / n : Math.sqrt(m2 / n)
    }
  const reducer = op === 'increase' || op === 'rate' ? 'sum' : op
  const query = compileQuery({ value: reduce(reducers[reducer](read('row')))(read('input')) })
  return (xs: number[]) => {
    const result = query.read(xs) as MetricValue
    return op === 'rate' ? result! / spec.window! : result
  }
}

// The active slice is (now - offset - width, now - offset]. The deadline
// includes both the next expiry and a delayed observation entering the slice.
function after(samples: Sample[], lo: number, tick: number) {
  let hi = samples.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (samples[mid].tick <= tick) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function linkQueries(ir: MetricIR, channels: Channels) {
  const ids = new Set<string>()
  const views = ir.views.map((view, i) => {
    const { id, metric, labels, op } = view
    const path = ['views', i]
    if (ids.has(id)) invalid('duplicate', [...path, 'id'], { id }, 'compile')
    ids.add(id)
    const channel =
      channels.get(metric) ?? invalid('missing', [...path, 'metric'], { metric }, 'compile')
    const { spec } = channel
    const width = interval(view.window ?? 0, [...path, 'window'])
    const offset = interval(view.offset, [...path, 'offset'])
    if (width + offset > channel.retention || (!width && offset))
      invalid('history', [...path, 'window'], { metric }, 'compile')
    const filter = Object.entries(labels)
    if (filter.some(([key]) => !spec.labels.includes(key)))
      invalid('labels', [...path, 'labels'], { metric }, 'compile')
    if ((op === 'quantile') !== (view.quantile !== undefined))
      invalid('quantile', [...path, 'quantile'], {}, 'compile')
    if (
      (view.since && (width || op !== 'increase')) ||
      ((op === 'rate' || op === 'increase') && ((!width && !view.since) || spec.kind !== 'counter')) ||
      (op === 'delta' && (!width || spec.kind !== 'gauge' || filter.length !== spec.labels.length)) ||
      (!width && (spec.kind === 'histogram' || spec.kind === 'summary')) ||
      (op === 'sum' && spec.unit && isTemperature(spec.unit))
    )
      invalid('operation', [...path, 'op'], { op, metric }, 'compile')
    const matches = (s: Sample) => filter.every(([k, v]) => s.labels[k] === v)
    const compute = statistic(view)
    function evaluate(data: Channels, tick: number): Reading {
      const c = data.get(metric)!
      let due = Infinity
      const xs: number[] = []
      if (!width) {
        for (const row of c.series.values()) if (matches(row)) xs.push(row.value)
      } else {
        const from = after(c.samples, c.head, tick - offset - width)
        const end = after(c.samples, from, tick - offset)
        for (let j = from; j < end; j++) {
          const sample = c.samples[j]
          if (!matches(sample)) continue
          if (!xs.length) due = sample.tick + offset + width
          xs.push(sample.value)
        }
        if (offset)
          for (let j = end; j < c.samples.length; j++) {
            if (matches(c.samples[j])) {
              due = Math.min(due, c.samples[j].tick + offset)
              break
            }
          }
      }
      const value = compute(xs)
      if (
        value !== null &&
        (!Number.isFinite(value) ||
          (spec.kind === 'counter' &&
            (op === 'sum' || op === 'increase') &&
            !Number.isSafeInteger(value)))
      )
        invalid('overflow', path, { id })
      return { value, due }
    }
    return { id, metric, evaluate, since: view.since }
  })
  const derive = linkDerived(ir)
  function capture(data: Channels, tick: number, baselines: Baselines, mark: Mark, path: SourcePath) {
    const targets = views.filter((view) => view.since === mark.name)
    if (!targets.length) invalid('mark', path, { name: mark.name })
    for (const view of targets) {
      const old = baselines.get(view.id)
      if (old && old.generation >= mark.generation) invalid('generation', path, { name: mark.name })
      const total = view.evaluate(data, tick).value!
      baselines.set(view.id, freeze({ view: view.id, generation: mark.generation, total, tick }))
    }
  }
  function evaluate(
    data: Channels,
    tick: number,
    baselines: Baselines,
    previous?: QueryState,
    dirty?: ReadonlySet<string>,
  ): QueryState {
    const readings = new Map<string, Reading>()
    let next = Infinity
    for (const view of views) {
      const old = previous?.readings.get(view.id)
      const r = old && old.due > tick && !dirty?.has(view.metric) ? old : view.evaluate(data, tick)
      readings.set(view.id, r)
      next = Math.min(next, r.due)
    }
    const values = Object.fromEntries([...readings].map(([key, entry]) => [key, entry.value]))
    for (const view of views)
      if (view.since) {
        const base = baselines.get(view.id)
        const value = values[view.id]!
        if (base && base.total > value) invalid('baseline', ['baselines', view.id])
        values[view.id] = base ? value - base.total : null
      }
    derive(values)
    return { readings, values: freeze(values), nextTick: next <= lastSimulationTick ? next : null }
  }
  return { capture, evaluate }
}
