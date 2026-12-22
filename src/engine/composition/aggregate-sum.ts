// An increment and its inverse must cancel exactly, even across a large
// change in magnitude. Keep the usual integer path allocation-free. When
// necessary represent a binary64 value in whole multiples of 2^-1074.
export type Total = number | bigint
const bits = new DataView(new ArrayBuffer(8))
function exact(value: number) {
  bits.setFloat64(0, Math.abs(value))
  const high = bits.getUint32(0)
  const exponent = high >>> 20
  const fraction = (BigInt(high & 0xfffff) << 32n) | BigInt(bits.getUint32(4))
  const units = exponent ? ((1n << 52n) | fraction) << BigInt(exponent - 1) : fraction
  return value < 0 ? -units : units
}
export function addTo(total: Total, value: number): Total {
  if (typeof total === 'number' && Number.isSafeInteger(value) && Number.isSafeInteger(total + value))
    return total + value
  return (typeof total === 'bigint' ? total : exact(total)) + exact(value)
}
export function rounded(total: Total) {
  if (typeof total === 'number') return total
  const magnitude = total < 0n ? -total : total
  const shift = Math.max(0, magnitude.toString(2).length - 53)
  const n = BigInt(shift)
  let leading = magnitude >> n
  if (shift) {
    const discarded = magnitude - (leading << n)
    const halfway = 1n << (n - 1n)
    if (discarded > halfway || (discarded === halfway && leading & 1n)) leading++
  }
  const value = Number(leading) * 2 ** (shift - 1074)
  if (!Number.isFinite(value)) throw Error('Non-finite aggregate')
  return total < 0n ? -value : value
}
