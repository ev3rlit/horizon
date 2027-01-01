import { subtract, type Vec3 } from '../engine'
import { box, intersects, vector, type Blocker } from './field'
import type { EmitterRange } from './hierarchy'
import { shadow } from './solid-angle'

/** Visibility certificate for centre quadrature from one fixed point. For mixed
 * shadows, return unknown until the range resolves. A blocker casts a convex
 * cone truncated by its front surface. Project each centre bound onto its planes
 * to certify complete rejection or complete containment, with a margin near
 * grazing directions. Singletons use the field's exact segment test. */
export function visibilityFrom(position: Vec3, geometry: readonly Blocker[]) {
  const p = vector.parse(position)
  const volumes = geometry.map((v) => {
    const b = box.parse(v)
    return {
      b,
      planes: shadow(p, b).filter(({ axis, offset }) => offset !== 0 || axis.some((x) => x !== 0)),
    }
  })
  return ({ minimum, maximum }: EmitterRange) => {
    if (minimum.every((x, j) => x === maximum[j])) {
      const ray = subtract(minimum, p)
      return volumes.some(({ b }) => intersects(b, p, ray, 1)) ? 0 : 1
    }
    let visible = true
    for (const { planes } of volumes) {
      let outside = false,
        inside = true
      for (const { axis, offset } of planes) {
        let lo = -offset,
          hi = -offset,
          scale = 1
        for (let j = 0; j < 3; j++) {
          const a = (minimum[j] - p[j]) * axis[j],
            b = (maximum[j] - p[j]) * axis[j]
          lo += Math.min(a, b)
          hi += Math.max(a, b)
          scale += Math.max(Math.abs(a), Math.abs(b))
        }
        const margin = 32 * Number.EPSILON * scale
        if (hi < -margin) {
          outside = true
          break
        }
        if (!(lo > margin)) inside = false
      }
      if (outside) continue
      if (inside) return 0
      visible = false
    }
    return visible ? 1 : null
  }
}
