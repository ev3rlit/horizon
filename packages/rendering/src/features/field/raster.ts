import type { FieldPlan } from '../../engine'
import { fail } from '../../ir/fault'

/** Samples on a square lattice over the ground. Sample (i, j) lies at `origin + (i, j) * spacing`
 * on the world axes x and z. */
export type Grid = Readonly<{
  /** Samples along x and z. */
  columns: number
  rows: number
  /** Distance between two samples, m. */
  spacing: number
  /** World x and z of the first sample, m. */
  origin: readonly [x: number, z: number]
}>
/** A rectangle of samples. */
export type Region = Readonly<{ x: number; y: number; width: number; height: number }>
/** Values over a grid, such as heights. It never changes: `editRaster` returns a new one that
 * remembers what is different, so that only this has to be uploaded and derived again. */
export type Raster = Grid &
  Readonly<{
    kind: 'raster'
    /** Numbers per sample, stored next to each other. */
    channels: number
    /** Row by row, z rising. Treat it as read only. */
    data: Float32Array
    /** Counts the edits since the raster was made. */
    version: number
    /** The latest edits, oldest first. The last one led to `version`. */
    edits: readonly Region[]
    /** The same object in all versions of one raster. */
    lineage: object
  }>

// A field stores endpoints rather than spacing. Subtracting world coordinates can round
// differently on each axis. Allow only the uncertainty from those endpoints and arithmetic,
// capped so that even the far end of the projected grid stays within 1e-8 of a cell.
export function squareSpacing({ x, z }: FieldPlan['ir']['lattice']): number | null {
  const dx = (x.max - x.min) / (x.count - 1)
  const dz = (z.max - z.min) / (z.count - 1)
  if (dx === dz) return dx
  const error = ({ min, max, count }: typeof x, step: number) =>
    Number.EPSILON * (Math.abs(min) / (count - 1) + Math.abs(max) / (count - 1) + 2 * step)
  const limit = (1e-8 * Math.min(dx, dz)) / (Math.max(x.count, z.count) - 1)
  return Math.abs(dx - dz) <= Math.min(limit, error(x, dx) + error(z, dz)) ? dx : null
}

const mostEdits = 64

// Version numbers are local to a branch. Keep only opaque identity tokens for the
// previous edits so an active raster never retains the pixel buffers of its parents.
const ancestry = new WeakMap<Raster, readonly object[]>()
function revisions(raster: Raster): readonly object[] {
  let tokens = ancestry.get(raster)
  if (!tokens) {
    tokens = [{}]
    ancestry.set(raster, tokens)
  }
  return tokens
}

/** Declares a lattice of a given size around a place. The size is rounded up to whole steps. */
export function gridOf(
  options: Readonly<{
    /** Width along x and z, m. */
    size: readonly [number, number]
    spacing: number
    /** World x and z of the middle, m. */
    center?: readonly [number, number]
  }>,
): Grid {
  const { size, spacing, center = [0, 0] } = options
  const steps = size.map((value) => Math.ceil(value / spacing - 1e-9))
  return checkedGrid({
    columns: steps[0] + 1,
    rows: steps[1] + 1,
    spacing,
    origin: [center[0] - (steps[0] * spacing) / 2, center[1] - (steps[1] * spacing) / 2],
  })
}
function checkedGrid({ columns, rows, spacing, origin }: Grid): Grid {
  if (
    ![columns, rows].every((value) => Number.isInteger(value) && value > 1) ||
    !(spacing > 0 && spacing < Infinity) ||
    !origin.every(Number.isFinite)
  )
    fail(
      'grid',
      ['grid'],
      'A grid needs at least 2 x 2 samples, a positive spacing and a finite origin',
      { columns, rows, spacing: String(spacing), origin: origin.map(String) },
      'validation',
    )
  return { columns, rows, spacing, origin }
}

