import { z } from 'zod'
import { latticeRandom } from '../field/noise'
import { within, whole } from './node'
import { checkedChannel, maskPoint, maskRatio, materialPixelCount, saturateMask } from './image-channel'

export const materialStrokeSchema = z.strictObject({
  points: z.array(maskPoint).min(1).max(16384),
  radius: z.number().positive().max(2),
  value: maskRatio,
  hardness: maskRatio.optional(),
  opacity: maskRatio.optional(),
  mode: z.enum(['paint', 'erase', 'add', 'max']).optional(),
  repeat: z.boolean().optional(),
})
type UV = readonly [number, number]
export type MaterialStroke = Readonly<
  Omit<z.output<typeof materialStrokeSchema>, 'points'> & { points: readonly UV[] }
>
type Brush = Omit<MaterialStroke, 'points' | 'radius' | 'repeat'>

/** Evaluate one compositing operation per stroke, so dense pointer events do not darken a line. */
export function paintCoverage(base: number, distance: number, brush: Brush) {
  const { value, hardness = 0.7, opacity = 1, mode = 'paint' } = brush
  if (distance >= 1) return base
  const t = hardness === 1 ? 1 : saturateMask((1 - distance) / (1 - hardness))
  const coverage = opacity * t * t * (3 - 2 * t)
  if (mode === 'erase') return base * (1 - coverage)
  if (mode === 'max') return Math.max(base, value * coverage)
  if (mode === 'add') return saturateMask(base + value * coverage)
  return base + (value - base) * coverage
}

/** Draw capsules between successive UVs. Width is a fraction of the shorter chart side.
 * A repeated brush also paints pixels across seams, including corners. */
export function paintMaterialMask(
  width: number,
  height: number,
  strokes: readonly MaterialStroke[],
  base?: ArrayLike<number>,
) {
  const count = materialPixelCount(width, height)
  const result = base ? Float32Array.from(checkedChannel(count, base)) : new Float32Array(count)
  const distance = new Float32Array(count).fill(1)
  const touched: number[] = []
  for (const declaration of strokes) {
    const stroke = materialStrokeSchema.parse(declaration)
    const { points, repeat } = stroke
    const radius = stroke.radius * Math.min(width, height)
    for (let i = 0; i < Math.max(1, points.length - 1); i++) {
      const a = points[i],
        b = points[i + 1] ?? a
      const x0 = a[0] * width,
        y0 = a[1] * height,
        x1 = b[0] * width,
        y1 = b[1] * height
      const dx = x1 - x0,
        dy = y1 - y0,
        length = dx * dx + dy * dy
      const firstX = Math.max(repeat ? -width : 0, Math.floor(Math.min(x0, x1) - radius))
      const firstY = Math.max(repeat ? -height : 0, Math.floor(Math.min(y0, y1) - radius))
      const lastX = Math.min(repeat ? width * 2 : width, Math.ceil(Math.max(x0, x1) + radius))
      const lastY = Math.min(repeat ? height * 2 : height, Math.ceil(Math.max(y0, y1) + radius))
      for (let y = firstY; y < lastY; y++)
        for (let x = firstX; x < lastX; x++) {
          const u = x + 0.5 - x0,
            v = y + 0.5 - y0
          const t = length ? saturateMask((u * dx + v * dy) / length) : 0
          const d = Math.hypot(u - dx * t, v - dy * t) / radius
          if (d >= 1) continue
          const index = ((y + height) % height) * width + ((x + width) % width)
          if (distance[index] === 1) touched.push(index)
          distance[index] = Math.min(distance[index], d)
        }
    }
    for (const index of touched) {
      result[index] = paintCoverage(result[index], distance[index], stroke)
      distance[index] = 1
    }
    touched.length = 0
  }
  return result
}

export type MaterialScatter = Readonly<{
  seed: number
  count: number
  radius: readonly [number, number]
  value?: readonly [number, number]
  /** Minimum centre separation. Zero uses independent random samples. */
  spacing?: number
  repeat?: boolean
  hardness?: number
  mode?: MaterialStroke['mode']
}>
/** Seeded dart throwing with a sparse spatial index. Crowded charts may yield fewer splats. */
export function scatterMaterialStrokes(options: MaterialScatter): readonly MaterialStroke[] {
  const { count, seed, radius, spacing = 0, repeat = true, value = [1, 1] } = options
  whole(count, 'count', 0, 65536)
  whole(seed, 'seed', 0, 0xffffffff)
  within(spacing, 'spacing', 0, 1)
  within(radius[0], 'radius', 1e-6, 2)
  within(radius[1], 'radius', radius[0], 2)
  within(value[0], 'value', 0, 1)
  within(value[1], 'value', value[0], 1)
  const side = spacing ? Math.max(1, Math.min(1e6, Math.floor(1 / spacing))) : 1
  const buckets = new Map<number, UV[]>()
  const result: MaterialStroke[] = []
  for (let trial = 0; trial < count * (spacing ? 32 : 1) && result.length < count; trial++) {
    const [x, y, r] = latticeRandom(trial, 0, 0, seed)
    const u = Math.floor(x * side),
      v = Math.floor(y * side)
    let blocked = false
    if (spacing) {
      for (let j = v - 1; j <= v + 1 && !blocked; j++)
        for (let i = u - 1; i <= u + 1 && !blocked; i++) {
          const key = ((j + side) % side) * side + ((i + side) % side)
          blocked = (buckets.get(key) ?? []).some(([px, py]) => {
            const dx = Math.abs(x - px),
              dy = Math.abs(y - py)
            return (
              Math.hypot(repeat ? Math.min(dx, 1 - dx) : dx, repeat ? Math.min(dy, 1 - dy) : dy) <
              spacing
            )
          })
        }
      if (blocked) continue
      const key = v * side + u
      const bucket = buckets.get(key) ?? []
      bucket.push([x, y])
      buckets.set(key, bucket)
    }
    result.push({
      points: [[x, y]],
      radius: radius[0] + (radius[1] - radius[0]) * r,
      value: value[0] + (value[1] - value[0]) * latticeRandom(trial, 1, 0, seed)[0],
      repeat,
      hardness: options.hardness ?? 0.7,
      mode: options.mode ?? 'max',
    })
  }
  return result
}

/** Sample a cubic Bézier path into a reusable stroke. */
export function materialBezierPath(points: readonly [UV, UV, UV, UV], segments = 32): readonly UV[] {
  whole(segments, 'segments', 1, 16383)
  points.forEach((p) => maskPoint.parse(p))
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments,
      s = 1 - t
    const at = (axis: number) =>
      points[0][axis] * s ** 3 +
      3 * points[1][axis] * t * s * s +
      3 * points[2][axis] * t * t * s +
      points[3][axis] * t ** 3
    return [at(0), at(1)] as const
  })
}
