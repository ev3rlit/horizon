import { declareField, fields as f, type FieldLike } from '../../../packages/rendering/src/features'
import type { State } from './parts'

import { undertrays, floorHeight, wheelCentre } from './dimensions'

// Diffuse view factor of an infinite strip between two edges at the same height.
// A separable approximation for a rectangle. Take the largest obstruction at overlaps,
// as in deferred lighting's min(material visibility, screen visibility).
function strip(d: FieldLike, half: FieldLike, height: FieldLike) {
  const edge = (x: FieldLike) => f.component(f.normalize(f.join(x, height)), 'x')
  return f.multiply(0.5, f.subtract(edge(f.add(d, half)), edge(f.subtract(d, half))))
}
export function rectangle(x: FieldLike, z: FieldLike, w: FieldLike, l: FieldLike, height: FieldLike) {
  return f.multiply(strip(x, w, height), strip(z, l, height))
}
const x = f.coordinate('x')
const z = f.coordinate('z')
const chassis = undertrays.map(({ size: [width, depth, length] }) =>
  rectangle(x, z, width / 2000, length / 2000, (floorHeight - depth / 2) / 1000),
)
// The gallery comparison uses the dimensions of gallery/car.ts, without rescaling.
const gallery = f.input('rally.gallery')
const [track, radius, axle] = wheelCentre
const halfTrack = f.mix(track / 1000, 0.74, gallery)
const halfBase = f.mix(axle / 1000, 1.03, gallery)
const floor = f.mix(f.maximum(chassis[0], chassis[1]), rectangle(x, z, 0.4, 1.565, 0.23), gallery)
const lift = f.input('rally.lift')
const sin = f.input('rally.sinSteer')
const cos = f.input('rally.cosSteer')
function tyre(dx: FieldLike, dz: FieldLike) {
  // Two horizontal chords through the tread. The first follows the 53 mm shoulder
  // at the contact patch, the second accounts for the wider carcass above it.
  const chord = (half: FieldLike, rise: number) =>
    rectangle(
      dx,
      dz,
      half,
      Math.sqrt(rise * ((2 * radius) / 1000 - rise)),
      f.maximum(0.001, f.add(lift, rise)),
    )
  return f.maximum(chord(f.mix(0.053, 0.067, gallery), 0.006), chord(f.mix(0.092, 0.104, gallery), 0.05))
}
const rear = tyre(f.subtract(f.absolute(x), halfTrack), f.add(z, halfBase))
const front = [-1, 1].map((side) => {
  const dx = f.subtract(x, f.multiply(side, halfTrack))
  const dz = f.subtract(z, halfBase)
  return tyre(
    f.subtract(f.multiply(cos, dx), f.multiply(sin, dz)),
    f.add(f.multiply(sin, dx), f.multiply(cos, dz)),
  )
})
export const groundVisibility = f.clamp(f.subtract(1, f.maximum(floor, rear, front[0], front[1])))
export const floorSlot = declareField('rally.ground', groundVisibility, {
  space: 'world',
  slot: true,
  unit: 'normalized',
  range: [0, 1],
})
export function groundInputs(s: Pick<State, 'steer' | 'travel'>, control = false) {
  return {
    'rally.gallery': Number(control),
    'rally.lift': control ? 0 : s.travel / 1000,
    'rally.sinSteer': control ? 0 : Math.sin(s.steer),
    'rally.cosSteer': control ? 1 : Math.cos(s.steer),
  }
}
