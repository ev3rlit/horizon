/** Pure, keyed 32-bit streams. The consumer owns the cursor and lifetime. */
export function startStream(seed: number, id: string) {
  let x = seed
  for (let i = 0; i < id.length; i++) x = Math.imul(x ^ id.charCodeAt(i), 16777619)
  return x
}
export function sampleStream(x: number) {
  let y = Math.imul(x ^ (x >>> 15), x | 1)
  y ^= y + Math.imul(y ^ (y >>> 7), y | 61)
  return ((y ^ (y >>> 14)) >>> 0) / 4294967296
}

export const nextStream = (state: number) => (state + 0x6d2b79f5) | 0

/** A stream has 32 bits, so a wider span of integers would leave holes. */
export function validRange(min: number, max: number, integer: boolean) {
  if (!integer) return min < max && Number.isFinite(max - min)
  return Number.isSafeInteger(min) && Number.isSafeInteger(max) && min <= max && max - min < 2 ** 32
}
/** Scale one sample to [min, max), or to the integers min..max. */
export function scaleSample(sample: number, min: number, max: number, integer: boolean) {
  if (integer) return min + Math.floor(sample * (max - min + 1))
  const value = min + sample * (max - min)
  // Rounding can reach the excluded end when the bounds are large.
  return value < max ? value : min
}
