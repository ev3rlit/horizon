/** A fraction in [0, 1) that depends only on two whole numbers and a seed. */
export function hash(x: number, z: number, seed: number) {
  let v = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(z, 0x6c8e9cf5) ^ seed
  v = Math.imul(v ^ (v >>> 16), 0x7feb352d)
  v = Math.imul(v ^ (v >>> 15), 0x846ca68b)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}
