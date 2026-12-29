import { fail } from '../../ir/fault'
import { changedRegion, createRaster, editRaster, type Raster, type Region } from '../field/raster'
import { latticeRandom } from '../field/noise'

/** Sampling outside a finite chart either repeats the chart or holds its nearest sample. */
export type RasterEdge = 'repeat' | 'clamp'
type LocalStep =
  | { kind: 'blur'; radius: number; sigma?: number; rangeSigma?: number }
  | { kind: 'erode' | 'dilate'; radius: number }
  | { kind: 'gradient'; axis: 'x' | 'z' }
  | { kind: 'warp'; offsets: readonly (readonly [number, number])[]; maxRadius: number }
  | { kind: 'slopeBlur'; radius: number; iterations: number }
  | { kind: 'diffuse'; k: number; iterations: number }
  | { kind: 'scan'; threshold: number; width: number }
type GlobalStep =
  | { kind: 'components'; threshold: number; connectivity?: 4 | 8 }
  | { kind: 'distance' | 'nearest'; threshold: number }
  | { kind: 'range'; quantiles: readonly [number, number] }

/** A scalar field operation. Radii and signed offsets are in samples, distances in metres.
 * rangeSigma enables bilateral weighting. Range quantiles refer to the whole chart. */
export type RasterStep = Readonly<LocalStep | GlobalStep>

function check(ok: boolean, name: string): asserts ok {
  if (!ok) fail('material.domain', ['raster', name], 'Invalid raster argument', { name }, 'validation')
}
const clamp = (n: number, count: number) => Math.max(0, Math.min(n, count - 1))
const wrap = (n: number, count: number) => ((n % count) + count) % count
const unit = (n: number) => Math.max(0, Math.min(n, 1))
const whole = (n: number) => Number.isSafeInteger(n) && n >= 0
const positive = (n: number) => n > 0 && Number.isFinite(n)
const support = (step: LocalStep): number => {
  switch (step.kind) {
    case 'gradient':
    case 'diffuse':
      return 1
    case 'scan':
      return 0
    case 'warp':
      return step.maxRadius
    default:
      return step.radius
  }
}
function global(step: RasterStep): step is Readonly<GlobalStep> {
  return ['components', 'distance', 'nearest', 'range'].includes(step.kind)
}
const repetitions = (step: LocalStep) => ('iterations' in step ? step.iterations : 1)

/** Sums the support of successive filters. A null result means a whole chart is required. */
export function rasterHalo(steps: readonly RasterStep[]): number | null {
  let halo = 0
  let chart = false
  for (const step of steps) {
    if ('threshold' in step) check(Number.isFinite(step.threshold), 'threshold')
    if (global(step)) {
      chart = true
      if (step.kind === 'components') check([4, 8].includes(step.connectivity ?? 4), 'connectivity')
      if (step.kind === 'range') {
        const [lo, hi] = step.quantiles
        check(0 <= lo && lo < hi && hi <= 1, 'quantiles')
      }
      continue
    }
    check(
      ['gradient', 'diffuse', 'blur', 'dilate', 'erode', 'slopeBlur', 'warp', 'scan'].includes(
        step.kind,
      ),
      'step',
    )
    check(whole(support(step)) && whole(repetitions(step)), 'support')
    if (step.kind === 'gradient') check(['x', 'z'].includes(step.axis), 'axis')
    if (step.kind === 'blur') check(positive(step.sigma ?? 1) && positive(step.rangeSigma ?? 1), 'sigma')
    if (step.kind === 'scan') check(step.width >= 0 && Number.isFinite(step.width), 'width')
    if (step.kind === 'diffuse') check(0 <= step.k && step.k <= 0.25, 'diffusion')
    if (step.kind === 'warp')
      check(
        step.offsets.length > 0 &&
          step.offsets.every(
            ([x, y]) =>
              whole(Math.abs(x)) &&
              whole(Math.abs(y)) &&
              Math.max(Math.abs(x), Math.abs(y)) <= step.maxRadius,
          ),
        'offsets',
      )
    halo += support(step) * repetitions(step)
    check(whole(halo), 'halo')
  }
  return chart ? null : halo
}

