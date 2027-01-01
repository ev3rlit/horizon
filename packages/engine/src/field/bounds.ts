import type { Value } from '../composition/record-language.js'
import type { Evidence } from './reader.js'
export type Range = Readonly<{ lo: number; hi: number; proof: 'bound' | 'estimate' }>
export function span(x: number, radius = 0, proof: Range['proof'] = 'bound'): Range | undefined {
  if (!Number.isFinite(x) || !Number.isFinite(radius) || radius < 0) return
  if (radius === 0) return { lo: x, hi: x, proof }
  return enclose(x - radius, x + radius, proof)
}
function enclose(lo: number, hi: number, proof: Range['proof']): Range | undefined {
  const pad = Number.EPSILON * Math.max(Math.abs(lo), Math.abs(hi)) + Number.MIN_VALUE
  if (Number.isFinite(lo - pad) && Number.isFinite(hi + pad))
    return { lo: lo - pad, hi: hi + pad, proof }
}
export function combine(op: string, a?: Range, b?: Range): Range | undefined {
  if (!a || !b) return
  const proof = a.proof === 'estimate' || b.proof === 'estimate' ? 'estimate' : 'bound'
  if (op === 'add') return enclose(a.lo + b.lo, a.hi + b.hi, proof)
  if (op === 'div' && b.lo <= 0 && b.hi >= 0) return
  if (op !== 'mul' && op !== 'div') return
  const values = [a.lo, a.hi].flatMap((x) => [b.lo, b.hi].map((y) => (op === 'mul' ? x * y : x / y)))
  return enclose(Math.min(...values), Math.max(...values), proof)
}
/** Never infer a certificate from a sample, a derivative or an opaque numeric port. */
export function outputBounds(
  value: Value,
  reads: ReadonlyMap<string, Range | undefined>,
): Pick<Evidence, 'interval' | 'proof'> {
  function evaluate(v: Value): Range | undefined {
    if (typeof v === 'number') return span(v)
    if (!v || typeof v !== 'object' || !('op' in v)) return
    if (v.op === 'vfAtXZ' || v.op === 'vfAtXYZ') return reads.get(String(v.args[0]))
    const [a, b] = v.args
    if (v.args.length === 2) return combine(v.op, evaluate(a), evaluate(b))
  }
  const r = evaluate(value)
  return r ? { interval: [r.lo, r.hi], proof: r.proof } : { proof: 'unknown' }
}
