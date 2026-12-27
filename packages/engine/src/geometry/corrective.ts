import { add, dot, mul, reject, sub, unit, vector, type Vectors } from './affine.js'
import { sample, sameSource, type Geometry } from './index.js'

export type SurfaceDelta = Readonly<{ positions?: Vectors; normals?: Vectors; tangents?: Vectors }>
export type Correction = Readonly<{
  driver: string
  target: { key: string; geometry: Geometry; deltas: SurfaceDelta }
}>
/** Add positional and directional deltas and restore an orthonormal tangent frame. */
export function applyDelta(d: SurfaceDelta, g: Geometry) {
  const positions = g.positions.map((p, i) => (d.positions ? add(p, d.positions[i]) : p))
  const normals = g.normals?.map((n, i) => unit(d.normals ? add(n, d.normals[i]) : n))
  const tangents = g.tangents?.map((t, i) => {
    const n = normals![i],
      v = add(t.slice(0, 3), d.tangents?.[i] ?? [0, 0, 0])
    return [...unit(sub(v, mul(n, dot(n, v)))), t[3]]
  })
  return sample(g, positions, { normals, tangents })
}
/** Corrective terms share a stage and are accumulated before normalizing the frame. */
export function applyCorrections(
  fixes: readonly Correction[],
  driver: Readonly<Record<string, number>>,
  geo: Geometry,
): Geometry {
  if (!fixes.length) return geo
  const applied = new Set(geo.corrections ?? [])
  const sum: Partial<Record<keyof SurfaceDelta, number[][]>> = {}
  for (const { driver: key, target } of fixes) {
    sameSource(target.geometry, geo)
    if (geo.space !== target.geometry.space || geo.stage !== target.geometry.stage)
      reject('animation.stage')
    if (applied.has(target.key)) reject('morph.doubleCorrection')
    applied.add(target.key)
    if (!Object.hasOwn(driver, key) || !Number.isFinite(driver[key])) reject('morph.coefficients', key)
    for (const k of ['positions', 'normals', 'tangents'] as const) {
      const values = target.deltas[k]
      if (!values) continue
      if (values.length !== geo[k]?.length) reject('morph.count', k)
      const rows = (sum[k] ??= values.map(() => [0, 0, 0]))
      for (let j = 0; j < values.length; j++) rows[j] = add(rows[j], mul(vector(values[j]), driver[key]))
    }
  }
  return Object.freeze({ ...applyDelta(sum, geo), corrections: Object.freeze([...applied]) })
}
