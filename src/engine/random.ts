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
