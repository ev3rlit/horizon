// 32-bit integer finalizer (MurmurHash3 fmix32). No shared stream or tile-specific state.
function mix(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return (x ^ (x >>> 16)) >>> 0
}
export function sampleKey(seed: number, pixel: number, sample: number) {
  return mix(mix(mix(seed) ^ pixel) ^ sample)
}
// Open interval avoids sampling exact edges, zero PDFs or the pole of an inverse CDF.
export function uniform(key: number, dimension: number) {
  return (mix(key + Math.imul(dimension, 0x9e3779b9)) + 0.5) / 0x100000000
}
