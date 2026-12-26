/** Even layers of water drops in doubles: light paths followed at random, and the lobes of the
 * engine integrated without steps. */
import { lobes } from '../src/features/cloud/march'
import { random, type Vector } from './atmosphere-reference'

const forward = 0.85
const lobe = (cosine: number, g: number) =>
  (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * cosine) ** 1.5)
/** A ray through a layer: its optical depth across, the cosine of the sun to the vertical, and where
 * the eye looks. */
export type Slab = Readonly<{ depth: number; sun: number; view: Vector }>
const sunOf = ({ sun }: Slab): Vector => [Math.sqrt(1 - sun * sun), sun, 0]
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Light per lux of the sun over all orders of scattering. */
export function followedSlab(slab: Slab, paths: number, seed = 1): number {
  const next = random(seed)
  const sun = sunOf(slab)
  let sum = 0
  for (let k = 0; k < paths; k++) {
    let d = slab.view
    let y = d[1] < 0 ? 0 : -slab.depth
    for (;;) {
      y -= d[1] * Math.log(1 - next())
      if (y > 0 || y < -slab.depth) break
      sum += lobe(dot(d, sun), forward) * Math.exp(y / slab.sun)
      const q = (1 - forward ** 2) / (1 - forward + 2 * forward * next())
      const cosine = (1 + forward ** 2 - q * q) / (2 * forward)
      const sine = Math.sqrt(Math.max(0, 1 - cosine * cosine))
      const turn = 2 * Math.PI * next()
      const n = Math.hypot(d[2], d[0]) || 1
      const a: Vector = n < 1e-6 ? [1, 0, 0] : [d[2] / n, 0, -d[0] / n]
      const b: Vector = [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]]
      const [p, r] = [sine * Math.cos(turn), sine * Math.sin(turn)]
      d = [
        d[0] * cosine + a[0] * p + b[0] * r,
        d[1] * cosine + a[1] * p + b[1] * r,
        d[2] * cosine + a[2] * p + b[2] * r,
      ]
    }
  }
  return sum / paths
}

/** The same from the lobes of `cloud.march`, exactly. */
export function lobedSlab({ depth, ...slab }: Slab): number {
  const cosine = dot(slab.view, sunOf({ depth, ...slab }))
  const slope = Math.abs(slab.view[1])
  return lobes.reduce((sum, { strength, extinction, forward: g }) => {
    const eye = extinction / slope
    const sun = extinction / slab.sun
    const k = slab.view[1] < 0 ? eye + sun : sun - eye
    const even = Math.abs(k) < 1e-9 ? depth : (1 - Math.exp(-depth * k)) / k
    // Seen from below, the light has to come through what is under the place as well.
    const scale = slab.view[1] < 0 ? 1 : Math.exp(-depth * eye)
    return sum + (strength * lobe(cosine, g) * scale * even) / slope
  }, 0)
}