/** Makes a raster from numbers, or an empty one. */
export function createRaster(
  grid: Grid,
  data?: Float32Array | null,
  channels: number = data ? data.length / (grid.columns * grid.rows) : 1,
): Raster {
  const { columns, rows, spacing, origin } = checkedGrid(grid)
  const count = columns * rows * channels
  const numbers = data ?? new Float32Array(count)
  if (![1, 2, 3, 4].includes(channels) || numbers.length !== count)
    fail(
      'raster',
      ['data'],
      'A raster needs one to four numbers for each sample of its grid',
      { columns, rows, channels, numbers: numbers.length },
      'validation',
    )
  return Object.freeze({
    kind: 'raster',
    ...{ columns, rows, spacing, origin, channels },
    data: numbers,
    version: 0,
    edits: [],
    lineage: {},
  })
}

/** Returns a raster in which a region has other values. `change` gets the old value, the sample and
 * the channel. The region is cut at the borders. */
export function editRaster(
  raster: Raster,
  region: Region,
  change: (value: number, i: number, j: number, channel: number) => number,
): Raster {
  const { columns, rows, channels } = raster
  const x = Math.max(0, Math.floor(region.x))
  const y = Math.max(0, Math.floor(region.y))
  const width = Math.min(columns, Math.ceil(region.x + region.width)) - x
  const height = Math.min(rows, Math.ceil(region.y + region.height)) - y
  if (width <= 0 || height <= 0) return raster
  const data = raster.data.slice()
  for (let j = y; j < y + height; j++)
    for (let i = x; i < x + width; i++)
      for (let c = 0; c < channels; c++) {
        const at = (j * columns + i) * channels + c
        data[at] = change(data[at], i, j, c)
      }
  const next = Object.freeze({
    ...raster,
    data,
    version: raster.version + 1,
    edits: [...raster.edits, { x, y, width, height }].slice(-mostEdits),
  })
  ancestry.set(next, [{}, ...revisions(raster).slice(0, mostEdits)])
  return next
}

/** Returns what differs from an earlier version: null for nothing, the smallest region around all
 * edits, or everything when the two are not related or too much happened in between. */
export function changedRegion(raster: Raster, known: Raster | null): Region | null {
  if (known === raster) return null
  const steps = known ? raster.version - known.version : -1
  if (
    !known ||
    known.lineage !== raster.lineage ||
    steps <= 0 ||
    steps > raster.edits.length ||
    revisions(raster)[steps] !== revisions(known)[0]
  )
    return { x: 0, y: 0, width: raster.columns, height: raster.rows }
  const parts = raster.edits.slice(-steps)
  const x = Math.min(...parts.map((item) => item.x))
  const y = Math.min(...parts.map((item) => item.y))
  return {
    x,
    y,
    width: Math.max(...parts.map((item) => item.x + item.width)) - x,
    height: Math.max(...parts.map((item) => item.y + item.height)) - y,
  }
}

/** How values between samples are found: `nearest`, `linear`, or `cubic`, a Catmull-Rom spline that
 * is smooth and passes through every sample. */
export type RasterFilter = 'nearest' | 'linear' | 'cubic'

/** Places between samples end at the last one. */
const clampPlace = (value: number, count: number) => Math.min(Math.max(value, 0), count - 1)
const clampIndex = (value: number, count: number) => (value < 0 ? 0 : value < count ? value : count - 1)
/** Weights of the four samples around a place in [0, 1) between the middle two. */
function cubicWeights(f: number, out: number[]): void {
  out[0] = f * (-0.5 + f * (1 - 0.5 * f))
  out[1] = 1 + f * f * (-2.5 + 1.5 * f)
  out[2] = f * (0.5 + f * (2 - 1.5 * f))
  out[3] = f * f * (-0.5 + 0.5 * f)
}
const [across, down] = [new Array<number>(4), new Array<number>(4)]

/** Reads one channel at a place in the world. Beyond the borders the nearest sample counts. */
export function sampleRaster(
  raster: Raster,
  x: number,
  z: number,
  options: Readonly<{ channel?: number; filter?: RasterFilter }> = {},
): number {
  const { columns, rows, spacing, origin, channels, data } = raster
  const { channel = 0, filter = 'linear' } = options
  const u = clampPlace((x - origin[0]) / spacing, columns)
  const v = clampPlace((z - origin[1]) / spacing, rows)
  const load = (i: number, j: number) =>
    data[(clampIndex(j, rows) * columns + clampIndex(i, columns)) * channels + channel]
  if (filter === 'nearest') return load(Math.floor(u + 0.5), Math.floor(v + 0.5))
  const i = Math.floor(u)
  const j = Math.floor(v)
  const [f, g] = [u - i, v - j]
  if (filter === 'linear') {
    const top = load(i, j) * (1 - f) + load(i + 1, j) * f
    return top * (1 - g) + (load(i, j + 1) * (1 - f) + load(i + 1, j + 1) * f) * g
  }
  cubicWeights(f, across)
  cubicWeights(g, down)
  let sum = 0
  for (let b = 0; b < 4; b++)
    for (let a = 0; a < 4; a++) sum += across[a] * down[b] * load(i + a - 1, j + b - 1)
  return sum
}

