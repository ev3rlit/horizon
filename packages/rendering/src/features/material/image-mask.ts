import { z } from 'zod'
import { materialFunction, materialName, materialRef } from './source'
import { fieldNode, within, type Point } from './node'
import { point } from './point'
import {
  checkedChannel,
  maskDimension,
  maskValues,
  materialPixelCount,
  materialTap,
} from './image-channel'
import { paintMaterialMask, materialStrokeSchema } from './painting'
import { filterMaterialMask, materialImageStepSchema } from './image-filter'
import type { RasterEdge } from './runtime-raster'

/** Resize with a box footprint for minification and bilinear sampling for magnification. */
export function resizeMaterialMask(
  width: number,
  height: number,
  values: ArrayLike<number>,
  columns: number,
  rows: number,
) {
  checkedChannel(materialPixelCount(width, height), values)
  const result = new Float32Array(materialPixelCount(columns, rows))
  const dx = width / columns,
    dy = height / rows
  const tap = materialTap(width, height, values, 'clamp')
  const nx = Math.ceil(dx),
    ny = Math.ceil(dy)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      let sum = 0
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++)
          sum += tap((x + (i + 0.5) / nx) * dx - 0.5, (y + (j + 0.5) / ny) * dy - 0.5)
      result[y * columns + x] = sum / (nx * ny)
    }
  return result
}

/** Embed an editable image as a small deterministic scalar field, including analytic derivatives.
 * Larger masks remain full resolution in authoring data. The compiled field spans at most 64×64.
 * UV points have their origin at the top left. World/object coupons are centred in XY. */
export function imageMaskField(
  width: number,
  height: number,
  values: ArrayLike<number>,
  options: Readonly<{
    at?: Point
    extentM?: readonly [number, number]
    edge?: RasterEdge
    mapping?: 'uv' | 'xy'
  }> = {},
) {
  checkedChannel(materialPixelCount(width, height), values)
  const columns = Math.min(width, 64),
    rows = Math.min(height, 64)
  const source =
    columns === width && rows === height
      ? values
      : resizeMaterialMask(width, height, values, columns, rows)
  const at = options.at ?? (options.mapping === 'uv' ? point.uv() : point.world())
  const uv = options.mapping ? options.mapping === 'uv' : at.op === 'uv'
  const [x, y] = options.extentM ?? [1, 1]
  within(x, 'extentM', 1e-6, 1e6)
  within(y, 'extentM', 1e-6, 1e6)
  const packed = Array<number>(Math.ceil(source.length / 4)).fill(0)
  for (let i = 0; i < source.length; i++)
    packed[i >> 2] += Math.round(255 * source[i]) * 2 ** ((i & 3) * 8)
  const literals = [
    columns,
    rows,
    1 / x,
    (uv ? 1 : -1) / y,
    uv ? 0 : 0.5,
    uv ? 0 : 0.5,
    Number(options.edge === 'repeat'),
    ...packed,
  ]
  return fieldNode(`array<u32, ${packed.length}>(${packed.map((v) => v + 'u').join(',')})`, [at], {
    op: 'imageMask',
    uses: ['field.values', 'field.points'],
    literals,
  })
}

const extent = z.number().min(1e-6).max(1e6)
export const imageMaskFunction = materialFunction(
  z.strictObject({
    as: materialName,
    at: materialRef.optional(),
    width: maskDimension,
    height: maskDimension,
    values: maskValues.optional(),
    strokes: z.array(materialStrokeSchema).max(65536).optional(),
    filters: z.array(materialImageStepSchema).max(128).optional(),
    extentM: z.tuple([extent, extent]).optional(),
    edge: z.enum(['repeat', 'clamp']).optional(),
    mapping: z.enum(['uv', 'xy']).optional(),
  }),
  { value: { kind: 'field', unit: 'ratio' } },
  (o, read) => {
    const { width, height, edge } = o
    const painted = paintMaterialMask(width, height, o.strokes ?? [], o.values)
    const filtered = filterMaterialMask(width, height, painted, o.filters ?? [], edge)
    return {
      value: imageMaskField(width, height, filtered, {
        at: o.at ? read(o.at, 'point', 'm') : undefined,
        extentM: o.extentM,
        edge,
        mapping: o.mapping,
      }),
    }
  },
)