/** Splits the support of a changed or requested region across opposite chart edges. */
export function rasterRegions(
  source: Raster,
  region: Region,
  halo: number | null,
  edge: RasterEdge,
): readonly Region[] {
  const { columns, rows } = source
  if (halo === null) return [{ x: 0, y: 0, width: columns, height: rows }]
  check(
    whole(halo) &&
      [region.x, region.y, region.width, region.height].every(whole) &&
      region.width > 0 &&
      region.height > 0 &&
      region.x + region.width <= columns &&
      region.y + region.height <= rows,
    'region',
  )
  const spans = (at: number, size: number, count: number) => {
    const start = at - halo
    const end = at + size + halo
    if (edge === 'clamp') return [[Math.max(0, start), Math.min(count, end) - Math.max(0, start)]]
    if (end - start >= count) return [[0, count]]
    const x = wrap(start, count)
    const clipped = Math.min(end - start, count - x)
    return clipped === end - start
      ? [[x, clipped]]
      : [
          [x, clipped],
          [0, end - start - clipped],
        ]
  }
  return spans(region.x, region.width, columns).flatMap(([x, width]) =>
    spans(region.y, region.height, rows).map(([y, height]) => ({ x, y, width, height })),
  )
}

type ReadTap = (dx: number, dy: number) => number
function filter(step: LocalStep, read: ReadTap, spacing: number): number {
  const center = read(0, 0)
  switch (step.kind) {
    case 'scan':
      return step.width === 0
        ? Number(center >= step.threshold)
        : unit(0.5 + (center - step.threshold) / step.width)
    case 'diffuse':
      return center * (1 - 4 * step.k) + step.k * (read(1, 0) + read(-1, 0) + read(0, 1) + read(0, -1))
    case 'gradient':
      return (step.axis === 'x' ? read(1, 0) - read(-1, 0) : read(0, 1) - read(0, -1)) / (2 * spacing)
    case 'warp': {
      let sum = 0
      for (const [x, y] of step.offsets) sum += read(x, y)
      return sum / step.offsets.length
    }
    case 'slopeBlur': {
      if (!step.radius) return center
      const x = read(-1, 0) - read(1, 0),
        y = read(0, -1) - read(0, 1)
      const length = Math.hypot(x, y)
      if (length === 0) return center
      return (
        (center + read(Math.round((step.radius * x) / length), Math.round((step.radius * y) / length))) /
        2
      )
    }
    default: {
      const r = step.radius
      let sum = 0,
        weights = 0,
        extreme = center
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const v = read(dx, dy)
          if (step.kind === 'blur') {
            const spatial = (dx * dx + dy * dy) / (step.sigma ?? Math.max(0.5, r / 2)) ** 2
            const delta = step.rangeSigma ? (v - center) / step.rangeSigma : 0
            const w = Math.exp(-0.5 * (spatial + delta * delta))
            sum += w * v
            weights += w
          } else extreme = step.kind === 'erode' ? Math.min(extreme, v) : Math.max(extreme, v)
        }
      return step.kind === 'blur' ? sum / weights : extreme
    }
  }
}

// Read the immutable previous pass, including the neighbour across a tile boundary.
// Every iteration exchanges the border by swapping complete planes.
function localPass(
  input: Raster,
  step: LocalStep,
  edge: RasterEdge,
  tile: number,
  regions: readonly Region[] = [{ x: 0, y: 0, width: input.columns, height: input.rows }],
): Raster {
  const { columns, rows, data, spacing } = input
  const address = edge === 'repeat' ? wrap : clamp
  const out = new Float32Array(data.length)
  let x = 0,
    y = 0
  const read = (dx: number, dy: number) =>
    data[address(y + dy, rows) * columns + address(x + dx, columns)]
  for (const region of regions) {
    const right = region.x + region.width,
      bottom = region.y + region.height
    for (let j = region.y; j < bottom; j += tile)
      for (let i = region.x; i < right; i += tile)
        for (y = j; y < Math.min(bottom, j + tile); y++)
          for (x = i; x < Math.min(right, i + tile); x++)
            out[y * columns + x] = filter(step, read, spacing)
  }
  return createRaster(input, out)
}

// Labels are the least global index + 1, independent of traversal and tile scheduling.
function components(source: Raster, threshold: number, connectivity: 4 | 8, edge: RasterEdge): Raster {
  const { columns, rows, data } = source
  const result = new Float32Array(data.length)
  const frontier = new Uint32Array(data.length)
  check(data.length <= 2 ** 24, 'labelPrecision')
  for (let i = 0; i < data.length; i++) {
    if (result[i] || data[i] < threshold) continue
    result[i] = i + 1
    frontier[0] = i
    let end = 1
    for (let p = 0; p < end; p++) {
      const at = frontier[p]
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          if (connectivity === 4 && j * k !== 0) continue
          const x = (at % columns) + k,
            y = Math.floor(at / columns) + j
          if (edge === 'clamp' && (x < 0 || y < 0 || x >= columns || y >= rows)) continue
          const q = wrap(y, rows) * columns + wrap(x, columns)
          if (result[q] || data[q] < threshold) continue
          result[q] = i + 1
          frontier[end++] = q
        }
    }
  }
  return createRaster(source, result)
}

