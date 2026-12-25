import { freeze } from '../declarations.js'
import { checkedValue } from '../units/range.js'
import { isTemperature } from '../units/catalog.js'
import type { SourcePath } from '../result.js'
import { interval, invalid, type Instrument, type Labels, type MetricIR, type Mark } from './schema.js'

export type Sample = Readonly<{ tick: number; labels: Labels; value: number }>
export type Series = Sample &
  (
    | { kind: 'counter' | 'gauge' }
    | {
        kind: 'summary' | 'histogram'
        count: number
        sum: number
        min: number
        max: number
        buckets: number[]
      }
  )
export type Channel = {
  readonly spec: Instrument
  readonly retention: number
  readonly series: Map<string, Series>
  // Only expired observations enter this prefix. A restore replays the suffix
  // instead of trusting a second, independently editable set of totals.
  readonly prefix: Map<string, Series>
  // A moving head avoids shifting the entire buffer on every expiry.
  samples: Sample[]
  head: number
  // Logical position of samples[0]. Live query cursors survive compaction.
  base: number
}
export type Channels = Map<string, Channel>

export function channels(ir: MetricIR) {
  const result: Channels = new Map()
  for (const [i, spec] of ir.instruments.entries()) {
    const path = ['instruments', i]
    if (result.has(spec.id)) invalid('duplicate', [...path, 'id'], { id: spec.id }, 'compile')
    if (new Set(spec.labels).size !== spec.labels.length)
      invalid('duplicate', [...path, 'labels'], {}, 'compile')
    if (spec.kind === 'counter' && spec.unit && isTemperature(spec.unit))
      invalid('unit', [...path, 'unit'], {}, 'compile')
    if (spec.kind === 'histogram')
      for (const [j, edge] of spec.buckets.entries()) {
        if (j && edge <= spec.buckets[j - 1]) invalid('buckets', [...path, 'buckets', j], {}, 'compile')
        if (spec.unit) checkedValue(spec.unit, edge, [...path, 'buckets', j])
      }
    result.set(spec.id, {
      spec,
      retention: interval(spec.retention, [...path, 'retention']),
      series: new Map(),
      prefix: new Map(),
      samples: [],
      head: 0,
      base: 0,
    })
  }
  return result
}
export function channel(data: Channels, key: string, path: SourcePath = ['metric']) {
  return data.get(key) ?? invalid('missing', path, { metric: key })
}
export function labelKey(spec: Instrument, labels: Labels, path: SourcePath) {
  if (
    Object.keys(labels).length !== spec.labels.length ||
    spec.labels.some((key) => !Object.hasOwn(labels, key))
  )
    invalid('labels', path, { metric: spec.id, expected: spec.labels })
  return JSON.stringify(spec.labels.map((key) => labels[key]))
}

export function addSample(
  spec: Instrument,
  previous: Series | undefined,
  sample: Sample,
  path: SourcePath,
): Series {
  const { value } = sample
  if (spec.unit) checkedValue(spec.unit, value, path)
  const kind = spec.kind
  if (kind === 'gauge') return freeze({ ...sample, kind })
  if (kind === 'counter') {
    const total = (previous?.value ?? 0) + value
    if (value < 0 || !Number.isSafeInteger(value) || !Number.isSafeInteger(total))
      invalid('counter', path)
    if (spec.unit) checkedValue(spec.unit, total, path)
    return freeze({ ...sample, kind, value: total })
  }
  const stats = previous && 'count' in previous ? previous : undefined
  const count = (stats?.count ?? 0) + 1,
    sum = (stats?.sum ?? 0) + value
  if (!Number.isSafeInteger(count) || !Number.isFinite(sum)) invalid('overflow', path)
  const buckets = stats?.buckets.slice() ?? []
  if (kind === 'histogram') {
    if (!stats) buckets.push(...new Array<number>(spec.buckets.length + 1).fill(0))
    const index = spec.buckets.findIndex((edge) => value <= edge)
    buckets[index === -1 ? spec.buckets.length : index]++
  }
  return freeze({
    ...sample,
    kind,
    count,
    sum,
    min: Math.min(stats?.min ?? value, value),
    max: Math.max(stats?.max ?? value, value),
    buckets,
  })
}

