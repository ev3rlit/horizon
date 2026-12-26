import { fail } from '../../ir/fault'
import { createRaster, mapRasters, type Raster } from '../field'

/** Operators that find out how water, light and slopes lie on a raster of heights. They return
 * rasters, for masks and for the operators of `erosion`. */

const neighbours = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const
/** Refuses rasters with several numbers per sample. */
export function onlyHeights(raster: Raster): void {
  if (raster.channels !== 1)
    fail(
      'raster',
      ['heights'],
      'Heights are a raster of one channel',
      { channels: raster.channels },
      'validation',
    )
}

/** Where water goes from every sample, in the order from the outlets up. */
export type Drainage = Readonly<{
  /** The sample that each one drains into; outlets drain into themselves. */
  receiver: Int32Array
  /** All samples; each comes after its receiver. */
  order: Int32Array
  /** Heights of the ground, or of the lake above it. */
  surface: Float32Array
}>
/** Routes water to the borders. Hollows fill until they spill over (priority flood, Barnes et al.
 * 2014), so every sample drains somewhere. */
export function drain(heights: Raster): Drainage {
  onlyHeights(heights)
  const { columns, rows, data } = heights
  const count = columns * rows
  const surface = new Float32Array(data)
  const receiver = new Int32Array(count).fill(-1)
  const order = new Int32Array(count)
  // A binary heap of samples by the height of their water.
  const heap = new Int32Array(count + 1)
  let size = 0
  const push = (item: number) => {
    const level = surface[item]
    let at = ++size
    while (at > 1 && surface[heap[at >> 1]] > level) {
      heap[at] = heap[at >> 1]
      at >>= 1
    }
    heap[at] = item
  }
  const pop = () => {
    const first = heap[1]
    const item = heap[size--]
    const level = surface[item]
    let at = 1
    for (;;) {
      let child = 2 * at
      if (child > size) break
      if (child < size && surface[heap[child + 1]] < surface[heap[child]]) child++
      if (surface[heap[child]] >= level) break
      heap[at] = heap[child]
      at = child
    }
    heap[at] = item
    return first
  }
  for (let k = 0; k < count; k++) {
    const i = k % columns
    const j = (k - i) / columns
    if (i > 0 && j > 0 && i < columns - 1 && j < rows - 1) continue
    receiver[k] = k
    push(k)
  }
  for (let n = 0; n < count; n++) {
    const from = pop()
    order[n] = from
    const i = from % columns
    const j = (from - i) / columns
    // Of the neighbours that were reached before, water takes the steepest way down.
    let [best, steepest] = [receiver[from], -1]
    for (let d = 0; d < 8; d++) {
      const [x, y] = [i + neighbours[d][0], j + neighbours[d][1]]
      if (x < 0 || y < 0 || x >= columns || y >= rows) continue
      const next = y * columns + x
      if (receiver[next] < 0) {
        receiver[next] = from
        if (surface[next] < surface[from]) surface[next] = surface[from]
        push(next)
      } else if (best !== from && surface[next] < surface[from]) {
        const fall = (surface[from] - surface[next]) * (d & 1 ? Math.SQRT1_2 : 1)
        if (fall > steepest) [best, steepest] = [next, fall]
      }
    }
    receiver[from] = best
  }
  return { receiver, order, surface }
}
/** Ground that drains through each sample, m^2, when all water takes the steepest way. */
export function drainageArea(heights: Raster, drainage: Drainage = drain(heights)): Raster {
  const { receiver, order } = drainage
  const area = new Float32Array(order.length).fill(heights.spacing ** 2)
  for (let n = order.length - 1; n >= 0; n--) {
    const k = order[n]
    if (receiver[k] !== k) area[receiver[k]] += area[k]
  }
  return createRaster(heights, area)
}
/** Ground that drains through each sample, m^2, when water spreads over all ways down by their slope
 * (Freeman 1991). It has no stripes along the grid, which suits masks. `focus` gathers it. */
export function spreadArea(heights: Raster, focus = 1.1): Raster {
  const { receiver, order, surface } = drain(heights)
  const { columns, rows, spacing } = heights
  const area = new Float32Array(order.length).fill(spacing ** 2)
  const share = new Float64Array(8)
  for (let n = order.length - 1; n >= 0; n--) {
    const k = order[n]
    if (receiver[k] === k) continue
    const i = k % columns
    const j = (k - i) / columns
    let sum = 0
    for (let d = 0; d < 8; d++) {
      share[d] = 0
      const [x, y] = [i + neighbours[d][0], j + neighbours[d][1]]
      if (x < 0 || y < 0 || x >= columns || y >= rows) continue
      const fall = surface[k] - surface[y * columns + x]
      if (fall > 0) sum += share[d] = (fall * (d & 1 ? Math.SQRT1_2 : 1)) ** focus
    }
    if (sum === 0) area[receiver[k]] += area[k]
    else
      for (let d = 0; d < 8; d++)
        if (share[d] > 0)
          area[k + neighbours[d][1] * columns + neighbours[d][0]] += (area[k] * share[d]) / sum
  }
  return createRaster(heights, area)
}

