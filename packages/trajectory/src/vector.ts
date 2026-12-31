import type { Vec3 } from 'everlight-engine/spatial'

/** Construct a finite three-component vector from coordinate values. */
export function xyz(f: (i: number) => number): Vec3 {
  const p: Vec3 = [f(0), f(1), f(2)]
  if (!p.every(Number.isFinite)) throw RangeError('trajectory.nonFinite')
  return p
}
export function finite(v: number) {
  if (!Number.isFinite(v)) throw RangeError('trajectory.nonFinite')
  return v
}
export function vector(v: Vec3) {
  if (v?.length !== 3 || !Array.from(v).every(Number.isFinite)) throw RangeError('trajectory.vector')
  return v
}
