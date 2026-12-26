/** Returns the bits of the half float that is nearest to a number, ties away from 0. Numbers that
 * are too large become infinite. */
export function toHalf(value: number): number {
  const sign = value < 0 || Object.is(value, -0) ? 0x8000 : 0
  const size = Math.abs(value)
  if (Number.isNaN(size)) return 0x7e00
  if (size >= 65520) return sign | 0x7c00
  if (size < 2 ** -14) return sign | Math.round(size * 2 ** 24)
  const exponent = Math.floor(Math.log2(size))
  // Rounding up may carry into the exponent, which is what it should do.
  return sign + (exponent + 15) * 1024 + Math.round((size / 2 ** exponent - 1) * 1024)
}
