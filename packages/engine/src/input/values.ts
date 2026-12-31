import { z } from 'zod'
import * as operation from '../operation/index.js'
import { neutral, type Action, type Transform } from './plan.js'

export type History = { atUs: number; input: number[]; result: number[] }
type Step = (atUs: number, value: unknown, last?: History) => History | undefined
export type TransformFn = ((value: unknown) => unknown) & { step?: Step }

// Keep the compiled expression immutable. Each mapping and device owns its sample history.
function timed(time: NonNullable<Transform['time']>): Step | undefined {
  const inputs = { prior: z.number(), current: z.number(), accumulated: z.number(), seconds: z.number() }
  const { prior, current, accumulated, seconds } = operation.inputs(inputs)
  const m = operation.math
  const op =
    time.op === 'smooth'
      ? m.blend(accumulated, current, time.alpha)
      : time.op === 'integrate'
        ? m.add(accumulated, m.multiply(prior, seconds))
        : m.divide(m.subtract(current, prior), seconds)
  const plan = operation.compile(op, { inputs })
  if (!plan.ok) return
  return (atUs, value, last) => {
    const input = Array.isArray(value) ? value : [value]
    if (!input.every(Number.isFinite)) return
    if (!last) return { atUs, input, result: time.op === 'smooth' ? input : input.map(() => 0) }
    const seconds = (atUs - last.atUs) / 1e6
    if (!seconds && time.op !== 'smooth') return { atUs, input, result: last.result }
    const result: number[] = []
    for (const [i, current] of input.entries()) {
      const out = operation.execute(plan.value, {
        inputs: { current, prior: last.input[i], accumulated: last.result[i], seconds },
      })
      if (!out.ok || typeof out.value !== 'number' || !Number.isFinite(out.value)) return
      result.push(out.value)
    }
    return { atUs, input, result }
  }
}
/** Compose numeric expressions once, independently of source/session identity. */
export function transformer(spec?: Transform): TransformFn | undefined {
  if (!spec) return (value) => value
  if (spec.time) {
    const { time, ...rest } = spec
    const instant = transformer(rest),
      step = timed(time)
    return instant && step ? Object.assign(instant, { step }) : undefined
  }
  if (spec.expression !== undefined) {
    const inputs = { value: z.unknown() }
    const plan = operation.compile(spec.expression as operation.Declaration, { inputs })
    if (!plan.ok) return
    return (value) => {
      const v = operation.execute(plan.value, { inputs: { value } })
      return v.ok ? v.value : undefined
    }
  }
  const { direction, deadZone = 0, scale = 1, power = 1, invert } = spec
  const inputs = { magnitude: z.number() }
  const { magnitude } = operation.inputs(inputs)
  const math = operation.math
  const adjusted = math.divide(math.maximum(0, math.subtract(magnitude, deadZone)), 1 - deadZone)
  const compiled = operation.compile(
    math.minimum(1, math.multiply(scale, math.pow(math.minimum(1, adjusted), power))),
    { inputs },
  )
  if (!compiled.ok) return
  return (value) => {
    const v = direction ? direction.map((n) => (value ? n : 0)) : value
    if (!Array.isArray(v) && typeof v !== 'number') return v
    const r = Array.isArray(v) ? Math.hypot(...v) : Math.abs(v)
    if (!r) return direction?.length === 1 ? 0 : v
    let ratio = invert ? -1 : 1
    if (spec.deadZone !== undefined || spec.power !== undefined || spec.scale !== undefined) {
      const out = operation.execute(compiled.value, { inputs: { magnitude: r } })
      if (!out.ok) return
      ratio *= out.value / r
    }
    if (!Array.isArray(v)) return v * ratio
    return direction?.length === 1 ? v[0] * ratio : v.map((n) => n * ratio)
  }
}
type Contribution = { value: unknown; weight: number; atUs: number; ordinal: number }
export function aggregate(a: Action, list: Contribution[]): unknown {
  if (!list.length) return neutral(a)
  const kind = a.aggregate ?? (a.type === 'boolean' ? 'any' : 'latest')
  if (kind === 'any') return list.some((c) => c.value === true)
  if (kind === 'first') return list[0]!.value
  if (kind === 'last') return list.at(-1)!.value
  if (kind === 'latest')
    return list.reduce((a, b) =>
      b.atUs > a.atUs || (b.atUs === a.atUs && b.ordinal > a.ordinal) ? b : a,
    ).value
  const vector = Array.isArray(list[0]!.value)
  const values = list.map(({ value }) =>
    Array.isArray(value) ? (value as number[]) : [value as number],
  )
  if (kind === 'maxMagnitude') {
    const best = values.reduce((x, y) => (Math.hypot(...y) > Math.hypot(...x) ? y : x))
    return vector ? best : best[0]
  }
  const weight =
    kind === 'average' ? list.length : kind === 'weighted' ? list.reduce((s, c) => s + c.weight, 0) : 1
  if (!weight) return neutral(a)
  const combined = values[0]!.map((_, i) => {
    if (kind === 'min' || kind === 'max')
      return values.reduce((x, y) => Math[kind](x, y[i]!), values[0]![i]!)
    return (
      values.reduce((s, v, j) => s + v[i]! * (kind === 'weighted' ? list[j]!.weight : 1), 0) / weight
    )
  })
  if (kind === 'move') {
    const divisor = Math.max(1, Math.hypot(...combined))
    return combined.map((n) => n / divisor)
  }
  return vector ? combined : combined[0]
}
