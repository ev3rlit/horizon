import type { TerrainMesh } from './adaptive.js'
import { surfaceAt } from './rocks.js'
import { bilinear } from './shelter.js'
import { smooth } from './time.js'

// Relative exposure to falling debris. A headwall supplies material, steep
// chutes route it towards several lower neighbours and a break in slope
// spreads it over a fan. Strictly downhill edges allow a single ordered pass.
// This is a cover mask, not a simulation of annual rockfall volume.
export function debrisFans(h: Float32Array, side: number, pitch: number, level: number) {
  if (side < 3 || !Number.isInteger(side) || side * side !== h.length || !(pitch > 0))
    throw RangeError('너덜의 표고 격자와 간격을 확인하세요.')
  const flux = new Float32Array(h.length)
  const deposit = new Float32Array(h.length)
  const order = new Uint32Array(h.length)
  let count = 0
  for (let i = 0; i < h.length; i++) if (h[i] > level) order[count++] = i
  order.subarray(0, count).sort((a, b) => h[b] - h[a])
  const offsets = [1, -1, side, -side, side - 1, side + 1, 1 - side, -side - 1]
  const weights = new Float32Array(8)
  for (let k = 0; k < count; k++) {
    const i = order[k]
    if (i < side || i >= h.length - side || i % side === 0 || i % side === side - 1) continue
    const dx = h[i - 1] - h[i + 1]
    const dz = h[i - side] - h[i + side]
    const slope = Math.sqrt(dx * dx + dz * dz) / (2 * pitch)
    const source = smooth(0.91, 1.7, slope) * smooth(80, 290, h[i] - level)
    const load = flux[i] + source
    if (!load) continue
    const steep = smooth(0.27, 0.86, slope)
    const carried = load * (0.14 + 0.83 * steep)
    let total = 0
    for (let j = 0; j < 8; j++) {
      const drop = (Math.max(0, h[i] - h[i + offsets[j]]) * (j < 4 ? 1 : Math.SQRT1_2)) / pitch
      const w = drop * drop
      weights[j] = w * (1 - steep + steep * w * w)
      total += weights[j]
    }
    if (total > 0) for (let j = 0; j < 8; j++) flux[i + offsets[j]] += (carried * weights[j]) / total
    const stranded = total ? load - carried : load
    deposit[i] = smooth(0.11, 1.26, stranded + 0.094 * flux[i]) * smooth(0.067, 0.32, slope)
  }
  return deposit
}

// Sample the finished surface once per rebuild. The temporary 12 km field
// has uniform cell area even where the actual mesh is adaptive. Keep only
// the interpolated vertex weights and use those for plants and stone alike.
export function screeCover(terrain: TerrainMesh, focus: [number, number], level: number) {
  const side = 512
  const pitch = 24
  const left = pitch * (Math.round(focus[0] / pitch) - side / 2)
  const top = pitch * (Math.round(focus[1] / pitch) - side / 2)
  const h = new Float32Array(side * side)
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++) {
      const a = left + pitch * x,
        b = top + pitch * z
      h[x + side * z] = Math.max(Math.abs(a), Math.abs(b)) <= 16000 ? surfaceAt(terrain, a, b) : level
    }
  const cover = debrisFans(h, side, pitch, level)
  const p = (terrain.surround ?? terrain).positions
  const result = new Float32Array(p.length / 3)
  for (let i = 0; i < result.length; i++) {
    const x = (p[3 * i] - left) / pitch
    const z = (p[3 * i + 2] - top) / pitch
    const rim = Math.min(x, z, side - 1 - x, side - 1 - z)
    if (rim > 0) result[i] = bilinear(cover, side, x, z) * smooth(0, 30, rim)
  }
  return result
}
