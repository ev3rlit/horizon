/** Versioned math primitives for statically linked declarations. @module */
import { primitive } from '../composition/algebra-core.js'
import { standardIds } from '../composition/algebra-ids.js'
import * as z from 'zod'
import { blendWithin, canonical, finiteSpan, interpolateRange } from '../interval.js'
import { err, issue } from '../result.js'

export const isSafeInteger = /* @__PURE__ */ primitive({
  id: standardIds.math.isSafeInteger,
  version: 1,
  parameters: ['value'],
  options: z.null(),
  bind: () => (value) => (Number.isSafeInteger(value) ? 1 : 0),
})
export const magnitude = /* @__PURE__ */ primitive({
  id: standardIds.math.magnitude,
  version: 1,
  parameters: ['x', 'y'],
  options: z.null(),
  failures: [{ code: 'math.nonFinite', kind: 'failure' }],
  bind: () => (x, y) => {
    const value = Math.hypot(x, y)
    return Number.isFinite(value) ? value : err(issue('math.nonFinite', { context: { x, y } }))
  },
})
export const interpolate = /* @__PURE__ */ primitive({
  id: standardIds.math.interpolate,
  version: 1,
  parameters: ['from', 'to', 'amount'],
  options: z.null(),
  failures: [{ code: 'math.nonFinite', kind: 'failure' }],
  bind: () => (from, to, amount) => {
    if (amount === 0) return from
    if (amount === 1) return to
    const value = from + (to - from) * amount
    if (Number.isFinite(value)) return value
    // A representable result can have a difference or product up to twice
    // the largest finite value. Rescale only the overflowing path.
    const scaled = 2 * (from / 2 + (to / 2 - from / 2) * amount)
    return Number.isFinite(scaled)
      ? scaled
      : err(issue('math.nonFinite', { context: { from, to, amount } }))
  },
})
export const blend = /* @__PURE__ */ primitive({
  id: standardIds.math.blend,
  version: 1,
  parameters: ['from', 'to', 'weight'],
  options: z.null(),
  failures: [{ code: 'math.weight', kind: 'rejection' }],
  bind: () => (from, to, weight) =>
    weight >= 0 && weight <= 1
      ? blendWithin(from, to, weight)
      : err(issue('math.weight', { kind: 'rejection', path: ['weight'], context: { weight } })),
})
export const sqrt = /* @__PURE__ */ primitive({
  id: standardIds.math.sqrt,
  version: 1,
  parameters: ['value'],
  options: z.null(),
  failures: [{ code: 'math.negativeRoot', kind: 'failure' }],
  bind: () => (value) =>
    value < 0
      ? err(issue('math.negativeRoot', { path: ['value'], context: { value } }))
      : canonical(Math.sqrt(value)),
})
const interval = z.strictObject({ min: z.number(), max: z.number() }).refine(finiteSpan)
export const remap = /* @__PURE__ */ primitive({
  id: standardIds.math.remap,
  version: 1,
  parameters: ['value'],
  options: z.strictObject({ from: interval, to: interval }),
  failures: [{ code: 'math.outOfRange', kind: 'failure' }],
  bind:
    ({ from, to }) =>
    (value) =>
      value < from.min || value > from.max
        ? err(issue('math.outOfRange', { path: ['value'], context: { value, ...from } }))
        : interpolateRange(value, from, to),
})
// Model dimensions use the same versioned scalar calls as simulation rules.
const real = (x: number) => (Number.isFinite(x) ? canonical(x) : err(issue('math.domain')))
const unaryMath = (name: keyof typeof standardIds.math, fn: (x: number) => number) =>
  primitive({
    id: standardIds.math[name],
    version: 1,
    parameters: ['x'],
    options: z.null(),
    failures: ['math.domain'],
    bind: () => (x) => real(fn(x)),
  })
const binaryMath = (name: keyof typeof standardIds.math, fn: (a: number, b: number) => number) =>
  primitive({
    id: standardIds.math[name],
    version: 1,
    parameters: ['a', 'b'],
    options: z.null(),
    failures: ['math.domain'],
    bind: () => (a, b) => real(fn(a, b)),
  })
export const sin = /* @__PURE__ */ unaryMath('sin', Math.sin)
export const cos = /* @__PURE__ */ unaryMath('cos', Math.cos)
export const tan = /* @__PURE__ */ unaryMath('tan', Math.tan)
export const asin = /* @__PURE__ */ unaryMath('asin', Math.asin)
export const acos = /* @__PURE__ */ unaryMath('acos', Math.acos)
export const atan = /* @__PURE__ */ unaryMath('atan', Math.atan)
// JSON normalizes -0 to 0. Keep the branch cut stable after saving a plan.
export const atan2 = /* @__PURE__ */ binaryMath('atan2', (y, x) =>
  Math.atan2(canonical(y), canonical(x)),
)
export const pow = /* @__PURE__ */ binaryMath('pow', Math.pow)
export const exp = /* @__PURE__ */ unaryMath('exp', Math.exp)
export const log = /* @__PURE__ */ unaryMath('log', Math.log)
export const ceil = /* @__PURE__ */ unaryMath('ceil', Math.ceil)
export const sign = /* @__PURE__ */ unaryMath('sign', Math.sign)
export const fract = /* @__PURE__ */ unaryMath('fract', (x) => x - Math.floor(x))
export const smoothstep = /* @__PURE__ */ primitive({
  id: standardIds.math.smoothstep,
  version: 1,
  parameters: ['lo', 'hi', 'x'],
  options: z.null(),
  failures: ['math.interval'],
  bind: () => (lo, hi, x) => {
    if (!(hi > lo) || !Number.isFinite(hi - lo)) return err(issue('math.interval', { path: ['hi'] }))
    const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)
  },
})
