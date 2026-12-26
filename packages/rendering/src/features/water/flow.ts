import { fail } from '../../ir/fault'
import { createRaster, fields, type FieldLike, type Raster, type SpatialField } from '../field'
import { gravity } from './spectrum'

type Scalar = SpatialField<1>

/** Velocity of a thin or wide stream that runs down a slope, m/s, by Manning's formula. `gradient`
 * is the rise of the ground or of the water along x and z, such as `groundGradient()`, `depth` that
 * of the water in m. Natural beds have a roughness of 0.03 (sand) to 0.07 s/m^(1/3) (boulders). */
export function slopeFlow(
  gradient: SpatialField<2>,
  options: Readonly<{ depth: FieldLike; roughness?: number }>,
): SpatialField<2> {
  const { depth, roughness = 0.04 } = options
  const steep = fields.maximum(fields.length(gradient), 1e-6)
  return fields.multiply(
    gradient,
    fields.multiply(
      fields.power(fields.maximum(depth, 0), 2 / 3),
      fields.power(steep, -0.5),
      -1 / roughness,
    ),
  ) as SpatialField<2>
}

/** Velocity of a stream along a line, m/s: fastest in the middle and still at its banks. The line is
 * what `fields.path` returns, `width` that of the stream in m. */
export function pathFlow(
  path: Readonly<{ side: Scalar }>,
  options: Readonly<{ speed: FieldLike; width: FieldLike }>,
): SpatialField<2> {
  const { speed, width } = options
  const across = fields.divide(fields.multiply(path.side, 2), width)
  // The left side of the line rises across it, so a quarter turn points along it.
  const rise = fields.normalize(fields.gradient(path.side, 0.25))
  const along = fields.join(
    fields.multiply(fields.component(rise, 'y'), -1),
    fields.component(rise, 'x'),
  )
  const profile = fields.maximum(fields.subtract(1, fields.power(fields.absolute(across), 4)), 0)
  return fields.multiply(along, fields.multiply(speed, profile)) as SpatialField<2>
}

/** Share of the water that is white because it runs faster than its own waves (Chanson 1996): none
 * at a Froude number of 1, all of it at `full`. */
export function rapidFoam(
  flow: SpatialField<2>,
  depth: FieldLike,
  options: Readonly<{ start?: number; full?: number }> = {},
): Scalar {
  const { start = 1, full = 3 } = options
  const deep = fields.maximum(depth, 0.02)
  return fields.smooth(
    fields.divide(fields.length(flow), fields.power(fields.multiply(deep, gravity), 0.5)),
    start,
    full,
  )
}

/** Turns a rough guess of a flow into one that loses no water: it goes around what is dry, faster
 * where the bed is narrow or shallow. `flow` holds m/s along x and z, `depth` the water in m on the
 * same grid; water enters and leaves at the borders as the guess has it. Solves for the potential
 * that corrects it (Chorin 1968) with conjugate gradients. */
export function balanceFlow(
  flow: Raster,
  depth: Raster,
  options: Readonly<{ steps?: number; tolerance?: number }> = {},
): Raster {
  const { steps = 400, tolerance = 1e-4 } = options
  const { columns, rows, spacing } = flow
  if (flow.channels !== 2 || depth.columns !== columns || depth.rows !== rows)
    fail(
      'raster',
      ['flow'],
      'A flow needs two channels and the grid of its depth',
      { channels: flow.channels, columns, rows },
      'validation',
    )
  const count = columns * rows
  const wet = (k: number) => Math.max(depth.data[k * depth.channels], 0)
  // Between two samples passes what the shallower one lets through.
  const [east, south] = [new Float64Array(count), new Float64Array(count)]
  const [fluxX, fluxZ] = [new Float64Array(count), new Float64Array(count)]
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const k = j * columns + i
      if (i + 1 < columns) {
        east[k] = Math.min(wet(k), wet(k + 1))
        fluxX[k] = (east[k] * (flow.data[2 * k] + flow.data[2 * k + 2])) / 2
      }
      if (j + 1 < rows) {
        south[k] = Math.min(wet(k), wet(k + columns))
        fluxZ[k] = (south[k] * (flow.data[2 * k + 1] + flow.data[2 * (k + columns) + 1])) / 2
      }
    }
  /** Cells at the border keep their potential, so the guess decides what passes there. */
  const inner = (i: number, j: number) => i > 0 && j > 0 && i < columns - 1 && j < rows - 1
  const gather = (visit: (k: number) => void) => {
    for (let j = 1; j < rows - 1; j++) for (let i = 1; i < columns - 1; i++) visit(j * columns + i)
  }
  const weight = (k: number) => east[k] + east[k - 1] + south[k] + south[k - columns]
  const [phi, rest, way, image, scaled] = Array.from({ length: 5 }, () => new Float64Array(count))
  let first = 0
  gather((k) => {
    if (weight(k) <= 0) return
    rest[k] = -(fluxX[k] - fluxX[k - 1] + fluxZ[k] - fluxZ[k - columns])
    scaled[k] = way[k] = rest[k] / weight(k)
    first += rest[k] * scaled[k]
  })
  let left = first
  for (let n = 0; n < steps && left > tolerance ** 2 * first && left > 0; n++) {
    let along = 0
    gather((k) => {
      const w = weight(k)
      if (w <= 0) return
      image[k] =
        w * way[k] -
        east[k] * way[k + 1] -
        east[k - 1] * way[k - 1] -
        south[k] * way[k + columns] -
        south[k - columns] * way[k - columns]
      along += way[k] * image[k]
    })
    const step = left / along
    let next = 0
    gather((k) => {
      const w = weight(k)
      if (w <= 0) return
      phi[k] += step * way[k]
      rest[k] -= step * image[k]
      scaled[k] = rest[k] / w
      next += rest[k] * scaled[k]
    })
    const share = next / left
    left = next
    gather((k) => void (way[k] = scaled[k] + share * way[k]))
  }
  const out = new Float32Array(count * 2)
  const speed = (flux: Float64Array, open: Float64Array, k: number, step: number) =>
    open[k] > 0 ? flux[k] / open[k] - (phi[k + step] - phi[k]) : 0
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const k = j * columns + i
      if (!inner(i, j)) {
        const dry = wet(k) <= 0
        out[2 * k] = dry ? 0 : flow.data[2 * k]
        out[2 * k + 1] = dry ? 0 : flow.data[2 * k + 1]
        continue
      }
      out[2 * k] = (speed(fluxX, east, k, 1) + speed(fluxX, east, k - 1, 1)) / 2
      out[2 * k + 1] = (speed(fluxZ, south, k, columns) + speed(fluxZ, south, k - columns, columns)) / 2
    }
  return createRaster({ columns, rows, spacing, origin: flow.origin }, out, 2)
}
