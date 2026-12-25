import { addTo, rounded, type Total } from './aggregate-sum.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { conversion, isTemperature, unitSchema, type Unit } from '../units/catalog.js'
import { checkedValue } from '../units/range.js'
import type { Aggregate, Metric, Order } from './record-language.js'
import type { Eval, Frame } from './record-plan.js'
import { inRow, isLocated } from './trace.js'

export type Scalar = number | string | boolean | null
type Row = Record<string, unknown>
export type Measure = { kind: 'quantity'; unit: Unit; value: number }
type MetricPlan = { name: string; kind: Metric['kind']; read?: Eval; initial?: Eval; acc?: number }
type State = { value: unknown; unit?: Unit; seen?: Set<Scalar> }
type Bucket = { keys: Row; size: number; states: State[] }
export type AggregateStats = { scanned: number; accumulated: number; groups: number }
export const stats = (): AggregateStats => ({ scanned: 0, accumulated: 0, groups: 0 })

export function scalar(value: unknown): Scalar {
  if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  throw Error('Expected a scalar key')
}
export function numeric(value: unknown): number | Measure {
  if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value
  if (
    value &&
    typeof value === 'object' &&
    'kind' in value &&
    value.kind === 'quantity' &&
    'unit' in value &&
    'value' in value &&
    typeof value.value === 'number'
  ) {
    const unit = unitSchema.parse(value.unit)
    return { kind: 'quantity', unit, value: checkedValue(unit, value.value, []) }
  }
  throw Error('Expected a finite number or quantity')
}
export function convertQuantity(value: unknown, target: unknown) {
  const source = numeric(value)
  if (typeof source === 'number') throw Error('Expected quantity with a unit')
  const unit = unitSchema.parse(target)
  return {
    kind: 'quantity',
    unit,
    value: checkedValue(unit, conversion(source.unit, unit, []).apply(source.value), []),
  }
}
function failure(error: unknown, path: SourcePath, index?: number) {
  if (isLocated(error)) return index === undefined ? error : inRow(error, index)
  return new EngineFault(
    issue('records.aggregate', {
      path: index === undefined ? path : [...path, index],
      message: String(error).slice(0, 500),
    }),
  )
}

export function ordered(rows: unknown[], frame: Frame, slot: number, order: Order[], keys: Eval[]) {
  const types: string[] = []
  return rows
    .map((row, index) => {
      frame.locals[slot] = row
      const values = keys.map((key, i) => {
        try {
          const raw = key(frame)
          const measure = raw && typeof raw === 'object' ? numeric(raw) : undefined
          const unit = typeof measure === 'object' ? measure.unit : undefined
          const v = typeof measure === 'object' ? measure.value : scalar(raw)
          if (v === null || (types[i] && types[i] !== (unit ?? typeof v)))
            throw Error('Incompatible sort keys')
          types[i] = unit ?? typeof v
          return v
        } catch (e) {
          throw failure(e, ['order', i], index)
        }
      })
      return { row, values }
    })
    .sort((a, b) => {
      for (let i = 0; i < order.length; ++i) {
        const left = a.values[i],
          right = b.values[i]
        if (left !== right) return (left < right ? -1 : 1) * (order[i].direction === 'asc' ? 1 : -1)
      }
      return 0
    })
    .map((item) => item.row)
}

function accept(s: State, kind: Metric['kind'], value: Scalar | Measure, size: number) {
  if (kind === 'distinct') {
    s.seen ??= new Set()
    s.seen.add(value as Scalar)
    return
  }
  const unit = value && typeof value === 'object' ? value.unit : undefined
  if (size && s.unit !== unit) throw Error('Mixed units require an explicit conversion')
  if (unit && kind === 'sum' && isTemperature(unit)) throw Error('Cannot sum absolute temperatures')
  s.unit = unit
  const n = typeof value === 'number' ? value : (value as Measure).value
  if (kind === 'min' || kind === 'max')
    s.value = !size ? n : (kind === 'min' ? Math.min : Math.max)(s.value as number, n)
  else s.value = addTo((s.value ?? 0) as Total, n)
}
function finish(s: State, kind: Metric['kind'], size: number) {
  if (kind === 'count') return size
  if (kind === 'distinct') return [...(s.seen ?? [])]
  if (kind === 'fold') return s.value
  if (!size) return kind === 'sum' ? 0 : null
  const value = rounded(s.value as Total) / (kind === 'avg' ? size : 1)
  return s.unit ? { kind: 'quantity', unit: s.unit, value: checkedValue(s.unit, value, []) } : value
}
type Each = (frame: Frame, visit: (row: unknown) => void) => void

export function aggregatePlan(
  node: Aggregate,
  each: Each,
  slot: number,
  keys: [string, Eval][],
  metrics: MetricPlan[],
): Eval {
  if (node.group && !keys.length) throw Error('Expected a group key')
  if (!metrics.length) throw Error('Expected a metric')
  for (const { name } of metrics)
    if (node.group && Object.hasOwn(node.group, name)) throw Error('Duplicate group column ' + name)
  return (frame) => {
    const buckets = new Map<Scalar, Bucket>()
    function create(key: Scalar, fields: Row) {
      const bucket: Bucket = {
        keys: fields,
        size: 0,
        states: metrics.map((m) => ({ value: m.initial?.(frame) })),
      }
      buckets.set(key, bucket)
      return bucket
    }
    const total = node.group === null ? create('', {}) : undefined
    let index = 0
    function groupKey([name, read]: [string, Eval]) {
      try {
        return scalar(read(frame))
      } catch (e) {
        throw failure(e, ['group', name], index)
      }
    }
    each(frame, (row) => {
      frame.locals[slot] = row
      let bucket = total
      if (!bucket && keys.length === 1) {
        const key = groupKey(keys[0])
        bucket = buckets.get(key) ?? create(key, { [keys[0][0]]: key })
      }
      if (!bucket) {
        const values = keys.map(groupKey)
        const token = JSON.stringify(values)
        bucket =
          buckets.get(token) ??
          create(token, Object.fromEntries(keys.map(([name], i) => [name, values[i]])))
      }
      const { states, size } = bucket
      for (let i = 0; i < metrics.length; i++) {
        const m = metrics[i]
        if (m.kind === 'count') continue
        try {
          if (m.kind === 'fold') {
            frame.locals[m.acc!] = states[i].value
            states[i].value = m.read!(frame)
            if (states[i].value === undefined) throw Error('Missing fold value')
            continue
          }
          const v = m.kind === 'distinct' ? scalar(m.read!(frame)) : numeric(m.read!(frame))
          accept(states[i], m.kind, v, size)
        } catch (e) {
          throw failure(e, ['metrics', m.name], index)
        }
      }
      bucket.size++
      index++
    })
    frame.stats.scanned += index
    frame.stats.groups += buckets.size
    const out: Row[] = []
    for (const b of buckets.values()) {
      const { size, states } = b
      frame.stats.accumulated += size
      const result = b.keys
      metrics.forEach((m, i) => {
        try {
          result[m.name] = finish(states[i], m.kind, size)
        } catch (e) {
          throw failure(e, ['metrics', m.name])
        }
      })
      out.push(result)
    }
    return total ? out[0] : out
  }
}
