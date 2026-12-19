// Right-handed Y-up coordinates, measured in metres. RGB uses the same component operations.
export type Vec = readonly [number, number, number]
export type Ray = { readonly origin: Vec; readonly direction: Vec }
export const black: Vec = Object.freeze([0, 0, 0])
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s]
export const mul = (a: Vec, b: Vec): Vec => [a[0] * b[0], a[1] * b[1], a[2] * b[2]]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (v: Vec) => Math.sqrt(dot(v, v))
export function unit(v: Vec): Vec {
  const size = length(v)
  if (!(size > 0 && Number.isFinite(size))) throw new RangeError('Expected a finite, non-zero vector')
  return scale(v, 1 / size)
}
export const at = (r: Ray, t: number) => add(r.origin, scale(r.direction, t))