/** Depth of the lakes that fill all hollows, m. */
export function lakeDepth(heights: Raster): Raster {
  const { surface } = drain(heights)
  return createRaster(
    heights,
    surface.map((level, k) => level - heights.data[k]),
  )
}

/** Tangent of the steepness of the ground. */
export const slopeRaster = (heights: Raster): Raster =>
  derive(heights, (h, s) => Math.hypot(h(1, 0) - h(-1, 0), h(0, 1) - h(0, -1)) / (2 * s))
/** How hollow the ground is, 1/m: positive in valleys and negative on ridges. */
export const curvatureRaster = (heights: Raster): Raster =>
  derive(heights, (h, s) => (h(1, 0) + h(-1, 0) + h(0, 1) + h(0, -1) - 4 * h(0, 0)) / s ** 2)
function derive(
  raster: Raster,
  find: (at: (x: number, z: number) => number, spacing: number) => number,
): Raster {
  onlyHeights(raster)
  const { columns, rows, data, spacing } = raster
  let [i, j] = [0, 0]
  const at = (x: number, z: number) =>
    data[Math.min(Math.max(j + z, 0), rows - 1) * columns + Math.min(Math.max(i + x, 0), columns - 1)]
  return mapRasters([raster], (_, x, z) => {
    ;[i, j] = [x, z]
    return find(at, spacing)
  })
}

/** Topographic wetness index, ln(a / tan b) of Beven and Kirkby 1979: where water gathers and stays.
 * Dry ridges have about 3, wet valley floors 12 and more. */
export function wetnessRaster(heights: Raster): Raster {
  const { spacing } = heights
  return mapRasters([spreadArea(heights), slopeRaster(heights)], ([area, slope]) =>
    Math.log(area / spacing / Math.max(slope, 1e-3)),
  )
}

/** Averages over a radius, m, with weights that fall off smoothly (three passes of a box). */
export function blurRaster(raster: Raster, radius: number): Raster {
  onlyHeights(raster)
  const { columns, rows, spacing } = raster
  const reach = Math.max(0, Math.round(radius / spacing / 2))
  if (reach === 0) return raster
  let from = Float32Array.from(raster.data)
  let to = new Float32Array(from.length)
  const lines = (count: number, step: number, length: number, stride: number) => {
    for (let line = 0; line < count; line++) {
      const at = (n: number) => from[line * step + Math.min(Math.max(n, 0), length - 1) * stride]
      let sum = 0
      for (let n = -reach; n <= reach; n++) sum += at(n)
      for (let n = 0; n < length; n++) {
        to[line * step + n * stride] = sum / (2 * reach + 1)
        sum += at(n + reach + 1) - at(n - reach)
      }
    }
    ;[from, to] = [to, from]
  }
  for (let pass = 0; pass < 3; pass++) {
    lines(rows, columns, columns, 1)
    lines(columns, 1, rows, columns)
  }
  return createRaster(raster, from)
}

/** Share of the light of an even sky that reaches the ground past its surroundings, from the height
 * of the horizon in several directions. */
export function skyRaster(
  heights: Raster,
  options: Readonly<{ directions?: number; distance?: number }> = {},
): Raster {
  onlyHeights(heights)
  const { columns, rows, data, spacing } = heights
  const { directions = 8, distance = 64 * spacing } = options
  const light = new Float32Array(columns * rows)
  const steps: number[] = []
  for (let reach = 1; reach * spacing <= distance; reach = Math.max(reach + 1, reach * 1.5))
    steps.push(reach)
  for (let d = 0; d < directions; d++) {
    const angle = (2 * Math.PI * d) / directions
    const ways = steps.map((reach) => {
      const [x, z] = [Math.round(Math.cos(angle) * reach), Math.round(Math.sin(angle) * reach)]
      return [x, z, 1 / (Math.hypot(x, z) * spacing)] as const
    })
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, k++) {
        let highest = 0
        for (const [x, z, scale] of ways) {
          const [a, b] = [i + x, j + z]
          if (a < 0 || b < 0 || a >= columns || b >= rows) break
          const rise = (data[b * columns + a] - data[k]) * scale
          if (rise > highest) highest = rise
        }
        // The cosine weighted share of a wedge above a horizon of angle h is cos(h)^2.
        light[k] += 1 / (1 + highest * highest) / directions
      }
  }
  return createRaster(heights, light)
}
