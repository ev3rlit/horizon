import { z } from 'zod'
import { latticeRandom } from '../field/noise'
import { createRaster } from '../field/raster'
import { fail } from '../../ir/fault'
import { materialHeightDetails } from './image-details'
import { processRaster, type RasterEdge, type RasterStep } from './runtime-raster'
import {
  checkedChannel,
  maskRatio,
  maskValues,
  materialPixelCount,
  materialTap,
  saturateMask,
} from './image-channel'

const radius = z.int().min(0).max(64)
const repetitions = z.int().min(1).max(64)
export const materialImageStepSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['blur', 'gaussian', 'dilate', 'erode', 'open', 'close', 'outline', 'sharpen']),
    radius,
  }),
  z.strictObject({ kind: z.literal('directionalBlur'), radius, angle: z.number() }),
  z.strictObject({ kind: z.literal('nonuniformBlur'), radius, mask: maskValues }),
  z.strictObject({
    kind: z.literal('slopeBlur'),
    radius,
    iterations: repetitions,
    guide: maskValues.optional(),
  }),
  z.strictObject({ kind: z.literal('vectorWarp'), radius, x: maskValues, y: maskValues }),
  z.strictObject({
    kind: z.literal('levels'),
    low: maskRatio,
    high: maskRatio,
    gamma: z.number().positive().optional(),
  }),
  z.strictObject({ kind: z.literal('seamless'), width: z.int().positive() }),
  z.strictObject({ kind: z.literal('stochastic'), seed: z.int(), tiles: repetitions }),
  z.strictObject({
    kind: z.literal('floodFill'),
    x: z.int().nonnegative(),
    y: z.int().nonnegative(),
    tolerance: maskRatio,
    value: maskRatio,
  }),
  z.strictObject({ kind: z.literal('distance'), threshold: maskRatio, range: z.number().positive() }),
  z.strictObject({ kind: z.literal('components'), threshold: maskRatio, seed: z.int() }),
  z.strictObject({
    kind: z.enum(['cavity', 'occlusion', 'curvature', 'normalX', 'normalY', 'normalZ']),
    radius: radius.positive(),
    depthM: z.number().nonnegative(),
    extentM: z.tuple([z.number().positive(), z.number().positive()]),
  }),
  z.strictObject({
    kind: z.literal('stamp'),
    width: z.int().min(2).max(2048),
    height: z.int().min(2).max(2048),
    values: maskValues,
    center: z.tuple([maskRatio, maskRatio]),
    size: z.tuple([z.number().positive(), z.number().positive()]),
    angle: z.number(),
    opacity: maskRatio,
  }),
  z.strictObject({ kind: z.literal('invert') }),
])
type ReadonlyOptions<T> = T extends readonly number[]
  ? readonly number[]
  : T extends object
    ? { readonly [K in keyof T]: ReadonlyOptions<T[K]> }
    : T
export type MaterialImageStep = ReadonlyOptions<z.output<typeof materialImageStepSchema>>

function fill(
  data: Float32Array,
  w: number,
  h: number,
  step: Extract<MaterialImageStep, { kind: 'floodFill' }>,
  edge: RasterEdge,
) {
  if (step.x >= w || step.y >= h) fail('material.image', ['floodFill'], 'Choose a seed inside the image')
  const output = data.slice()
  const start = step.y * w + step.x,
    target = data[start]
  const queue = [start],
    seen = new Uint8Array(data.length)
  seen[start] = 1
  const offer = (i: number) => {
    if (!seen[i] && Math.abs(data[i] - target) <= step.tolerance) {
      queue.push(i)
      seen[i] = 1
    }
  }
  while (queue.length) {
    const i = queue.pop()!
    output[i] = step.value
    const x = i % w,
      y = Math.floor(i / w)
    if (x > 0 || edge === 'repeat') offer(x ? i - 1 : i + w - 1)
    if (x < w - 1 || edge === 'repeat') offer(x < w - 1 ? i + 1 : i - w + 1)
    if (y > 0 || edge === 'repeat') offer(y ? i - w : i + w * (h - 1))
    if (y < h - 1 || edge === 'repeat') offer(y < h - 1 ? i + w : x)
  }
  return output
}

