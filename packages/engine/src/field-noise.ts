import { mix, smooth } from './time.js'

export function hash(x: number, z: number, seed: number) {
  let v = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(z, 0x6c8e9cf5) ^ seed
  v = Math.imul(v ^ (v >>> 16), 0x7feb352d)
  v = Math.imul(v ^ (v >>> 15), 0x846ca68b)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}

export function noise(x: number, z: number, seed: number, mask = -1) {
  const i = Math.floor(x),
    j = Math.floor(z)
  const u = smooth(0, 1, x - i),
    v = smooth(0, 1, z - j)
  const a = hash(i & mask, j & mask, seed),
    b = hash((i + 1) & mask, j & mask, seed)
  const c = hash(i & mask, (j + 1) & mask, seed),
    d = hash((i + 1) & mask, (j + 1) & mask, seed)
  return mix(mix(a, b, u), mix(c, d, u), v)
}
