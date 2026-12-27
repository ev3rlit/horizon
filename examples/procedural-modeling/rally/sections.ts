import { Vector3 } from 'three'
import { corner, cornerMesh } from './flank'
import { stripe } from './reflection'
import type { ModelArtifact } from '../../../packages/engine/src/modeling'

// Parameterise the authored section by 3D arc length. Evaluate the original formula
// at each inverse coordinate, instead of measuring the faceted render silhouette.
export function sectionAt(v: number, width: number) {
  const at = (u: number) => new Vector3(...corner(1, u, 0.25 + v * 0.75, width))
  const n = 1024
  const distance = [0]
  let prev = at(0)
  for (let i = 1; i <= n; i++) {
    const p = at(i / n)
    distance.push(distance[i - 1] + prev.distanceTo(p))
    prev = p
  }
  let k = 0
  const points = Array.from({ length: Math.floor(distance[n]) + 1 }, (_, mm) => {
    while (distance[k + 1] < mm) k++
    return at((k + (mm - distance[k]) / (distance[k + 1] - distance[k])) / n)
  })
  // Signed plan curvature, m^-1. The longitudinal stations are in mm.
  let sign = 0,
    previous = 0
  const inflections: number[] = []
  const samples = points.slice(1, -1).map((p, i) => {
    const a = p.clone().sub(points[i]),
      b = points[i + 2].clone().sub(p)
    a.y = b.y = 0
    const curvature =
      (2000 * (a.x * b.z - a.z * b.x)) / (a.length() * b.length() * a.clone().add(b).length())
    if (!Number.isFinite(curvature) || a.dot(b) <= 0) throw Error('Folded or degenerate cross-section')
    if (Math.abs(curvature) > 1e-6) {
      if (sign && sign !== Math.sign(curvature)) inflections.push(i + 1)
      sign = Math.sign(curvature)
    }
    const delta = i ? curvature - previous : 0
    previous = curvature
    return { mm: i + 1, curvature, delta }
  })
  return { length: distance[n], inflections, samples }
}
export function compareSections(before: ModelArtifact, after: ModelArtifact) {
  const original = stripe(before)
  const candidate = stripe(after)
  const refined = stripe({
    ...before,
    instances: before.instances.map((i) =>
      i.id !== 'LeftNose' ? i : { ...i, mesh: { ...i.mesh, ...cornerMesh(1, i.mesh.id, 0.09, 56) } },
    ),
  })
  const cuts = original.samples.map(({ x, v }) => ({
    x,
    v,
    original: sectionAt(v, 0.09),
    candidate: sectionAt(v, 0.07),
  }))
  return { original, refined, candidate, cuts }
}