/** Scalar image pipeline. Data maps and displacement vectors are in [0,1], with 0.5 neutral
 * for signed vectors. Radii are pixels and angles are radians. */
export function filterMaterialMask(
  width: number,
  height: number,
  values: ArrayLike<number>,
  steps: readonly MaterialImageStep[],
  edge: RasterEdge = 'clamp',
): Float32Array {
  const count = materialPixelCount(width, height)
  let data: Float32Array = Float32Array.from(checkedChannel(count, values))
  const grid = { columns: width, rows: height, origin: [0, 0] as const, spacing: 1 }
  const raster = (...operations: RasterStep[]) =>
    processRaster(createRaster(grid, data), operations, { edge }).data
  const map = (fn: (x: number, y: number, index: number) => number) =>
    data.map((_, i) => fn(i % width, Math.floor(i / width), i))
  for (const item of steps) {
    const step = materialImageStepSchema.parse(item)
    const tap = materialTap(width, height, data, edge)
    switch (step.kind) {
      case 'invert':
        data = data.map((v) => 1 - v)
        break
      case 'normalX':
      case 'normalY':
      case 'normalZ':
      case 'curvature':
      case 'cavity':
      case 'occlusion': {
        const detail = materialHeightDetails(width, height, data, { ...step, edge })
        if (step.kind === 'cavity' || step.kind === 'occlusion') data = detail[step.kind]
        else if (step.kind === 'curvature') {
          const spacing = Math.sqrt((step.extentM[0] * step.extentM[1]) / count)
          data = detail.curvature.map((v) => saturateMask(0.5 + 0.5 * v * spacing))
        } else {
          const axis = { normalX: 0, normalY: 1, normalZ: 2 }[step.kind]
          data = data.map((_, i) => 0.5 + 0.5 * detail.normal[i * 3 + axis])
        }
        break
      }
      case 'stamp': {
        const read = materialTap(
          step.width,
          step.height,
          checkedChannel(step.width * step.height, step.values),
          'clamp',
        )
        const c = Math.cos(step.angle),
          s = Math.sin(step.angle)
        data = map((x, y, i) => {
          let dx = (x + 0.5) / width - step.center[0],
            dy = (y + 0.5) / height - step.center[1]
          if (edge === 'repeat') {
            dx -= Math.round(dx)
            dy -= Math.round(dy)
          }
          const u = 0.5 + (c * dx + s * dy) / step.size[0],
            v = 0.5 + (-s * dx + c * dy) / step.size[1]
          if (u < 0 || u > 1 || v < 0 || v > 1) return data[i]
          return data[i] + step.opacity * (read(u * step.width - 0.5, v * step.height - 0.5) - data[i])
        })
        break
      }
      case 'levels': {
        const { low, high, gamma = 1 } = step
        if (high <= low)
          fail('material.image', ['levels'], 'The white point must exceed the black point')
        data = data.map((value) => saturateMask((value - low) / (high - low)) ** (1 / gamma))
        break
      }
      case 'blur':
      case 'gaussian':
      case 'dilate':
      case 'erode':
        data = raster({ kind: step.kind === 'gaussian' ? 'blur' : step.kind, radius: step.radius })
        break
      case 'open':
      case 'close':
      case 'outline': {
        const erode = { kind: 'erode' as const, radius: step.radius },
          dilate = { kind: 'dilate' as const, radius: step.radius }
        if (step.kind === 'outline') {
          const lower = raster(erode)
          data = raster(dilate).map((v, i) => v - lower[i])
        } else data = step.kind === 'open' ? raster(erode, dilate) : raster(dilate, erode)
        break
      }
      case 'sharpen':
        data = raster({ kind: 'blur', radius: step.radius }).map((v, i) => saturateMask(2 * data[i] - v))
        break
      case 'slopeBlur': {
        const guide = step.guide
        if (!guide) {
          data = raster({ kind: 'slopeBlur', radius: step.radius, iterations: step.iterations })
          break
        }
        const read = materialTap(width, height, checkedChannel(count, guide), edge)
        for (let pass = 0; pass < step.iterations; pass++) {
          const source = materialTap(width, height, data, edge)
          data = map((x, y, i) => {
            const dx = read(x - 1, y) - read(x + 1, y),
              dy = read(x, y - 1) - read(x, y + 1)
            return 0.5 * (data[i] + source(x + dx * step.radius, y + dy * step.radius))
          })
        }
        break
      }
      case 'directionalBlur': {
        const dx = Math.cos(step.angle),
          dy = Math.sin(step.angle)
        data = map((x, y) => {
          let sum = 0
          for (let k = -step.radius; k <= step.radius; k++) sum += tap(x + dx * k, y + dy * k)
          return sum / (1 + 2 * step.radius)
        })
        break
      }
      case 'nonuniformBlur': {
        const mask = checkedChannel(count, step.mask)
        data = map((x, y, i) => {
          const r = step.radius * mask[i]
          let sum = data[i]
          for (let j = 0; j < 16; j++) {
            const theta = j * 2.399963229728653,
              d = r * Math.sqrt((j + 0.5) / 16)
            sum += tap(x + Math.cos(theta) * d, y + Math.sin(theta) * d)
          }
          return sum / 17
        })
        break
      }
      case 'vectorWarp': {
        checkedChannel(count, step.x)
        checkedChannel(count, step.y)
        data = map((x, y, i) =>
          tap(x + (2 * step.x[i] - 1) * step.radius, y + (2 * step.y[i] - 1) * step.radius),
        )
        break
      }
      case 'seamless': {
        // Crossfade to a mirrored opposite edge. The two border samples are exactly equal.
        for (const horizontal of [true, false]) {
          data = map((x, y, i) => {
            const j = horizontal ? x : y,
              n = horizontal ? width : height
            const t = saturateMask(1 - Math.min(j, n - 1 - j) / step.width)
            const opposite = horizontal ? i + width - 1 - 2 * x : i + (height - 1 - 2 * y) * width
            return data[i] + (data[opposite] - data[i]) * 0.5 * t * t * (3 - 2 * t)
          })
        }
        break
      }
      case 'stochastic': {
        const read = materialTap(width, height, data, 'repeat')
        const { tiles, seed } = step
        data = map((x, y) => {
          const u = ((x + 0.5) / width) * tiles,
            v = ((y + 0.5) / height) * tiles
          let sum = 0
          for (let j = Math.floor(v); j <= Math.floor(v) + 1; j++)
            for (let i = Math.floor(u); i <= Math.floor(u) + 1; i++) {
              const [ox, oy] = latticeRandom(i % tiles, j % tiles, 0, seed)
              const ease = (t: number) => t * t * (3 - 2 * t)
              sum +=
                read((u + ox) * width - 0.5, (v + oy) * height - 0.5) *
                ease(1 - Math.abs(i - u)) *
                ease(1 - Math.abs(j - v))
            }
          return sum
        })
        break
      }
      case 'floodFill':
        data = fill(data, width, height, step, edge)
        break
      case 'distance':
        data = raster({ kind: 'distance', threshold: step.threshold }).map((v) =>
          saturateMask(v / step.range),
        )
        break
      case 'components':
        data = raster({ kind: 'components', threshold: step.threshold }).map((v) =>
          v === 0 ? 0 : latticeRandom(v, 0, 0, step.seed)[0],
        )
        break
    }
  }
  return data
}