/** Slopes of one channel along x and z at a place, per metre. They are central differences at the
 * samples with straight lines between them, so they do not jump anywhere. */
export function rasterGradient(
  raster: Raster,
  x: number,
  z: number,
  channel = 0,
): readonly [number, number] {
  const { columns, rows, spacing, origin, channels, data } = raster
  const u = clampPlace((x - origin[0]) / spacing, columns)
  const v = clampPlace((z - origin[1]) / spacing, rows)
  const load = (i: number, j: number) =>
    data[(clampIndex(j, rows) * columns + clampIndex(i, columns)) * channels + channel]
  const i = Math.floor(u)
  const j = Math.floor(v)
  const sum = [0, 0]
  for (let k = 0; k < 4; k++) {
    const [a, b] = [i + (k & 1), j + (k >> 1)]
    const weight = (k & 1 ? u - i : 1 - u + i) * (k >> 1 ? v - j : 1 - v + j)
    sum[0] += weight * (load(a + 1, b) - load(a - 1, b))
    sum[1] += weight * (load(a, b + 1) - load(a, b - 1))
  }
  return [sum[0] / (2 * spacing), sum[1] / (2 * spacing)]
}

/** Makes a new raster from the values of others at the same samples. All need the same grid. */
export function mapRasters(
  sources: readonly [Raster, ...Raster[]],
  change: (values: readonly number[], i: number, j: number) => number,
): Raster {
  const [first] = sources
  for (const item of sources)
    if (item.columns !== first.columns || item.rows !== first.rows)
      fail('raster', ['sources'], 'Rasters that are combined need equal grids', {}, 'validation')
  const out = new Float32Array(first.columns * first.rows)
  const values = new Array<number>(sources.length)
  for (let k = 0; k < out.length; k++) {
    for (let s = 0; s < sources.length; s++) values[s] = sources[s].data[k * sources[s].channels]
    out[k] = change(values, k % first.columns, Math.floor(k / first.columns))
  }
  return createRaster(first, out)
}

/** Puts the first channel of up to four rasters next to each other, so that they share a texture. */
export function packRasters(sources: readonly [Raster, ...Raster[]]): Raster {
  const [first] = sources
  const data = new Float32Array(first.columns * first.rows * sources.length)
  sources.forEach((item, c) => {
    if (item.columns !== first.columns || item.rows !== first.rows)
      fail('raster', ['sources'], 'Rasters that are packed need equal grids', {}, 'validation')
    for (let k = 0; k < first.columns * first.rows; k++)
      data[k * sources.length + c] = item.data[k * item.channels]
  })
  return createRaster(first, data, sources.length)
}

/** Reads a raster at the samples of another grid. A coarser grid takes the mean of what each of its
 * samples stands for, so nothing aliases. */
export function resampleRaster(raster: Raster, grid: Grid, filter: RasterFilter = 'cubic'): Raster {
  const { columns, rows, spacing, origin } = checkedGrid(grid)
  const { channels } = raster
  const taps = Math.max(1, Math.round(spacing / raster.spacing))
  const data = new Float32Array(columns * rows * channels)
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++)
      for (let channel = 0; channel < channels; channel++) {
        let sum = 0
        for (let k = 0; k < taps * taps; k++) {
          const [a, b] = [((k % taps) + 0.5) / taps - 0.5, (Math.floor(k / taps) + 0.5) / taps - 0.5]
          sum += sampleRaster(raster, origin[0] + (i + a) * spacing, origin[1] + (j + b) * spacing, {
            channel,
            filter,
          })
        }
        data[(j * columns + i) * channels + channel] = sum / (taps * taps)
      }
  return createRaster(grid, data, channels)
}
