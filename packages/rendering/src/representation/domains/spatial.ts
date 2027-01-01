import { z } from 'zod'
import { observationMath } from '../../engine'
import { fail } from '../../ir/fault'

/** The acceptance window is fixed in *observation pixels*, not in world cells.
 * Tiles give disjoint ownership rectangles, with data in row-major order.
 * Use the same projected direction, basis and band as the parent measurement. */
export type Patch = Readonly<{
  id: string
  x: number
  y: number
  width: number
  height: number
  values: ArrayLike<number>
}>
const size = 64
const samples = size * size
const lags = [1, 2, 4, 8].flatMap(
  (n) =>
    [
      [n, 0],
      [0, n],
    ] as const,
)
const ownerSchema = z.strictObject({
  id: z.string().min(1),
  count: z.int().positive(),
  product: z.number(),
})
const lagSchema = z.strictObject({
  dx: z.int(),
  dy: z.int(),
  count: z.int().positive(),
  product: z.number(),
  coefficient: z.number().min(-1.000001).max(1.000001),
  constant: z.int().min(0).max(3),
  owners: z.array(ownerSchema),
})
const schema = z.strictObject({
  parts: z.array(z.string().min(1)).min(1).max(samples),
  variance: z.number().nonnegative(),
  bands: z.array(z.number().nonnegative()).length(24),
  pairs: z.array(lagSchema).length(lags.length),
})
export type Spatial = z.output<typeof schema>
const invalid = () =>
  fail('statisticsFootprint', [], 'Expected an exact partition of a 64 × 64 measurement.')

export function checkSpatial(report: Spatial, parts: readonly string[]) {
  const checked = schema.parse(report)
  const keys = new Set(parts)
  if (
    checked.parts.length !== keys.size ||
    new Set(checked.parts).size !== keys.size ||
    checked.parts.some((id) => !keys.has(id))
  )
    invalid()
  const power = checked.bands.reduce((s, v) => s + v, 0)
  if (Math.abs(power - checked.variance) > 1e-9 * Math.max(1, power)) invalid()
  for (const [i, p] of checked.pairs.entries()) {
    if (
      p.dx !== lags[i][0] ||
      p.dy !== lags[i][1] ||
      p.count !== (size - p.dx) * (size - p.dy) ||
      p.owners.reduce((sum, o) => sum + o.count, 0) !== p.count ||
      new Set(p.owners.map((o) => o.id)).size !== p.owners.length ||
      p.owners.some((o) => !keys.has(o.id))
    )
      invalid()
  }
}

// Separable CPU DFT for a small validation window. Power is normalized so the
// non-DC sum equals population variance (Parseval). Both conjugates belong to
// the same unoriented angular sector. No GPU or surface is needed for a query.
function spectrum(values: Float64Array) {
  const { variance, bands } = observationMath.spectrum({ width: size, height: size, values })
  return { variance, bands }
}

/** Re-analyse the common window from source patches. Adding child spectra or
 * child covariances would omit phase and pairs that cross tile boundaries. */
export function spatial(patches: readonly Patch[]): Spatial {
  const owners = new Array<string>(samples)
  const signal = new Float64Array(samples)
  const seen = new Set<string>()
  let covered = 0
  for (const { id, x, y, width, height, values } of patches) {
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      seen.has(id) ||
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > size ||
      y + height > size ||
      values.length !== width * height
    )
      invalid()
    seen.add(id)
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const k = (y + j) * size + x + i
        const value = values[j * width + i]
        if (owners[k] !== undefined || !Number.isFinite(value)) invalid()
        covered++
        owners[k] = id
        signal[k] = value
      }
  }
  if (covered !== samples) invalid()
  const pairs = lags.map(([dx, dy]) => {
    const contributions = new Map<string, z.output<typeof ownerSchema>>()
    let product = 0
    for (let y = 0; y < size - dy; y++)
      for (let x = 0; x < size - dx; x++) {
        const k = y * size + x
        const id = owners[k]
        const row = contributions.get(id) ?? { id, count: 0, product: 0 }
        const p = signal[k] * signal[k + dy * size + dx]
        product += p
        row.product += p
        row.count++
        contributions.set(id, row)
      }
    return {
      dx,
      dy,
      count: (size - dx) * (size - dy),
      product,
      ...observationMath.pearson(signal, signal, size, dx, dy),
      owners: [...contributions.values()],
    }
  })
  const result = { parts: [...seen].sort(), pairs, ...spectrum(signal) }
  checkSpatial(result, [...seen])
  return result
}

/** Shape-only diagnostics: mean colour and total coverage have independent
 * tests. A flat reference cannot authorize new structure via a zero divisor. */
export function compareSpatial(reference: Spatial, candidate: Spatial) {
  const correlationAbs = Math.max(
    ...reference.pairs.map((p, i) => observationMath.correlationDistance(p, candidate.pairs[i])),
  )
  const total = reference.bands.reduce((s, v) => s + v, 0)
  const difference = reference.bands.reduce((s, v, i) => s + Math.abs(v - candidate.bands[i]), 0)
  const powerRatio = total === 0 ? (difference === 0 ? 0 : null) : difference / total
  return {
    correlationAbs,
    powerRatio,
    pass: correlationAbs <= 0.05 && powerRatio !== null && powerRatio <= 0.1,
  }
}
