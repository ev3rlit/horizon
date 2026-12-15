import { smooth } from './time.js'

export function flowArea(side: number, height: Float32Array) {
  return finishRows(drainageRows(side, height)).area
}

// Headless consumers and the generation worker can run to completion.
// Studio can instead stop between rows when the map changes.
export function finishRows<T>(rows: Generator<void, T>) {
  let step = rows.next()
  while (!step.done) step = rows.next()
  return step.value
}

// D8 steepest descent on a square grid. Strictly decreasing paths form a
// DAG. Level cells and closed basins are terminal, with no fabricated outlet.
export function* drainageRows(side: number, height: Float32Array) {
  if (!Number.isInteger(side) || side < 2 || height.length !== side * side)
    throw new RangeError('정사각형 표고 격자가 필요합니다.')
  const count = height.length
  const degree = new Uint8Array(count)
  const down = new Int32Array(count).fill(-1)
  const area = new Uint32Array(count).fill(1)
  const queue = new Uint32Array(count)
  for (let z = 0; z < side; z++) {
    for (let x = 0; x < side; x++) {
      const i = z * side + x
      if (!Number.isFinite(height[i])) throw new RangeError('표고는 유한한 값이어야 합니다.')
      let steepest = 0
      for (let dz = -1; dz <= 1; dz++) {
        if (z + dz < 0 || z + dz >= side) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= side || !(dx || dz)) continue
          const j = i + dx + dz * side
          const drop = (height[i] - height[j]) * (dx && dz ? Math.SQRT1_2 : 1)
          if (drop > steepest) {
            steepest = drop
            down[i] = j
          }
        }
      }
      if (down[i] >= 0) degree[down[i]]++
    }
    yield
  }
  let end = 0
  for (let i = 0; i < count; i++) {
    if (!degree[i]) queue[end++] = i
    if ((i & 4095) === 4095) yield
  }
  for (let k = 0; k < end; k++) {
    if ((k & 4095) === 4095) yield
    const i = queue[k]
    const j = down[i]
    if (j < 0) continue
    area[j] += area[i]
    if (--degree[j] === 0) queue[end++] = j
  }
  return { area, down }
}

// A dimensionless relief mask, not an estimate of erosion rates. Weight
// convergent, inclined channels and avoid depressing lake/sea surfaces.
export function channels(side: number, h: Float32Array) {
  const area = flowArea(side, h)
  const out = new Float32Array(area.length)
  const cell = 32000 / (side - 1)
  for (let z = 1; z < side - 1; z++)
    for (let x = 1; x < side - 1; x++) {
      const i = z * side + x
      if (area[i] <= 1) continue
      const dx = (h[i + 1] - h[i - 1]) / (2 * cell)
      const dz = (h[i + side] - h[i - side]) / (2 * cell)
      const bend =
        (h[i + 1] - h[i] + (h[i - 1] - h[i]) + (h[i - side] - h[i]) + (h[i + side] - h[i])) / cell
      const slope = Math.sqrt(dx * dx + dz * dz)
      const valley = smooth(-0.15, 0.34, bend)
      const drainage = Math.min(1, Math.log2(area[i]) / 6)
      out[i] = drainage * (0.2 + 0.8 * valley) * smooth(0.05, 0.44, slope)
    }
  return out
}
