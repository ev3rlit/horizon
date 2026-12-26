import { hash } from './hash.js'
import { mix, smooth } from './time.js'

export { hash } from './hash.js'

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
