/** The lie of the land as data: the CPU makes the mesh from it, and shaders ask the same fields how
 * wet a place is. */
import { declareField, evaluateField, fields } from '@everlight/rendering/features'
import { sheetMesh, type Mesh, type Vec3 } from '@everlight/rendering/host'

const course = fields.path([
  [-60, 34],
  [-26, 20],
  [-9, 9.5],
  [3, 7],
  [14, 10.5],
  [30, 9],
  [70, 26],
])
const fromStream = fields.absolute(course.side)
/** 1 in the bed of the stream, 0 on its banks. */
const bed = fields.smooth(
  fields.add(fromStream, fields.multiply(fields.fbm({ size: 7, octaves: 3, seed: 4 }), 1.4)),
  6.2,
  1.6,
)
const fromYard = fields.distance(0, -3)
const yard = fields.smooth(fromYard, 17, 7)
const swell = fields.add(
  fields.multiply(fields.fbm({ size: 19, octaves: 4, seed: 11 }), 0.75),
  fields.multiply(fields.fbm({ size: 2.6, octaves: 4, seed: 12 }), 0.1),
)
const hills = fields.multiply(
  fields.smooth(fromYard, 45, 1500),
  fields.add(fields.multiply(fields.ridged({ size: 900, octaves: 9, gain: 0.48, seed: 21 }), 330), -60),
)
/** Height of the ground, m. */
export const height = fields.add(
  fields.multiply(swell, fields.subtract(1, fields.multiply(yard, 0.8))),
  fields.multiply(bed, -0.85),
  hills,
)
const heightOf = evaluateField(height)
export const groundAt = (x: number, z: number): number => heightOf(x, 0, z) as number
const bedOf = evaluateField(bed)
export const bedAt = (x: number, z: number): number => bedOf(x, 0, z) as number

/** Soaked in the bed, damp on its banks, dry above, with puddles where trucks have driven. */
export const wetness = declareField(
  'environment.wetness',
  fields.clamp(
    fields.maximum(
      fields.multiply(bed, 0.92),
      fields.multiply(fields.smooth(fields.fbm({ size: 5, octaves: 4, seed: 31 }), 0.1, 0.55), 0.62),
      // The lower part of whatever stands in the bed stays wet the longest.
      fields.multiply(fields.smooth(fromStream, 9, 5), 0.42),
    ),
  ),
  { range: [0, 1], description: 'Water in and on the ground around the stream.' },
)

const [inner, outer] = [0.35, 5200]
const columns = 24
const rows = 420
const sectors = 12
/** The land around the yard as sectors of rings that widen with the distance, so that near and far
 * ground get cells of about the same size on screen. */
export const land: readonly Mesh[] = Array.from({ length: sectors }, (_, i) =>
  sheetMesh(`land ${i}`, {
    ...{ columns, rows },
    at(u, v): Vec3 {
      const angle = ((i + u) / sectors) * 2 * Math.PI
      const r = v >= 1 ? 0 : inner * (outer / inner) ** (1 - v)
      const [x, z] = [r * Math.sin(angle), 4 - r * Math.cos(angle)]
      return [x, groundAt(x, z), z]
    },
  }),
)