// Lower envelope of squared distances. Each parabola owns an integer interval,
// with the first sample in a tie assigned to the smaller global source key.
function nearest(
  source: Raster,
  step: Extract<GlobalStep, { kind: 'distance' | 'nearest' }>,
  edge: RasterEdge,
): Raster {
  const { columns, rows, data, spacing } = source
  check(step.kind === 'distance' || data.length <= 2 ** 24, 'keyPrecision')
  const costs = Float64Array.from(data, (v) => (v >= step.threshold ? 0 : Infinity))
  check(costs.some(Number.isFinite), 'emptyDistance')
  const keys = Uint32Array.from(costs, (_, i) => i + 1)
  const length = 3 * Math.max(rows, columns)
  const sites = new Int32Array(length),
    starts = new Float64Array(length)
  const weights = new Float64Array(length),
    ids = new Uint32Array(length)
  function line(base: number, stride: number, count: number) {
    const extra = edge === 'repeat' ? count : 0
    let top = -1
    for (let i = -extra; i < count + extra; i++) {
      const at = base + wrap(i, count) * stride,
        cost = costs[at],
        key = keys[at]
      if (!Number.isFinite(cost)) continue
      let start = -Infinity
      for (; top >= 0; top--) {
        const j = sites[top]
        const crossing = (cost - weights[top] + (i - j) * (i + j)) / (2 * (i - j))
        start = key < ids[top] ? Math.ceil(crossing) : Math.floor(crossing) + 1
        if (start > starts[top]) break
      }
      top++
      starts[top] = top ? start : -Infinity
      sites[top] = i
      weights[top] = cost
      ids[top] = key
    }
    if (top < 0) return
    for (let x = 0, j = 0; x < count; x++) {
      while (j < top && starts[j + 1] <= x) j++
      costs[base + x * stride] = weights[j] + (sites[j] - x) ** 2
      keys[base + x * stride] = ids[j]
    }
  }
  for (let y = 0; y < rows; y++) line(y * columns, 1, columns)
  for (let x = 0; x < columns; x++) line(x, columns, rows)
  return createRaster(
    source,
    step.kind === 'nearest'
      ? Float32Array.from(keys)
      : Float32Array.from(costs, (v) => spacing * Math.sqrt(v)),
  )
}

/** Evaluates declarative neighbourhood and chart operations on an immutable scalar field.
 * Tile boundaries only change work order. Each global relation reads the whole chart. */
export function processRaster(
  source: Raster,
  steps: readonly RasterStep[],
  options: Readonly<{ edge?: RasterEdge; tile?: number }> = {},
): Raster {
  const { edge = 'clamp', tile = 128 } = options
  check(source.channels === 1 && source.data.every(Number.isFinite), 'source')
  check(whole(tile) && tile > 0 && ['clamp', 'repeat'].includes(edge), 'tile')
  rasterHalo(steps)
  let current = source
  for (const step of steps) {
    if (!global(step)) {
      for (let n = 0; n < repetitions(step); n++) current = localPass(current, step, edge, tile)
    } else if (step.kind === 'components')
      current = components(current, step.threshold, step.connectivity ?? 4, edge)
    else if (step.kind === 'range') {
      const sorted = current.data.slice().sort()
      const [lo, hi] = step.quantiles.map((q) => sorted[Math.round(q * (sorted.length - 1))])
      check(lo < hi, 'range')
      current = createRaster(
        current,
        current.data.map((v) => unit((v - lo) / (hi - lo))),
      )
    } else current = nearest(current, step, edge)
    check(current.data.every(Number.isFinite), 'output')
  }
  return current
}

/** Compiles an incremental raster function. It remembers just the last successful
 * input and output. A branch, an expired history or a global relation forces a full pass. */
export function createRasterProcessor(
  steps: readonly RasterStep[],
  options: Readonly<{ edge?: RasterEdge; tile?: number }> = {},
): (source: Raster) => Raster {
  const plan = structuredClone(steps)
  const halo = rasterHalo(plan)
  const { edge = 'clamp', tile = 128 } = options
  let previous: Raster | null = null
  let output: Raster
  return (source) => {
    const changed = changedRegion(source, previous)
    if (!changed) return output
    let next: Raster
    if (
      !previous ||
      halo === null ||
      (changed.width === source.columns && changed.height === source.rows)
    )
      next = processRaster(source, plan, { edge, tile })
    else {
      check(source.channels === 1 && source.data.every(Number.isFinite), 'source')
      // First grow the changed input forward to affected output samples. Then work
      // backwards from that output through the support still needed by later filters.
      let remaining = halo
      let current = source
      for (const step of plan) {
        if (global(step)) continue
        for (let n = 0; n < repetitions(step); n++) {
          remaining -= support(step)
          current = localPass(
            current,
            step,
            edge,
            tile,
            rasterRegions(source, changed, halo + remaining, edge),
          )
          check(current.data.every(Number.isFinite), 'output')
        }
      }
      next = output
      for (const region of rasterRegions(source, changed, halo, edge))
        next = editRaster(next, region, (_, x, y) => current.data[y * source.columns + x])
    }
    previous = source
    output = next
    return next
  }
}

