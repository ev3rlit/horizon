import { fail } from '../../ir/fault'
import { whole, within, type Surface } from './node'
import { materialSampler, type SampleInstruction } from './sample'
import type { MaterialSampleSet } from './research-samples'

type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type MaterialTile = Rect & Readonly<{ planes: readonly Float32Array[] }>
export type MaterialGrid = Readonly<{
  width: number
  height: number
  extentM: readonly [number, number]
  region?: Rect
  inputs?: Readonly<Record<string, number>>
  samples?: 1 | 4
  signal?: AbortSignal
  budgetBytes?: number
}>
function region(grid: MaterialGrid) {
  const { width, height, extentM } = grid
  whole(width, 'width', 1, 8192)
  whole(height, 'height', 1, 8192)
  for (const v of extentM) within(v, 'extentM', 1e-6, 1e6)
  const r = grid.region ?? { x: 0, y: 0, width, height }
  whole(r.x, 'x', 0, width - 1)
  whole(r.y, 'y', 0, height - 1)
  whole(r.width, 'width', 1, width - r.x)
  whole(r.height, 'height', 1, height - r.y)
  if (grid.samples !== undefined && grid.samples !== 1 && grid.samples !== 4)
    fail('material.samples', ['samples'], 'Use one or four samples')
  return r
}
function reserve(r: Rect, budget = 256 * 1024 * 1024): MaterialTile {
  const bytes = r.width * r.height * 64
  if (!(bytes <= budget))
    fail('material.budget', ['budgetBytes'], 'Use a smaller tile or a larger CPU buffer budget', {
      bytes,
      budget,
    })
  return { ...r, planes: Array.from({ length: 4 }, () => new Float32Array(r.width * r.height * 4)) }
}
function accumulate(
  planes: readonly Float32Array[],
  index: number,
  values: readonly number[],
  weight: number,
) {
  for (let i = 0; i < 16; i++) {
    const channel = planes[i >> 2],
      slot = index + (i & 3)
    channel[slot] += values[i] * weight * (i < 3 ? values[3] : 1)
    if (!Number.isFinite(channel[slot]))
      fail('material.nonfinite', [index / 4, i], 'Non-finite bake result')
  }
}
function unassociate(planes: readonly Float32Array[], index: number) {
  const color = planes[0],
    alpha = color[index + 3]
  if (alpha > 0) for (let k = 0; k < 3; k++) color[index + k] /= alpha
}
/** Bake a vertical XY coupon, top row first, with the whole grid's footprint even for subregions. */
export function bakeMaterial(
  surface: Surface,
  grid: MaterialGrid,
  instructions?: readonly SampleInstruction[],
): MaterialTile {
  const r = region(grid)
  const sample = materialSampler(surface, grid.inputs, grid.extentM, instructions)
  grid.signal?.throwIfAborted()
  const tile = reserve(r, grid.budgetBytes)
  const dx = grid.extentM[0] / grid.width,
    dy = grid.extentM[1] / grid.height
  const n = grid.samples === 4 ? 2 : 1
  for (let y = 0; y < r.height; y++) {
    grid.signal?.throwIfAborted()
    for (let x = 0; x < r.width; x++) {
      const index = 4 * (y * r.width + x)
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const m = sample(
            (r.x + x + (i + 0.5) / n) * dx - grid.extentM[0] * 0.5,
            grid.extentM[1] * 0.5 - (r.y + y + (j + 0.5) / n) * dy,
            Math.max(dx, dy) / n,
          )
          const [p, q] = m.slope.g
          if (!m.depth && m.relief !== 0.5)
            fail(
              'material.unsupported',
              ['relief'],
              'A zero-depth varying relief needs an additional plane',
            )
          accumulate(
            tile.planes,
            index,
            [
              ...m.color,
              m.alpha,
              m.roughness ** 4,
              m.metallic,
              m.occlusion,
              m.wetness,
              p,
              q,
              p * p + q * q + m.slope.l,
              m.relief * m.depth,
              ...m.emissive,
              m.depth,
            ],
            1 / (n * n),
          )
        }
      unassociate(tile.planes, index)
    }
  }
  return tile
}
/** Stream bounded blocks even for 8K requests. Texel coordinates remain absolute. */
export function* materialTiles(surface: Surface, grid: MaterialGrid, tileSize = 128) {
  whole(tileSize, 'tileSize', 1, 8192)
  const r = region(grid)
  for (let y = r.y; y < r.y + r.height; y += tileSize)
    for (let x = r.x; x < r.x + r.width; x += tileSize)
      yield bakeMaterial(surface, {
        ...grid,
        region: {
          x,
          y,
          width: Math.min(tileSize, r.x + r.width - x),
          height: Math.min(tileSize, r.y + r.height - y),
        },
      })
}
/** Average the second moment itself. Do not add normal variance a second time on the next mip. */
export function materialMip(tile: MaterialTile): MaterialTile {
  if (tile.x % 2 || tile.y % 2) fail('material.alignment', ['region'], 'Mip inputs need even origins')
  const width = Math.ceil(tile.width / 2),
    height = Math.ceil(tile.height / 2)
  const out = reserve({ width, height, x: tile.x / 2, y: tile.y / 2 })
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const w = Math.min(2, tile.width - 2 * x),
        h = Math.min(2, tile.height - 2 * y),
        to = (y * width + x) * 4
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const from = ((2 * y + j) * tile.width + 2 * x + i) * 4
          accumulate(
            out.planes,
            to,
            tile.planes.flatMap((p) => Array.from(p.subarray(from, from + 4))),
            1 / (w * h),
          )
        }
      unassociate(out.planes, to)
    }
  return out
}
/** Recover intrinsic and display roughness separately, without differentiating the stored height. */
export function restoreMaterial(tile: MaterialTile, index: number, handedness: 1 | -1 = 1) {
  const [a, b, c, d] = tile.planes,
    i = whole(index, 'index', 0, tile.width * tile.height - 1) * 4
  const p = c[i],
    q = c[i + 1] * handedness,
    lost = Math.max(0, c[i + 2] - p * p - q * q)
  const length = Math.hypot(p, q, 1),
    depth = d[i + 3]
  return {
    color: a.subarray(i, i + 3),
    alpha: a[i + 3],
    roughness: b[i] ** 0.25,
    displayRoughness: Math.min(1, b[i] + lost) ** 0.25,
    metallic: b[i + 1],
    occlusion: b[i + 2],
    wetness: b[i + 3],
    slope: [p, q],
    lost,
    normal: [-p / length, -q / length, 1 / length],
    heightM: c[i + 3],
    depth,
    relief: depth > 0 ? c[i + 3] / depth : 0.5,
    emissive: d.subarray(i, i + 3),
  }
}
/** Decode the baked planes into the linear comparison contract. */
export function materialSamples(
  tile: MaterialTile,
  extentM: readonly [number, number],
): MaterialSampleSet {
  const { width, height } = tile,
    n = width * height
  const color = new Float32Array(n * 3),
    roughness = new Float32Array(n),
    normal = new Float32Array(n * 3),
    heightM = new Float32Array(n),
    metallic = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const m = restoreMaterial(tile, i)
    color.set(m.color, 3 * i)
    roughness[i] = m.roughness
    normal.set(m.normal, 3 * i)
    heightM[i] = m.heightM
    metallic[i] = m.metallic
  }
  return { width, height, extentM, color, roughness, normal, heightM, metallic }
}