export type Write = {
  kind: 'increment' | 'set' | 'observe'
  metric: string
  labels: Labels
  value: number
}
export function checkWrite(spec: Instrument, write: Write, path: SourcePath) {
  const expected = spec.kind === 'counter' ? 'increment' : spec.kind === 'gauge' ? 'set' : 'observe'
  if (write.kind !== expected) invalid('write', [...path, 'kind'], { expected })
  return labelKey(spec, write.labels, [...path, 'labels'])
}

/** Synchronous journal. No callbacks run while a candidate is being evaluated.
 * Record only the old series of touched keys and the ends of their sample queues. */
export function prepareTransaction<T>(
  data: Channels,
  tick: number,
  writes: readonly (Write | Mark)[],
  evaluate: () => T,
  capture?: (mark: Mark, path: SourcePath) => void,
) {
  const journal = new Map<
    Channel,
    { head: number; length: number; before: Map<string, Series | undefined> }
  >()
  function touch(c: Channel) {
    let entry = journal.get(c)
    if (!entry) journal.set(c, (entry = { head: c.head, length: c.samples.length, before: new Map() }))
    return entry
  }
  try {
    for (const c of data.values()) {
      const limit = tick - c.retention
      if (c.samples[c.head]?.tick <= limit) {
        touch(c)
        while (c.samples[c.head]?.tick <= limit) c.head++
      }
    }
    for (const [i, write] of writes.entries()) {
      const path = ['writes', i]
      if (write.kind === 'mark') {
        if (!capture) invalid('mark', path)
        capture(write, path)
        continue
      }
      const c = channel(data, write.metric, [...path, 'metric'])
      const key = checkWrite(c.spec, write, path)
      const old = c.series.get(key)
      if (!old && c.series.size >= c.spec.maxSeries) invalid('maxSeries', path, { metric: write.metric })
      if (c.retention && c.samples.length - c.head >= c.spec.maxSamples)
        invalid('maxSamples', path, { metric: write.metric })
      const { before } = touch(c)
      if (!before.has(key)) before.set(key, old)
      const sample = freeze({ tick, labels: write.labels, value: write.value })
      c.series.set(key, addSample(c.spec, old, sample, [...path, 'value']))
      if (c.retention) c.samples.push(sample)
    }
    const result = evaluate()
    // Capture only the changed keys and appended samples. The simulation can
    // replace this candidate with a longer accepted prefix before publication.
    const changes = [...journal].map(([c, { head, length, before }]) => {
      const series = new Map([...before.keys()].map((key) => [key, c.series.get(key)!]))
      const prefix = new Map<string, Series>()
      for (let i = head; i < c.head; i++) {
        const sample = c.samples[i]
        const key = labelKey(c.spec, sample.labels, [])
        prefix.set(key, addSample(c.spec, prefix.get(key) ?? c.prefix.get(key), sample, []))
      }
      return { c, series, prefix, head: c.head, appended: c.samples.slice(length) }
    })
    return {
      result,
      commit() {
        for (const { c, series, prefix, head, appended } of changes) {
          for (const [key, value] of series) c.series.set(key, value)
          for (const [key, value] of prefix) c.prefix.set(key, value)
          for (const sample of appended) c.samples.push(sample)
          c.head = head
          if (head && head * 2 >= c.samples.length) {
            c.samples = c.samples.slice(head)
            c.base += head
            c.head = 0
          }
        }
      },
    }
  } finally {
    for (const [c, { head, length, before }] of journal) {
      c.head = head
      c.samples.length = length
      for (const [key, old] of before)
        if (old) c.series.set(key, old)
        else c.series.delete(key)
    }
  }
}