/** An oriented rectangular deposit. Position and size are in world metres, angle in radians. */
export type RasterDeposit = Readonly<{
  id: number
  layer: number
  center: readonly [number, number]
  size: readonly [number, number]
  angle?: number
  value: number
  opacity?: number
}>

/** Composites deposits back to front, breaking layer ties by stable element ID. */
export function depositRaster(source: Raster, deposits: readonly RasterDeposit[]): Raster {
  check(source.channels === 1 && new Set(deposits.map((d) => d.id)).size === deposits.length, 'deposits')
  const { columns, rows, origin, spacing } = source
  const result = source.data.slice()
  for (const d of [...deposits].sort((a, b) => a.layer - b.layer || a.id - b.id)) {
    const {
      center: [cx, cy],
      size: [width, height],
      angle = 0,
      value,
      opacity = 1,
    } = d
    check(
      whole(d.id) &&
        Number.isSafeInteger(d.layer) &&
        [angle, cx, cy, value].every(Number.isFinite) &&
        positive(width) &&
        positive(height) &&
        opacity >= 0 &&
        opacity <= 1,
      'deposit',
    )
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const radius = Math.hypot(width, height) / 2
    const x0 = Math.max(0, Math.ceil((cx - radius - origin[0]) / spacing))
    const y0 = Math.max(0, Math.ceil((cy - radius - origin[1]) / spacing))
    for (let j = y0; j < rows && origin[1] + j * spacing <= cy + radius; j++)
      for (let i = x0; i < columns && origin[0] + i * spacing <= cx + radius; i++) {
        const x = origin[0] + i * spacing - cx,
          y = origin[1] + j * spacing - cy
        if (Math.abs(c * x + s * y) > width / 2 || Math.abs(c * y - s * x) > height / 2) continue
        const at = j * columns + i
        result[at] += (value - result[at]) * opacity
      }
  }
  check(result.every(Number.isFinite), 'output')
  return createRaster(source, result)
}

/** A finite, directional Gabor field. Each cell contributes a windowed cosine with keyed
 * random phase. Frequencies are cycles per metre, angle in radians. */
export function gaborRaster(
  grid: import('../field/raster').Grid,
  pattern: Readonly<{
    cell: number
    frequency: number
    angle: number
    seed: number
    period?: readonly [number, number]
  }>,
): Raster {
  const { cell, frequency, angle, seed, period } = pattern
  check(
    positive(cell) &&
      positive(frequency) &&
      Number.isFinite(angle) &&
      whole(seed) &&
      seed <= 1_000_000 &&
      (!period || period.every((n) => whole(n) && n > 0)),
    'pattern',
  )
  const out = createRaster(grid)
  const bounded = (start: number, count: number) =>
    [start / cell, (start + (count - 1) * grid.spacing) / cell].every((n) => Math.abs(n) < 2 ** 31 - 2)
  check(
    bounded(grid.origin[0], grid.columns) &&
      bounded(grid.origin[1], grid.rows) &&
      Number.isFinite(frequency * cell * 16),
    'pattern scale',
  )
  const c = Math.cos(angle),
    s = Math.sin(angle)
  for (let j = 0; j < grid.rows; j++)
    for (let i = 0; i < grid.columns; i++) {
      const x = (grid.origin[0] + i * grid.spacing) / cell,
        y = (grid.origin[1] + j * grid.spacing) / cell
      let sum = 0
      for (let v = Math.floor(y) - 1; v <= Math.floor(y) + 1; v++)
        for (let u = Math.floor(x) - 1; u <= Math.floor(x) + 1; u++) {
          const [a, b, phase] = latticeRandom(
            period ? wrap(u, period[0]) : u,
            period ? wrap(v, period[1]) : v,
            0,
            seed,
          )
          const dx = x - u - a,
            dy = y - v - b
          const w = Math.max(0, 1 - dx * dx - dy * dy)
          sum += w * w * Math.cos(2 * Math.PI * (frequency * cell * (dx * c + dy * s) + phase))
        }
      out.data[j * grid.columns + i] = sum
    }
  return out
}
