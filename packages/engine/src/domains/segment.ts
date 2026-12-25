// Retain the low bits lost when long segments cancel at a local feature.
// Inputs in engine space are bounded by 1e12 and t is in [0, 1].
function differenceTail(a: number, b: number, result: number) {
  const v = a - result
  return a - (result + v) + (v - b)
}
function high(x: number) {
  const split = (2 ** 27 + 1) * x
  return split - (split - x)
}
function productTail(a: number, b: number, product: number) {
  const ah = high(a),
    al = a - ah,
    bh = high(b),
    bl = b - bh
  return ah * bh - product + ah * bl + al * bh + al * bl
}

/** (start - origin) + t * (end - start), with a compensated product
 * and differences. Keep the local vector even when its position as a
 * fraction of the whole segment rounds to a single representable value. */
export function localAt(start: number, end: number, origin: number, t: number) {
  if (start === end || t === 0) return start - origin
  if (t === 1) return end - origin
  const offset = start - origin,
    length = end - start,
    step = t * length
  const result = offset + step
  const error =
    differenceTail(start, origin, offset) +
    t * differenceTail(end, start, length) +
    productTail(t, length, step) +
    differenceTail(offset, -step, result)
  return result + error
}
