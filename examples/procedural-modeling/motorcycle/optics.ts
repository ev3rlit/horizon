import {
  color,
  field as f,
  point,
  slope,
  surface,
  type Field,
  type FieldLike,
} from '@everlight/rendering/material'

const at = point.object({ shared: true })
const x = f.coordinate('x', at)
const y = f.coordinate('y', at)
const radius = (u: Field, v: Field) => f.power(f.add(f.multiply(u, u), f.multiply(v, v)), 0.5)
const dome = (r: Field, edge: number) => f.invert(f.clamp(f.multiply(r, r, 1 / (edge * edge))))

// The projector and outer light guide share a mesh. Its centre follows the authored lamp height.
export function headlamp(centerY: FieldLike) {
  const r = radius(x, f.subtract(y, centerY))
  const crown = dome(r, 0.055)
  const guide = dome(f.subtract(r, 0.081), 0.005)
  const flute = f.waves({ at, direction: [1, 0, 0], length: 0.0045 })
  const core = f.multiply(
    f.smooth(crown, 0, 0.19),
    f.add(780, f.multiply(1200, crown), f.multiply(155, flute)),
  )
  const light = f.add(230, core, f.multiply(1490, guide))
  return surface.detail(
    surface.of({
      color: color.mix(color.hex('#645f56'), color.hex('#e8dfce'), f.maximum(crown, guide)),
      emissive: color.scale(color.rgb(1, 0.82, 0.59), light),
      roughness: 0.16,
    }),
    slope.add(
      slope.of(crown, 0.011),
      slope.of(guide, 0.0013),
      slope.scale(slope.of(flute, 0.000068), crown),
    ),
  )
}
export const lens = headlamp(f.extra(0))

// Both unlit indicators are fixed to the forks. The smooth rim fades out the moulded prisms.
const offset = f.subtract(f.absolute(x), 0.174)
const r = radius(offset, f.subtract(y, 0.74))
const face = dome(r, 0.022)
const centre = f.invert(f.smooth(r, 0.016, 0.021))
const bevel = dome(f.subtract(r, 0.0204), 0.0016)
const facets = f.multiply(
  f.waves({ at, direction: [1, 1, 0], length: 0.0036 }),
  f.waves({ at, direction: [-1, 1, 0], length: 0.0036 }),
)
export const indicator = surface.detail(
  surface.of({
    color: color.mix(
      color.hex('#762606'),
      color.hex('#ff9f14'),
      f.add(
        f.multiply(0.72, face),
        f.multiply(centre, f.add(0.18, f.multiply(0.2, facets))),
        f.multiply(0.48, bevel),
      ),
    ),
    roughness: 0.16,
  }),
  slope.add(
    slope.of(face, 0.006),
    slope.of(bevel, 0.00038),
    slope.scale(slope.of(facets, 0.000095), centre),
  ),
)
